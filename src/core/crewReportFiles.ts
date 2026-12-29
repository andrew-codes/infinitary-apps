import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { hostEnv } from "./hostEnv";
import { ClaudeFiles, sessionIdsIn } from "./integrations/outsideDataFiles";
import { TICK_PERIOD_MS, type Ticker } from "./orchestrator/ticker";
import { capWithOverflow } from "./overflow";
import { type AppPaths, firstmateConversationDirs } from "./paths";
import type { SettingsStore } from "./storage/settingsStore";
import { sqliteEntry } from "./storage/sqliteThread";

/**
 * The files a crew status reading writes for a report past the excerpt
 * limit, and the removal of the ones earlier versions left
 * (docs/task-retention.md, "Crew status report files").
 *
 * A reading names its file by the report's own words, so a report has one
 * file however often it is read. Earlier versions gave every reading a file
 * under a random name, most of them for a reading that showed no report, so
 * their folders hold thousands no one was ever given the name of. One pass
 * reads everything that could hold such a name - the database, the first
 * mate's conversations and every crewmate's - and removes the files whose
 * name it found nowhere.
 */

const PREFIX = "crew-status-report-";

/** A name of an earlier version's: eight random characters, where today's hold 32 of the report's digest. */
const RANDOM_NAME = /^crew-status-report-[0-9a-f]{8}\.txt$/;
const RANDOM_NAME_LENGTH = PREFIX.length + "00000000.txt".length;

/** A report as a crew status reading answers it: whole, or cut with a pointer to its one file. */
export function crewStatusReport(report: string): string {
  return capWithOverflow(report, "crew-status-report", { byContent: true });
}

/** What the thread reads at a time. */
const CHUNK_BYTES = 4 * 1024 * 1024;

/** The pass waits this long after a start, so it never competes with one for the disk. */
const PASS_AFTER_MS = 10 * TICK_PERIOD_MS;

type Places = {
  overflowDir: string;
  /** The files to judge, by name. */
  names: readonly string[];
  /** Files last written by this time were judged by an earlier pass. */
  after: number;
  database: string;
  /** Folders read whole. */
  conversations: readonly string[];
  /** The folder of the crewmates' folders, of which each one's `sessions/` is read. */
  crewmatesDir: string;
  /** Files read beside those folders. */
  files: readonly string[];
};

/** What a pass came to; `refused` counts files the system would not let go. */
export type CrewReportPass = { removed: number; bytes: number; kept: number; refused: number };

/**
 * The pass, as plain JavaScript a worker thread evaluates, like the
 * transcript copy thread (`storage/sessionCopyThread.ts`).
 *
 * - Anything it cannot read ends the pass with nothing removed, since a name
 *   could be there; only a file or folder that is gone is passed over.
 * - The database is read before the conversations: a waiting message moves
 *   from the first to the second, and no conversation is ever pruned.
 * - It rests as long as it worked, so it uses at most half of one core and
 *   leaves a busy disk to the app and the crew.
 */
const CORE = `
function crewReportPass(fs, path, Database, places, { prefix, nameLength, chunkBytes }) {
  const judged = new Map();
  const held = new Set();
  const buffer = Buffer.alloc(nameLength + chunkBytes);
  const never = new Int32Array(new SharedArrayBuffer(4));
  let since = performance.now();
  function rest() {
    const worked = performance.now() - since;
    if (worked < 10) return;
    Atomics.wait(never, 0, 0, worked);
    since = performance.now();
  }
  function gone(error) {
    return error && (error.code === "ENOENT" || error.code === "ENOTDIR");
  }
  function find(bytes) {
    for (let at = bytes.indexOf(prefix); at !== -1; at = bytes.indexOf(prefix, at + 1)) {
      const name = bytes.toString("latin1", at, at + nameLength);
      if (judged.has(name)) held.add(name);
    }
  }
  function readFile(file) {
    let fd;
    try {
      fd = fs.openSync(file, "r");
    } catch (error) {
      if (gone(error)) return;
      throw error;
    }
    try {
      let carried = 0;
      for (;;) {
        const count = fs.readSync(fd, buffer, carried, chunkBytes, null);
        if (count === 0) return;
        const end = carried + count;
        find(buffer.subarray(0, end));
        // A name can lie across two reads: the next one starts with this one's last bytes.
        carried = Math.min(nameLength - 1, end);
        buffer.copyWithin(0, end - carried, end);
        rest();
      }
    } finally {
      fs.closeSync(fd);
    }
  }
  function entriesOf(dir) {
    try {
      return fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      if (gone(error)) return [];
      throw error;
    }
  }
  function readFolder(dir) {
    for (const entry of entriesOf(dir)) {
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) readFolder(at);
      else if (entry.isFile()) readFile(at);
      rest();
    }
  }
  function readDatabase(file) {
    const quoted = (name) => '"' + name.replaceAll('"', '""') + '"';
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'")
        .pluck()
        .all();
      for (const table of tables) {
        const columns = db.prepare("SELECT name FROM pragma_table_info(?)").pluck().all(table).map(quoted);
        const rows = db
          .prepare(
            "SELECT " + columns.join(", ") + " FROM " + quoted(table) +
              " WHERE " + columns.map((column) => "instr(" + column + ", @prefix)").join(" OR "),
          )
          .raw()
          .iterate({ prefix });
        for (const row of rows)
          for (const value of row)
            if (value !== null) find(Buffer.isBuffer(value) ? value : Buffer.from(String(value)));
        rest();
      }
    } finally {
      db.close();
    }
  }
  for (const name of places.names) {
    let facts;
    try {
      facts = fs.lstatSync(path.join(places.overflowDir, name));
    } catch (error) {
      if (gone(error)) continue;
      throw error;
    }
    if (facts.isFile() && facts.mtimeMs > places.after) judged.set(name, facts.size);
  }
  const done = { removed: 0, bytes: 0, kept: 0, refused: 0 };
  if (judged.size === 0) return done;
  readDatabase(places.database);
  for (const dir of places.conversations) readFolder(dir);
  for (const file of places.files) readFile(file);
  for (const task of entriesOf(places.crewmatesDir))
    readFolder(path.join(places.crewmatesDir, task.name, "sessions"));
  for (const [name, size] of judged) {
    if (held.has(name)) {
      done.kept += 1;
      continue;
    }
    try {
      fs.unlinkSync(path.join(places.overflowDir, name));
      done.removed += 1;
      done.bytes += size;
    } catch (error) {
      if (!gone(error)) done.refused += 1;
    }
    rest();
  }
  return done;
}
`;

const THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
parentPort.postMessage(
  crewReportPass(
    require("node:fs"),
    require("node:path"),
    require(workerData.sqlite),
    workerData.places,
    workerData.reading,
  ),
);
`;

/** One pass on a thread of its own, which holds up neither the main thread nor the app's quit. */
function runPass(places: Places, chunkBytes: number): Promise<CrewReportPass> {
  return new Promise((resolve, reject) => {
    const thread = new Worker(`${CORE}\n${THREAD}`, {
      eval: true,
      env: hostEnv(),
      workerData: {
        sqlite: sqliteEntry(),
        places,
        reading: { prefix: PREFIX, nameLength: RANDOM_NAME_LENGTH, chunkBytes },
      },
    });
    thread.once("message", resolve);
    thread.once("error", reject);
    // i18n-exempt: a line in the app's own log, read in English like its others
    thread.once("exit", () => reject(new Error("the crew report thread stopped")));
    // After the listeners: adding a worker's first "message" listener refs it again in Node.
    thread.unref();
  });
}

export type CrewReportFilesOptions = {
  paths: Pick<
    AppPaths,
    | "userData"
    | "overflowDir"
    | "firstmateSessionsDir"
    | "firstmateClaudeDir"
    | "supervisionSessionsDir"
    | "crewmatesDir"
  >;
  settings: Pick<
    SettingsStore,
    "getFirstmateClaudeSession" | "getCrewReportsJudgedAt" | "setCrewReportsJudgedAt"
  >;
  /** Every folder the Claude client keeps transcripts in: `~/.claude` and each Claude account's own. */
  claudeConfigDirs: () => readonly string[];
  now: () => number;
  /** What the thread reads at a time; a test makes it shorter than its files. */
  chunkBytes?: number;
};

export class CrewReportFiles {
  constructor(private readonly options: CrewReportFilesOptions) {}

  /**
   * Remove every file of an earlier version's whose name nothing kept holds;
   * undefined when there is none to judge. A finished pass is remembered, so
   * the files it kept never have every conversation read for them again.
   */
  async sweep(): Promise<CrewReportPass | undefined> {
    const { paths, settings, now } = this.options;
    const startedAt = now();
    const names = (await namesIn(paths.overflowDir)).filter((name) => RANDOM_NAME.test(name));
    if (names.length === 0) return undefined;
    // The first mate goes on from the client's own transcript, which the app's copy can trail.
    const client = await ClaudeFiles.list(this.options.claudeConfigDirs());
    const current = settings.getFirstmateClaudeSession();
    const sessions = new Set([
      ...sessionIdsIn(paths.firstmateClaudeDir),
      ...(current ? [current] : []),
    ]);
    const done = await runPass(
      {
        overflowDir: paths.overflowDir,
        names,
        after: settings.getCrewReportsJudgedAt() ?? 0,
        database: join(paths.userData, "firstmate.db"),
        conversations: firstmateConversationDirs(paths),
        crewmatesDir: paths.crewmatesDir,
        files: [...sessions].flatMap((id) => client.filesOf(id)),
      },
      this.options.chunkBytes ?? CHUNK_BYTES,
    );
    if (done.refused === 0) settings.setCrewReportsJudgedAt(startedAt);
    return done;
  }
}

async function namesIn(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Home wiring: one pass each run, a while after the start. */
export function startHomeCrewReportFiles({
  paths,
  settings,
  claudeLoginFolders,
  ticker,
}: Pick<CrewReportFilesOptions, "paths" | "settings"> & {
  claudeLoginFolders: CrewReportFilesOptions["claudeConfigDirs"];
  ticker: Pick<Ticker, "now" | "register">;
}): void {
  const files = new CrewReportFiles({
    paths,
    settings,
    claudeConfigDirs: claudeLoginFolders,
    now: ticker.now,
  });
  const unregister = ticker.register("crew-report-files", PASS_AFTER_MS, () => {
    unregister();
    void files.sweep().then(
      (done) => {
        if (done && done.removed + done.refused > 0)
          console.info(
            `[infinitary] removed ${done.removed} crew status report files nothing names (${done.bytes} bytes), kept ${done.kept}, could not remove ${done.refused}`,
          );
      },
      // i18n-exempt: a line in the app's own log, read in English like its others
      (error) => console.warn("[infinitary] crew status report files were left alone:", error),
    );
  });
}

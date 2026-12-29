import { lstat, readFile, utimes } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { SET_ASIDE_WORDS_ORDER, setAsideWordsOrders } from "@shared/outsideWordsSetAside";
import { z } from "zod";
import { writePrivate } from "../devices/identity";
import { kindAt } from "../files/noFollow";
import {
  dueAmong,
  dueRule,
  FIRSTMATE_READER,
  type OutsideDue,
  removeNamedFiles,
  removeSavedFiles,
  sessionIdsIn,
  taskWordFiles,
  writeDueOutsideData,
} from "../integrations";
import { dropSetAsidePanelFiles, panelKeptFilesUnder } from "../personal/panelKeptFiles";
import { PANEL_READS_FILE, setAsidePanelEntryDue } from "../personal/panelOutsideData";
import { DATABASE_FILE, rewriteSetAsideRecord } from "../storage/setAsideRecordWords";
import { HANDOVER_IN_DIR_NAME } from "../tasks/handoverFiles";
import { TEMP_DIR_NAME } from "../tasks/taskTemp";
import { arriveUnderWay } from "./arriving";
import { firstMateLivesIn, MOVED_AWAY_DIR } from "./record";
import {
  type ClaudeClient,
  LeftClaudeFiles,
  recordFiles,
  recordPanelFiles,
  recordPanelReads,
  recordSessions,
  type SetAsideRecord,
  setAsideRecords,
} from "./setAsideRecords";
import { removeLeftStores, type SetAsideTask, setAsideTasks } from "./setAsideTasks";

/**
 * What the last pass read, under `moved-away/` beside the moves' folders and
 * never in one, so it recreates no folder a removal took and changes no time
 * a move's folder is told apart by. It holds no words, only sizes and times.
 */
const READ_FILE = "outside-words.json";

/** Read since: the Claude client's own files, what panels saved and the files they kept, which a note kept before says nothing of. */
const READ_SINCE = ["claude-client", "panels", "panel-files"];

/** A task folder or a first mate's record as a pass left it: its files' count, size and newest change, when the earliest words of each kind still in it were read, or a panel's entry that may hold them was written or its file kept, and the Claude sessions it left to their own pass. */
const folderReadSchema = z.object({
  files: z.number(),
  bytes: z.number(),
  newest: z.number(),
  left: z.record(z.string(), z.number()),
  spared: z.array(z.string()),
});
type FolderRead = z.infer<typeof folderReadSchema>;

const readFileSchema = z.object({
  /** The kinds and call names the folders were read for, and where: another one reads them all again. */
  kinds: z.string(),
  folders: z.record(z.string(), folderReadSchema),
});

/**
 * The words from outside in what moves and joins set aside on one computer
 * (docs/task-retention.md, "Words from outside"): each first mate's own
 * record, each task folder, and what the Claude client keeps of both. No run
 * opens those copies and no ledger names them, so the first pass reads each
 * whole and keeps when what it left there is due; a later one reads only a
 * folder with something due, or one that changed.
 */
export class SetAsideWords {
  private pass: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly homeData: string,
    private readonly log: (line: string) => void,
    private readonly client: ClaudeClient,
  ) {}

  /**
   * Replaces what is due in every folder, and answers whose copies changed:
   * each task's id, and `FIRSTMATE_READER` for a first mate's. A folder it could not finish keeps no note, so the next pass
   * reads it again.
   */
  delete(due: OutsideDue): Promise<string[]> {
    const run = async () => {
      const folders = [
        ...(await setAsideRecords(this.homeData)),
        ...(await setAsideTasks(this.homeData)),
      ];
      if (folders.length === 0) return [];
      const kinds = JSON.stringify([
        due.kinds.map((kind) => kind.label).sort(),
        due.legacy,
        ...READ_SINCE,
      ]);
      const last = await this.lastRead(kinds);
      const read: Record<string, FolderRead> = {};
      const changed = new Set<string>();
      const client = new LeftClaudeFiles(this.homeData, this.client);
      for (const folder of folders) {
        await nextTurn();
        const reader = folder.taskId ?? FIRSTMATE_READER;
        try {
          const done = await readFolder(folder, due, last[folder.at], client);
          if (done.changed) changed.add(reader);
          if (done.unread.length > 0) throw new Error(done.unread.join("; "));
          read[folder.at] = done.read;
        } catch (error) {
          // One folder's fault, such as its removal meanwhile, never keeps another's words.
          this.fault(reader, error);
        }
      }
      this.keep({ kinds, folders: read });
      return [...changed];
    };
    const next = this.pass.then(run, run);
    this.pass = next.catch(() => {});
    return next;
  }

  /**
   * Removes files from outside, by kept name, from each set-aside copy of a
   * task's hand-over folder, and answers those a copy still holds, such as
   * one open in another program on Windows.
   */
  async deleteFiles(taskId: string, files: readonly string[]): Promise<string[]> {
    const stays = new Set<string>();
    for (const task of await setAsideTasks(this.homeData)) {
      if (task.taskId !== taskId) continue;
      for (const { file, error } of await removeSavedFiles(handedOverIn(task.dir), files)) {
        stays.add(file);
        this.fault(taskId, error);
      }
    }
    return [...stays];
  }

  private fault(taskId: string, error: unknown): void {
    this.log(`[outside-data] a set-aside folder of ${taskId}: ${said(error)}`);
  }

  private get file(): string {
    return join(this.homeData, MOVED_AWAY_DIR, READ_FILE);
  }

  private async lastRead(kinds: string): Promise<Record<string, FolderRead>> {
    try {
      const last = readFileSchema.parse(JSON.parse(await readFile(this.file, "utf8")));
      return last.kinds === kinds ? last.folders : {};
    } catch {
      return {};
    }
  }

  private keep(read: z.infer<typeof readFileSchema>): void {
    try {
      writePrivate(this.file, `${JSON.stringify(read)}\n`);
    } catch (error) {
      this.log(`[outside-data] ${READ_FILE} was not kept: ${String(error)}`);
    }
  }
}

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

const handedOverIn = (taskDir: string) => join(taskDir, TEMP_DIR_NAME, HANDOVER_IN_DIR_NAME);

async function factsOf(files: readonly string[]): Promise<Omit<FolderRead, "left" | "spared">> {
  let bytes = 0;
  let newest = 0;
  for (const file of files) {
    const facts = await lstat(file);
    bytes += facts.size;
    newest = Math.max(newest, facts.mtimeMs);
  }
  return { files: files.length, bytes, newest };
}

async function readFolder(
  folder: SetAsideTask | SetAsideRecord,
  due: OutsideDue,
  last: FolderRead | undefined,
  client: LeftClaudeFiles,
): Promise<{ read: FolderRead; changed: boolean; unread: string[] }> {
  const { dir, taskId } = folder;
  const database = taskId === undefined ? join(dir, DATABASE_FILE) : undefined;
  const panelReads = taskId === undefined ? await recordPanelReads(dir) : undefined;
  const panelFiles = taskId === undefined ? await recordPanelFiles(dir) : undefined;
  const kept = taskId === undefined ? await recordFiles(dir) : await taskWordFiles(dir);
  // The log beside a database holds its newest rows until the database is next closed.
  const facts = async () =>
    factsOf([
      ...kept,
      ...(panelReads ? [panelReads] : []),
      ...(panelFiles ? await panelKeptFilesUnder(panelFiles) : []),
      ...(await standing(database)),
    ]);
  const before = await facts();
  const until = new Map(due.kinds.map((kind) => [kind.label, kind.until]));
  if (
    last?.files === before.files &&
    last.bytes === before.bytes &&
    last.newest === before.newest &&
    !Object.entries(last.left).some(([label, at]) => at <= (until.get(label) ?? -Infinity)) &&
    client.live(last.spared, taskId).length === last.spared.length
  )
    return { read: last, changed: false, unread: [] };
  const rule = { ...dueRule(due.kinds), noWriter: true };
  const left: Record<string, number> = {};
  const noting: typeof rule = {
    ...rule,
    due: (label, at) => {
      if (rule.due(label, at)) return true;
      if (until.has(label)) left[label] = Math.min(at, left[label] ?? at);
      return false;
    },
  };
  const unread: string[] = [];
  const sessions = taskId === undefined ? recordSessions(dir) : sessionIdsIn(join(dir, "sessions"));
  let replaced = 0;
  let entryDue: ReturnType<typeof setAsidePanelEntryDue> | undefined;
  try {
    if (panelReads)
      entryDue = setAsidePanelEntryDue(await readFile(panelReads, "utf8"), noting.due);
  } catch (error) {
    unread.push(`${PANEL_READS_FILE}: ${said(error)}`);
  }
  try {
    if (panelFiles && entryDue) await dropSetAsidePanelFiles(panelFiles, entryDue);
  } catch (error) {
    unread.push(`${basename(panelFiles ?? dir)}: ${said(error)}`);
  }
  if (database && (await standing(database)).length > 0) {
    try {
      const record = await keepingTimes(dir, () =>
        rewriteSetAsideRecord(database, noting, entryDue),
      );
      replaced += record.replaced;
      if (record.claudeSession) sessions.push(record.claudeSession);
    } catch (error) {
      unread.push(`${DATABASE_FILE}: ${said(error)}`);
    }
  }
  const spared = client.live(sessions, taskId);
  const cleaned = sessions.filter((session) => !spared.includes(session));
  const files = [...kept, ...(await client.of(cleaned, taskId))];
  const found = await dueAmong(files, noting, due.legacy);
  unread.push(...found.unread);
  if (taskId !== undefined) await removeNamedFiles(handedOverIn(dir), found.named);
  if (found.due.length > 0) {
    // A first mate can come back, or a task run here again, while the folder is read.
    const taken = () => client.taken(cleaned, taskId);
    const written = await writeDueOutsideData(found.due, rule, due.legacy, taken);
    if (!written.finished)
      throw new Error(
        "a conversation of it is live here again, or a file was written each time its due words were",
      );
    replaced += written.replaced;
  }
  return { read: { ...(await facts()), left, spared }, changed: replaced > 0, unread };
}

/** The database's file, and its write-ahead log while it has one. */
async function standing(database: string | undefined): Promise<string[]> {
  const found: string[] = [];
  for (const file of database ? [database, `${database}-wal`] : [])
    if ((await kindAt(file)) === "file") found.push(file);
  return found;
}

/**
 * Runs what makes and removes files right in a move's folder, and puts the
 * folder's times back: the newest of two moves' records is told by them
 * (`leftRecordFor`).
 */
async function keepingTimes<T>(dir: string, run: () => Promise<T>): Promise<T> {
  const { atime, mtime } = await lstat(dir);
  try {
    return await run();
  } finally {
    await utimes(dir, atime, mtime);
  }
}

/**
 * Whether the folders set aside beside this work folder are the work run's to
 * clean and to check (`setAsideOnWork`): a first mate that lives there has its
 * own app do it, and one arriving is moving them now.
 */
export function cleansSetAside(workDir: string): boolean {
  return (
    basename(workDir) === "work" && !arriveUnderWay(workDir) && !firstMateLivesIn(dirname(workDir))
  );
}

/**
 * What is set aside on a computer that runs work, such as the one a first
 * mate left: the Antigravity program's folders go as its run starts, and the
 * words from outside when the home sends `inf:computer:set-aside-words`.
 */
export function setAsideWordsOnWork(
  workDir: string,
  log: (line: string) => void,
  client: ClaudeClient,
): (args: unknown) => Promise<{ tasks: string[] }> {
  const homeData = dirname(workDir);
  const words = new SetAsideWords(homeData, log, {
    ...client,
    firstMateHere: () => !cleansSetAside(workDir),
  });
  if (cleansSetAside(workDir)) void removeLeftStores(homeData, log);
  return async (args) => {
    const [due] = setAsideWordsOrders[SET_ASIDE_WORDS_ORDER].request.parse(args);
    return { tasks: cleansSetAside(workDir) ? await words.delete(due) : [] };
  };
}

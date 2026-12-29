/**
 * The crossing map's build check (docs/helper.md, "Moving a started task";
 * `src/core/orchestrator/moveCrossing.ts`). Every store that holds per-task
 * state on a computer has one row saying what a move does with it, so a
 * store added later either gets a row or fails the build here, as
 * `scripts/second-copies.ts` keeps the place branches from growing.
 *
 * It finds the stores by what the code declares:
 *
 *   task folder   each name a task's own folder holds on a computer that
 *                 runs work (`placedTaskFolders`, the names `PlacedTasks`,
 *                 `SessionHost` and the owners split out of it join onto its
 *                 root) and on the first mate's
 *                 computer (`crewmatesDir, <task>, "<name>"`), every
 *                 `*_KEPT_PARTS` set, and each file or folder name the task
 *                 modules (`src/core/tasks/`, `src/core/browser/`) export;
 *   computer      each folder a computer's removal takes (`cleanUp`'s lists),
 *                 since every folder of Infinitary's there is one of them.
 *
 * Each must be in a row's `where`, or in `NOT_A_TASK_STORE` with why. The
 * record fields about a task's stay and the folders the pack carries are
 * held by the typecheck in the map itself. Last, the table in docs/helper.md
 * between the move-crossing marks must be the one this script draws.
 *
 *   node scripts/move-crossing.ts           exits 1 naming each problem
 *   node scripts/move-crossing.ts --write   draws the docs table again
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  type CrossingRow,
  MOVE_CROSSING,
  MOVE_PATHS,
  type MovePath,
  NOT_A_TASK_STORE,
  type Outcome,
} from "../src/core/orchestrator/moveCrossing.ts";
import { englishOf, type Said } from "../src/shared/i18n/said.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DOCS = "docs/helper.md";
export const START = "<!-- move-crossing:start -->";
export const END = "<!-- move-crossing:end -->";
const MAP = "src/core/orchestrator/moveCrossing.ts";

export type Found = { name: string; kind: "task folder" | "computer"; where: string };

/**
 * Each source the check reads, with how many names it found there. A source
 * that finds none was renamed or moved, as a file split does, so the check
 * fails instead of passing on fewer stores.
 */
export type Sources = Record<string, number>;

function sources(dir: string, root: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...sources(path, root));
    else if (/\.ts$/.test(entry.name) && !/\.test\.ts$|\.d\.ts$/.test(entry.name)) files.push(path);
  }
  return files;
}

function matches(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((match) => match[1] ?? "");
}

/** Every per-task store name the code declares, with where it was found, and each source's count. */
export function findStores(root: string = ROOT): { found: Found[]; sources: Sources } {
  const found: Found[] = [];
  const counted: Sources = {
    "src/shared/work.ts placedTaskFolders": 0,
    "crewmatesDir joins in src/core": 0,
    "*_KEPT_PARTS sets in src/core": 0,
    "src/core/helper/placedTasks.ts": 0,
    "src/core/helper/sessionHost*.ts": 0,
    "file constants in src/core/tasks and src/core/browser": 0,
    "src/core/helper/cleanUp.ts ALWAYS": 0,
    "src/core/helper/cleanUp.ts CLONES": 0,
  };
  const read = (path: string) => readFileSync(join(root, path), "utf8");
  const add = (names: string[], kind: Found["kind"], where: string, source: string = where) => {
    for (const name of names) found.push({ name, kind, where });
    counted[source] = (counted[source] ?? 0) + names.length;
  };
  const work = read("src/shared/work.ts");
  const anchor = work.indexOf("export function placedTaskFolders");
  const folders = anchor < 0 ? "" : work.slice(anchor);
  add(
    matches(folders.slice(0, folders.indexOf("\n}\n")), /\$\{root\}\/([a-z][\w.-]*)/g),
    "task folder",
    "src/shared/work.ts placedTaskFolders",
  );
  for (const path of sources("src/core", root)) {
    const text = read(path);
    add(matches(text, /crewmatesDir, [\w.]+, "([^"]+)"/g), "task folder", path, "crewmatesDir joins in src/core");
    for (const set of matches(text, /_KEPT_PARTS[^=\n]*= new Set\(\[([\s\S]*?)\]\)/g))
      add(matches(set, /"([^"]+)"/g), "task folder", path, "*_KEPT_PARTS sets in src/core");
    const host = /src\/core\/helper\/(?:placedTasks|(sessionHost\w*))\.ts$/.exec(path);
    if (host)
      add(
        matches(text, /join\((?:\w+\.)?(?:folders\(\w+\)\.root|folders\.root|root), "([^"]+)"/g),
        "task folder",
        path,
        host[1] ? "src/core/helper/sessionHost*.ts" : path,
      );
    if (/^src\/core\/(tasks|browser)\//.test(path))
      add(
        matches(text, /export const [A-Z_]+(?:_FILE|_FILE_NAME|_DIR_NAME|_DIR) = "([^"]+)"/g),
        "task folder",
        path,
        "file constants in src/core/tasks and src/core/browser",
      );
  }
  // A name the list gives by its constant is read where that constant is declared.
  const constants = new Map<string, string>();
  for (const path of sources("src/core", root))
    for (const [, name, value] of read(path).matchAll(/export const ([A-Z_]+) = "([^"]+)"/g))
      if (name && value) constants.set(name, value);
  const cleanUp = read("src/core/helper/cleanUp.ts");
  for (const [, which = "", list = ""] of cleanUp.matchAll(/const (ALWAYS|CLONES) = \[([\s\S]*?)\] as const/g)) {
    const source = `src/core/helper/cleanUp.ts ${which}`;
    const entries = list
      .split("\n")
      .map((line) => line.replace(/\/\/.*$/, ""))
      .join("\n")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    for (const entry of entries) {
      const name = /^"([^"]+)"$/.exec(entry)?.[1] ?? constants.get(entry);
      if (name) add([name], "computer", "src/core/helper/cleanUp.ts", source);
      else found.push({ name: entry, kind: "computer", where: "src/core/helper/cleanUp.ts (unread)" });
    }
  }
  return { found, sources: counted };
}

/** The names the map's rows and its list of non-stores hold, by kind. */
function mapped(): Record<Found["kind"], Set<string>> {
  const task = new Set<string>(Object.keys(NOT_A_TASK_STORE));
  const computer = new Set<string>(Object.keys(NOT_A_TASK_STORE));
  for (const row of Object.values(MOVE_CROSSING) as CrossingRow[]) {
    for (const name of row.where.taskFolder ?? []) task.add(name);
    for (const name of row.where.computerFolders ?? []) computer.add(name);
  }
  return { "task folder": task, computer };
}

/** Each store the code declares that no row names. */
export function unmapped(found: Found[]): Found[] {
  const names = mapped();
  const seen = new Set<string>();
  return found.filter((store) => {
    const key = `${store.kind}:${store.name}`;
    // A task module's name may sit beside the task folders rather than in one.
    const known =
      names[store.kind].has(store.name) ||
      (store.kind === "task folder" && names.computer.has(store.name));
    if (known || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const HEADINGS: Record<MovePath, string> = {
  computer: "Off a computer that runs work",
  home: "Off the first mate's computer",
  away: "Off a computer out of reach",
};

const KIND_WORDS = {
  waits: "Waits",
  crosses: "Crosses",
  madeAgain: "Made again",
  staysBehind: "Stays behind",
  ends: "Ends, told",
} as const;

function cell(outcome: Outcome): string {
  const [kind, held] = Object.entries(outcome)[0] as [keyof typeof KIND_WORDS, string | Said];
  const words = typeof held === "string" ? held : englishOf(held);
  return `**${KIND_WORDS[kind]}**: ${words.replaceAll("|", "\\|")}`;
}

/** The docs table, drawn from the map. */
export function table(): string {
  const lines = [
    `| Store | ${MOVE_PATHS.map((path) => HEADINGS[path]).join(" | ")} |`,
    `| --- | ${MOVE_PATHS.map(() => "---").join(" | ")} |`,
  ];
  for (const row of Object.values(MOVE_CROSSING) as CrossingRow[])
    lines.push(`| ${row.store} | ${MOVE_PATHS.map((path) => cell(row[path])).join(" | ")} |`);
  return lines.join("\n");
}

/** docs/helper.md with the table between its marks drawn again; undefined when the marks are missing. */
export function drawn(docs: string): string | undefined {
  const start = docs.indexOf(START);
  const end = docs.indexOf(END);
  if (start < 0 || end < start) return undefined;
  return `${docs.slice(0, start + START.length)}\n${table()}\n${docs.slice(end)}`;
}

export function problems(root: string = ROOT): string[] {
  const out: string[] = [];
  const { found, sources: read } = findStores(root);
  for (const [source, count] of Object.entries(read))
    if (count === 0)
      out.push(
        `${source}: the crossing check found no per-task store names here; it was renamed or moved, so point scripts/move-crossing.ts at where they are now`,
      );
  for (const store of unmapped(found))
    out.push(
      `${store.where}: the ${store.kind === "computer" ? "computer folder" : "task folder name"} "${store.name}" holds per-task state no row of the crossing map names; add it to a row's where.${store.kind === "computer" ? "computerFolders" : "taskFolder"} in ${MAP}, or to NOT_A_TASK_STORE with why it holds none`,
    );
  const docs = readFileSync(join(root, DOCS), "utf8");
  const want = drawn(docs);
  if (want === undefined) out.push(`${DOCS}: the marks ${START} and ${END} are missing`);
  else if (want !== docs)
    out.push(`${DOCS}: the crossing table differs from ${MAP}; run node scripts/move-crossing.ts --write`);
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv.includes("--write")) {
    const docs = readFileSync(join(ROOT, DOCS), "utf8");
    const want = drawn(docs);
    if (want === undefined) {
      console.error(`${DOCS}: the marks ${START} and ${END} are missing`);
      process.exit(1);
    }
    writeFileSync(join(ROOT, DOCS), want);
  }
  const found = problems();
  for (const line of found) console.error(line);
  process.exitCode = found.length ? 1 : 0;
}

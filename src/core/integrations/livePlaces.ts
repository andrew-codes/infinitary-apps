import { join } from "node:path";
import { entriesOf, kindAt } from "../files/noFollow";
import { textFilesUnder } from "./textFiles";

/**
 * Every place the crew uses now that keeps words or files from outside
 * (docs/task-retention.md, "Words from outside"). The pass that replaces
 * them once their days have passed and the captain's deletes work from this
 * list, on every computer, and
 * `src/core/core.outsidePlaces.integration.test.ts` fails on words left
 * anywhere it does not name.
 *
 * An old copy is no place of this list: what a move or a join set aside
 * (`SetAsideWords`), what a task moved elsewhere left behind, and freed
 * space inside a database file stay until they are removed themselves.
 *
 * A path is read under its `root`. `*` is one name or part of one, never a
 * link, and a last `**` every text file below.
 */

/**
 * The folder a place's paths start at: a task's own, on the computer that
 * runs it; one of the folders its working files are kept in after its close;
 * a folder the Claude client keeps its sessions in; or the first mate's data.
 */
type Root = "task" | "kept" | "claude" | "data";

/**
 * Who writes a place, which says how words in it are replaced:
 *
 * - `conversation`: the live conversation, let go of first, with its task's
 *   visit or the first mate's;
 * - `output`: a command or the app, beside a conversation that stays open,
 *   with the same visit;
 * - `placed`: the one store that holds the file in memory too, as that visit
 *   reaches a computer that runs work (`SessionHostOutside`, `placedOutside.ts`);
 * - `saved`: a file from outside, removed whole by its name in the ledger;
 * - `program`: a program whose own store cannot be read, so it goes whole
 *   once its conversation held due words, with that visit (`storeDue`);
 * - `app`: no conversation, so each has its own pass (`SavedOutsideDataOptions.places`).
 */
type Writer = "conversation" | "output" | "placed" | "saved" | "program" | "app";

type FilePlace = { by: Writer; root: Root; paths: readonly string[] };
/** Columns of the app's database, as `table.column`. */
type RowPlace = { by: "app"; rows: readonly string[] };
export type LivePlace = FilePlace | RowPlace | (RowPlace & FilePlace);

export const LIVE_PLACES = {
  /**
   * The Antigravity program's own folder in a crewmate's record. First, since
   * its text files are read with the conversation they lie in, whose own
   * words due there say the folder goes.
   */
  "antigravity-store": { by: "program", root: "task", paths: ["sessions/antigravity/**"] },
  /** A crewmate's record of its conversation, the app's copy of a Claude session included. */
  "crew-conversation": { by: "conversation", root: "task", paths: ["sessions/**"] },
  /** The Claude client's transcript of a session and what it saved beside it. */
  "claude-transcript": {
    by: "conversation",
    root: "claude",
    paths: ["projects/*/*.jsonl", "projects/*/*/**"],
  },
  /** The first mate's conversations, a retired supervisor's included. */
  "firstmate-conversation": {
    by: "conversation",
    root: "data",
    paths: ["firstmate/sessions/**", "firstmate/claude/**", "supervision/sessions/**"],
  },
  "command-output": { by: "output", root: "task", paths: ["command-output/**"] },
  /** A tool's answer too long for the conversation (`answersDir`). */
  "long-answer": { by: "output", root: "task", paths: ["temp/answers/**"] },
  /**
   * The Claude client's background commands, in the scratch a crewmate's
   * session gives it (docs/claude-client.md): `claude-<uid>`, or `claude` on
   * Windows, which has no such number.
   */
  "client-output": {
    by: "output",
    root: "task",
    paths: ["temp/claude/*/*/tasks/**", "temp/claude-*/*/*/tasks/**"],
  },
  /** The same scratch among a closed task's kept working files; each later close adds a folder beside the first. */
  "kept-client-output": {
    by: "output",
    root: "kept",
    paths: ["temp*/claude/*/*/tasks/**", "temp*/claude-*/*/*/tasks/**"],
  },
  /** What the home keeps to answer a conversation on a computer that runs work again. */
  "placed-answers": { by: "placed", root: "task", paths: ["placed/**"] },
  /** What such a computer keeps until the home answers: a steer no turn read, and a finished command's last output. */
  "unanswered-events": { by: "placed", root: "task", paths: ["outbox.jsonl", "jobs.json"] },
  "saved-file": { by: "saved", root: "task", paths: ["temp/handover/*"] },
  /** Long texts the first mate's computer saved, which name no conversation. */
  overflow: { by: "app", root: "data", paths: ["overflow/*.txt"] },
  /** Messages no turn was handed yet, whoever they wait for. */
  "waiting-messages": { by: "app", rows: ["inbox.payload"] },
  "rule-runs": {
    by: "app",
    rows: ["schedule_runs.prompt", "schedule_runs.events", "schedule_runs.found"],
  },
  /** Each task's lines, such as why a call sent nothing in the place's own words. */
  timeline: { by: "app", rows: ["task_events.text", "task_events.data_json"] },
  /** The calls kept for the captain: a place's question, and the outcome it answered. */
  "kept-asks": { by: "app", rows: ["task_permissions.write_asks_json"] },
  /** What a panel that read words from outside keeps: its store's entries, and the files its pages show. */
  panels: { by: "app", rows: ["plugin_kv.value"], root: "data", paths: ["panel-files/**"] },
} as const satisfies Record<string, LivePlace>;

export type LivePlaceId = keyof typeof LIVE_PLACES;

/** The places with a pass of their own: each one listed must be given it. */
export type AppPlaceId = {
  [Id in LivePlaceId]: (typeof LIVE_PLACES)[Id] extends { by: "app" } ? Id : never;
}[LivePlaceId];

const places: readonly LivePlace[] = Object.values(LIVE_PLACES);

/** The files in every place these write under a folder of this root. */
export async function placeFiles(
  root: Root,
  dir: string,
  ...writers: readonly Writer[]
): Promise<string[]> {
  const found: string[] = [];
  for (const place of places) {
    if (!("root" in place) || place.root !== root) continue;
    if (!writers.some((writer) => writer === place.by)) continue;
    for (const path of place.paths) found.push(...(await filesAt(dir, path.split("/"))));
  }
  return found;
}

async function filesAt(dir: string, [part = "", ...rest]: readonly string[]): Promise<string[]> {
  if (part === "**") return textFilesUnder(dir);
  const last = rest.length === 0;
  const wanted = last ? "file" : "folder";
  if (!part.includes("*")) {
    const at = join(dir, part);
    if (last) return (await kindAt(at)) === "file" ? [at] : [];
    // Only a last `**` reads a folder itself, and it follows no link in it.
    return (await kindAt(at)) === "folder" ? filesAt(at, rest) : [];
  }
  const named = nameLike(part);
  const found: string[] = [];
  for (const { name, kind } of await entriesOf(dir)) {
    if (kind !== wanted || !named.test(name)) continue;
    const at = join(dir, name);
    found.push(...(last ? [at] : await filesAt(at, rest)));
  }
  return found;
}

function nameLike(part: string): RegExp {
  return new RegExp(`^${part.split("*").map(literally).join("[^/]*")}$`);
}

function literally(text: string): string {
  return text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

/** Which place a file or a `table.column` is in: `path` as it stands under its root, joined by `/`. */
export function livePlaceOf(at: { root: Root; path: string } | { row: string }) {
  const found = (Object.entries(LIVE_PLACES) as [LivePlaceId, LivePlace][]).find(([, place]) =>
    "row" in at
      ? "rows" in place && place.rows.includes(at.row)
      : "root" in place &&
        place.root === at.root &&
        place.paths.some((path) => pathLike(path).test(at.path)),
  );
  return found?.[0];
}

function pathLike(path: string): RegExp {
  const parts = path
    .split("/")
    .map((part) => (part === "**" ? ".+" : part.split("*").map(literally).join("[^/]*")));
  return new RegExp(`^${parts.join("/")}$`);
}

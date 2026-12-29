import { statSync } from "node:fs";
import { basename } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import type { TaskActionLine } from "@shared/tasks";
import { ROUTED_SEARCH, WEB_SEARCH_SOURCE_NAMES } from "@shared/webSearch";
import { APP_COMMAND_TOOL_NAME, runsTaskCommand } from "../axi/names";
import { CLAUDE_WEB_SEARCH_TOOL, WEB_SEARCH_OFF_REFUSAL } from "../claude/claudeClientTools";
import { clipHidden, type HiddenText } from "../observe/hiddenText";
import { hideObserveText } from "../observe/redact";
import { QUIET_LOOK_OPENING } from "../orchestrator/quietLook";
import { GENERATE_IMAGE_TOOL_NAME } from "../pi/generateImageTool";
import { GENERATE_VIDEO_TOOL_NAME } from "../pi/generateVideoTool";
import {
  bareToolName,
  nextLines,
  type SessionAssistantLine,
  type SessionDialect,
  type SessionToolCall,
  sessionAssistantLines,
  sessionDialectAt,
  sessionFilesIn,
} from "../storage/sessionReader";
import type { TaskRecord } from "../storage/taskRecords";
import { atOnce, type Parts } from "../turnParts";

export type CrewActionsOptions = {
  /** Where the app keeps a task's sessions (`crewmates/<task>/sessions/`). */
  recordDirOf: (taskId: string) => string;
  /**
   * The file holding the session the crewmate runs now, when it is not the
   * copy in its record dir: a Claude client's own file while it holds a
   * turn's tail the copy has not caught up with yet.
   */
  currentSession?: (task: TaskRecord) => string | null;
  /** The app's own tools: their calls are already the task's events. */
  appTools: ReadonlySet<string>;
};

/** An action and where it was read: its session file's name and its place among that file's actions. */
export type SourcedAction = TaskActionLine & { file: string; index: number };

/** The longest an action's line reads; a longer one ends in an ellipsis. */
export const ACTION_TEXT_MAX = 160;

/** How many session files the reader follows at once, the least recently read let go first. */
const FOLLOWED_MAX = 64;

/** A session file as far as it was read. */
type Followed = {
  dialect: SessionDialect;
  worktree: string;
  /** The byte just past the last whole line read. */
  offset: number;
  /** The file read, by its inode. */
  ino: number;
  /** The time of the newest call read, for a call whose line names none. */
  lastAt: number;
  actions: TaskActionLine[];
  /** Its routed web searches still waiting for the answer that names their source, by query. */
  searches: { index: number; query: string }[];
  /** Claude's own WebSearch calls still waiting for their answer, by call id. */
  clientSearches: { index: number; id: string; query: string }[];
  /** Its `generate_image` and `generate_video` calls still waiting for an answer that says the file was made, by call id. */
  making: { id: string; action: TaskActionLine }[];
  /** The newest sentence the crewmate wrote in it, when it wrote one. */
  said: TaskActionLine | null;
  /** Whether the newest prompt read was a quiet look, whose answer is no Now line. */
  looking: boolean;
};

/**
 * A crewmate's actions, read from the sessions the app keeps for its task
 * at each read, never copied into the task table (FI3-1189's rule 3). Each
 * is a call it made to a tool other than the app's own, in the line it
 * wrote to say what the call does, or a plain reading of the call when it
 * wrote none. A session is followed as it grows: each read parses only the
 * whole lines appended since the last, so a long session costs one scan.
 * The newest sentence it wrote is read on the same pass, for its Now line.
 */
export class CrewActions {
  private readonly followed = new Map<string, Followed>();

  constructor(private readonly options: CrewActionsOptions) {}

  of(task: TaskRecord): TaskActionLine[] {
    const actions = this.files(task).flatMap((file) => this.read(file, task)?.actions ?? []);
    return actions.sort((a, b) => a.at - b.at);
  }

  /**
   * Every action with where it was read, file by file (the unified
   * timeline's source identity, `TaskTimeline`): the kept session's file
   * name and the action's place among that file's actions. A session only
   * grows, so a place names the same action at every read.
   */
  sourced(task: TaskRecord): SourcedAction[] {
    return this.files(task).flatMap((file) =>
      (this.read(file, task)?.actions ?? []).map((action, index) => ({
        ...action,
        file: basename(file),
        index,
      })),
    );
  }

  /**
   * The last sentence the task's crewmate wrote, with its time (INF-557):
   * its Now line between its notes. Null when it wrote none.
   */
  said(task: TaskRecord): TaskActionLine | null {
    let newest: TaskActionLine | null = null;
    for (const file of this.files(task)) {
      const said = this.read(file, task)?.said ?? null;
      if (said && (!newest || said.at >= newest.at)) newest = said;
    }
    return newest;
  }

  private files(task: TaskRecord): string[] {
    const files = sessionFilesIn(this.options.recordDirOf(task.id));
    const current = this.options.currentSession?.(task) ?? null;
    if (!current || files.includes(current)) return files;
    // The same session, further along: it stands in for the copy of it.
    return [...files.filter((file) => basename(file) !== basename(current)), current];
  }

  /** Reads each of the task's sessions as far as it goes, a piece per part, so the reads after it find little left. */
  *ahead(task: TaskRecord): Parts<void> {
    for (const file of this.files(task)) {
      yield* this.follow(file, task);
      yield;
    }
  }

  private read(path: string, task: TaskRecord): Followed | null {
    return atOnce(this.follow(path, task));
  }

  /** A session read as far as it goes, resting between pieces; null when it cannot be read. */
  private *follow(path: string, task: TaskRecord): Parts<Followed | null> {
    const worktree = task.worktreeDir;
    // Held here too: another task's reads may let the file go between two pieces.
    let held = this.followed.get(path);
    for (;;) {
      let size: number;
      let ino: number;
      try {
        ({ size, ino } = statSync(path));
      } catch {
        return null;
      }
      // A file shorter than what was read, one written again whole
      // (`SavedOutsideData`), or a task now in another working copy, is read
      // again from the start.
      if (held && (size < held.offset || held.ino !== ino || held.worktree !== worktree)) {
        held = undefined;
      }
      if (!held) {
        const dialect = sessionDialectAt(path);
        if (!dialect) return null;
        held = {
          dialect,
          worktree,
          offset: 0,
          ino,
          lastAt: 0,
          actions: [],
          searches: [],
          clientSearches: [],
          making: [],
          said: null,
          looking: false,
        };
      }
      this.followed.delete(path);
      this.followed.set(path, held);
      if (this.followed.size > FOLLOWED_MAX) {
        const oldest = this.followed.keys().next().value;
        if (oldest !== undefined) this.followed.delete(oldest);
      }
      const { text, bytes } = nextLines(path, held.offset, size);
      if (bytes > 0) {
        held.offset += bytes;
        this.take(text, held);
      }
      // Nothing whole is left: a torn last line waits for the next read.
      if (bytes === 0 || held.offset >= size) return held;
      yield;
    }
  }

  /** Reads the calls and words of a session's next lines onto what is held of it. */
  private take(text: string, held: Followed): void {
    const { worktree } = held;
    for (const line of sessionLines(text, held)) {
      const at = line.at ?? held.lastAt;
      held.lastAt = Math.max(held.lastAt, at);
      const sentence = lastSentence(line.texts);
      if (sentence && !held.looking) held.said = { at, text: sentence };
      for (const call of line.calls) {
        if (this.options.appTools.has(call.name) || isAppCommand(call)) continue;
        const tool = bareToolName(call.name);
        if (tool === GENERATE_IMAGE_TOOL_NAME || tool === GENERATE_VIDEO_TOOL_NAME) {
          // A picture or a video is an action only once its answer says it was made.
          if (call.id)
            held.making.push({
              id: call.id,
              action: { at, text: actionText(call, worktree) },
            });
          continue;
        }
        if (bareToolName(call.name) === ROUTED_SEARCH.tool)
          held.searches.push({
            index: held.actions.length,
            query: firstLine(call.arguments.query),
          });
        else if (call.name === CLAUDE_WEB_SEARCH_TOOL && call.id)
          held.clientSearches.push({
            index: held.actions.length,
            id: call.id,
            query: firstLine(call.arguments.query),
          });
        held.actions.push({ at, text: actionText(call, worktree) });
      }
    }
    if (held.searches.length > 0) nameSearchSources(text, held);
    if (held.clientSearches.length > 0) nameClientSearches(text, held);
    if (held.making.length > 0) madeFiles(text, held);
  }
}

/** A line only a prompt or a tool's answer can be, in each dialect. */
const USER_LINE: Record<SessionDialect, RegExp> = {
  pi: /"role"\s*:\s*"user"/,
  claude: /"type"\s*:\s*"user"/,
};

/**
 * The assistant lines of `text`, in file order, noting on `held` as it goes
 * whether the newest prompt was a quiet look (docs/report-sort.md, "The
 * quiet look"): the look leaves the task as it was, so its answer is never
 * the crewmate's Now line. The look is told by the host's own opening words,
 * which no person writes; any later prompt or tool answer ends it.
 */
function* sessionLines(text: string, held: Followed): Generator<SessionAssistantLine> {
  for (const raw of text.split("\n")) {
    if (USER_LINE[held.dialect].test(raw)) {
      held.looking = raw.includes(QUIET_LOOK_OPENING) && !raw.includes('"tool_result"');
      continue;
    }
    yield* sessionAssistantLines(raw, held.dialect);
  }
}

/**
 * The routed `web_search`'s answer opens by naming the row that answered,
 * `web_search "<query>" with <source>` (`WebSearchService`); read off the
 * answer's first words, never the pages under them, it names that search's
 * action: `Searched the web with Exa Free for "<query>"`.
 */
const ROUTED_ANSWER = new RegExp(
  // i18n-exempt: a pattern over the routed tool's answer, which is served to a model in English
  `^web_search ("(?:[^"\\\\]|\\\\.)*") with (${Object.values(WEB_SEARCH_SOURCE_NAMES).join("|")})(?=:| found)`,
);

function nameSearchSources(text: string, held: Followed): void {
  for (const line of text.split("\n")) {
    if (!line.includes('web_search \\"')) continue;
    for (const { text: answer } of answersIn(line)) {
      const found = ROUTED_ANSWER.exec(answer);
      if (!found) continue;
      let query: string;
      try {
        query = JSON.parse(found[1] ?? "") as string;
      } catch {
        continue;
      }
      const at = held.searches.findIndex((search) => search.query === query);
      const search = at < 0 ? undefined : held.searches.splice(at, 1)[0];
      const action = search ? held.actions[search.index] : undefined;
      if (action) action.text = oneLine(searchedTheWeb(query, found[2])).text;
    }
  }
}

/**
 * Claude's own WebSearch names Claude once its answer comes back, unless the
 * answer is the switch's refusal (`claudeWebSearchGate`), which sent nothing.
 */
function nameClientSearches(text: string, held: Followed): void {
  for (const line of text.split("\n")) {
    if (!line.includes("tool_result") && !line.includes("toolResult")) continue;
    for (const answer of answersIn(line)) {
      const at = held.clientSearches.findIndex((search) => search.id === answer.id);
      if (at < 0) continue;
      const search = held.clientSearches.splice(at, 1)[0];
      const action = search ? held.actions[search.index] : undefined;
      if (action && search && !answer.text.includes(WEB_SEARCH_OFF_REFUSAL))
        action.text = oneLine(searchedTheWeb(search.query, WEB_SEARCH_SOURCE_NAMES.claude)).text;
    }
  }
}

/**
 * A `generate_image` or `generate_video` call's answer opens with the tool's
 * name and `made "<path>"` when the file was written (`generateImage`,
 * `generateVideo`), and with anything else when it was not; only the first
 * is the crewmate's action.
 */
// i18n-exempt: a pattern over the tool's answer, which is served to a model in English
const MADE_ANSWER = /^generate_(image|video) made "/;

function madeFiles(text: string, held: Followed): void {
  for (const line of text.split("\n")) {
    // i18n-exempt: the opening of the tool's answer, which is served to a model in English
    if (!/generate_(image|video) /.test(line)) continue;
    for (const answer of answersIn(line)) {
      const at = held.making.findIndex((call) => call.id === answer.id);
      if (at < 0) continue;
      const call = held.making.splice(at, 1)[0];
      if (call && MADE_ANSWER.test(answer.text)) held.actions.push(call.action);
    }
  }
}

/** A web search's action, naming its source once it is known. */
function searchedTheWeb(query: string, source?: string): string {
  if (source && query) return m.activitySearchedWebWith({ source, query });
  return query ? `Searched the web for "${query}"` : "Searched the web";
}

/** The tool answers one session line holds, in either dialect, each with the call id it answers. */
function answersIn(line: string): { id: string; text: string }[] {
  let entry: unknown;
  try {
    entry = JSON.parse(line);
  } catch {
    return [];
  }
  const message = (
    entry as { message?: { role?: unknown; content?: unknown; toolCallId?: unknown } }
  ).message;
  const content = message?.content;
  if (!Array.isArray(content)) return [];
  if (message?.role === "toolResult")
    return textsOf(content).map((text) => ({ id: String(message.toolCallId ?? ""), text }));
  return content.flatMap((part: { type?: unknown; content?: unknown; tool_use_id?: unknown }) => {
    if (part?.type !== "tool_result") return [];
    const id = String(part.tool_use_id ?? "");
    const texts =
      typeof part.content === "string"
        ? [part.content]
        : Array.isArray(part.content)
          ? textsOf(part.content)
          : [];
    return texts.map((text) => ({ id, text }));
  });
}

function textsOf(parts: unknown[]): string[] {
  return parts.flatMap((part) =>
    part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
      ? [(part as { text: string }).text]
      : [],
  );
}

/**
 * A shell call that runs one of the app's own task commands, such as
 * `infinitary-browser-axi`, or a call of the tool that carries them where no
 * shell reaches the app (`crewCommandTool.ts`).
 */
function isAppCommand(call: SessionToolCall): boolean {
  if (bareToolName(call.name) === APP_COMMAND_TOOL_NAME) return true;
  const command = call.arguments.command;
  return (
    call.name.toLowerCase() === "bash" && typeof command === "string" && runsTaskCommand(command)
  );
}

/**
 * An action in one line: the description the crewmate wrote for the call,
 * or, when it wrote none, a plain reading of the call from its typed
 * arguments, with a path inside the task's working copy relative to it.
 * Redacted as a crewmate's update is.
 */
export function actionText(call: SessionToolCall, worktree: string): string {
  return actionRead(call, worktree).text;
}

/** `actionText` with the secrets hidden in it, for the Crewmate tab. */
export function actionRead(call: SessionToolCall, worktree: string): HiddenText {
  const described = firstLine(call.arguments.description);
  return oneLine(described || readingOf(call, worktree));
}

/** Redacted as a crewmate's update is, and cut to `ACTION_TEXT_MAX`. */
function oneLine(text: string): HiddenText {
  return clipHidden(hideObserveText(text), ACTION_TEXT_MAX);
}

/**
 * The last sentence of the words an assistant line wrote: of its last line
 * with words, past a list's or a heading's mark. Empty when it wrote none.
 */
export function lastSentence(texts: readonly string[]): string {
  const lines = texts
    .join("\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("```") && !/^[-*_|=\s]+$/.test(line));
  const last = lines.at(-1)?.replace(/^(?:#+|>|[-*+]|\d+[.)])\s+/, "") ?? "";
  const sentences = last.split(/(?<=[.!?])\s+(?=\S)/).filter(Boolean);
  const sentence = sentences.at(-1)?.trim() ?? "";
  return sentence ? oneLine(sentence).text : "";
}

function readingOf(call: SessionToolCall, worktree: string): string {
  const args = call.arguments;
  const path = (value: unknown): string => {
    const raw = firstLine(value);
    if (!raw || !worktree) return raw;
    if (raw === worktree) return "the working copy";
    return raw.startsWith(`${worktree}/`) ? raw.slice(worktree.length + 1) : raw;
  };
  const file = path(args.file_path ?? args.path ?? args.notebook_path);
  const pattern = firstLine(args.pattern);
  switch (call.name.toLowerCase()) {
    case "bash": {
      const command = firstLine(args.command);
      return command ? `Ran ${command}` : "Ran a command";
    }
    case "read":
      return file ? `Read ${file}` : "Read a file";
    case "edit":
    case "multiedit":
    case "notebookedit":
      return file ? `Edited ${file}` : "Edited a file";
    case "write":
      return file ? `Wrote ${file}` : "Wrote a file";
    case "grep":
      return pattern ? `Searched for "${pattern}"${file ? ` in ${file}` : ""}` : "Searched";
    case "find":
    case "glob":
      return pattern ? `Looked for files matching ${pattern}` : "Looked for files";
    case "ls":
      return `Listed ${file || "the working copy"}`;
    case "webfetch": {
      const url = firstLine(args.url);
      return url ? `Read ${url}` : "Read a web page";
    }
    // Named with its source once its answer comes back (`nameSearchSources`,
    // `nameClientSearches`).
    case "websearch":
    case "web_search":
      return searchedTheWeb(firstLine(args.query));
    case "generate_image":
      return file ? m.activityMadePicture({ path: file }) : m.activityMadeAPicture();
    case "generate_video":
      return file ? m.activityMadeVideo({ path: file }) : m.activityMadeAVideo();
    default:
      return `Used ${call.name}`;
  }
}

function firstLine(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  const end = trimmed.indexOf("\n");
  return (end < 0 ? trimmed : trimmed.slice(0, end)).trim();
}

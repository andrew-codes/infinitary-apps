import {
  frameServedInput,
  parseServedInput,
  type ServedSegment,
  type ServedSegmentInput,
  withoutWordsMarks,
} from "@shared/servedFrame";
import { decode } from "@toon-format/toon";
import { APP_TOOL_COMMANDS } from "../../src/core/axi/appToolRegistry";
import { NotPlainCommand, type PlainCommand, shellCommands } from "../../src/core/axi/commandLine";
import { SEAT_COMMAND_TOOL_NAME } from "../../src/core/axi/seatCommands";
import { SEAT_COMMANDS, seatCommandWords } from "../../src/core/axi/seatRegistry";
import type { WakeChoice } from "../../src/core/orchestrator/captainWakes";
import { CHECK_OBSERVATIONS_LEAD } from "../../src/core/orchestrator/deliveryWakes";
import {
  PENDING_RESPONSES_END,
  PENDING_RESPONSES_OPENING,
  REQUESTED_RESPONSE_OPENING,
  RESPONSE_MISSING_OPENING,
} from "../../src/core/orchestrator/reportWakes";
import { renderWake } from "../../src/core/orchestrator/wakes";
import { CLAUDE_SEAT_TOOL_PREFIX } from "../../src/core/storage/sessionReader";
import type { TaskListRow } from "../../src/core/tasks/taskQuery";
import { type CheckSnapshot, checkSnapshotSchema } from "../../src/shared/checkSnapshot";
import { type HeldContext, readContext } from "../helpers/contextReader";
import type { ScriptedCall } from "../helpers/scriptedCalls";

export type ProviderContext = {
  directions?: string | { note: string; rows?: Array<Record<string, unknown>> };
  repos: Array<{ name: string; repo_id: string; lives?: string }>;
  /** Started work: running, idle, paused or held. */
  crew: Array<{ task_id: string; title: string; status: string; model?: string }>;
  /** After a fold, a project's `delivery` here says its row stands in for the one in repos. */
  project_scopes?: { projects: Array<{ repo_id: string; name: string; delivery?: string }> };
  /** After a fold, the quiet rows of crew, one line each. */
  crew_lines?: Array<{ key: string; title: string; waits_on: string }>;
  /** Unstarted work is a count per project; the tasks query reads it. */
  backlog?: Array<{ project: string; unstarted: number; on_request?: number }>;
  project_filter?: string;
};

/**
 * One message of a provider request, whichever dialect carried it: the
 * chat completions `messages`, Anthropic's `messages` (a tool result rides
 * a user message there), or the Responses `input` items Codex's client
 * sends. Instructions (system, developer) are not the conversation.
 */
export type ProviderMessage = { role: "user" | "assistant" | "tool"; text: string };

type Part = { type?: string; text?: string; content?: unknown };
type Item = {
  type?: string;
  role?: string;
  content?: unknown;
  output?: unknown;
};

const TEXT_PARTS = new Set(["text", "input_text", "output_text"]);

/**
 * A message's text, whichever dialect carried it: a plain string, or the
 * text parts of a content array (chat completions' and Anthropic's `text`,
 * the Responses API's `input_text` and `output_text`). Other parts, such as
 * a picture or a tool result, carry no text of their own here.
 */
export function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as Part[])
    .flatMap((part) => (part.type && TEXT_PARTS.has(part.type) ? [part.text ?? ""] : []))
    .join("");
}

function messagesOf(item: Item): ProviderMessage[] {
  if (item.type === "function_call_output" || item.type === "custom_tool_call_output") {
    return [{ role: "tool", text: messageText(item.output) }];
  }
  if (item.type === "function_call" || item.type === "custom_tool_call") {
    return [{ role: "assistant", text: "" }];
  }
  switch (item.role) {
    case "tool":
      return [{ role: "tool", text: messageText(item.content) }];
    case "assistant":
      return [{ role: "assistant", text: messageText(item.content) }];
    case "user": {
      const parts = Array.isArray(item.content) ? (item.content as Part[]) : [];
      const results: ProviderMessage[] = parts
        .filter((part) => part.type === "tool_result")
        .map((part) => ({ role: "tool" as const, text: messageText(part.content) }));
      const hasText =
        typeof item.content === "string" ||
        parts.some((part) => part.type !== undefined && TEXT_PARTS.has(part.type));
      return hasText ? [...results, { role: "user", text: messageText(item.content) }] : results;
    }
    default:
      return [];
  }
}

/**
 * The conversation a request carries, oldest first. Some old mock callers
 * pass a raw tail rather than a request: it has no messages to read, and
 * their full-request fallback can answer instead.
 */
export function providerMessages(body: string): ProviderMessage[] {
  if (!body.trimStart().startsWith("{")) return [];
  const request = JSON.parse(body) as { messages?: Item[]; input?: Item[] | string };
  const items = request.messages ?? (Array.isArray(request.input) ? request.input : []);
  return items.flatMap(messagesOf);
}

/**
 * Whether a request is the crewmate's of the task with this title. The
 * captain's words precede the goal, so the task is known by its goal line,
 * not its position (INF-1366).
 */
export function isTaskRequest(body: string, title: string): boolean {
  return (
    providerMessages(body)[0]
      ?.text.split("\n")
      .some((line) => line.startsWith(`Goal: Complete the task "${title}"`)) ?? false
  );
}

export type ProviderToolCall = { name: string; args: Record<string, unknown> };

type CallItem = Item & {
  name?: string;
  arguments?: string;
  input?: unknown;
  tool_calls?: { function?: { name?: string; arguments?: string } }[];
};

/** A call's arguments; an unreadable one throws, so a reader never misses a call. */
function parsedArgs(text: string | undefined): Record<string, unknown> {
  return (JSON.parse(text || "{}") ?? {}) as Record<string, unknown>;
}

/**
 * The tool calls a request's conversation carries, oldest first, whichever
 * dialect carried them: chat completions put them on an assistant message's
 * `tool_calls`, Anthropic's messages as `tool_use` parts, the Responses API
 * as `function_call` items. Read from the calls themselves, never from the
 * request's text, where an answer may repeat a command's words. An app tool is
 * called by running its command, through the command tool or a crewmate's
 * shell (docs/axi-commands.md), so each such command reads as the call it runs
 * (`asAppCalls`).
 */
export function providerToolCalls(body: string): ProviderToolCall[] {
  if (!body.trimStart().startsWith("{")) return [];
  const request = JSON.parse(body) as { messages?: CallItem[]; input?: CallItem[] | string };
  const items = request.messages ?? (Array.isArray(request.input) ? request.input : []);
  return items
    .flatMap((item): ProviderToolCall[] => {
      if (item.type === "function_call") {
        return [{ name: item.name ?? "", args: parsedArgs(item.arguments) }];
      }
      if (item.role !== "assistant") return [];
      const chat = (item.tool_calls ?? []).map((call) => ({
        name: call.function?.name ?? "",
        args: parsedArgs(call.function?.arguments),
      }));
      const parts = Array.isArray(item.content) ? (item.content as CallItem[]) : [];
      const uses = parts
        .filter((part) => part.type === "tool_use")
        .map((part) => ({
          name: part.name ?? "",
          args: (part.input ?? {}) as Record<string, unknown>,
        }));
      return [...chat, ...uses];
    })
    .flatMap(asAppCalls);
}

/**
 * Each app command, `command verb`, and the tool it runs: the crew's and the
 * first mate's together, since a tool both hold keeps one command and verb.
 */
const TOOL_BY_WORDS = new Map<string, string>(
  [...APP_TOOL_COMMANDS, ...SEAT_COMMANDS].flatMap((entry) =>
    entry.verbs.map(({ verb, tool }) => [`${entry.command} ${verb}`, tool] as const),
  ),
);

const APP_TOOLS = new Set(TOOL_BY_WORDS.values());

/**
 * A command's arguments as its call's: `--input`'s JSON whole, a list's
 * `--<field>-json` as that field's JSON, and each other `--flag value` as its
 * field in snake case, its value as written. The schema that would type a
 * flag's value lives in the app, not the request, so a number or switch
 * passed as a flag reads as its text. Where JSON does not parse, a shell's
 * command may name a file, so the field keeps its text; the command tool reads
 * no file and refuses the whole line, so there the answer is undefined.
 */
function commandArgs(argv: readonly string[], shell: boolean): Record<string, unknown> | undefined {
  const args: Record<string, unknown> = {};
  for (let at = 0; at < argv.length; at++) {
    const word = argv[at] ?? "";
    if (!word.startsWith("--")) continue;
    const [flag = "", inline] = word.slice(2).split(/=(.*)/s);
    const next = argv[at + 1];
    const value = inline ?? (next !== undefined && !next.startsWith("--") ? next : undefined);
    if (inline === undefined && value !== undefined) at++;
    const json = flag === "input" || flag.endsWith("-json");
    const field = flag.replace(/-json$/, "").replaceAll("-", "_");
    if (!json) {
      args[field] = value ?? true;
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(value ?? "");
    } catch {
      if (!shell) return undefined;
      args[field] = value ?? true;
      continue;
    }
    if (flag === "input") {
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
      Object.assign(args, parsed);
    } else args[field] = parsed;
  }
  return args;
}

/** A crewmate's own shell, as Pi and as Claude's client name it. */
const SHELL_NAMES = ["bash", "Bash"];

/**
 * A call as the calls it runs: a call of the command tool, or of a crewmate's
 * shell, reads as the app calls its line runs (`lineCalls`). Every other call
 * stays as it was made, and so does a shell line that runs another program,
 * beside the app calls it also runs.
 */
export function asAppCalls(call: ProviderToolCall): ProviderToolCall[] {
  const shell = SHELL_NAMES.includes(call.name);
  if (!shell && !SEAT_COMMAND_TOOL_NAMES.includes(call.name)) return [call];
  if (typeof call.args.command !== "string") return [call];
  const line = lineCalls(call.args.command, shell);
  if (!line) return [call];
  return line.others ? [call, ...line.calls] : line.calls;
}

/**
 * The app calls a command line runs, the one reading of a line every reader
 * here counts from: each command's call, a help read as none, and whether the
 * line also runs another program. The command tool runs nothing of a line
 * holding another program or JSON that does not parse, so there it is no call
 * at all. Undefined for a line that is not plain commands or names no app
 * command.
 */
function lineCalls(
  line: string,
  shell: boolean,
): { calls: ProviderToolCall[]; others: boolean } | undefined {
  let commands: PlainCommand[];
  try {
    commands = shellCommands(line);
  } catch (error) {
    if (error instanceof NotPlainCommand) return undefined;
    throw error;
  }
  const app = commands.flatMap(({ words: [command, verb, ...rest] }) => {
    const tool = TOOL_BY_WORDS.get(`${command} ${verb}`);
    return tool ? [{ tool, rest }] : [];
  });
  if (app.length === 0) return undefined;
  const others = app.length < commands.length;
  if (others && !shell) return { calls: [], others: false };
  const calls: ProviderToolCall[] = [];
  for (const { tool, rest } of app) {
    const argv = rest.includes("--") ? rest.slice(0, rest.indexOf("--")) : rest;
    if (argv.includes("--help")) continue;
    const args = commandArgs(argv, shell);
    if (!args) return { calls: [], others: false };
    calls.push({ name: tool, args });
  }
  return { calls, others };
}

/**
 * The tools a request offers the model, by name, whichever dialect carried
 * them: chat completions nest the name under `function`, Anthropic's
 * messages and the Responses API put it on the tool itself, and Pi hands
 * Codex's newer models their tools as an item of the conversation.
 */
export function requestToolNames(body: string): string[] {
  if (!body.trimStart().startsWith("{")) return [];
  type OfferedTool = { name?: string; function?: { name?: string } };
  const request = JSON.parse(body) as {
    tools?: OfferedTool[];
    input?: string | { type?: string; tools?: OfferedTool[] }[];
  };
  const inConversation = Array.isArray(request.input)
    ? request.input.flatMap((item) => (item.type === "additional_tools" ? (item.tools ?? []) : []))
    : [];
  return [...(request.tools ?? []), ...inConversation].flatMap((tool) => {
    const name = tool.function?.name ?? tool.name;
    return name ? [name] : [];
  });
}

/** The command tool under either name a first mate's request offers it by. */
const SEAT_COMMAND_TOOL_NAMES = [
  SEAT_COMMAND_TOOL_NAME,
  `${CLAUDE_SEAT_TOOL_PREFIX}${SEAT_COMMAND_TOOL_NAME}`,
];

/**
 * A line of the list a first mate served commands is told its tools by: the tool, then the call
 * template of its command, which opens with the command and verb.
 */
const SEAT_COMMAND_LISTED = /^- ([a-z_]+): `([a-z-]+ [a-z-]+)(?: [^`]*)?` - /gm;

/**
 * The tools a first mate's request gives it, by each tool's own name: the
 * ones it offers and, where it offers the command tool in their place
 * (docs/axi-commands.md, "The first mate's commands"), the ones its
 * instructions list a command for.
 */
export function firstmateToolNames(body: string): string[] {
  const offered = requestToolNames(body);
  if (!offered.some((name) => SEAT_COMMAND_TOOL_NAMES.includes(name))) return offered;
  const listed = [...servedInstructions(body).matchAll(SEAT_COMMAND_LISTED)].flatMap(
    ([, tool = "", command]) => (seatCommandWords(tool) === command ? [tool] : []),
  );
  return [...offered, ...listed];
}

/** A line of the call templates a crewmate's instructions list its commands by, opening with the command and verb. */
const CREW_COMMAND_LISTED = /^ {2}- `([a-z-]+ [a-z-]+)(?: [^`]*)?`/gm;

/**
 * The tools a crewmate's request gives it, by each tool's own name: the ones
 * it offers and the ones its instructions list a command for
 * (docs/axi-commands.md).
 */
export function crewmateToolNames(body: string): string[] {
  const listed = [...servedInstructions(body).matchAll(CREW_COMMAND_LISTED)].flatMap(
    ([, words = ""]) => TOOL_BY_WORDS.get(words) ?? [],
  );
  return [...requestToolNames(body), ...listed];
}

/**
 * Decode the wire envelope before reading host data: every context the
 * request carries, folded in order, is what the model holds when it reads
 * the newest. A request with no context holds none.
 */
export function latestContext(body: string): ProviderContext | undefined {
  let held: HeldContext | undefined;
  for (const message of providerMessages(body)) {
    if (message.role !== "user") continue;
    const segment = parseServedInput(message.text)?.find((part) => part.kind === "context");
    if (!segment) continue;
    // A malformed snapshot must fail loudly, never resurrect old state.
    const context = decode(segment.body.slice(segment.body.indexOf("\n") + 1)) as HeldContext;
    held = readContext(held ?? {}, context);
  }
  return held as ProviderContext | undefined;
}

/**
 * The newest context the request carries, alone: what that one input sent,
 * not what the model holds. Reads a fact that goes only when it changed.
 */
export function servedContext(body: string): Record<string, unknown> | undefined {
  const messages = providerMessages(body);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index] as ProviderMessage;
    if (message.role !== "user") continue;
    const segment = parseServedInput(message.text)?.find((part) => part.kind === "context");
    if (!segment) continue;
    return decode(segment.body.slice(segment.body.indexOf("\n") + 1)) as Record<string, unknown>;
  }
  return undefined;
}

/** The block Claude's client puts before the host's own words in a conversation's first message. */
const CLIENT_REMINDER = /^<system-reminder>\n[\s\S]*?\n<\/system-reminder>\s*/;

/**
 * The request's latest input, as the host framed it, and the results of
 * its tool loop so far. Only the newest user message is read: an earlier
 * served input is history, whatever it said. An input the host did not
 * frame is no served turn at all.
 */
export type ServedTurn = { segments: ServedSegment[]; toolResults: string[] };

export function latestServedTurn(body: string): ServedTurn | undefined {
  const messages = providerMessages(body);
  let at = messages.length - 1;
  while (at >= 0 && messages[at]?.role !== "user") at -= 1;
  const text = (messages[at]?.text ?? "").replace(CLIENT_REMINDER, "");
  const segments = parseServedInput(text);
  if (!segments) return undefined;
  return {
    segments,
    toolResults: messages
      .slice(at + 1)
      .filter((message) => message.role === "tool")
      .map((message) => message.text),
  };
}

/**
 * The served answers a scripted turn's clipped results came from: the first
 * mate step whose results open with each clipped answer's text.
 */
export function wholeAnswers(steps: string[][], clippedAnswers: string[]): string[] {
  const opening = clippedAnswers.map((answer) => answer.replace(/\.\.\.$/, ""));
  const whole = steps.findLast(
    (results) =>
      results.length === opening.length &&
      results.every((result, index) => result.startsWith(opening[index] ?? "")),
  );
  if (!whole) throw new Error(`No served answers open with ${JSON.stringify(clippedAnswers)}`);
  return whole;
}

/**
 * A segment as the model receives it: the product's own framing, mark and
 * all, less the words marks, which only cut the request's text blocks.
 */
export function served(segment: ServedSegmentInput): ServedSegment {
  const framed = frameServedInput([segment]).segments[0] as ServedSegment;
  return { ...framed, body: withoutWordsMarks(framed.body) };
}

export function holdsSegment(turn: ServedTurn, segment: ServedSegment): boolean {
  return turn.segments.some(
    (part) =>
      part.kind === segment.kind && part.origin === segment.origin && part.body === segment.body,
  );
}

/**
 * The captain's click on one of the Firstmate's cards, as the Firstmate is
 * served it: the facts the spec read off the card (`window.infinitary.cards`)
 * rendered by the product's own wake renderer and framed as the captain's
 * turn. The served body is prose and carries no typed facts, so the only
 * honest recognition is this: expect the whole segment the facts render to,
 * never a phrase copied out of it.
 */
export function captainCardChoice(
  card: { id: string; title: string; taskId?: string },
  choice: WakeChoice,
): ServedSegment {
  return served({
    kind: "user",
    origin: "captain",
    body: renderWake({
      facts: { kind: "card-choice", to: "firstmate", source: "chrome", card, choice },
    }),
  });
}

/** INF-1555 F12: scripted crews read the tool's typed facts, never retired readiness prose. */
export function checkFactsSnapshot(reading: string): CheckSnapshot | undefined {
  const line = reading.split("\n").find((line) => line.startsWith("facts: "));
  if (!line) return undefined;
  const facts = JSON.parse(line.slice("facts: ".length));
  return checkSnapshotSchema.parse({
    headSha: facts.headSha,
    items: facts.checks,
    complete: facts.complete ?? undefined,
    problem: facts.problem ?? undefined,
    absenceDeclared: false,
  });
}

/**
 * INF-2214: these generic operational notices acknowledge delivery, not a
 * new assignment. Preserve the raw provider request for evidence; only the
 * deterministic stand-in's scenario routing omits their quoted old commands.
 */
export function scriptedResponseInput(
  body: string,
  worker = false,
): { body: string; onlyNotices: boolean } {
  const notice = (segment: ServedSegment) =>
    segment.kind === "wake" &&
    [REQUESTED_RESPONSE_OPENING, RESPONSE_MISSING_OPENING].some((opening) =>
      segment.body.startsWith(opening),
    );
  const latest =
    latestServedTurn(body)?.segments.filter((segment) => segment.kind !== "context") ?? [];
  const onlyNotices = !worker && latest.length > 0 && latest.every(notice);
  let changed = false;
  const text = (value: string): string => {
    // A worker's snapshot can quote earlier commands. It is context, not
    // another current instruction. Keep following review-assignment text.
    let input = value;
    if (worker) {
      const start = input.indexOf(PENDING_RESPONSES_OPENING);
      const end = start < 0 ? -1 : input.indexOf(PENDING_RESPONSES_END, start);
      if (end >= 0) {
        input = input.slice(0, start) + input.slice(end + PENDING_RESPONSES_END.length);
        changed = true;
      }
    }
    const segments = parseServedInput(input);
    if (!segments?.some(notice)) return input;
    changed = true;
    return frameServedInput(
      segments
        .filter((segment) => !notice(segment))
        .map(
          (segment): ServedSegmentInput =>
            segment.kind === "context"
              ? { kind: "context", body: segment.body }
              : segment.kind === "user"
                ? { kind: "user", origin: "captain", body: segment.body }
                : {
                    kind: "wake",
                    origin: segment.origin === "captain" ? "agent" : (segment.origin ?? "agent"),
                    body: segment.body,
                  },
        ),
    ).text;
  };
  const request = JSON.parse(body) as { messages?: Item[]; input?: Item[] | string };
  const items = request.messages ?? (Array.isArray(request.input) ? request.input : []);
  for (const item of items) {
    if (item.role !== "user") continue;
    if (typeof item.content === "string") item.content = text(item.content);
    else if (Array.isArray(item.content))
      item.content = (item.content as Part[]).map((part) =>
        part.type && TEXT_PARTS.has(part.type) && typeof part.text === "string"
          ? { ...part, text: text(part.text) }
          : part,
      );
  }
  return { body: changed ? JSON.stringify(request) : body, onlyNotices };
}

/** A chat completions request, as the readers below parse one: its messages alone. */
export type ChatRequest = { messages?: { role: string; content?: unknown }[] };

/**
 * A message's tool results, in order: a `tool` message's text, or the
 * `tool_result` blocks the Anthropic dialect carries in a user message.
 */
export function toolResults(message: { role: string; content?: unknown }): string[] {
  return messagesOf(message as Item)
    .filter((read) => read.role === "tool")
    .map((read) => read.text);
}

/** A note Claude's client adds to a message on its own (`<system-reminder>`), never anyone's words. */
const CLIENT_NOTE = /^\s*<system-reminder>[\s\S]*<\/system-reminder>\s*$/;

function saidIn(content: unknown): string {
  if (!Array.isArray(content)) return messageText(content);
  return messageText(
    content.filter((part) => !CLIENT_NOTE.test((part as { text?: string }).text ?? "")),
  );
}

/**
 * The newest user message's text and the tool results that followed it, in
 * order. A user message that carries tool results and nobody's words (the
 * Anthropic dialect's) is a step of that turn, not a new one.
 */
export function sinceLastUser(body: string): { user: string; results: string[]; tail: string } {
  return sinceLastAsked(body, () => false);
}

/**
 * `sinceLastUser`, read past the user messages whose words `passing` names:
 * words the host steers into a running turn that ask nothing new of it, so
 * the turn's own words and every result since stay in view.
 */
export function sinceLastAsked(
  body: string,
  passing: (words: string) => boolean,
): { user: string; results: string[]; tail: string } {
  if (!body.trimStart().startsWith("{")) return { user: "", results: [], tail: "" };
  const messages = (JSON.parse(body) as ChatRequest).messages ?? [];
  let at = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const said = message ? saidIn(message.content) : "";
    const step =
      message && ((toolResults(message).length > 0 && !said) || (said !== "" && passing(said)));
    if (message?.role === "user" && !step) {
      at = index;
      break;
    }
  }
  if (at < 0) return { user: "", results: [], tail: "" };
  return {
    user: messageText(messages[at]?.content),
    tail: JSON.stringify(messages.slice(at)),
    results: messages.slice(at + 1).flatMap(toolResults),
  };
}

/**
 * Words made only of the check watch's notices, for `sinceLastAsked`: when
 * the app's own reading of a pushed version comes before the crewmate's, the
 * watch steers its notice into the running turn (docs/forge.md, "The check
 * watch"), and it asks nothing new. A lane's rows due together ride one
 * message, a paragraph each (`laneTurnText`), so a message that also carries
 * another row's words still asks something and is never read past.
 */
export function onlyCheckNotices(words: string): boolean {
  return words.split("\n\n").every((part) => part.startsWith(CHECK_OBSERVATIONS_LEAD));
}

/**
 * The task a spawn_crewmate answer names (`crewTools.ts`): it is recorded
 * and starting, or queued behind a wait. The id comes first, followed by
 * the record's key and title after a comma when it has them, otherwise by
 * the semicolon. Undefined for any other answer.
 */
export function spawnedTaskOf(result: string | undefined): string | undefined {
  return result?.match(/^(?:Recorded|Queued) task ([\w-]+)[,;]/)?.[1];
}

/** The instructions a request carries (system or developer), whichever dialect. */
export function servedInstructions(body: string): string {
  if (!body.trimStart().startsWith("{")) return "";
  const request = JSON.parse(body) as {
    system?: unknown;
    instructions?: unknown;
    messages?: { role: string; content?: unknown }[];
  };
  const roles = new Set(["system", "developer"]);
  return [
    request.system,
    request.instructions,
    ...(request.messages ?? []).filter((m) => roles.has(m.role)).map((m) => m.content),
  ]
    .map(messageText)
    .join("\n");
}

/**
 * The captain message a reply's served words name - a crewmate's thread
 * steer ("This is the captain's message N") or the first mate's about line
 * ("replied in its thread as message N") - as `answers_message`, which a
 * real answer passes: only a line naming it ends the captain's question
 * (the captain's "Only a line that says it answers it; a handoff stays
 * open"). Empty when the words name none, so an acknowledgement stays unnamed.
 */
export function answering(served: string): { answers_message?: number } {
  const named = [
    ...served.matchAll(/(?:This is the captain's message|replied in its thread as message) (\d+)/g),
  ].at(-1)?.[1];
  return named ? { answers_message: Number(named) } : {};
}

export function calledTool(body: string, name: string): boolean {
  return toolCallCount(body, name) > 0;
}

/** A JSON string as a request's text carries it, quotes included. */
const JSON_STRING = '"(?:[^"\\\\]|\\\\.)*"';

/** A call of the tool served as `name` in a request's text, up to where its arguments start. */
function callOpening(name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `"name": ?"${escaped}"(?:, ?"[a-z_]+": ?"[^"\\\\]*")*, ?"(?:arguments|input)":`;
}

/**
 * Every line the tools named `names` were called with in `body`: the
 * `command` of a call whose arguments ride as JSON text (chat completions,
 * the Responses API) or as an object (Anthropic's messages).
 */
function commandLines(body: string, names: readonly string[]): string[] {
  return names.flatMap((name) => {
    const call = new RegExp(
      `${callOpening(name)} ?(?:(${JSON_STRING})|\\{ ?"command": ?(${JSON_STRING}))`,
      "g",
    );
    return [...body.matchAll(call)].map(([, text, line]) =>
      line === undefined
        ? ((JSON.parse(JSON.parse(text as string)) as { command?: string }).command ?? "")
        : (JSON.parse(line) as string),
    );
  });
}

/**
 * How many CALLs of the named tool the conversation so far carries (not its
 * definition), under the app's own name or the prefixed one Claude's client
 * serves an in-process tool under (`CLAUDE_SEAT_TOOL_PREFIX`). It reads text,
 * not parsed JSON, because some callers pass only a request's tail. Short
 * string fields may sit between the name and the call's arguments: Pi 1.8.0's
 * Responses items carry `"status":"completed"` there. A definition carries
 * `parameters` or `input_schema`, never `arguments` or `input`. An app tool is
 * called by running its command (docs/axi-commands.md), so each such command
 * counts as that tool's call, and a shell call that runs nothing else counts
 * as no call of the shell.
 */
export function toolCallCount(body: string, name: string): number {
  let count = 0;
  for (const served of [name, `${CLAUDE_SEAT_TOOL_PREFIX}${name}`]) {
    count += body.match(new RegExp(callOpening(served), "g"))?.length ?? 0;
  }
  if (SHELL_NAMES.includes(name))
    return (
      count -
      commandLines(body, [name]).filter((line) => lineCalls(line, true)?.others === false).length
    );
  if (!APP_TOOLS.has(name)) return count;
  const ran = [
    ...commandLines(body, SEAT_COMMAND_TOOL_NAMES).map((line) => lineCalls(line, false)),
    ...commandLines(body, SHELL_NAMES).map((line) => lineCalls(line, true)),
  ].flatMap((line) => line?.calls ?? []);
  return count + ran.filter((call) => call.name === name).length;
}

/** The crew a context holds: whole rows, and after a fold the quiet ones' lines, whose key every task tool takes. */
function contextCrew(body: string): { task_id: string; title: string }[] {
  const context = latestContext(body);
  return [
    ...(context?.crew ?? []),
    ...(context?.crew_lines ?? []).map((line) => ({ task_id: line.key, title: line.title })),
  ];
}

export function contextRepos(body: string): Array<[name: string, id: string]> {
  const context = latestContext(body);
  const whole = context?.repos ?? [];
  const named = (context?.project_scopes?.projects ?? []).filter(
    (repo) => repo.delivery !== undefined && !whole.some((row) => row.repo_id === repo.repo_id),
  );
  return [...whole, ...named].map((repo) => [repo.name, repo.repo_id]);
}

/** A started task's id off the context's crew, by a phrase its title holds. */
export function findCrewTaskId(body: string, titleNeedle: string): string | undefined {
  const needle = titleNeedle.trim();
  return needle
    ? contextCrew(body).find((entry) => entry.title.includes(needle))?.task_id
    : undefined;
}

/** A started task's id off the context's crew, by its exact title. */
export function indexTaskId(body: string, title: string): string | undefined {
  return contextCrew(body).find((entry) => entry.title === title)?.task_id;
}

/** A task's key off a `tasks` list's result, by its exact title. */
function queriedTaskKey(result: string | undefined, title: string): string | undefined {
  const start = result?.indexOf("[") ?? -1;
  if (!result || start < 0) return undefined;
  const end = result.lastIndexOf("]");
  const rows = JSON.parse(result.slice(start, end + 1)) as TaskListRow[];
  return rows.find((row) => row.title === title)?.key;
}

/**
 * Unstarted work is not in the context (INF-1712): the first mate reads it
 * with `tasks` by its title, then makes the call that names it by the key a
 * list row carries. Undefined once both went out; the caller's later moves
 * count two results more.
 */
export function lookUpTask(
  title: string,
  results: string[],
  then: (task: string) => ScriptedCall[],
): { calls: ScriptedCall[] } | undefined {
  if (results.length === 0) return { calls: [{ name: "tasks", args: { text: title } }] };
  if (results.length === 1) return { calls: then(queriedTaskKey(results[0], title) ?? "missing") };
  return undefined;
}

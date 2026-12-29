import { decode, encode } from "@toon-format/toon";
import { PENDING_RESPONSES_OPENING } from "../../src/core/orchestrator/reportWakes";
import { REVIEW_BRIEF_OPENING } from "../../src/core/orchestrator/reviewBrief";
import { jobEnd, receiptJob } from "./browserScript";
import {
  asAppCalls,
  messageText,
  type ProviderToolCall,
  providerMessages,
} from "./providerRequest";

/**
 * A request as a stand-in model's script reads it: each app call the script
 * made comes back under its tool's own name with the answer its tool gave.
 *
 * A script writes `emit_card` and its arguments; the stand-in sends the
 * command's line (`appCommandLine`) and the command prints its answer shaped
 * for a shell (`src/core/axi/appToolAnswers.ts`). This turns both back, so a
 * journey's script reads facts, never a shape the app is free to change. A line
 * a script writes itself, flags and all, keeps the answer its command printed,
 * a slow one's included.
 * The lines the stand-in ran for a slow command (`slowCommandStep`) are left
 * out, and the call they were for carries the answer they brought. So is the
 * message that says a command the shell moved to the background has ended: its
 * call carries what it printed. Calls the script made at once and the stand-in
 * sent one by one read as made at once.
 */
export function asScripted(body: string): string {
  const request = requestOf(body);
  if (!request) return body;
  const slow = slowCommands(request);
  const items = inBatches(withoutCalls(withoutEnds(itemsOf(request), slow.ended), slow.followUps));
  const made = new Map<string, string>();
  const read = (id: string | undefined, name: string, args: Record<string, unknown>) => {
    const call = scriptedCall({ name, args });
    if (call && id) made.set(id, call.name);
    return call;
  };
  const answered = (id: string | undefined, content: unknown) => {
    if (id === undefined) return undefined;
    const tool = made.get(id);
    const brought = slow.answers.get(id);
    return tool === undefined ? brought : answerAsGiven(tool, brought ?? messageText(content));
  };
  for (const item of items) {
    if (item.type === "function_call") {
      const call = read(item.call_id, item.name ?? "", JSON.parse(item.arguments || "{}"));
      if (call) Object.assign(item, { name: call.name, arguments: JSON.stringify(call.args) });
    }
    if (item.type === "function_call_output")
      item.output = answered(item.call_id, item.output) ?? item.output;
    if (item.role === "tool")
      item.content = answered(item.tool_call_id, item.content) ?? item.content;
    for (const { id, function: fn } of item.tool_calls ?? []) {
      const call = read(id, fn.name, JSON.parse(fn.arguments || "{}"));
      if (call) Object.assign(fn, { name: call.name, arguments: JSON.stringify(call.args) });
    }
    for (const part of partsOf(item)) {
      if (part.type === "tool_use") {
        const call = read(part.id, part.name ?? "", part.input ?? {});
        if (call) Object.assign(part, { name: call.name, input: call.args });
      }
      if (part.type === "tool_result")
        part.content = answered(part.tool_use_id, part.content) ?? part.content;
    }
  }
  if (made.size === 0 && slow.followUps.size === 0 && slow.ended.length === 0) return body;
  return JSON.stringify({ ...request, [request.messages ? "messages" : "input"]: items });
}

/** The line that keeps a turn open while such a command runs, shorter than the shell's own limit. */
export const WAIT_LINE = "sleep 2 # until the command above has ended";

/** The most such lines for one command: a turn whose task's messages the app holds back hears no end. */
export const MOST_WAITS = 10;

/**
 * What the stand-in does before it asks a script about a request whose app
 * command has not answered yet: run this line, or, for "", end the turn
 * without a word; undefined asks the script. A journey's browser and share
 * scripts read their own slow commands (`browserScript.ts`, `shareItem.ts`), a
 * share's with `status`: that line is the read, not a call to run again.
 *
 * A command past the app's own limit is run alone, to read the answer kept for
 * it, or, where it was refused because an earlier answer was waiting, run as it
 * was again (`renderAppToolReply`).
 *
 * One the shell moved to the background has no answer until its job ends. The
 * app tells a running turn of that on its tick, and a crewmate between turns at
 * once, in a turn of its own. So a turn waits only where the tick is short
 * (`jobsToldInTurn`): on the usual one it would hold the crewmate's report and
 * cards for up to a minute. A review's turn never waits, since the app tells it
 * nothing until it ends. A message that starts another turn meanwhile is the
 * script's to answer, or it would be lost behind the one that brings the end.
 */
export function slowCommandStep(body: string, jobsToldInTurn: boolean): string | undefined {
  const request = requestOf(body);
  if (!request) return undefined;
  const slow = slowCommands(request);
  if (slow.next !== undefined || !slow.running) return slow.next;
  if (jobsToldInTurn && slow.waits < MOST_WAITS && !body.includes(REVIEW_BRIEF_OPENING))
    return WAIT_LINE;
  return providerMessages(asScripted(body)).at(-1)?.role === "user" ? undefined : "";
}

/** The newest call a script made that has its result: the one a batch sent one by one goes on from. */
export function newestAnsweredCall(body: string): string | undefined {
  const request = requestOf(body);
  if (!request) return undefined;
  const { followUps } = slowCommands(request);
  return itemsOf(request)
    .flatMap(eventsOf)
    .findLast(
      (event): event is { id: string; result: string } =>
        "result" in event && !followUps.has(event.id),
    )?.id;
}

/**
 * A scripted call's id: the stand-in that made it, the request its script
 * answered, then its place in that answer. A journey that opens the app again
 * starts another stand-in, which counts its requests from one over the same
 * conversation, so the count alone would name two batches alike.
 */
export const scriptedCallId = (
  kind: "call" | "toolu",
  standIn: string,
  request: number,
  index: number,
) => `${kind}_${standIn}-${request}_${index + 1}`;
const batchOf = (id: string | undefined) =>
  /^(?:call|toolu)_((?:[0-9a-f]{8}-)?\d+)_\d+$/.exec(id ?? "")?.[1];

type WireRequest = { messages?: WireItem[]; input?: WireItem[] | string };

function requestOf(body: string): WireRequest | undefined {
  return body.trimStart().startsWith("{") ? (JSON.parse(body) as WireRequest) : undefined;
}

const itemsOf = (request: WireRequest): WireItem[] =>
  request.messages ?? (Array.isArray(request.input) ? request.input : []);

const partsOf = (item: WireItem): WirePart[] =>
  Array.isArray(item.content) ? (item.content as WirePart[]) : [];

/** Each call a request holds with its command line, each result, and what its user was served, in the request's order. */
type WireEvent = { id: string; line: string } | { id: string; result: string } | { said: string };

function eventsOf(item: WireItem): WireEvent[] {
  // A line a script asked to run in the background is one it goes on from by its receipt.
  const line = (args: unknown) => {
    const run = args as { command?: unknown; background?: unknown } | null;
    return run?.background === true ? "" : String(run?.command ?? "");
  };
  if (item.type === "function_call")
    return [{ id: item.call_id ?? "", line: line(JSON.parse(item.arguments || "{}")) }];
  if (item.type === "function_call_output")
    return [{ id: item.call_id ?? "", result: messageText(item.output) }];
  if (item.role === "tool")
    return [{ id: item.tool_call_id ?? "", result: messageText(item.content) }];
  return [
    ...(item.tool_calls ?? []).map((call) => ({
      id: call.id ?? "",
      line: line(JSON.parse(call.function.arguments || "{}")),
    })),
    ...partsOf(item).flatMap((part): WireEvent[] => {
      if (part.type === "tool_use") return [{ id: part.id ?? "", line: line(part.input) }];
      if (part.type === "tool_result")
        return [{ id: part.tool_use_id ?? "", result: messageText(part.content) }];
      return [];
    }),
    ...(item.role === "user" ? [{ said: messageText(item.content) }] : []),
  ];
}

/** The app command a line runs; undefined for any other line, the browser's and a share's included. */
const appCommandOf = (line: string) =>
  /^(infinitary-(?!browser-|share-)[a-z]+-axi)(?=\s|$)/.exec(line)?.[1];

/** What a kept answer opens with: the command's own header where it was run alone, then which command it answers. */
const EARLIER = /^(?:bin: .*\ndescription: .*\n)?earlier: .*\n/m;
/** The same words before a refusal, whose text follows them on its one line. */
const EARLIER_REFUSED =
  /^(error: "?)Your earlier [^:]* finished, so this [^:]* was not run[^:]*: /m;

type AppCall = {
  command: string;
  line: string;
  /** The call it was run for, itself unless the stand-in ran it; none for a look. */
  for: string | undefined;
  /** The call whose kept answer a look was run to read. */
  reads?: string | undefined;
};

function slowCommands(request: WireRequest): {
  /** Each slow call's own answer, by its id. */
  answers: Map<string, string>;
  /** The calls the stand-in made for a slow one. */
  followUps: Set<string>;
  /** The jobs of moved commands whose end was served, with what they printed. */
  ended: string[];
  /** Whether a moved command has still to answer, as far as this conversation was told. */
  running: boolean;
  /** The lines run to wait for the newest moved command. */
  waits: number;
  next: string | undefined;
} {
  const answers = new Map<string, string>();
  const followUps = new Set<string>();
  const calls = new Map<string, AppCall>();
  /** The call each command the shell moved to the background was, by its job, until its end is served. */
  const moved = new Map<string, string>();
  const ended: string[] = [];
  let waits = 0;
  /**
   * The call whose answer the app keeps, by command; no call where the app
   * said so only by refusing a later one, and no moved call of that command is
   * known.
   */
  const kept = new Map<string, string | undefined>();
  /** The calls that did not run, oldest first. */
  let unrun: { call: string; line: string }[] = [];
  const answer = (id: string, result: string, late = false) => {
    const { command, line, for: call, reads } = calls.get(id) as AppCall;
    const printed = result.replace(/^(?:exit|Exit code) \d+\n/, "");
    const earlier = EARLIER.test(printed)
      ? printed.replace(EARLIER, "")
      : EARLIER_REFUSED.test(printed)
        ? printed.replace(EARLIER_REFUSED, "$1")
        : undefined;
    const notRun = earlier !== undefined || /^code: BUSY$/m.test(printed);
    if (earlier !== undefined) {
      const waiting = kept.get(command) ?? reads;
      if (waiting !== undefined) answers.set(waiting, earlier);
      kept.delete(command);
    }
    if (notRun) {
      if (earlier === undefined && !kept.has(command))
        kept.set(
          command,
          [...moved.values()].map((one) => calls.get(one)).find((one) => one?.command === command)
            ?.for,
        );
      if (call && !unrun.some((left) => left.call === call)) unrun.push({ call, line });
      return;
    }
    const running = /^running: /m.test(printed);
    if (call === undefined) {
      // A restart ends the work, so nothing is kept to read any more.
      if (!running) kept.delete(command);
      return;
    }
    unrun = unrun.filter((left) => left.call !== call);
    if (running) kept.set(command, call);
    else if (late || call !== id) answers.set(call, printed);
  };
  /** Whether the call a moved command was run for has its answer, which another command may have brought. */
  const answered = (id: string) => {
    const made = calls.get(id);
    return answers.has(made?.for ?? made?.reads ?? "");
  };
  for (const event of itemsOf(request).flatMap(eventsOf)) {
    if ("said" in event) {
      for (const [job, id] of moved) {
        const end = jobEnd(event.said, job);
        if (!end) continue;
        moved.delete(job);
        // Cut off by a quit or crash, it has no answer: the script reads why.
        if (end.printed === undefined) continue;
        ended.push(job);
        if (calls.get(id)?.command && !answered(id)) answer(id, end.printed, true);
      }
      continue;
    }
    if ("line" in event) {
      const { id, line } = event;
      const command = appCommandOf(line);
      if (!command) {
        if (line !== WAIT_LINE) continue;
        followUps.add(id);
        waits += 1;
        calls.set(id, { command: "", line, for: undefined });
        continue;
      }
      const look = line === command && kept.has(command);
      const again = unrun.find((left) => left.line === line)?.call;
      if (look || again) followUps.add(id);
      calls.set(id, {
        command,
        line,
        for: look ? undefined : (again ?? id),
        reads: look ? kept.get(command) : undefined,
      });
      continue;
    }
    const made = calls.get(event.id);
    if (!made) continue;
    const job = receiptJob(event.result);
    if (job) {
      moved.set(job, event.id);
      if (made.command) waits = 0;
    } else if (made.command) answer(event.id, event.result);
  }
  return {
    answers,
    followUps,
    ended,
    running: [...moved.values()].some((id) => !answered(id)),
    waits,
    next: kept.keys().next().value ?? unrun[0]?.line,
  };
}

/**
 * The items with each script's calls back in the one message it made them in,
 * and their results together after it, as a client that ran them at once sends
 * them: a steer that came between two of them reads after them all.
 */
function inBatches(items: WireItem[]): WireItem[] {
  const out: WireItem[] = [];
  /** Where a batch's calls stand, and its last result. */
  const calls = new Map<string, WireItem>();
  const results = new Map<string, WireItem>();
  const after = (item: WireItem | undefined, added: WireItem) =>
    out.splice(item ? out.indexOf(item) + 1 : out.length, 0, added);
  for (const item of items) {
    const parts = partsOf(item);
    const answered = parts.filter((part) => part.type === "tool_result");
    const uses = parts.filter((part) => part.type === "tool_use");
    const made =
      item.type === "function_call" ? item.call_id : (item.tool_calls?.[0]?.id ?? uses[0]?.id);
    const result =
      item.type === "function_call_output"
        ? item.call_id
        : (item.tool_call_id ?? answered[0]?.tool_use_id);
    const batch = batchOf(made ?? result);
    if (batch === undefined) {
      out.push(item);
      continue;
    }
    const earlier = (made ? calls : results).get(batch);
    if (made && earlier?.tool_calls) earlier.tool_calls.push(...(item.tool_calls ?? []));
    else if (earlier && uses.length + answered.length > 0) {
      const rest = parts.filter((part) => !answered.includes(part));
      (earlier.content as WirePart[]).push(...(made ? parts : answered));
      if (!made && rest.length > 0) out.push({ ...item, content: rest });
    } else {
      after(earlier, item);
      (made ? calls : results).set(batch, item);
    }
  }
  return out;
}

/** What the app adds after a turn's own messages (`promptContext.ts`): the requests still open, then a review's assignment. */
const ADDED = [
  PENDING_RESPONSES_OPENING.trim(),
  "Current review assignment (supersedes earlier heads):\n",
];

/**
 * The items without the paragraphs that say these jobs ended. A message that
 * said nothing else is left out with what the app added to it: a script that
 * read those standing words as the newest message would start over.
 */
function withoutEnds(items: WireItem[], jobs: readonly string[]): WireItem[] {
  if (jobs.length === 0) return items;
  const left = (said: string) => {
    const rest = jobs.reduce((text, job) => {
      const end = jobEnd(text, job);
      if (end?.printed === undefined) return text;
      const around = [text.slice(0, end.from), text.slice(end.to)];
      return around
        .map((part) => part.trim())
        .filter(Boolean)
        .join("\n\n");
    }, said);
    return rest !== said && ADDED.some((opening) => rest.startsWith(opening)) ? "" : rest;
  };
  return items.flatMap((item) => {
    if (item.role !== "user") return item;
    if (typeof item.content === "string") {
      const content = left(item.content);
      return content ? { ...item, content } : [];
    }
    const content = partsOf(item).flatMap((part) => {
      if (typeof part.text !== "string") return part;
      const text = left(part.text);
      return text ? { ...part, text } : [];
    });
    return content.length > 0 ? { ...item, content } : [];
  });
}

/** The items without these calls and their results; what else a dropped result's message held stays. */
function withoutCalls(items: WireItem[], ids: ReadonlySet<string>): WireItem[] {
  if (ids.size === 0) return items;
  const left = (item: WireItem): WireItem | undefined => {
    if (ids.has(item.call_id ?? "") || ids.has(item.tool_call_id ?? "")) return undefined;
    if (item.tool_calls) {
      const tool_calls = item.tool_calls.filter((call) => !ids.has(call.id ?? ""));
      return tool_calls.length > 0 || messageText(item.content)
        ? { ...item, tool_calls }
        : undefined;
    }
    const parts = partsOf(item);
    const content = parts.filter((part) => !ids.has(part.id ?? part.tool_use_id ?? ""));
    if (content.length === parts.length) return item;
    return content.length > 0 ? { ...item, content } : undefined;
  };
  return items.flatMap((item) => left(item) ?? []);
}

type WirePart = {
  type?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  text?: string;
  content?: unknown;
};
type WireItem = {
  type?: string;
  role?: string;
  content?: unknown;
  output?: unknown;
  call_id?: string;
  name?: string;
  arguments?: string;
  tool_call_id?: string;
  tool_calls?: { id?: string; function: { name: string; arguments: string } }[];
};

/** The one app call a line written by `appCommandLine` runs; undefined for any other call. */
function scriptedCall(call: ProviderToolCall): ProviderToolCall | undefined {
  if (!/^\S+ \S+ --input '/.test(String(call.args.command ?? ""))) return undefined;
  const calls = asAppCalls(call);
  return calls.length === 1 && calls[0] !== call ? calls[0] : undefined;
}

type Answer = Record<string, unknown>;

const isAnswer = (value: unknown): value is Answer =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A list as its tool gave it: an empty one prints as a line saying so, such as `0 items`. */
const listed = (value: unknown) => (typeof value === "string" && /^0 \w/.test(value) ? [] : value);

/**
 * What a tool answered, read back from what its command printed. Text that is
 * no printed answer, such as a clipped one, stays as it came.
 */
export function answerAsGiven(tool: string, printed: string): string {
  // Pi's shell opens a result with its exit code, Claude's client only a failed one's.
  const text = printed.replace(/^(?:exit|Exit code) \d+\n/, "").trimEnd();
  let answer: unknown;
  try {
    answer = decode(text);
  } catch {
    return printed;
  }
  // Prose reads as a printed answer wherever a line of it holds a colon.
  if (!isAnswer(answer) || encode(answer) !== text) return printed;
  const { help: _help, ...given } = answer;
  if (typeof given.error === "string") return given.error;
  if (Object.keys(given).join() === "result")
    return typeof given.result === "string" ? given.result : json(given.result);
  const shape = GIVEN[tool];
  return shape ? shape(given) : json(given);
}

const json = (value: unknown) => JSON.stringify(value, null, 2);

const GIVEN: Record<string, (given: Answer) => string> = {
  integrations: (given) => JSON.stringify(given),
  github_read: ({ count, items, body, ...rest }) => {
    const whole =
      isAnswer(body) && count === 0
        ? Object.fromEntries(Object.entries(body).map(([key, value]) => [key, listed(value)]))
        : body;
    return json({ ...rest, body: items === undefined ? whole : listed(items) });
  },
  github_write: ({ watch, ...rest }) => [json(rest), ...(watch ? [watch] : [])].join("\n\n"),
  check_change: ({ notice, change, change_id, base, note, checks, ...facts }) =>
    [
      ...(notice ? [notice] : []),
      change,
      `facts: ${JSON.stringify({ ...facts, change: { id: change_id ?? null, base: base ?? null }, checks: listed(checks) })}`,
      ...(note ? [note] : []),
    ].join("\n"),
  knowledge: ({ total, hits, ...rest }) =>
    Array.isArray(hits)
      ? [`${total} matches, best first:`, ...hits.map((hit) => `- ${hit}`)].join("\n")
      : json({ total, hits, ...rest }),
  tasks: ({ shown, total, tasks, next, ...rest }) =>
    tasks === undefined
      ? json({ shown, total, next, ...rest })
      : `${shown} of ${total} matching tasks:\n${json(listed(tasks))}${next ? `\nMore: read with next "${next}" for the next page.` : ""}`,
};

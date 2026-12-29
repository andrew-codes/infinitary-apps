import { channelIn, type Spelling } from "@shared/codeNames";
import * as m from "@shared/i18n/messages.generated";
import { TERMINAL_STEP_OP, terminalStepPressSchema } from "@shared/terminalStep";
import { contractChange } from "./contractChanges";
import { type JournalEntry, pushFrameIn } from "./journal";

/** A step that runs in the captain's terminal (`terminal-step.md`). */
export const TERMINAL_STEP = contractChange("terminal-step");

/**
 * What a window reads of a terminal step: whether it lists the change, and
 * the computers it stands in front of (the home's own window and a view on
 * the same Mac stand in front of the home; a paired window, of its own
 * computer). Run in Terminal shows only where it would open.
 */
export type TerminalStepReads = { reads: boolean; here: readonly string[] };

// A step's `terminal` and a captain action's `ran` and `opened` are objects, and JSON.stringify writes no spaces.
const MARKS = [TERMINAL_STEP_OP, '"terminal":{', '"ran":{', '"opened":{'];

/** Whether a serialized frame may hold anything this window reads differently. */
export function carriesTerminalStep(text: string): boolean {
  return MARKS.some((mark) => text.includes(mark));
}

function shownHere(action: { effect?: { arg?: unknown } }, reads: TerminalStepReads): boolean {
  if (!reads.reads) return false;
  let press: unknown;
  try {
    press = JSON.parse(String(action.effect?.arg ?? ""));
  } catch {
    return false;
  }
  const parsed = terminalStepPressSchema.safeParse(press);
  return parsed.success && parsed.data.on.some((id) => reads.here.includes(id));
}

/**
 * `value` as this window reads it: Run in Terminal only where it would open,
 * and for a window from before the change, each terminal step as a step the
 * captain confirms by hand, its command the last instruction. A part with
 * nothing to change comes back as the same object, so a reply without a
 * terminal step costs one walk and no copy.
 */
export function terminalStepFor(value: unknown, reads: TerminalStepReads): unknown {
  if (Array.isArray(value)) {
    let changed = false;
    const kept: unknown[] = [];
    for (const item of value) {
      if (
        item &&
        typeof item === "object" &&
        (item as { effect?: { op?: unknown } }).effect?.op === TERMINAL_STEP_OP &&
        !shownHere(item as { effect?: { arg?: unknown } }, reads)
      ) {
        changed = true;
        continue;
      }
      const next = terminalStepFor(item, reads);
      if (next !== item) changed = true;
      kept.push(next);
    }
    return changed ? kept : value;
  }
  if (!value || typeof value !== "object") return value;
  let object = value as Record<string, unknown>;
  for (const [key, inner] of Object.entries(object)) {
    const next = terminalStepFor(inner, reads);
    if (next !== inner) object = { ...object, [key]: next };
  }
  if (reads.reads) return object;
  const completion = object.completion as { kind?: unknown } | undefined;
  if (
    object.terminal &&
    typeof object.terminal === "object" &&
    Array.isArray(object.instructions)
  ) {
    const { terminal, ...rest } = object;
    const command = (terminal as { command?: unknown }).command;
    return {
      ...rest,
      instructions:
        typeof command === "string"
          ? [...(rest.instructions as unknown[]), command]
          : rest.instructions,
      ...(completion?.kind === "terminal"
        ? { completion: { kind: "manual", label: m.cardRequiredActionTerminalIRanIt() } }
        : {}),
    };
  }
  if (Array.isArray(object.requirements) && ("ran" in object || "opened" in object)) {
    const { ran: _ran, opened: _opened, ...rest } = object;
    return rest;
  }
  return object;
}

/**
 * Reads that rewrite every frame alike. A window from before the change
 * reads every step by hand wherever it stands; a current window's frame
 * turns only on the computers it stands in front of, in any order.
 */
function readsKey(reads: TerminalStepReads): string {
  return reads.reads ? JSON.stringify([...reads.here].sort()) : "";
}

/** A frame parsed from its text with its terminal steps as this window reads them. */
function parsedFor(text: string, reads: TerminalStepReads): { text: string; unchanged: boolean } {
  const frame = JSON.parse(text);
  const payload = terminalStepFor(frame.payload, reads);
  // The text is JSON.stringify's own, so writing the same payload again gives the same bytes.
  if (payload === frame.payload) return { text, unchanged: true };
  return { text: JSON.stringify({ ...frame, payload }), unchanged: false };
}

/** Per kept push, the reads whose rewrite left its payload as it was, so a later catch-up skips the parse. */
const unchangedReads = new WeakMap<JournalEntry, Set<string>>();

/**
 * One numbered push's frames with their terminal steps as each window reads
 * them. A whole board can run to tens of megabytes, so parsing and writing
 * it again for every window would stall the home: a window whose frame
 * `cardPushFor` left as the journal wrote it is rewritten from `held`, the
 * payload object the push was recorded from and its Activity stamp
 * (`feed-push-stamp.md`), once per distinct set of
 * reads, and gets the journal's own text when that rewrite changes nothing.
 * Without `held`, as in catch-up, such a frame is parsed once per window,
 * unless a window with the same reads already found nothing to change. A
 * frame `cardPushFor` rewrote for one window is still parsed for that window.
 */
export function terminalStepFrames(
  entry: JournalEntry,
  held?: { payload: unknown; changesFeed?: true },
): (text: string, spelling: Spelling, reads: TerminalStepReads) => string {
  const kept = unchangedReads.get(entry) ?? new Set<string>();
  unchangedReads.set(entry, kept);
  const plain = new Map<Spelling, { text: string; marked: boolean }>();
  const walked = new Map<string, unknown>();
  const written = new Map<string, string>();
  return (text, spelling, reads) => {
    let journal = plain.get(spelling);
    if (!journal) {
      const spelled = pushFrameIn(entry, spelling);
      journal = { text: spelled, marked: carriesTerminalStep(spelled) };
      plain.set(spelling, journal);
    }
    if (text !== journal.text)
      return carriesTerminalStep(text) ? parsedFor(text, reads).text : text;
    if (!journal.marked) return text;
    const key = readsKey(reads);
    if (kept.has(key)) return text;
    const writtenKey = `${spelling} ${key}`;
    const done = written.get(writtenKey);
    if (done !== undefined) return done;
    const channel = channelIn(entry.channel, spelling);
    const head = `{"t":"push","seq":${entry.seq},"channel":${JSON.stringify(channel)},"payload":`;
    let read: string;
    if (held && text.startsWith(head)) {
      if (!walked.has(key)) walked.set(key, terminalStepFor(held.payload, reads));
      const payload = walked.get(key);
      if (payload === held.payload) {
        kept.add(key);
        return text;
      }
      read = JSON.stringify({
        t: "push",
        seq: entry.seq,
        channel,
        payload,
        ...(held.changesFeed ? { changesFeed: true } : {}),
      });
    } else {
      const parsed = parsedFor(text, reads);
      if (parsed.unchanged) {
        kept.add(key);
        return text;
      }
      read = parsed.text;
    }
    written.set(writtenKey, read);
    return read;
  };
}

import { setImmediate as nextTurn } from "node:timers/promises";
import type { AgentSession, SessionManager } from "@earendil-works/pi-coding-agent";
import { isFramedInput, SERVED_WORDS_MARK } from "@shared/servedFrame";
import {
  type AnsweredCall,
  cutAnswer,
  editedBlocks,
  inputEdits,
  newTally,
  wholeFrom,
  worthCutting,
} from "../session/lateTurnCut";
import { writeAgain } from "./unansweredCalls";

/**
 * A late first mate turn's cut on Pi (`session/lateTurnCut.ts`): Pi's own
 * `context_edit` entries, appended after the conversation. Each says what the
 * model reads in place of one saved message; the message stays in the file as
 * it was, and a session opened again from the file reads the same edits.
 */

const CUT_UNDONE_ENTRY = "late-turn-cut-undone";

/** Pi walks the whole branch for each edit it appends: up to 1 ms on a long conversation. */
const EDITS_PER_TURN = 10;

type Part = { type?: unknown; text?: unknown };
type Message = {
  role?: unknown;
  content?: unknown;
  toolCallId?: unknown;
  timestamp?: unknown;
};

/**
 * Appends the edits of a cut worth making, a few in each turn of the event
 * loop, and answers whether it did: false when the conversation stays whole.
 * `open` says whether the session can still take them.
 */
export async function cutPiConversation(
  session: AgentSession,
  open: () => boolean,
): Promise<boolean> {
  const manager = session.sessionManager;
  const read = manager
    .buildSessionProjection()
    .entries.flatMap(({ sourceEntry, messages }) =>
      sourceEntry.type === "message" && messages.length === 1
        ? [{ id: sourceEntry.id, message: messages[0] as Message }]
        : [],
    );
  const whole = wholeFrom(turnStarts(read.map(({ message }) => message)));
  if (whole === undefined) return false;
  const tally = newTally();
  const calls = new Map<string, AnsweredCall>();
  const edits: { id: string; content: unknown }[] = [];
  for (const { id, message } of read.slice(0, whole)) {
    collectCalls(message, calls);
    const blocks = textsOf(message.content);
    const words = blocks.join("");
    if (message.role === "toolResult") {
      const call = calls.get(String(message.toolCallId));
      const note = cutAnswer(call, words, Number(message.timestamp), tally);
      if (note === undefined) continue;
      const others = partsOf(message.content).filter((part) => part.type !== "text");
      edits.push({ id, content: [{ type: "text", text: note }, ...others] });
    } else if (message.role === "user") {
      const cuts = inputEdits(words, tally);
      if (cuts.length > 0)
        edits.push({ id, content: withTexts(message.content, editedBlocks(blocks, cuts)) });
    }
  }
  if (!worthCutting(tally)) return false;
  try {
    for (const [index, { id, content }] of edits.entries()) {
      if (index > 0 && index % EDITS_PER_TURN === 0) await nextTurn();
      if (!open()) break;
      manager.appendContextEdit(id, { content } as Parameters<typeof manager.appendContextEdit>[1]);
    }
  } catch (error) {
    undoPiCut(session);
    throw error;
  }
  if (!open()) {
    undoPiCut(session);
    return false;
  }
  showBranch(session);
  return true;
}

/**
 * Where the file's own branch stands in a cut the model has not answered in:
 * the entries from the cut's first edit on. A session opened again reads the
 * same, so a cut that an outage left unanswered can still be taken back. Pi
 * writes edits of its own when it retries a failed request, with no replacement.
 */
function unanswered(manager: SessionManager) {
  const branch = manager.getBranch();
  const answered = branch.findLastIndex(
    ({ type, message }: { type: string; message?: Message & { stopReason?: unknown } }) =>
      type === "message" &&
      message?.role === "assistant" &&
      message.stopReason !== "error" &&
      message.stopReason !== "aborted",
  );
  const first = branch.findIndex(
    (entry, index) =>
      index > answered && entry.type === "context_edit" && entry.replacement !== null,
  );
  return first < 0 ? [] : branch.slice(first);
}

export function piCutUnanswered(session: AgentSession): boolean {
  return unanswered(session.sessionManager).length > 0;
}

/**
 * Takes an unanswered cut back: the conversation goes on from before its
 * first edit, with what later turns told the model written again after it, as
 * `answerUnansweredCalls` does. `resent` is the prompt about to be sent
 * again; it and what follows it stay on the branch left behind.
 */
export function undoPiCut(session: AgentSession, resent?: object): void {
  const manager = session.sessionManager;
  const tail = unanswered(manager);
  const before = tail[0]?.parentId;
  if (!before) return;
  manager.branch(before);
  // A session opened again goes on from the file's last entry, so one stands on the whole branch.
  manager.appendCustomEntry(CUT_UNDONE_ENTRY);
  const from = tail.findIndex((entry) => entry.type === "message" && entry.message === resent);
  writeAgain(manager, from < 0 ? tail : tail.slice(0, from));
  showBranch(session);
}

function showBranch(session: AgentSession): void {
  session.agent.state.messages = session.sessionManager.buildSessionProjection().messages;
}

/**
 * Where each turn starts: an input the app served once the answer before it
 * had ended. Pi keeps a steer as the same user message, so one read after the
 * model had finished counts as a turn of its own.
 */
function turnStarts(messages: readonly Message[]): number[] {
  const starts: number[] = [];
  let ended = true;
  for (const [index, message] of messages.entries()) {
    if (message.role === "assistant")
      ended = !partsOf(message.content).some((part) => part.type === "toolCall");
    else if (message.role === "toolResult") ended = false;
    else if (message.role === "user" && ended && isFramedInput(textsOf(message.content).join(""))) {
      starts.push(index);
      ended = false;
    }
  }
  return starts;
}

function partsOf(content: unknown): Part[] {
  return Array.isArray(content) ? (content as Part[]) : [];
}

function textsOf(content: unknown): string[] {
  if (typeof content === "string") return [content];
  return partsOf(content).flatMap((part) =>
    part.type === "text" && typeof part.text === "string" ? [part.text] : [],
  );
}

function collectCalls(message: Message, calls: Map<string, AnsweredCall>): void {
  if (message.role !== "assistant") return;
  for (const part of partsOf(message.content)) {
    const call = part as { type?: unknown; id?: unknown; name?: unknown; arguments?: unknown };
    if (call.type === "toolCall")
      calls.set(String(call.id), { name: String(call.name), input: call.arguments });
  }
}

function withTexts(content: unknown, texts: readonly string[]): unknown {
  if (typeof content === "string") return texts[0] ?? "";
  let next = 0;
  return partsOf(content).flatMap((part) => {
    if (part.type !== "text" || typeof part.text !== "string") return [part];
    const text = texts[next++] ?? "";
    if (text === part.text) return [part];
    return text.replaceAll(SERVED_WORDS_MARK, "").trim() === "" ? [] : [{ ...part, text }];
  });
}

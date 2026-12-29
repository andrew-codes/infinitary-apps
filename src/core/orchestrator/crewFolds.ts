import { createHash } from "node:crypto";
import type { TaskPlan } from "@shared/taskPlan";
import { appTool } from "../axi/appToolWords";
import type { SessionEvent } from "../session/session";
import { savedPlanText } from "./savedPlan";

/**
 * A fold a crewmate's conversation made that its next input still has to
 * tell (INF-8378 pick 3): a summary can drop the brief, the captain's
 * replies and the cards the crewmate has up, so the next turn says the
 * conversation folded and sends it back to its task record before it goes
 * on. The task record keeps it until it is told (`TaskTurns.holdFold`),
 * so a reopened conversation still tells it (`CrewSessions.hearFold`).
 *
 * The fold is told once its session read the input that told it: a turn's
 * own input by `input_read` naming it or any model request beginning after
 * it was handed over, since that input precedes every request; a line
 * steered into a running turn only by its own `input_read`, since a request
 * can begin before a steer is taken (Pi's retry after a fold, or Claude's
 * client, which takes a steer at its next step). A turn that never read it
 * tells it again, as does a backend that never reports a steer's read, and
 * the turn after a prompt that came back unread (`returnedFold`).
 */
export type FoldToTell = {
  /** The conversation that folded: its session's id, which a renewal changes. */
  conversation: string;
  /** The digest of the input that told it, once handed over. */
  input?: string;
  /**
   * Only its own read witnesses it, never a request: handed over as a steer into a running turn,
   * or by a prompt that came back unread.
   */
  steered?: true;
};

/** What is left to tell after one of the conversation's session events. */
export function heardFold(
  fold: FoldToTell | undefined,
  event: SessionEvent,
  conversation: string | undefined,
): FoldToTell | undefined {
  if (event.type === "context_compacted")
    return conversation === undefined ? fold : { conversation };
  if (fold?.input === undefined) return fold;
  if (event.type === "request_started") return fold.steered ? fold : undefined;
  if (event.type === "input_read" && event.textSha256 === fold.input) return undefined;
  return fold;
}

/**
 * What a turn of `conversation` tells of a fold: `folded` for a fold heard
 * and not yet read, `maybe` on a computer that cannot say it folded, for
 * every turn after the conversation's first (`turnedIn`), and nothing
 * otherwise. A renewed conversation holds no summary of the old one.
 */
export function foldTold(input: {
  fold: FoldToTell | undefined;
  conversation: string | undefined;
  foldsHeard: boolean;
  turnedIn: string | undefined;
}): "folded" | "maybe" | undefined {
  if (input.conversation === undefined) return undefined;
  if (!input.foldsHeard) return input.turnedIn === input.conversation ? "maybe" : undefined;
  return input.fold?.conversation === input.conversation ? "folded" : undefined;
}

/** The fold as told in `served`, a turn's input or a steer, unread until its session says so. */
export function handedFold(fold: FoldToTell, served: string, steered = false): FoldToTell {
  return {
    conversation: fold.conversation,
    input: sha256(served),
    ...(steered ? { steered: true as const } : {}),
  };
}

/**
 * What is left to tell once the prompt that told `told` came back unread: that fold again, though
 * a request of the turn it joined had read as its read. A newer fold, not told yet, stands.
 */
export function returnedFold(fold: FoldToTell | undefined, told: FoldToTell): FoldToTell {
  return fold && fold.input !== told.input ? fold : { ...told, steered: true };
}

/**
 * What a crewmate is told after its conversation folded, or, on a computer
 * that cannot tell the app it folded, that it may have. A task's saved plan
 * rides along whole, since no summary was seen to keep its list (INF-9143)
 * and a by-key read does not carry it.
 */
export function foldRecoveryText(input: {
  told: "folded" | "maybe";
  /** The task's key, which `tasks` reads its record by. */
  taskKey: string;
  /** Where the whole conversation is saved, on the computer it runs on. */
  saved?: string;
  /** The task's saved plan, and the time its age is told at. */
  plan?: { saved: TaskPlan; now: number };
  /** The task's Already allowed list now, served after a fold the host heard (`foldStandingWords`). */
  allowed?: string;
}): string {
  // i18n-exempt: served to a crewmate, never shown to a person
  const reread = `read your task's record with ${appTool("tasks")} (key ${input.taskKey}): your brief, the captain's replies under your cards, and the cards you still have open. Carry on from those, not from the summary alone, and do not redo work the record shows done.${input.saved ? ` Your whole conversation, before the summary too, is saved at ${input.saved}; read only the parts you need.` : ""}`;
  // i18n-exempt: served to a crewmate, never shown to a person
  const plan = input.plan
    ? ` Your ${savedPlanText(input.plan.saved, input.plan.now)}. The summary may not hold it: if an item has moved, send the whole list with ${appTool("note_progress")} before you go on.`
    : "";
  // i18n-exempt: served to a crewmate, never shown to a person
  const allowed = input.allowed
    ? `\n\nWhat the captain already allowed, as it stands now; it replaces any list your summary kept:\n\n${input.allowed}`
    : "";
  // i18n-exempt: served to a crewmate, never shown to a person
  return input.told === "folded"
    ? `Your conversation was folded into a summary since your last input, so it may have lost details of your task. Before you go on, ${reread}${plan}${allowed}`
    : `This computer cannot tell the app when your conversation is folded into a summary. If yours was folded since your last input, then before you go on, ${reread}${plan}`;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

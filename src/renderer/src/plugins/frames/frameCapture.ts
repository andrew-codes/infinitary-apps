import type { FrameMessage, FrameRequest } from "@shared/plugins/bridge";
import type { CaptureAnswer, CaptureAsk } from "@shared/plugins/capture";
import { messageNeeds, requestNeeds, type SendNeeds } from "../../capture/captureGate";

/** The camera and microphone part of a frame's mount (docs/live-prototype-security.md, "Camera and microphone"). */
export type FrameCaptureSpec = {
  /**
   * Answers what the document's own code asks, and hears each document go,
   * whose capture ends with it. A mount without it - a panel, a past card, a
   * copy - is told of no capture, and its asks are refused.
   */
  capture?: { ask: (ask: CaptureAsk) => Promise<CaptureAnswer>; documentGone: () => void };
  /**
   * Holds back what carries something out of the frame until the person's
   * press allows it: absent or answering null, nothing is held. Asked with
   * each message's need, and the address of a link.
   */
  holdSends?: (needs: Exclude<SendNeeds, "none">, href?: string) => Promise<boolean> | null;
};

// i18n-exempt: not shown (an error for the frame's code)
const NO_CAPTURE = "this frame has no camera or microphone";
export const HELD_REQUEST =
  // i18n-exempt: not shown (an error for the card's code)
  "this card has used the camera or microphone, so it sends only on the person's own press in it, once a press";

/**
 * What a mount's capture answers an ask with. The port goes to the document
 * that asked alone: closed here once that document is gone, the capture's
 * tracks go with it.
 */
export async function captureAnswer(
  capture: FrameCaptureSpec["capture"],
  ask: CaptureAsk,
  stillThere: () => boolean,
): Promise<{ answer: CaptureAnswer; transfer: Transferable[] } | { refused: string }> {
  if (!capture) return { refused: NO_CAPTURE };
  try {
    const answer = await capture.ask(ask);
    const port = "port" in answer ? answer.port : undefined;
    if (!stillThere()) port?.close();
    return { answer, transfer: port ? [port] : [] };
  } catch (caught) {
    return { refused: caught instanceof Error ? caught.message : String(caught) };
  }
}

/** Whether a message waits for a press; null when nothing holds it. `asked`: the host itself just asked for it. */
export function heldMessage(
  spec: FrameCaptureSpec,
  message: FrameMessage,
  asked: boolean,
): Promise<boolean> | null {
  // A request is held by its verb, as it is answered (`heldRequest`).
  if (message.type === "request") return null;
  const needs = messageNeeds(message.type);
  if (needs === "none" || asked) return null;
  return spec.holdSends?.(needs, message.type === "link" ? message.href : undefined) ?? null;
}

export function heldRequest(
  spec: FrameCaptureSpec,
  verb: FrameRequest["verb"],
): Promise<boolean> | null {
  const needs = requestNeeds(verb);
  return needs === "none" ? null : (spec.holdSends?.(needs) ?? null);
}

/** Runs at once when nothing holds the message, else once its press is known. */
export function onceAllowed(held: Promise<boolean> | null, run: (allowed: boolean) => void): void {
  if (held) void held.then(run);
  else run(true);
}

import type { CardWidth } from "@shared/cards";
import { FRAME_BRIDGE_VERSION, type HostMessage } from "@shared/plugins/bridge";
import type { Maximized } from "./frameController";

/** A value's size as it crosses a frame's bridge. */
export function byteLength(value: unknown): number {
  const text = JSON.stringify(value) ?? "";
  return new TextEncoder().encode(text).byteLength;
}

/**
 * An action's answer as the frame may receive it: plain JSON data, or
 * nothing - a handler's other return values (a promise's own value, an
 * object of the window's) never cross into the frame.
 */
export function plainAnswer(answer: unknown): unknown {
  if (answer === undefined) return undefined;
  try {
    const text = JSON.stringify(answer);
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function widthMessage(width: CardWidth, maximized: Maximized | undefined): HostMessage {
  return { fm: FRAME_BRIDGE_VERSION, type: "width", width, ...(maximized ? { maximized } : {}) };
}

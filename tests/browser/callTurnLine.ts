import type { DrawnTurn, SharedCall } from "@shared/callShare";
import type { CallTurn } from "@shared/liveVoice";
import { expect } from "vitest";
import { type FakeBridge, fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/** A call's turn as the page holding the call tells the window, and the strip's lines that draw it. */

export const KEY = "call-1.1";

export const turnOf = (over: Partial<CallTurn>): CallTurn => ({
  key: KEY,
  words: [],
  requests: [],
  presses: [],
  hearing: false,
  working: false,
  ...over,
});

export const words = (text: string, over: Partial<CallTurn["words"][number]> = {}) => ({
  id: "i1",
  text,
  settled: true,
  sent: false,
  ...over,
});

/** A turn as the page holding the call draws it, opened after a record kept at `after`. */
export const drawnTurn = (turn: CallTurn, said = "", after = 0): DrawnTurn => ({
  turn,
  after,
  openedAt: Date.now(),
  heard: true,
  said,
});

export const sharedTurns = (...turns: DrawnTurn[]): SharedCall => ({
  callId: "call-1",
  state: "live",
  liveSince: Date.now(),
  muted: false,
  heldOpen: false,
  working: turns.filter((one) => one.turn.working).length,
  turns,
  armed: null,
});

export const shared = (turn: CallTurn, said = ""): SharedCall => sharedTurns(drawnTurn(turn, said));

export const strip = "[data-last-turn] [data-round]:not([data-outgoing])";
export const find = (selector: string) => document.querySelector<HTMLElement>(selector);
export const line = (who: "you" | "firstmate") =>
  find(`${strip} [data-last-turn-bubble="${who}"] [data-last-turn-words]`);
export const text = (who: "you" | "firstmate") => line(who)?.textContent ?? null;

/** Where a line's last or first character stands against the box that shows it. */
export function inSight(node: HTMLElement, end: "first" | "last"): boolean {
  const range = document.createRange();
  range.selectNodeContents(node);
  const run = range.getBoundingClientRect();
  const box = node.getBoundingClientRect();
  return end === "last" ? run.right <= box.right + 1 : run.left >= box.left - 1;
}

/** The window, open and following the call another page holds. */
export async function openFollowing(prepare: (bridge: FakeBridge) => void = () => {}) {
  await openSize();
  return follow(fakeBridge(subscribed(freshHome())), prepare);
}

/** Opens the window over `bridge` at the size it has, and waits until it follows a call. */
export async function follow(
  bridge: FakeBridge,
  prepare: (bridge: FakeBridge) => void = () => {},
): Promise<FakeBridge> {
  bridge.answer("inf:call:shown", { shown: true });
  prepare(bridge);
  await openWindow(bridge);
  // A call pushed before the window has drawn and asked for one is lost, or its first answer clears it.
  await expect.poll(() => find("[data-call-start]")).not.toBeNull();
  await expect.poll(() => bridge.requests("inf:call:shared").length).toBeGreaterThan(0);
  return bridge;
}

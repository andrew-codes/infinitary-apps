import type { SharedCall } from "@shared/callShare";
import type { Card } from "@shared/cards";
import { expect, test } from "vitest";
import { openOverlay, TITLES } from "./overlayMessage";

/**
 * A voice move during a window's call while the card overlay is open
 * (docs/live-voice/one-call-in-every-page.md). INF-15591's review finding
 * overlay-voice-moves-target, on INF-15533's ask "Put aside this current card
 * and show me the next one": the panel names its card to the window's call,
 * so the voice was told that card is in front, and the window passes the
 * move on. The panel runs it on its own stack and answers it itself.
 */

const LIVE: SharedCall = {
  callId: "call-1",
  state: "live",
  liveSince: null,
  muted: false,
  heldOpen: false,
  working: 0,
  turns: [],
  armed: null,
};

test("a voice move the window passes on puts the panel's card aside and the panel answers it", async () => {
  const bridge = await openOverlay(TITLES, null);
  bridge.answer("inf:call:shown", { shown: true });
  bridge.answer("inf:call:moved", { ok: true });
  const cards = (await window.infinitary.cards.list()) as Card[];
  await expect.poll(() => bridge.requests("inf:overlay:ready").length).toBe(1);

  bridge.push("inf:call:shared", LIVE);
  await expect
    .poll(
      () =>
        bridge
          .requests("inf:call:ask")
          .map(([ask]) => ask as { kind: string; cardId?: string | null })
          .find((ask) => ask.kind === "card")?.cardId,
    )
    .toEqual(expect.any(String));
  const named = bridge
    .requests("inf:call:ask")
    .map(([ask]) => ask as { kind: string; cardId?: string | null })
    .find((ask) => ask.kind === "card")?.cardId;
  const next = cards.find((card) => card.id !== named && !card.minimized)?.id;

  bridge.push("inf:call:asked", {
    kind: "move",
    callId: "call-1",
    moveId: "move-1",
    move: "cards.minimize",
  });

  // The panel's own stack moves: its next card comes to the front, and it names that card.
  const front = () =>
    document
      .querySelector('[data-card-layer] [data-stage-entry="shown"]')
      ?.getAttribute("data-stage-entry-id");
  await expect.poll(front, { timeout: 4_000 }).toBe(next);
  await expect.poll(() => bridge.requests("inf:call:moved"), { timeout: 4_000 }).toHaveLength(1);
  expect(bridge.requests("inf:call:moved")).toEqual([
    ["call-1", "move-1", { ran: true, cardId: next }],
  ]);
  expect(
    bridge
      .requests("inf:call:ask")
      .map(([ask]) => ask as { kind: string; cardId?: string | null })
      .filter((ask) => ask.kind === "card")
      .map((ask) => ask.cardId),
  ).toEqual([named, next]);
  // The minus's own request for the panel's card, the corner's put aside, which the home saves.
  expect(bridge.requests("inf:cards:close").map(([id]) => id)).toEqual([named]);
});

import { describe, expect, it } from "vitest";
import { seededRandom } from "../../../tests/helpers/seededRandom";
import { inputThroughFrames } from "./offscreenInput";
import { PageFrames, type SessionSend } from "./taskBrowserFrames";

/**
 * Pointer input on a task page drawn offscreen (docs/task-browser.md,
 * "Frames"), where the browser leaves every event in the page's own
 * document. Intent, INF-17507: under Wayland the built-in browser's pictures
 * and wheel answer, "with clicks into frames from another site still
 * reaching them". Two rules, each run on the real routing:
 *
 * 1. Every input reaches the page in the order it was given, however long
 *    finding its frame takes, and a drag stays with the frame it began in.
 * 2. A click in a frame lands at the same place in the frame, however the
 *    page moved, scaled, turned, flipped or slanted the frame.
 *
 * The browser is a stand-in for its protocol alone: which element a document
 * shows at a point, and that element's box. Its boxes are ones Electron 43
 * answered for a page's frames; tests/e2e/task-browser-offscreen.spec.ts runs
 * the same routing on a real offscreen page.
 */

type Point = { x: number; y: number };
type Box = { content: number[]; border: number[]; width: number; height: number };
type Heard = { session: string | undefined; type: string; x?: number; y?: number };

/** A payment frame with a border on the page, and a bank's frame inside it, as Electron measured them. */
const PAY: Box = {
  border: [40, 140, 552, 140, 552, 452, 40, 452],
  content: [46, 146, 546, 146, 546, 446, 46, 446],
  width: 512,
  height: 312,
};
const BANK: Box = {
  border: [30, 120, 298, 120, 298, 248, 30, 248],
  content: [34, 124, 294, 124, 294, 244, 34, 244],
  width: 268,
  height: 128,
};
/** A frame turned 12 degrees and scaled to 0.9, as Electron measured it. */
const TURNED: Box = {
  border: [
    746.3878784179688, 136.9359588623047, 1098.52099609375, 211.78416442871094, 1053.612060546875,
    423.0640563964844, 701.47900390625, 348.2158203125,
  ],
  content: [
    746.3878784179688, 136.9359588623047, 1098.52099609375, 211.78416442871094, 1053.612060546875,
    423.0640563964844, 701.47900390625, 348.2158203125,
  ],
  width: 400,
  height: 240,
};

/** How far down each document is scrolled, which the browser's hit test counts from its top. */
const SCROLLED: Record<string, number> = { page: 640, pay: 50, bank: 0 };
const PAY_NODE = 5;
const BANK_NODE = 3;
const BODY_NODE = 2;

/**
 * A scrolled page holding a scrolled payment frame and, when given, a bank's
 * frame inside it. `waits` is how many turns of the promise
 * queue each answer takes, in turn. An input is heard and never answered, as
 * a press that opened a dialog is not.
 */
async function browser({
  pay,
  bank,
  waits = [0],
  shows = (box, { x, y }) =>
    x >= (box.content[0] ?? 0) &&
    x < (box.content[2] ?? 0) &&
    y >= (box.content[1] ?? 0) &&
    y < (box.content[5] ?? 0),
}: {
  pay: Box;
  bank?: Box;
  waits?: readonly number[];
  shows?: (box: Box, point: Point) => boolean;
}) {
  const heard: Heard[] = [];
  let asked = 0;
  const answer = (method: string, params: Record<string, unknown>, session?: string): unknown => {
    const holds =
      session === "pay"
        ? bank && { box: bank, node: BANK_NODE, frameId: "bank-frame" }
        : { box: pay, node: PAY_NODE, frameId: "pay-frame" };
    const scroll = SCROLLED[session ?? "page"] ?? 0;
    switch (method) {
      case "Page.getLayoutMetrics":
        return { cssLayoutViewport: { pageX: 0, pageY: scroll } };
      case "DOM.getNodeForLocation": {
        const at = { x: Number(params.x), y: Number(params.y) - scroll };
        return { backendNodeId: holds && shows(holds.box, at) ? holds.node : BODY_NODE };
      }
      case "DOM.describeNode":
        return {
          node: params.backendNodeId === holds?.node ? { frameId: holds?.frameId } : {},
        };
      case "DOM.getFrameOwner":
        return { backendNodeId: holds?.node };
      case "DOM.getBoxModel":
        return { model: holds?.box };
      default:
        return {};
    }
  };
  const send: SessionSend = async <T>(
    method: string,
    params: Record<string, unknown> = {},
    session?: string,
  ): Promise<T> => {
    if (method.startsWith("Input.")) {
      heard.push({
        session,
        type: String(params.type),
        ...(params.x === undefined ? {} : { x: Number(params.x), y: Number(params.y) }),
      });
      return new Promise<T>(() => undefined);
    }
    const turns = waits[asked++ % waits.length] ?? 0;
    for (let turn = 0; turn < turns; turn++) await Promise.resolve();
    return answer(method, params, session) as T;
  };
  const frames = new PageFrames(send, async () => undefined);
  const attach = (sessionId: string, targetId: string, from?: string) =>
    frames.onEvent(
      "Target.attachedToTarget",
      { sessionId, targetInfo: { type: "iframe", targetId } },
      from,
    );
  await attach("pay", "pay-frame");
  if (bank) await attach("bank", "bank-frame", "pay");
  return { heard, frames, input: inputThroughFrames(send, () => frames) };
}

/** Turns of the promise queue until the page heard as many inputs as it was given, or no more come. */
async function until(heard: readonly Heard[], count: number): Promise<void> {
  for (let turn = 0; turn < 400 && heard.length < count; turn++) await Promise.resolve();
}

describe("input on a page drawn offscreen", () => {
  // Where each document shows a point of the window, and where its own corner sits in the window.
  const PLACES = [
    { session: undefined, point: { x: 640, y: 560 }, corner: { x: 0, y: 0 } },
    { session: "pay", point: { x: 316, y: 176 }, corner: { x: 46, y: 146 } },
    { session: "bank", point: { x: 140, y: 310 }, corner: { x: 80, y: 270 } },
  ] as const;
  type Place = (typeof PLACES)[number];
  type Given = { type: string; at?: Place; drag?: boolean };
  const GIVEN: Given[] = [
    { type: "keyDown" },
    ...PLACES.flatMap((at) => [
      { type: "mousePressed", at },
      { type: "mouseMoved", at, drag: true },
      { type: "mouseReleased", at },
      { type: "mouseMoved", at },
      { type: "mouseWheel", at },
    ]),
  ];

  /** What the page should hear, from the rule alone. */
  function rule(list: readonly Given[]): Heard[] {
    let began: Place | undefined;
    return list.map(({ type, at, drag }) => {
      if (!at) return { session: undefined, type };
      if (type === "mousePressed") began = at;
      const dragged = drag || type === "mouseReleased";
      const into = (dragged && began) || at;
      if (type === "mouseReleased" || (type === "mouseMoved" && !drag)) began = undefined;
      return {
        session: into.session,
        type,
        x: at.point.x - into.corner.x,
        y: at.point.y - into.corner.y,
      };
    });
  }

  it("reaches the page in order, a drag staying with its frame, for every list of up to three inputs", async () => {
    const lists: Given[][] = [[]];
    for (let length = 1, from = 0; length <= 3; length++) {
      const shorter = lists.slice(from);
      from = lists.length;
      for (const list of shorter) for (const next of GIVEN) lists.push([...list, next]);
    }
    expect(lists).toHaveLength(1 + 16 + 16 ** 2 + 16 ** 3);
    // Every answer quick, then slow ones ahead of quick ones, which a later input would overtake.
    for (const waits of [[0], [30, 0, 0, 0, 0, 0], [0, 30, 0, 0]]) {
      for (const list of lists) {
        const page = await browser({ pay: PAY, bank: BANK, waits });
        for (const { type, at, drag } of list) {
          void page.input(at ? "Input.dispatchMouseEvent" : "Input.dispatchKeyEvent", {
            type,
            ...at?.point,
            ...(drag ? { buttons: 1 } : {}),
          });
        }
        await until(page.heard, list.length);
        const want = rule(list);
        // Named and compared in full only when wrong: this runs 13,107 times.
        if (JSON.stringify(page.heard) === JSON.stringify(want)) continue;
        const names = list.map(({ type, at }) => `${type} ${at?.session ?? "page"}`).join(", ");
        expect(page.heard, `${names} with waits ${waits.join(" ")}`).toEqual(want);
      }
    }
  }, 30_000);

  it("lets a drag go on the page when the frame it began in went away", async () => {
    const page = await browser({ pay: PAY });
    const at = { x: 316, y: 176 };
    void page.input("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
    await until(page.heard, 1);
    await page.frames.onEvent("Target.detachedFromTarget", { sessionId: "pay" }, undefined);
    void page.input("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
    await until(page.heard, 2);
    expect(page.heard).toEqual([
      { session: "pay", type: "mousePressed", x: 270, y: 30 },
      { session: undefined, type: "mouseReleased", x: 316, y: 176 },
    ]);
  });

  /** Click a point of the window over a frame, and read where in the frame it landed. */
  async function landed(pay: Box, point: Point): Promise<Heard | undefined> {
    const page = await browser({ pay, shows: () => true });
    void page.input("Input.dispatchMouseEvent", { type: "mousePressed", ...point });
    await until(page.heard, 1);
    return page.heard[0];
  }

  it("lands on a button of a turned frame, as Electron measured the frame", async () => {
    // Where 270,30 of a 400 by 240 frame at 700,160 shows, turned 12 degrees and scaled to 0.9 about its middle.
    const at = await landed(TURNED, { x: 978.4641, y: 213.8685 });
    expect(at?.session).toBe("pay");
    expect(at?.x).toBeCloseTo(270, 1);
    expect(at?.y).toBeCloseTo(30, 1);
  });

  it("lands at the same place in a frame however the page placed it", async () => {
    const next = seededRandom(17507);
    const between = (low: number, high: number) => low + next() * (high - low);
    for (let tried = 0; tried < 1000; tried++) {
      const size = { width: Math.round(between(20, 1200)), height: Math.round(between(20, 900)) };
      const [left, top, right, bottom] = [0, 0, 0, 0].map(() => Math.round(between(0, 24))) as [
        number,
        number,
        number,
        number,
      ];
      // Turned by any angle, slanted, scaled from a tenth to three times, half the time flipped.
      const angle = between(0, 2 * Math.PI);
      const slant = between(-0.8, 0.8);
      const across = between(0.1, 3) * (next() < 0.5 ? -1 : 1);
      const down = between(0.1, 3);
      const moved = { x: between(-400, 1200), y: between(-400, 700) };
      const shown = (x: number, y: number): [number, number] => {
        const sx = across * (x + slant * y);
        const sy = down * y;
        return [
          moved.x + sx * Math.cos(angle) - sy * Math.sin(angle),
          moved.y + sx * Math.sin(angle) + sy * Math.cos(angle),
        ];
      };
      const corners = (x0: number, y0: number, x1: number, y1: number) => [
        ...shown(x0, y0),
        ...shown(x1, y0),
        ...shown(x1, y1),
        ...shown(x0, y1),
      ];
      const width = left + size.width + right;
      const height = top + size.height + bottom;
      const box: Box = {
        border: corners(0, 0, width, height),
        content: corners(left, top, left + size.width, top + size.height),
        width,
        height,
      };
      const place = { x: between(0, size.width), y: between(0, size.height) };
      const [x, y] = shown(left + place.x, top + place.y);
      const at = await landed(box, { x, y });
      const name = `case ${tried}: ${JSON.stringify({ size, angle, slant, across, down })}`;
      expect(at?.session, name).toBe("pay");
      expect(at?.x, name).toBeCloseTo(place.x, 2);
      expect(at?.y, name).toBeCloseTo(place.y, 2);
    }
  });
});

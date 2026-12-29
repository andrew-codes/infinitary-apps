import { describe, expect, it } from "vitest";
import { type BodyFrameHeight, cardBodyHeight, nextBodyFrameHeight } from "./PrototypeBody";

describe("cardBodyHeight", () => {
  it("lets long card bodies grow past the former iframe scroll cap", () => {
    expect(cardBodyHeight(2_001)).toBe(2_001);
  });

  it("retains the minimum usable frame height", () => {
    expect(cardBodyHeight(0)).toBe(48);
  });

  it("gives a frame with no floor, the fact strip beside the buttons, its exact height", () => {
    expect(cardBodyHeight(36.4, 0)).toBe(37);
  });
});

/**
 * INF-21472, "A card revised while the captain is reading it keeps their reading place, however
 * slowly its new page is read": once a card has had a page read whole, its frame never gets shorter
 * while a later page is still being read, and a page read whole leaves the frame exactly that
 * page's height. Until the first page is read whole, the frame follows every height.
 *
 * Every order of up to four readings: each of six heights a page measured, read whole or not, at
 * the body's floor (48) and at the fact strip's (0).
 */
describe("a body frame's height while its pages are read", () => {
  const HEIGHTS = [0, 36.4, 48, 110.546875, 420, 2_001];
  const READINGS = HEIGHTS.flatMap((height) => [
    { height, whole: false },
    { height, whole: true },
  ]);
  type Reading = (typeof READINGS)[number];
  const orders = (length: number): Reading[][] =>
    length === 0
      ? [[]]
      : orders(length - 1).flatMap((order) => READINGS.map((next) => [...order, next]));

  /** Read off the whole order at once, never step by step as the frame takes it. */
  function expected(order: Reading[], floor: number): number {
    const tall = ({ height }: Reading) => {
      const pixels = Number.isInteger(height) ? height : Math.trunc(height) + 1;
      return pixels < floor ? floor : pixels;
    };
    const lastWhole = order.findLastIndex((reading) => reading.whole);
    if (lastWhole === -1) return tall(order.at(-1) as Reading);
    return order
      .slice(lastWhole)
      .map(tall)
      .sort((a, b) => b - a)[0] as number;
  }

  it.each([48, 0])("holds in every order of up to four readings, at floor %i", (floor) => {
    const wrong: string[] = [];
    let checked = 0;
    for (const order of [1, 2, 3, 4].flatMap(orders)) {
      const stands = order.reduce<BodyFrameHeight>(
        (now, { height, whole }) => nextBodyFrameHeight(now, height, whole, floor),
        { height: 48, read: false },
      );
      checked++;
      if (stands.height !== expected(order, floor))
        wrong.push(`${JSON.stringify(order)}: ${stands.height}, not ${expected(order, floor)}`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(checked).toBe(12 + 12 ** 2 + 12 ** 3 + 12 ** 4);
  });
});

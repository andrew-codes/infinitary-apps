import { describe, expect, it } from "vitest";
import { FRAME_COMPARE_MAX_HEIGHT } from "./bridge";
import { FRAME_COMPARE_SCALE } from "./frameCompareScript";

type Size = { w: number; h: number };
type Drawn = { before: Size; after: Size; width: number; height: number };

// The bridge's own text, run as the frame runs it.
const compareScale = new Function(`${FRAME_COMPARE_SCALE}\nreturn compareScale;`)() as (
  before: Size,
  after: Size,
  room: number,
  maxHeight: number,
) => Drawn;

// Two of the story layout's own screenshots (tests/helpers/browserHomes/story-layout.ts).
const REPLY_LINE = { w: 559, h: 280 };
const ANSWER_BOX = { w: 867, h: 488 };

/** A fixed-seed generator, so every run tries the same cases. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = 16998;
const CASES = 2000;
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));

/**
 * The rule (INF-16998's approved plan, "Sizes"): for any two picture sizes and
 * any card width, both pictures are drawn at one scale, fit the width and the
 * 480 px height, are never drawn larger than the larger picture's own pixels,
 * and are as large as those limits allow; a pair of one shape is drawn at one
 * size.
 */
function expectRule(before: Size, after: Size, room: number) {
  const drawn = compareScale(before, after, room, FRAME_COMPARE_MAX_HEIGHT);
  const label = JSON.stringify({ before, after, room });
  const widest = Math.max(before.w, after.w);
  expect(drawn.width, label).toBeLessThanOrEqual(room + 1e-6);
  expect(drawn.height, label).toBeLessThanOrEqual(FRAME_COMPARE_MAX_HEIGHT + 1e-6);
  expect(drawn.width, label).toBeLessThanOrEqual(widest + 1e-6);
  expect(near(drawn.width, Math.max(drawn.before.w, drawn.after.w)), label).toBe(true);
  expect(near(drawn.height, Math.max(drawn.before.h, drawn.after.h)), label).toBe(true);
  const sameShape = Math.abs(before.w / before.h - after.w / after.h) / (after.w / after.h) < 0.01;
  if (sameShape) {
    expect(drawn.before, label).toEqual(drawn.after);
    expect(near(drawn.after.w / drawn.after.h, after.w / after.h), label).toBe(true);
  } else {
    const scale = drawn.after.w / after.w;
    for (const [given, shown] of [
      [before, drawn.before],
      [after, drawn.after],
    ] as const) {
      expect(near(shown.w, given.w * scale), label).toBe(true);
      expect(near(shown.h, given.h * scale), label).toBe(true);
    }
  }
  // As large as allowed: one of the three limits is reached.
  expect(
    near(drawn.width, room) ||
      near(drawn.height, FRAME_COMPARE_MAX_HEIGHT) ||
      near(drawn.width, widest),
    label,
  ).toBe(true);
}

describe("a Before and After pair's shared scale", () => {
  it("draws two screenshots of one size at one size, at their own pixels when they fit", () => {
    expect(compareScale(REPLY_LINE, REPLY_LINE, 660, FRAME_COMPARE_MAX_HEIGHT)).toEqual({
      before: REPLY_LINE,
      after: REPLY_LINE,
      width: 559,
      height: 280,
    });
  });

  it("shrinks a shorter Before and a taller After by one scale to fit the card's width", () => {
    // 660 / 867 is the scale; 488 × 660 / 867 = 371.49 stays under 480.
    const drawn = compareScale(REPLY_LINE, ANSWER_BOX, 660, FRAME_COMPARE_MAX_HEIGHT);
    expect(drawn.after.w).toBeCloseTo(660, 6);
    expect(drawn.after.h).toBeCloseTo(371.49, 2);
    expect(drawn.before.w).toBeCloseTo(425.54, 2);
    expect(drawn.before.h).toBeCloseTo(213.15, 2);
    expect(drawn.width).toBeCloseTo(660, 6);
    expect(drawn.height).toBeCloseTo(371.49, 2);
  });

  it(`holds the rule for ${CASES} generated pairs and card widths (seed ${SEED})`, () => {
    const random = seeded(SEED);
    // Screenshot sizes a crewmate keeps: a strip of a view up to a whole
    // Retina window, and card widths from the smallest window to a wide one.
    const side = (low: number, high: number) => Math.round(low + random() * (high - low));
    for (let index = 0; index < CASES; index++) {
      const after = { w: side(120, 3200), h: side(60, 2400) };
      // One case in four keeps After's shape, as a view photographed twice does.
      const before =
        random() < 0.25 ? { w: side(120, 3200), h: 0 } : { w: side(120, 3200), h: side(60, 2400) };
      if (before.h === 0) before.h = Math.max(1, Math.round((before.w * after.h) / after.w));
      expectRule(before, after, side(240, 1100));
    }
  });
});

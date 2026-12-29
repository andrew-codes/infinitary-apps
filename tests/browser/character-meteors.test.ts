import { expect, test } from "vitest";
import { FIDGET_DURATION_MS } from "../../src/renderer/src/character/machine";
import { METEOR_STARS, type MeteorVariant } from "../../src/renderer/src/character/meteors";
import { characters, crewPlaneCounts, firstmateIdle, nearCrew } from "./crew";
import { openCrewWindow } from "./crewOrbit";

/**
 * The meteor fidgets (the captain's ask: "a few variants of a meteor shower
 * fidget animation to the pool of first mate fidget animations"; docs/crew-orbits.md,
 * "The meteors"). A tap on the idle first mate draws a fidget from the pool;
 * the draw is held to one meteor fidget by a fixed random number, so each
 * plays end to end in turn.
 *
 * Promised result: each meteor fidget's sky comes out on the crew's far
 * canvas, and when it ends the sky is gone, the first mate is idle again and
 * the crew are on the orbits they started on.
 * Data: the crew story's one idle crewmate. Completion signal: the near
 * crew canvas's `data-crew-meteors`, the stars painted where the sky places
 * them (`METEOR_STARS`), and the first mate idle again.
 */

const VARIANTS: readonly MeteorVariant[] = ["shower", "storm", "fireball"];

/** Each meteor fidget at real speed, and the wait after it. */
const PLAYS_MS = VARIANTS.reduce((sum, variant) => sum + FIDGET_DURATION_MS[variant] + 10_000, 0);

/**
 * The fixed random number that draws `variant` from the pool, which draws by
 * key order and never repeats the fidget just played.
 */
function drawing(variant: MeteorVariant, last: MeteorVariant | null): number {
  const pool = (Object.keys(FIDGET_DURATION_MS) as MeteorVariant[]).filter((v) => v !== last);
  return (pool.indexOf(variant) + 0.5) / pool.length;
}

/** The share of the sky's stars with ink at their place on the far crew canvas. */
function starsOut(): number {
  const far = document.querySelector<HTMLCanvasElement>('canvas[data-crew-layer="far"]');
  const ctx = far?.getContext("2d");
  if (!far || !ctx) throw new Error("The stage drew no far crew layer");
  const { width, height } = far;
  const ink = ctx.getImageData(0, 0, width, height).data;
  const lit = METEOR_STARS.filter((star) => {
    const x = Math.round(width / 2 + star.x * devicePixelRatio);
    const y = Math.round(height / 2 + star.y * devicePixelRatio);
    return (ink[(y * width + x) * 4 + 3] ?? 0) > 0;
  });
  return lit.length / METEOR_STARS.length;
}

test(
  "a tap on the idle first mate plays each meteor fidget across the crew's sky",
  async () => {
    // The machine keeps the random source it was built with, so the one
    // stand-in reads which fidget the next tap is to draw.
    const random = Math.random;
    let wanted: MeteorVariant = "shower";
    let last: MeteorVariant | null = null;
    Math.random = () => drawing(wanted, last);
    try {
      const crew = await openCrewWindow();
      crew.arrive();
      // The plane names a crewmate only once it orbits, so its send-off has begun by then.
      await expect.poll(() => nearCrew().getAttribute("data-plane-crew")).toMatch(/[^|\s]/);
      await firstmateIdle();
      const orbits = await crewPlaneCounts();
      for (const variant of VARIANTS) {
        wanted = variant;
        // One crewmate covers few of the sky's places, so a sky that never came out reads as none.
        expect(starsOut()).toBeLessThan(0.25);
        const [character] = characters();
        character?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        await expect.poll(() => nearCrew().getAttribute("data-crew-meteors")).toBe(variant);
        await expect.poll(starsOut, { interval: 50 }).toBeGreaterThan(0.75);
        await firstmateIdle(FIDGET_DURATION_MS[variant] + 10_000);
        expect(nearCrew().hasAttribute("data-crew-meteors")).toBe(false);
        expect(starsOut()).toBeLessThan(0.25);
        expect(await crewPlaneCounts()).toEqual(orbits);
        last = variant;
      }
    } finally {
      Math.random = random;
    }
  },
  PLAYS_MS + 30_000,
);

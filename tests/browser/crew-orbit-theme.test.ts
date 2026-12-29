import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import { openCrewWindow, type Paint, paint, ringSize } from "./crewOrbit";
import { freshHome } from "./freshHome";

/**
 * The crew ring wears the window's theme and reads its colors again whenever
 * the theme changes (docs/themes.md: "A color theme recolors the computer's
 * window: ... the crew ring"). Reduced motion holds the ring still, so a new
 * color comes only from the theme's own repaint.
 */

type Rgb = [number, number, number];

/** The accent the page's own tokens give the wires in the theme it wears. */
function wireAccent(): Rgb {
  const hex = getComputedStyle(document.body).getPropertyValue("--wire-accent").trim();
  if (!/^#[\da-f]{6}$/i.test(hex)) throw new Error(`the wire accent is no plain color: ${hex}`);
  return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as Rgb;
}

const meanInk = (ink: Paint): Rgb => [ink.r / ink.count, ink.g / ink.count, ink.b / ink.count];
const apart = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test("an idle crewmate is drawn in the theme's own accent, and again in the next theme's", async () => {
  await commands.emulateReducedMotion("reduce");
  const crew = await openCrewWindow();
  crew.arrive();
  await expect.poll(ringSize).toBe(1);
  await expect.poll(() => paint().count).toBeGreaterThan(40);
  const preferences = freshHome()[
    "inf:shell:preferences"
  ] as InvokeResponse<"inf:shell:preferences">;
  const wear = async (theme: "dark" | "light"): Promise<Rgb> => {
    crew.bridge.push("inf:shell:preferences", {
      ...preferences,
      appearance: { ...preferences.appearance, theme },
    });
    await expect.poll(() => document.body.dataset.theme).toBe(theme);
    return wireAccent();
  };

  const dark = await wear("dark");
  await expect.poll(() => paint().count).toBeGreaterThan(40);
  const light = await wear("light");
  expect(apart(dark, light)).toBeGreaterThan(100);
  /** Whether the ink is nearer the first accent than the second. */
  const nearer = (to: Rgb, than: Rgb) => {
    const ink = meanInk(paint());
    return apart(ink, to) < apart(ink, than);
  };
  await expect.poll(() => nearer(light, dark)).toBe(true);
  await wear("dark");
  await expect.poll(() => nearer(dark, light)).toBe(true);
});

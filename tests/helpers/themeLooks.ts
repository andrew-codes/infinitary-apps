import { BUILT_IN_THEME_IDS, BUILT_IN_THEMES, type ThemeSeed } from "../../src/shared/colorThemes";
import type { ThemeLook } from "../../src/shared/themeLook";
import { pickFrom } from "./seededRandom";

// Seeded themes and looks for the rules every theme keeps: any #rrggbb, an
// edge of the range (black, white, greys, the Light/Dark boundary near 0.6
// lightness), or a built-in theme's own color, so backgrounds cover both
// bases; and any look, each of its values left out, at an edge or between.

const EDGES = [
  "#000000",
  "#ffffff",
  "#808080",
  "#8a8a8a",
  "#7f7f7f",
  "#05070d",
  "#eef1f7",
  "#0e8fd0",
  "#7fdcff",
];
const BUILT_IN_COLORS = BUILT_IN_THEME_IDS.flatMap((id) => Object.values(BUILT_IN_THEMES[id].seed));

function randomColor(next: () => number): string {
  const roll = next();
  if (roll < 0.15) return pickFrom(next, EDGES);
  if (roll < 0.35) return pickFrom(next, BUILT_IN_COLORS);
  return `#${Math.floor(next() * 0x1000000)
    .toString(16)
    .padStart(6, "0")}`;
}

export function randomSeed(next: () => number): ThemeSeed {
  return {
    background: randomColor(next),
    text: randomColor(next),
    accent: randomColor(next),
    hot: randomColor(next),
    danger: randomColor(next),
    captain: randomColor(next),
  };
}

export function randomLook(next: () => number): ThemeLook {
  const within = (least: number, most: number) =>
    pickFrom(next, [least, most, least + Math.floor(next() * (most - least + 1))]);
  const has = () => next() < 0.5;
  return {
    ...(has() ? { corners: within(0, 24) } : {}),
    ...(has() ? { lines: within(0, 100) } : {}),
    ...(has() ? { glow: within(0, 100) } : {}),
    ...(has() ? { quietText: has() ? "text" : randomColor(next) } : {}),
    ...(has()
      ? {
          scrollBar: {
            ...(has() ? { width: within(2, 12) } : {}),
            ...(has() ? { color: randomColor(next) } : {}),
          },
        }
      : {}),
  };
}

// A theme's look (docs/themes.md, "A theme's look"): five optional values
// beside a person's own six colors - corners, lines, glow, quiet text and the
// scroll bar. Each left out keeps what the app draws without it. The
// stylesheets read them as custom properties with today's value as the
// fallback, so a window or frame no look reaches draws as it always has.

import { z } from "zod";

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** A card's corner with no look (`--radius-l`), which every other corner is drawn in proportion to. */
export const CARD_CORNER = 16;
/** The strength of lines with no look. */
export const LINES_TODAY = 40;

export const themeLookSchema = z.strictObject({
  corners: z
    .number()
    .min(0)
    .max(24)
    .optional()
    .describe("px at a card, 0 square to 24; smaller corners follow in proportion; 16 is usual"),
  lines: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe("strength of borders and dividers, 0 none to 100 strongest; 40 is usual"),
  glow: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe("light around the message box and the first mate, 0 none to 100, the usual"),
  quietText: z
    .union([z.literal("text"), hexColor])
    .optional()
    .describe('card paragraphs and other secondary words: #rrggbb, or "text", as bright as text'),
  scrollBar: z
    .strictObject({
      width: z.number().min(2).max(12).optional().describe("px, 3 is usual"),
      color: hexColor.optional().describe("#rrggbb"),
    })
    .optional()
    .describe("the scroll bar's width and color, where the system shows scroll bars"),
});
export type ThemeLook = z.infer<typeof themeLookSchema>;

/** What each value sets, in the order Settings and the first mate's line name them. */
export const LOOK_VALUES = [
  "corners",
  "lines",
  "glow",
  "quietText",
  "scrollBar",
] as const satisfies readonly (keyof ThemeLook)[];

/** The look with only what it sets, its colors in lower case; undefined when it sets nothing. */
export function settledLook(look: ThemeLook | undefined): ThemeLook | undefined {
  if (!look) return undefined;
  const { corners, lines, glow, quietText, scrollBar } = look;
  const bar = {
    ...(scrollBar?.width === undefined ? {} : { width: scrollBar.width }),
    ...(scrollBar?.color === undefined ? {} : { color: scrollBar.color.toLowerCase() }),
  };
  const settled: ThemeLook = {
    ...(corners === undefined ? {} : { corners }),
    ...(lines === undefined ? {} : { lines }),
    ...(glow === undefined ? {} : { glow }),
    ...(quietText === undefined ? {} : { quietText: quietText.toLowerCase() }),
    ...(Object.keys(bar).length > 0 ? { scrollBar: bar } : {}),
  };
  return Object.keys(settled).length > 0 ? settled : undefined;
}

/**
 * The properties only a look sets, each read as `var(--name, <today's value>)`.
 * Every theme rule clears them first, so a frame born in a look is put back
 * by whichever rule reaches it next.
 */
export const LOOK_INPUTS = [
  "--corners",
  "--corners-pill",
  "--edge-light",
  "--halo",
  "--field-line",
  "--focus-line",
  "--bar-width",
  "--bar-color",
  "--bar-color-hover",
] as const;

/** Looks kept apart from their themes, by theme id: an older build reads the themes strictly, and never meets these. */
export const themeLooksSchema = z.record(z.string(), themeLookSchema);
export type ThemeLooks = z.infer<typeof themeLooksSchema>;

type Themed = { readonly id: string; readonly look?: ThemeLook | undefined };

/** Themes as every build reads them, and their looks beside them. */
export function splitLooks<T extends Themed>(
  themes: readonly T[],
): { themes: Omit<T, "look">[]; looks: ThemeLooks } {
  const looks: ThemeLooks = {};
  const plain = themes.map(({ look, ...theme }) => {
    if (look) looks[theme.id] = look;
    return theme;
  });
  return { themes: plain, looks };
}

/** Themes with the looks kept for them; a look whose theme an older build removed reads as nothing. */
export function joinLooks<T extends Themed>(themes: readonly T[], looks: ThemeLooks): T[] {
  return themes.map((theme) =>
    Object.hasOwn(looks, theme.id) ? { ...theme, look: looks[theme.id] } : theme,
  );
}

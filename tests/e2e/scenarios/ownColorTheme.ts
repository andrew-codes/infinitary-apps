import { type OwnThemeAsk, ownThemeId } from "../../../src/shared/ownColorThemes";
import type { Scenario } from "../mockProvider";

/** The person's ask for a theme of their own, as the approved plan's trial words it. */
export const OWN_THEME_PROMPT = "make my window look like an old green terminal";
/** Their ask to change it. */
export const OWN_THEME_BLUE_PROMPT = "make the old terminal's accent sky blue";
/** An ask the app sends back: every color in one orange. */
export const OWN_THEME_ORANGE_PROMPT = "make it all orange like a pumpkin";
/** Their ask to remove it. */
export const OWN_THEME_REMOVE_PROMPT = "remove my old terminal theme";

/** The approved plan's one message for a theme's look. */
export const OWN_THEME_LOOK_PROMPT = "square corners, no glow, whiter card text";
/** A look past every floor the app holds: nothing drawn by a line, and words and a bar too dim to see. */
export const OWN_THEME_FAINT_PROMPT =
  "no lines, no glow, square, with words and a bar I can barely see";

/** The old green terminal the plan's trial first mate wrote from one sentence. */
export const TERMINAL: OwnThemeAsk = {
  name: "Old terminal",
  colors: {
    background: "#020a03",
    text: "#3ddc5a",
    accent: "#8dff9c",
    hot: "#ffd23d",
    danger: "#ff5a4d",
  },
};
/** The same theme with a sky blue accent. */
export const TERMINAL_BLUE: OwnThemeAsk = {
  ...TERMINAL,
  colors: { ...TERMINAL.colors, accent: "#7fd6ff" },
};
/** The look that message asks for, on the colors of the Dark the window wears. */
export const SQUARE: OwnThemeAsk = {
  name: "Square",
  like: "dark",
  colors: {},
  look: { corners: 0, glow: 0, quietText: "text" },
};
/** That look, all five values set, its two colors a step off Dark's own card (colors.css, --bg-1). */
export const FAINT: OwnThemeAsk = {
  name: "Faint",
  like: "dark",
  colors: {},
  look: {
    corners: 0,
    lines: 0,
    glow: 0,
    quietText: "#2a2f3a",
    scrollBar: { width: 6, color: "#1a1d24" },
  },
};
/** The trial's all-orange ask, whose hot and danger sit too close to its accent. */
export const PUMPKIN: OwnThemeAsk = {
  name: "Pumpkin",
  colors: { background: "#140a02", text: "#ffe6cc", accent: "#ff9a3d", hot: "#ffa257" },
};

/**
 * The first mate saves, changes, is refused, and removes the person's own theme, each with one
 * call; a new theme is then worn in a second call, since saving keeps it in the list alone.
 */
export const ownColorTheme: Scenario = () => {
  let wear: { theme: string; evidence: string } | undefined;
  return ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
    if (!isFirstmate || !wantsStream) return undefined;
    if (hasToolResults) {
      const worn = wear;
      wear = undefined;
      return worn
        ? {
            calls: [
              {
                name: "app_change",
                args: { action: "theme", value: { theme: worn.theme }, evidence: worn.evidence },
              },
            ],
          }
        : undefined;
    }
    for (const [words, value] of [
      [OWN_THEME_PROMPT, { save: TERMINAL }],
      [OWN_THEME_LOOK_PROMPT, { save: SQUARE }],
      [OWN_THEME_FAINT_PROMPT, { save: FAINT }],
      [OWN_THEME_BLUE_PROMPT, { save: TERMINAL_BLUE }],
      [OWN_THEME_ORANGE_PROMPT, { save: PUMPKIN }],
      [OWN_THEME_REMOVE_PROMPT, { remove: TERMINAL.name }],
    ] as const)
      if (latestUserTail.includes(words)) {
        if (
          words === OWN_THEME_PROMPT ||
          words === OWN_THEME_LOOK_PROMPT ||
          words === OWN_THEME_FAINT_PROMPT
        )
          wear = { theme: ownThemeId(value.save.name), evidence: words };
        return {
          calls: [{ name: "app_change", args: { action: "own-theme", value, evidence: words } }],
        };
      }
    return undefined;
  };
};

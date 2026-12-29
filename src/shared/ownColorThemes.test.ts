import { describe, expect, it } from "vitest";
import { ACTIONS } from "./actions";
import { shippedTokens, themeOf } from "./colorThemes";
import { checkOwnTheme, type OwnThemeAsk, workedOwnThemes } from "./ownColorThemes";
import { NO_OWN_LIST, type OwnList } from "./ownList";
import type { Appearance } from "./preferences";

// The approved plan for color themes (INF-6888, part 2): a person's own theme is made by
// asking the first mate. Its five sample asks are the fixtures, each as the plan's trial wrote
// it from one sentence: the old green terminal saves; Solarized dark has its text lifted to
// 7:1 and is sent back for danger too close to hot; soft pink and dim grey are sent back for
// hot too close to accent; all orange for hot and danger both too close to accent.

const TERMINAL: OwnThemeAsk = {
  name: "Old terminal",
  colors: {
    background: "#020a03",
    text: "#3ddc5a",
    accent: "#8dff9c",
    hot: "#ffd23d",
    danger: "#ff5a4d",
  },
};
const SOLARIZED: OwnThemeAsk = {
  name: "Solar",
  colors: {
    background: "#002b36",
    text: "#93a1a1",
    accent: "#2aa198",
    hot: "#cb4b16",
    danger: "#dc322f",
    captain: "#6c71c4",
  },
};
const SOFT_PINK: OwnThemeAsk = {
  name: "Soft pink",
  colors: { background: "#fdf3f1", text: "#7a5d63", accent: "#e58fa6", hot: "#f0a35c" },
};
const DIM_GREY: OwnThemeAsk = {
  name: "Dim",
  colors: { background: "#1c1c1c", text: "#5a5a5a", accent: "#6a7a8a", hot: "#8a7a6a" },
};
const ALL_ORANGE: OwnThemeAsk = {
  name: "Pumpkin",
  colors: { background: "#140a02", text: "#ffe6cc", accent: "#ff9a3d", hot: "#ffa257" },
};

const refusal = (ask: OwnThemeAsk) => {
  const checked = checkOwnTheme(ask);
  if (!("refusal" in checked)) throw new Error(`${ask.name} saved`);
  return checked.refusal;
};

describe("checking a person's own theme", () => {
  it("saves the old green terminal, filling captain from Dark and naming what it moved", () => {
    const checked = checkOwnTheme(TERMINAL);
    if ("refusal" in checked) throw new Error(checked.refusal);
    expect(checked.theme).toEqual({
      id: "own-old-terminal",
      name: "Old terminal",
      colors: { ...TERMINAL.colors, captain: shippedTokens("dark")["--captain"] },
    });
    expect(checked.worked.base).toBe("dark");
    expect(checked.worked.moved).toEqual([
      expect.stringMatching(/^quiet text #[0-9a-f]{6} → #[0-9a-f]{6} to reach 4\.5:1$/),
      expect.stringMatching(/^faint text #[0-9a-f]{6} → #[0-9a-f]{6} to reach 3:1$/),
    ]);
  });

  it("sends Solarized dark back for danger too close to hot, its text lifted to 7:1", () => {
    const words = refusal(SOLARIZED);
    expect(words).toMatch(
      /^The theme was not saved, and nothing changed\. danger #[0-9a-f]{6} is too close to hot #[0-9a-f]{6}/,
    );
    expect(words).toMatch(/text #93a1a1 → #[0-9a-f]{6} to reach 7:1/);
    expect(words).not.toMatch(/too close to accent/);
  });

  it("sends soft pink and dim grey back for hot too close to accent", () => {
    for (const ask of [SOFT_PINK, DIM_GREY]) {
      const words = refusal(ask);
      expect(words).toMatch(/hot #[0-9a-f]{6} is too close to accent/);
      expect(words).not.toMatch(/danger #[0-9a-f]{6} is too close/);
    }
  });

  it("sends all orange back for hot and danger both too close to accent", () => {
    const words = refusal(ALL_ORANGE);
    expect(words).toMatch(/hot #ffa257 is too close to accent #ff9a3d/);
    expect(words).toMatch(/danger #[0-9a-f]{6} is too close to accent #ff9a3d/);
  });

  it("takes the colors left out from a built-in theme named in like", () => {
    const checked = checkOwnTheme({
      name: "Mocha teal",
      like: "catppuccin-mocha",
      colors: { accent: "#94e2d5" },
    });
    if ("refusal" in checked) throw new Error(checked.refusal);
    expect(checked.theme.colors).toEqual({
      background: "#1e1e2e",
      text: "#cdd6f4",
      accent: "#94e2d5",
      hot: "#fab387",
      danger: "#f38ba8",
      captain: "#89b4fa",
    });
  });

  it("refuses an ask with no background and accent, or a like no built-in theme has", () => {
    expect(refusal({ name: "Blank", colors: { text: "#ffffff" } })).toMatch(
      /Give background and accent, or like a built-in theme\./,
    );
    expect(refusal({ name: "Sol", like: "solarized", colors: {} })).toMatch(
      /No built-in theme solarized\. Built-in: dark, light, rose-pine,/,
    );
  });
});

// The approved plan for a theme's look: "square corners, no glow, whiter card text" is one save
// beside the colors of the theme worn, here the app's own Dark.
const SQUARE: OwnThemeAsk = {
  name: "Square",
  like: "dark",
  colors: {},
  look: { corners: 0, glow: 0, quietText: "text" },
};

describe("a look beside a theme's colors", () => {
  it("starts from Dark's own colors and sets only the values asked", () => {
    const checked = checkOwnTheme(SQUARE);
    if ("refusal" in checked) throw new Error(checked.refusal);
    const dark = shippedTokens("dark");
    expect(checked.theme.colors).toEqual({
      background: dark["--bg-0"],
      text: dark["--fg-1"],
      accent: dark["--accent"],
      hot: dark["--hot"],
      danger: dark["--danger"],
      captain: dark["--captain"],
    });
    expect(checked.theme.look).toEqual({ corners: 0, glow: 0, quietText: "text" });
    expect(checked.worked.look).toMatchObject({
      "--corners": "0",
      "--corners-pill": "0px",
      "--halo": "0",
      "--fg-2": checked.worked.tokens["--fg-1"],
      "--accent-glow": expect.stringMatching(/, 0\)$/),
    });
    expect(checked.worked.look).not.toHaveProperty("--bar-width");
    expect(checked.worked.look).not.toHaveProperty("--line-1");
  });

  it("names a dim quiet text and bar it moved, and the outline it drew once lines went", () => {
    const checked = checkOwnTheme({
      ...SQUARE,
      look: { lines: 0, quietText: "#30343f", scrollBar: { width: 8, color: "#20242f" } },
    });
    if ("refusal" in checked) throw new Error(checked.refusal);
    expect(checked.worked.moved).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^quiet text #30343f → #[0-9a-f]{6} to reach 4\.5:1$/),
        expect.stringMatching(/^scroll bar #20242f → #[0-9a-f]{6} to reach 3:1$/),
        expect.stringMatching(
          /^field outlines and the focus ring drawn in #[0-9a-f]{6} to reach 3:1$/,
        ),
      ]),
    );
    expect(checked.worked.look["--bar-width"]).toBe("8px");
  });

  it("saves no look for one that sets nothing, and hands the phone the look apart from the colors", () => {
    const plain = checkOwnTheme({ ...TERMINAL, look: { scrollBar: {} } });
    const square = checkOwnTheme(SQUARE);
    if ("refusal" in plain || "refusal" in square) throw new Error("refused");
    expect(plain.theme).not.toHaveProperty("look");
    const [phonePlain, phoneSquare] = workedOwnThemes([plain.theme, square.theme]);
    expect(phonePlain).not.toHaveProperty("look");
    expect(phoneSquare?.look?.["--corners"]).toBe("0");
    expect(phoneSquare?.tokens).not.toHaveProperty("--corners");
    expect(phoneSquare?.tokens["--fg-2"]).not.toBe(phoneSquare?.tokens["--fg-1"]);
  });
});

const own = ACTIONS["own-theme"];
const theme = ACTIONS.theme;
const save = (value: Record<string, unknown>, list: OwnList) =>
  ({ ...list, ...(own.toRequest(value, list, (path) => path)[0] as Partial<OwnList>) }) as OwnList;
const wear = (value: Record<string, unknown>, look: Appearance) =>
  theme.toRequest(value, look, (path) => path)[0] as Appearance;
const start: Appearance = { theme: "light", washStrength: 20, colorTheme: "one-light" };

// INF-9312's approved plan, part 2: own themes are one list every computer's
// window shows; saving one wears nothing until the theme line picks it at a window.
describe("the first mate's own color themes", () => {
  it("saves a described theme to the list without wearing it, naming what the app moved", () => {
    const list = save({ save: TERMINAL }, NO_OWN_LIST);
    expect(list.themes.map((saved) => saved.name)).toEqual(["Old terminal"]);
    const value = own.readValue(list) as { saved: { moved?: unknown[] }[] };
    expect(value.saved).toMatchObject([{ id: "own-old-terminal", name: "Old terminal" }]);
    expect(value.saved[0]?.moved).toHaveLength(2);
    expect(own.done(value)).toBe("your own color themes: Old terminal");
  });

  it("changes the same theme when saved under its name", () => {
    const first = save({ save: TERMINAL }, NO_OWN_LIST);
    const amber = save(
      {
        save: {
          ...TERMINAL,
          name: "old terminal",
          colors: { ...TERMINAL.colors, accent: "#7fd6ff" },
        },
      },
      first,
    );
    expect(amber.themes).toHaveLength(1);
    expect(amber.themes[0]?.colors.accent).toBe("#7fd6ff");
    expect(themeOf("own-old-terminal", amber.themes)?.tokens["--accent"]).toBe("#7fd6ff");
  });

  it("refuses a faulty theme in words and leaves the list as it was", () => {
    expect(() => save({ save: ALL_ORANGE }, NO_OWN_LIST)).toThrow(
      /^The theme was not saved, and nothing changed\. hot #ffa257 is too close to accent/,
    );
  });

  it("removes a theme by its name, and a window wearing it draws its base", () => {
    const saved = save({ save: TERMINAL }, NO_OWN_LIST);
    const removed = save({ remove: "OLD TERMINAL" }, saved);
    expect(removed).toEqual(NO_OWN_LIST);
    expect(() => save({ remove: "Old terminal" }, removed)).toThrow(
      "No own theme Old terminal. Saved: none.",
    );
    // A window still naming the removed theme draws its base: none is found by that id.
    expect(themeOf("own-old-terminal", removed.themes)).toBeNull();
  });

  it("lets the theme line wear an own theme by its id and refuses one not saved", () => {
    const { themes } = save({ save: TERMINAL }, NO_OWN_LIST);
    const look = { ...start, ownColorThemes: themes };
    expect(wear({ theme: "own-old-terminal" }, look)).toMatchObject({
      theme: "dark",
      colorTheme: "own-old-terminal",
    });
    expect(() => wear({ theme: "own-nothing" }, look)).toThrow(
      /^No theme own-nothing\. Themes: dark, light, rose-pine, .*, tokyo-night, own-old-terminal\.$/,
    );
    // Activity names an own theme as the person said it, never by its id.
    const worn = wear({ theme: "own-old-terminal" }, look);
    expect(theme.done(theme.readValue(worn))).toBe("switched to the Old terminal theme");
  });
});

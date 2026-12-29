import { describe, expect, it } from "vitest";
import { ownStyleId, type SavedOwnStyle } from "./ambientOwn";
import type { SavedOwnTheme } from "./ownColorThemes";
import {
  joinOwnList,
  NO_OWN_LIST,
  type OwnList,
  removeFromOwnList,
  renamedPick,
  withoutGonePicks,
} from "./ownList";
import { DEFAULT_AMBIENT_STYLE } from "./preferences";

// INF-9312's approved plan, part 2: on a computer's first connect after the
// update, its own styles and themes join the one list its first mate keeps;
// one whose name is taken by different content joins under a new name, and
// nothing is dropped. Remove takes one off every computer, which then plays
// the default style or wears its theme's base.

/** Two real own themes, as Settings' Yours shows them. */
const MOSS = {
  background: "#0d1a10",
  text: "#d8f0dc",
  accent: "#7fe08f",
  hot: "#ffd23d",
  danger: "#ff5a4d",
  captain: "#c79bff",
};
const DUSK = {
  background: "#1a1020",
  text: "#f0e0f8",
  accent: "#ff9ad5",
  hot: "#ffd23d",
  danger: "#ff5a4d",
  captain: "#7fd6ff",
};

// Names whose ids collide: one name in two cases, a name holding the number a
// rename would give, two names of the longest length whose ids keep only
// their first 30 characters, and one of the longest length in letters an id
// keeps none of, so each shorter form of it has an id of its own.
const NAMES = [
  "Rain",
  "rain",
  "Rain 2",
  "Late night rain over the harbor, so slow",
  "Late night rain over the harbor, so fast",
  "夜の港に静かに降る雨と遠くの汽笛の音を聴きながら眠りにつくための音楽です、おやす",
];
const THEMES: SavedOwnTheme[] = NAMES.flatMap((name) =>
  [MOSS, DUSK].map((colors) => ({ id: ownStyleId(name), name, colors })),
);

/** Every saved list of up to `size` themes: in any order, each id once, as a saved list holds them. */
function lists(size: number): SavedOwnTheme[][] {
  const out: SavedOwnTheme[][] = [[]];
  const grow = (list: SavedOwnTheme[]) => {
    if (list.length === size) return;
    for (const theme of THEMES) {
      if (list.some((held) => held.id === theme.id)) continue;
      const next = [...list, theme];
      out.push(next);
      grow(next);
    }
  };
  grow([]);
  return out;
}

const same = (a: SavedOwnTheme, b: SavedOwnTheme) =>
  a.name === b.name && JSON.stringify(a.colors) === JSON.stringify(b.colors);

const names = (themes: SavedOwnTheme[]) =>
  JSON.stringify(themes.map((theme) => [theme.name, theme.colors.accent]));

/** What the join broke of the plan's rule, worked out from its input alone; null when nothing. */
function joinFault(
  kept: SavedOwnTheme[],
  joining: SavedOwnTheme[],
  joined: SavedOwnTheme[],
  renamed: Record<string, string>,
): string | null {
  if (JSON.stringify(joined.slice(0, kept.length)) !== JSON.stringify(kept))
    return "a kept theme changed or moved";
  if (new Set(joined.map((theme) => theme.id)).size !== joined.length)
    return "two themes share an id";
  const targets = new Set<string>();
  for (const theme of joining) {
    const to = renamed[theme.id];
    const found = joined.find((held) => held.id === (to ?? theme.id));
    if (!found) return `${theme.name} was dropped`;
    targets.add(found.id);
    if (JSON.stringify(found.colors) !== JSON.stringify(theme.colors))
      return `${theme.name} is found with other colors`;
    if (to === undefined && found.name !== theme.name)
      return `${theme.name} is found under another name`;
    // A new name saves, and asking for it by name again finds this theme.
    if (to !== undefined && (found.name.length > 40 || ownStyleId(found.name) !== found.id))
      return `${theme.name} took a name that does not save as its id`;
    // Its name is shortened only where the id would cut the number off.
    const number = to === undefined ? null : / (\d+)$/.exec(found.name)?.[1];
    const whole = number ? `${theme.name} ${number}` : null;
    if (
      whole &&
      found.name !== whole &&
      whole.length <= 40 &&
      ownStyleId(whole).endsWith(`-${number}`)
    )
      return `${theme.name} took ${found.name} though ${whole} fits`;
  }
  if (joined.slice(kept.length).some((added) => !targets.has(added.id)))
    return "a theme joined that nothing asked for";
  for (const [from, to] of Object.entries(renamed)) {
    const theme = joining.find((each) => each.id === from);
    const holder = kept.find((each) => each.id === from);
    if (!theme || to === from) return `a rename of ${from} names nothing`;
    if (holder && same(holder, theme)) return `${theme.name} was renamed though kept the same`;
  }
  return null;
}

describe("joining a computer's own list to the one list", () => {
  // Bounded check: every saved list of up to three themes kept, against every
  // one of up to two joining, drawn from the twelve above, on the real join.
  it("keeps what was kept, every joining theme once under a free id, and nothing else", () => {
    const kepts = lists(3);
    const joinings = lists(2);
    const faults: string[] = [];
    let cases = 0;
    for (const kept of kepts)
      for (const joining of joinings) {
        cases += 1;
        const { list, renamed } = joinOwnList(
          { ...NO_OWN_LIST, themes: kept },
          { ...NO_OWN_LIST, themes: joining },
        );
        const fault = joinFault(kept, joining, list.themes, renamed.themes);
        if (fault)
          faults.push(
            `${fault}: kept ${names(kept)}, joining ${names(joining)}, got ${names(list.themes)}`,
          );
      }
    expect(cases).toBe(kepts.length * joinings.length);
    expect(faults.slice(0, 5)).toEqual([]);
  });

  // Bounded check over the same lists: a join home answered that the joining
  // computer never heard is asked again with the same list, and must keep
  // what it kept and name each joining theme where the first join put it.
  it("joined again with the same list, keeps the same list and points each theme the same way", () => {
    const faults: string[] = [];
    for (const kept of lists(3))
      for (const joining of lists(2)) {
        const once = joinOwnList(
          { ...NO_OWN_LIST, themes: kept },
          { ...NO_OWN_LIST, themes: joining },
        );
        const twice = joinOwnList(once.list, { ...NO_OWN_LIST, themes: joining });
        const where = (renamed: Record<string, string>) =>
          joining.map((theme) => renamed[theme.id] ?? theme.id);
        if (
          JSON.stringify(twice.list.themes) !== JSON.stringify(once.list.themes) ||
          JSON.stringify(where(twice.renamed.themes)) !== JSON.stringify(where(once.renamed.themes))
        )
          faults.push(
            `kept ${names(kept)}, joining ${names(joining)}: once ${names(once.list.themes)}, twice ${names(twice.list.themes)}`,
          );
      }
    expect(faults.slice(0, 5)).toEqual([]);
  });

  it("joins both halves, leaving the other half's renames apart", () => {
    const lofi: SavedOwnStyle = {
      id: "own-rain",
      name: "Rain",
      words: "Lo-fi beats with soft rain",
      like: "deep-drift",
      bpm: 72,
    };
    const kept: OwnList = { styles: [lofi], themes: [] };
    const joined = joinOwnList(kept, {
      styles: [{ ...lofi, bpm: 80 }],
      themes: [{ id: "own-rain", name: "Rain", colors: DUSK }],
    });
    expect(joined.list.styles).toEqual([
      lofi,
      { ...lofi, bpm: 80, id: "own-rain-2", name: "Rain 2" },
    ]);
    expect(joined.list.themes).toEqual([{ id: "own-rain", name: "Rain", colors: DUSK }]);
    expect(joined.renamed).toEqual({ styles: { "own-rain": "own-rain-2" }, themes: {} });
    expect(renamedPick("own-rain", joined.renamed.styles)).toBe("own-rain-2");
    expect(renamedPick("cold-sleep", joined.renamed.styles)).toBe("cold-sleep");
    expect(renamedPick(undefined, joined.renamed.styles)).toBeUndefined();
  });
});

// The approved plan for a theme's look: a computer on a build from before looks heard the shared
// list without them, so joining with that copy must not split a theme in two.
describe("joining own themes that carry a look", () => {
  const square: SavedOwnTheme = {
    id: "own-moss",
    name: "Moss",
    colors: MOSS,
    look: { corners: 0 },
  };
  const { look: _look, ...plain } = square;

  it("takes a joining theme without its look as the kept one, look and all", () => {
    expect(
      joinOwnList({ ...NO_OWN_LIST, themes: [square] }, { ...NO_OWN_LIST, themes: [plain] }),
    ).toEqual({
      list: { styles: [], themes: [square] },
      renamed: { styles: {}, themes: {} },
    });
  });

  it("keeps both when the joining one has a look of its own", () => {
    const round = { ...square, look: { corners: 24 } };
    const joined = joinOwnList(
      { ...NO_OWN_LIST, themes: [square] },
      { ...NO_OWN_LIST, themes: [round] },
    );
    expect(joined.list.themes).toEqual([square, { ...round, id: "own-moss-2", name: "Moss 2" }]);
  });
});

describe("removing one own style or theme", () => {
  // Bounded check: every saved list of up to three themes, removing each id
  // any theme above has. A saved list holds each id once, so the one named
  // goes from where it stood and every other keeps its place.
  it("takes off only the one named, and leaves the other half as it was", () => {
    const style: SavedOwnStyle = { id: "own-rain", name: "Rain", words: "", like: "deep-drift" };
    for (const themes of lists(3))
      for (const id of new Set(THEMES.map((t) => t.id))) {
        const list: OwnList = { styles: [style], themes };
        const left = removeFromOwnList(list, { kind: "theme", id });
        const at = themes.findIndex((t) => t.id === id);
        const expected = at < 0 ? themes : [...themes.slice(0, at), ...themes.slice(at + 1)];
        expect(left.styles).toEqual([style]);
        expect(left.themes).toEqual(expected);
      }
  });

  it("has a computer playing or wearing the removed one play the default and wear its base", () => {
    const list: OwnList = {
      styles: [{ id: "own-rain", name: "Rain", words: "", like: "deep-drift" }],
      themes: [{ id: "own-moss", name: "Moss", colors: MOSS }],
    };
    const look = {
      theme: "dark" as const,
      ambientStyle: "own-rain",
      colorTheme: "own-moss",
    };
    expect(withoutGonePicks(look, list)).toEqual(look);
    expect(withoutGonePicks(look, NO_OWN_LIST)).toEqual({
      theme: "dark",
      ambientStyle: DEFAULT_AMBIENT_STYLE,
    });
    // A shipped pick stays, a newer build's style among them.
    const shipped = {
      theme: "light" as const,
      ambientStyle: "a-newer-style",
      colorTheme: "tokyo-night",
    };
    expect(withoutGonePicks(shipped, NO_OWN_LIST)).toEqual(shipped);
  });
});

import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  appearanceSchema,
  type CrewLabels,
  crewLabelsOf,
  DEFAULT_APPEARANCE,
  DEFAULT_LAYOUT,
  layoutSchema,
} from "@shared/preferences";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import {
  exploreLabels,
  LABELS_STARTS,
  type LabelsOp,
  labelsAtStart,
  opWords,
} from "../../../tests/helpers/crewLabelsMove";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { JoinedHome } from "./joinedHome";

// A full or read-only disk, standing in where a test sets it.
const disk = vi.hoisted(() => ({
  fails: null as ((path: string) => boolean) | null,
  unreadable: null as ((path: string) => boolean) | null,
}));
vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  const readFileSync = ((...args: Parameters<typeof real.readFileSync>) => {
    if (typeof args[0] === "string" && disk.unreadable?.(args[0]))
      throw Object.assign(new Error("input/output error"), { code: "EIO" });
    return real.readFileSync(...args);
  }) as typeof real.readFileSync;
  return { ...real, default: { ...real, readFileSync }, readFileSync };
});
vi.mock("./identity", async (original) => {
  const real = await original<typeof import("./identity")>();
  return {
    ...real,
    writePrivate: (...args: Parameters<typeof real.writePrivate>) => {
      if (disk.fails?.(args[0]))
        throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
      real.writePrivate(...args);
    },
  };
});

// The color themes plan (INF-6888, part 1): a window that controls another
// computer keeps its own look, color theme included, and an older version
// reading the same settings shows plain Dark or Light and loses nothing.
// An older version reads appearance.json with a strict look that has no
// color theme, so the theme lives in a file of its own beside it.
const olderLook = appearanceSchema.omit({ colorTheme: true });

// Part 2 of the same plan: the person's own themes live in a file of their own too, and a
// look sent without them keeps the saved ones.
it("keeps a window's own color themes beside its look", () => {
  const dir = scratchDir("joined-own-themes-");
  const joined = new JoinedHome(dir);
  const terminal = {
    id: "own-old-terminal",
    name: "Old terminal",
    colors: {
      background: "#020a03",
      text: "#3ddc5a",
      accent: "#8dff9c",
      hot: "#ffd23d",
      danger: "#ff5a4d",
      captain: "#b99aff",
    },
  };
  joined.setLook({
    appearance: {
      ...DEFAULT_APPEARANCE,
      theme: "dark",
      colorTheme: "own-old-terminal",
      ownColorThemes: [terminal],
    },
    layout: DEFAULT_LAYOUT,
  });
  expect(joined.look()?.appearance).toMatchObject({
    colorTheme: "own-old-terminal",
    ownColorThemes: [terminal],
  });
  const saved = JSON.parse(readFileSync(join(dir, "appearance.json"), "utf8"));
  expect(olderLook.omit({ ownColorThemes: true }).safeParse(saved.appearance).success).toBe(true);
  expect(saved.appearance).not.toHaveProperty("ownColorThemes");

  joined.setLook({ appearance: { ...DEFAULT_APPEARANCE, theme: "dark" }, layout: DEFAULT_LAYOUT });
  expect(joined.look()?.appearance.ownColorThemes).toEqual([terminal]);
  joined.setLook({
    appearance: { ...DEFAULT_APPEARANCE, theme: "dark", ownColorThemes: [] },
    layout: DEFAULT_LAYOUT,
  });
  expect(joined.look()?.appearance).not.toHaveProperty("ownColorThemes");
});

// The approved plan for a theme's look: an older version reads both files of own themes strictly,
// so each look lives in a file beside them and comes back joined to its theme.
it("keeps own themes' looks in files of their own, out of what an older version reads", () => {
  const dir = scratchDir("joined-theme-looks-");
  const joined = new JoinedHome(dir);
  const plain = {
    id: "own-square",
    name: "Square",
    colors: {
      background: "#05070d",
      text: "#e9eef8",
      accent: "#7fdcff",
      hot: "#ffa257",
      danger: "#ff6b6b",
      captain: "#b99aff",
    },
  };
  const square = { ...plain, look: { corners: 0, scrollBar: { width: 6 } } };
  joined.setLook({
    appearance: { ...DEFAULT_APPEARANCE, theme: "dark", ownColorThemes: [square] },
    layout: DEFAULT_LAYOUT,
  });
  joined.keepOwnListCopy({ styles: [], themes: [square] });
  const file = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));
  expect(file("own-color-themes.json")).toEqual({ version: 1, themes: [plain] });
  expect(file("own-list.json")).toEqual({ version: 1, list: { styles: [], themes: [plain] } });
  const again = new JoinedHome(dir);
  expect(again.look()?.appearance.ownColorThemes).toEqual([square]);
  expect(again.ownListCopy()?.themes).toEqual([square]);
  joined.keepOwnListCopy({ styles: [], themes: [plain] });
  expect(new JoinedHome(dir).ownListCopy()?.themes).toEqual([plain]);
});

it("keeps a window's color theme beside its look, where an older version still reads the look", () => {
  const dir = scratchDir("joined-color-theme-");
  const joined = new JoinedHome(dir);
  joined.setLook({
    appearance: { ...DEFAULT_APPEARANCE, theme: "dark", colorTheme: "dracula", size: 125 },
    layout: DEFAULT_LAYOUT,
  });

  expect(joined.look()?.appearance).toMatchObject({ theme: "dark", colorTheme: "dracula" });
  const saved = JSON.parse(readFileSync(join(dir, "appearance.json"), "utf8"));
  expect(olderLook.safeParse(saved.appearance).success).toBe(true);
  expect(saved.appearance).toMatchObject({ theme: "dark", size: 125 });

  // An older version switches the window to Light: the base wins, and the theme does not show.
  writeFileSync(
    join(dir, "appearance.json"),
    JSON.stringify({ ...saved, appearance: { ...saved.appearance, theme: "light" } }),
  );
  expect(joined.look()?.appearance).toMatchObject({ theme: "light", size: 125 });
  expect(joined.look()?.appearance).not.toHaveProperty("colorTheme");

  // Picking Dark or Light here is a look with no color theme.
  joined.setLook({ appearance: { ...DEFAULT_APPEARANCE, theme: "dark" }, layout: DEFAULT_LAYOUT });
  expect(joined.look()?.appearance).not.toHaveProperty("colorTheme");
});

// INF-14053's plan: a computer controlling from elsewhere keeps its own crew
// grouping. An older version reads appearance.json strictly with no none, so
// No grouping lives in a file beside it while the look keeps By computer.
const olderGroupingLook = appearanceSchema.extend({
  crewGrouping: z.enum(["computer", "project"]).optional(),
});

it("keeps a window's No grouping beside its look, where an older version still reads the look", () => {
  const dir = scratchDir("joined-crew-grouping-");
  const joined = new JoinedHome(dir);
  joined.setLook({
    appearance: { ...DEFAULT_APPEARANCE, crewGrouping: "none" },
    layout: DEFAULT_LAYOUT,
  });
  expect(joined.look()?.appearance.crewGrouping).toBe("none");
  const saved = JSON.parse(readFileSync(join(dir, "appearance.json"), "utf8"));
  expect(olderGroupingLook.safeParse(saved.appearance).success).toBe(true);
  expect(saved.appearance).not.toHaveProperty("crewGrouping");

  // An older version picks By project since: its pick wins.
  writeFileSync(
    join(dir, "appearance.json"),
    JSON.stringify({ ...saved, appearance: { ...saved.appearance, crewGrouping: "project" } }),
  );
  expect(joined.look()?.appearance.crewGrouping).toBe("project");

  // Picking By computer here leaves nothing beside the look.
  joined.setLook({
    appearance: { ...DEFAULT_APPEARANCE, crewGrouping: "computer" },
    layout: DEFAULT_LAYOUT,
  });
  expect(joined.look()?.appearance).not.toHaveProperty("crewGrouping");
  expect(existsSync(join(dir, "crew-grouping.json"))).toBe(false);
});

// INF-12223: a window that controls another computer keeps each panel's
// projects in a file of its own beside its look, so an older version's strict
// read of appearance.json still parses, and a layout sent without them, as an
// older version sends, keeps the saved ones.
it("keeps a window's panel projects beside its look, through a layout that carries none", () => {
  const dir = scratchDir("joined-panel-projects-");
  const joined = new JoinedHome(dir);
  const panelProjects = { now: ["proj-api"], activity: ["proj-api", "proj-site"] };
  joined.setLook({
    appearance: DEFAULT_APPEARANCE,
    layout: { ...DEFAULT_LAYOUT, panelProjects },
  });
  const saved = JSON.parse(readFileSync(join(dir, "appearance.json"), "utf8"));
  expect(saved.layout).not.toHaveProperty("panelProjects");
  expect(layoutSchema.omit({ panelProjects: true }).safeParse(saved.layout).success).toBe(true);
  expect(joined.look()?.layout.panelProjects).toEqual(panelProjects);

  joined.setLook({
    appearance: DEFAULT_APPEARANCE,
    layout: { ...DEFAULT_LAYOUT, hiddenPanels: { now: true } },
  });
  expect(joined.look()?.layout).toMatchObject({ hiddenPanels: { now: true }, panelProjects });

  joined.setLook({
    appearance: DEFAULT_APPEARANCE,
    layout: { ...DEFAULT_LAYOUT, panelProjects: {} },
  });
  expect(existsSync(join(dir, "panel-projects.json"))).toBe(false);
  expect(joined.look()?.layout).not.toHaveProperty("panelProjects");
});

// #430's approved plan: a controlling computer's own look keeps a size below
// 100 beside appearance.json, which keeps 100 for an older version's strict
// read. Bounded check over every size, saved after every size or none.
it("keeps a window's size below 100 beside its look, and reads back every size it saved", () => {
  const OLDER_VERSION_SIZES = [100, 110, 125, 150];
  const CHOSEN = [80, 90, 100, 110, 125, 150] as const;
  for (const before of [undefined, ...CHOSEN]) {
    for (const size of CHOSEN) {
      const dir = scratchDir("joined-smaller-size-");
      const joined = new JoinedHome(dir);
      const where = `${before ?? "none"} then ${size}`;
      if (before !== undefined)
        joined.setLook({
          appearance: { ...DEFAULT_APPEARANCE, size: before },
          layout: DEFAULT_LAYOUT,
        });
      joined.setLook({ appearance: { ...DEFAULT_APPEARANCE, size }, layout: DEFAULT_LAYOUT });
      expect(new JoinedHome(dir).look()?.appearance.size, where).toBe(size);
      const saved = JSON.parse(readFileSync(join(dir, "appearance.json"), "utf8"));
      expect(OLDER_VERSION_SIZES, where).toContain(saved.appearance.size);
      expect(existsSync(join(dir, "smaller-size.json")), where).toBe(size < 100);
    }
  }
  // An older version chose 110 since: its choice wins over the kept 80.
  const dir = scratchDir("joined-smaller-size-");
  const joined = new JoinedHome(dir);
  joined.setLook({ appearance: { ...DEFAULT_APPEARANCE, size: 80 }, layout: DEFAULT_LAYOUT });
  const saved = JSON.parse(readFileSync(join(dir, "appearance.json"), "utf8"));
  writeFileSync(
    join(dir, "appearance.json"),
    JSON.stringify({ ...saved, appearance: { ...saved.appearance, size: 110 } }),
  );
  expect(joined.look()?.appearance.size).toBe(110);
});

// Intent: a bug report that the window was unreadable over a bright desktop;
// every saved 0% wash moves to the 40% default once, a window controlling
// another computer's included, and a 0% chosen afterwards stays.
it.each([
  { washStrength: 0, answered: 40 },
  { washStrength: 20, answered: 20 },
  { washStrength: 35, answered: 35 },
])(
  "moves a look an older version saved at 0 to the 40 default once (saved $washStrength answers $answered)",
  ({ washStrength, answered }) => {
    const dir = scratchDir("joined-wash-move-");
    const older = {
      version: 1,
      appearance: { theme: "dark", size: 100, washStrength, showCrewModelNames: true },
      layout: DEFAULT_LAYOUT,
    };
    writeFileSync(join(dir, "appearance.json"), JSON.stringify(older));

    expect(new JoinedHome(dir).look()?.appearance.washStrength).toBe(answered);
    const saved = JSON.parse(readFileSync(join(dir, "appearance.json"), "utf8"));
    expect(saved.appearance.washStrength).toBe(answered);
    expect(olderLook.safeParse(saved.appearance).success).toBe(true);

    const joined = new JoinedHome(dir);
    joined.setLook({
      appearance: { ...DEFAULT_APPEARANCE, washStrength: 0 },
      layout: DEFAULT_LAYOUT,
    });
    expect(new JoinedHome(dir).look()?.appearance.washStrength).toBe(0);
  },
);

// A look that read as none would let the next connection seed the other
// computer's keyboard, layout and look over this window's own.
it("keeps reading an older 0% look when the move cannot be saved, and moves it on a later read", () => {
  const dir = scratchDir("joined-wash-full-");
  const older = {
    version: 1,
    appearance: { theme: "light", size: 110, washStrength: 0, showCrewModelNames: false },
    layout: DEFAULT_LAYOUT,
  };
  writeFileSync(join(dir, "appearance.json"), JSON.stringify(older));

  disk.fails = () => true;
  try {
    const look = new JoinedHome(dir).look();
    expect(look?.appearance).toMatchObject({ theme: "light", size: 110, washStrength: 40 });
    expect(
      JSON.parse(readFileSync(join(dir, "appearance.json"), "utf8")).appearance.washStrength,
    ).toBe(0);
    expect(existsSync(join(dir, "wash-default-forty.json"))).toBe(false);
  } finally {
    disk.fails = null;
  }

  expect(new JoinedHome(dir).look()?.appearance.washStrength).toBe(40);
  expect(
    JSON.parse(readFileSync(join(dir, "appearance.json"), "utf8")).appearance.washStrength,
  ).toBe(40);
  expect(existsSync(join(dir, "wash-default-forty.json"))).toBe(true);
});

it("refuses to save a 0% look it cannot mark, and saves another wash without the mark", () => {
  const dir = scratchDir("joined-wash-marker-full-");
  const older = {
    version: 1,
    appearance: { theme: "dark", size: 100, washStrength: 20, showCrewModelNames: true },
    layout: DEFAULT_LAYOUT,
  };
  writeFileSync(join(dir, "appearance.json"), JSON.stringify(older));

  disk.fails = (path) => path.includes("wash-default-forty.json");
  try {
    const joined = new JoinedHome(dir);
    expect(() =>
      joined.setLook({
        appearance: { ...DEFAULT_APPEARANCE, washStrength: 0 },
        layout: DEFAULT_LAYOUT,
      }),
    ).toThrow();
    expect(new JoinedHome(dir).look()?.appearance.washStrength).toBe(20);

    joined.setLook({
      appearance: { ...DEFAULT_APPEARANCE, washStrength: 30 },
      layout: DEFAULT_LAYOUT,
    });
    expect(new JoinedHome(dir).look()?.appearance.washStrength).toBe(30);
    expect(existsSync(join(dir, "wash-default-forty.json"))).toBe(false);
  } finally {
    disk.fails = null;
  }
});

it("moves an older 0% look before marking it when a later 0% save stops before its look", () => {
  const dir = scratchDir("joined-wash-look-full-");
  const older = {
    version: 1,
    appearance: { theme: "dark", size: 100, washStrength: 0, showCrewModelNames: true },
    layout: DEFAULT_LAYOUT,
  };
  writeFileSync(join(dir, "appearance.json"), JSON.stringify(older));

  let lookWrites = 0;
  disk.fails = (path) => path.endsWith("appearance.json") && ++lookWrites > 1;
  try {
    expect(() =>
      new JoinedHome(dir).setLook({
        appearance: { ...DEFAULT_APPEARANCE, washStrength: 0 },
        layout: DEFAULT_LAYOUT,
      }),
    ).toThrow();
  } finally {
    disk.fails = null;
  }

  expect(new JoinedHome(dir).look()?.appearance.washStrength).toBe(40);
});

it("keeps an older 0% look unmarked when a later 0% save cannot move it", () => {
  const dir = scratchDir("joined-wash-move-full-");
  const older = {
    version: 1,
    appearance: { theme: "dark", size: 100, washStrength: 0, showCrewModelNames: true },
    layout: DEFAULT_LAYOUT,
  };
  writeFileSync(join(dir, "appearance.json"), JSON.stringify(older));

  disk.fails = (path) => path.endsWith("appearance.json");
  try {
    expect(() =>
      new JoinedHome(dir).setLook({
        appearance: { ...DEFAULT_APPEARANCE, washStrength: 0 },
        layout: DEFAULT_LAYOUT,
      }),
    ).toThrow();
    expect(existsSync(join(dir, "wash-default-forty.json"))).toBe(false);
  } finally {
    disk.fails = null;
  }

  expect(new JoinedHome(dir).look()?.appearance.washStrength).toBe(40);
});

it("leaves an older 0% look unmarked when a later 0% save cannot read it, and moves it once reads recover", () => {
  const dir = scratchDir("joined-wash-unreadable-");
  const older = {
    version: 1,
    appearance: { theme: "dark", size: 100, washStrength: 0, showCrewModelNames: true },
    layout: DEFAULT_LAYOUT,
  };
  writeFileSync(join(dir, "appearance.json"), JSON.stringify(older));

  disk.unreadable = (path) => path.endsWith("appearance.json");
  disk.fails = (path) => path.endsWith("appearance.json");
  try {
    expect(() =>
      new JoinedHome(dir).setLook({
        appearance: { ...DEFAULT_APPEARANCE, washStrength: 0 },
        layout: DEFAULT_LAYOUT,
      }),
    ).toThrow();
    expect(existsSync(join(dir, "wash-default-forty.json"))).toBe(false);
  } finally {
    disk.unreadable = null;
    disk.fails = null;
  }

  expect(new JoinedHome(dir).look()?.appearance.washStrength).toBe(40);
});

it("keeps a 0% wash on a look this version seeded", () => {
  const dir = scratchDir("joined-wash-seeded-");
  new JoinedHome(dir).setLook({
    appearance: { ...DEFAULT_APPEARANCE, washStrength: 0 },
    layout: DEFAULT_LAYOUT,
  });
  expect(new JoinedHome(dir).look()?.appearance.washStrength).toBe(0);
});

// INF-9312's approved plan, part 2: a computer's own styles and themes join its first mate's one
// list once; joining another first mate, or leaving, has them join that one's list again.
it("notes the one-time join of the own list until this computer joins or leaves a first mate", () => {
  const dir = scratchDir("joined-own-list-");
  const joined = new JoinedHome(dir);
  const grant = {
    at: "127.0.0.1:1",
    homeKey: "home-key",
    deviceId: "studio",
    kind: "mac" as const,
    key: "key",
    cert: "cert",
  };
  expect(joined.ownListJoined()).toBe(false);
  joined.markOwnListJoined();
  expect(new JoinedHome(dir).ownListJoined()).toBe(true);
  joined.join(grant, 1);
  expect(joined.ownListJoined()).toBe(false);
  joined.markOwnListJoined();
  joined.leave({ name: "MacBook Pro", reason: "left", at: 2 });
  expect(joined.ownListJoined()).toBe(false);
});

// INF-9845: a computer keeping several first mates keeps each one's own list as it last heard it,
// apart from the look they share; like the joined mark, it goes with that first mate's grant.
it("keeps a first mate's own list as last heard until this computer joins or leaves it", () => {
  const dir = scratchDir("joined-own-list-copy-");
  const joined = new JoinedHome(dir);
  const grant = {
    at: "127.0.0.1:1",
    homeKey: "home-key",
    deviceId: "studio",
    kind: "mac" as const,
    key: "key",
    cert: "cert",
  };
  const list = {
    styles: [
      {
        id: "own-rain",
        name: "Rain",
        words: "Lo-fi beats with soft rain",
        like: "deep-drift" as const,
        bpm: 72,
      },
    ],
    themes: [
      {
        id: "own-harbour",
        name: "Harbour",
        colors: {
          background: "#0b3a44",
          text: "#eef6f7",
          accent: "#3fd0c9",
          hot: "#ffd23d",
          danger: "#ff5a4d",
          captain: "#c79bff",
        },
      },
    ],
  };
  expect(joined.ownListCopy()).toBeNull();
  joined.keepOwnListCopy(list);
  expect(new JoinedHome(dir).ownListCopy()).toEqual(list);
  joined.join(grant, 1);
  expect(joined.ownListCopy()).toBeNull();
  joined.keepOwnListCopy(list);
  joined.leave({ name: "MacBook Pro", reason: "left", at: 2 });
  expect(joined.ownListCopy()).toBeNull();
});

// The captain's ask (INF-13224): a window showing another computer's first mate
// keeps its own crew label choice, and an older build reading this file's
// switch alone still shows labels for a key or short title choice.
it("keeps this window's own crew label choice beside the look an older build reads", () => {
  const dir = scratchDir("joined-crew-labels-");
  const joined = new JoinedHome(dir);
  joined.setLook({
    appearance: { ...DEFAULT_APPEARANCE, crewLabels: "key", showCrewModelNames: true },
    layout: DEFAULT_LAYOUT,
  });
  expect(new JoinedHome(dir).look()?.appearance).toMatchObject({
    crewLabels: "key",
    showCrewModelNames: true,
  });
  const older = JSON.parse(readFileSync(join(dir, "appearance.json"), "utf8"));
  expect(older.appearance.showCrewModelNames).toBe(true);
  expect(older.appearance.crewLabels).toBeUndefined();

  joined.setLook({
    appearance: { ...DEFAULT_APPEARANCE, crewLabels: "off", showCrewModelNames: false },
    layout: DEFAULT_LAYOUT,
  });
  const off = new JoinedHome(dir).look()?.appearance;
  expect(off?.showCrewModelNames).toBe(false);
  expect(off?.crewLabels).toBeUndefined();
});

// The captain's words: "let's make the "short title" the default crew label in
// the animation area (including swapping users who have been on the current
// default to the new default)". A window showing another computer's first mate
// keeps its own look, so that look moves once too; Task key and Off stay.
const OLDER_LABELS_LOOK = { theme: "dark", size: 100, washStrength: 40 } as const;

/** The look files as an older version leaves them, from its switch and its kept key or short title. */
function olderLabelsSaved(dir: string, showNames: boolean, kept: "key" | "short" | null): void {
  writeFileSync(
    join(dir, "appearance.json"),
    JSON.stringify({
      version: 1,
      appearance: { ...OLDER_LABELS_LOOK, showCrewModelNames: showNames },
      layout: DEFAULT_LAYOUT,
    }),
  );
  writeFileSync(join(dir, "wash-default-forty.json"), JSON.stringify({ version: 1 }));
  if (kept)
    writeFileSync(join(dir, "crew-labels.json"), JSON.stringify({ version: 1, labels: kept }));
}

/**
 * What a version with the crew labels choice from before Short title became
 * the default reads (docs/view.md): the switch off is Off, else a Task key or
 * Short title beside the look, else Model.
 */
function olderLabelsRead(dir: string): CrewLabels {
  const look = JSON.parse(readFileSync(join(dir, "appearance.json"), "utf8"));
  if (look.appearance.showCrewModelNames === false) return "off";
  if (!existsSync(join(dir, "crew-labels.json"))) return "model";
  const kept = JSON.parse(readFileSync(join(dir, "crew-labels.json"), "utf8"));
  return kept.version === 1 && (kept.labels === "key" || kept.labels === "short")
    ? kept.labels
    : "model";
}

/** What an older version writes when it saves the look: the switch, and the file only for a key or short title. */
function olderLabelsSave(dir: string, label: CrewLabels): void {
  const look = JSON.parse(readFileSync(join(dir, "appearance.json"), "utf8"));
  look.appearance = { ...look.appearance, showCrewModelNames: label !== "off" };
  writeFileSync(join(dir, "appearance.json"), JSON.stringify(look));
  if (label === "key" || label === "short")
    writeFileSync(join(dir, "crew-labels.json"), JSON.stringify({ version: 1, labels: label }));
  else rmSync(join(dir, "crew-labels.json"), { force: true });
}

/** A version from before the choice writes its switch and leaves the file beside it alone. */
function olderSwitchSave(dir: string, on: boolean): void {
  const look = JSON.parse(readFileSync(join(dir, "appearance.json"), "utf8"));
  look.appearance = { ...look.appearance, showCrewModelNames: on };
  writeFileSync(join(dir, "appearance.json"), JSON.stringify(look));
}

const labelsShown = (dir: string) => {
  const look = new JoinedHome(dir).look();
  if (!look) throw new Error("The saved look reads as none");
  return crewLabelsOf(look.appearance);
};

/** The window's save: the whole look it read, with the choice and the switch an older version reads. */
function pickLabels(dir: string, label: CrewLabels): void {
  const joined = new JoinedHome(dir);
  const look = joined.look();
  if (!look) throw new Error("The saved look reads as none");
  joined.setLook({
    ...look,
    appearance: { ...look.appearance, crewLabels: label, showCrewModelNames: label !== "off" },
  });
}

it.each([
  { saved: "Model", showNames: true, kept: null, reads: "short" },
  { saved: "Task key", showNames: true, kept: "key", reads: "key" },
  { saved: "Short title", showNames: true, kept: "short", reads: "short" },
  { saved: "Off", showNames: false, kept: null, reads: "off" },
] as const)(
  "reads $reads for this window's look an older version saved on $saved",
  ({ showNames, kept, reads }) => {
    const dir = scratchDir("joined-labels-default-");
    olderLabelsSaved(dir, showNames, kept);
    expect(labelsShown(dir)).toBe(reads);
    // An older version reading the same files sees the same choice.
    expect(olderLabelsRead(dir)).toBe(reads);
    pickLabels(dir, "model");
    expect(labelsShown(dir)).toBe("model");
  },
);

it("keeps answering Short title when the move cannot be saved, and moves it on a later read", () => {
  const dir = scratchDir("joined-labels-full-");
  olderLabelsSaved(dir, true, null);
  disk.fails = (path) => path.endsWith("crew-labels.json");
  try {
    expect(labelsShown(dir)).toBe("short");
    expect(olderLabelsRead(dir)).toBe("model");
    expect(existsSync(join(dir, "crew-labels-short.json"))).toBe(false);
  } finally {
    disk.fails = null;
  }
  expect(labelsShown(dir)).toBe("short");
  expect(olderLabelsRead(dir)).toBe("short");
});

it("refuses to save a Model look it cannot mark, so it never moves later", () => {
  const dir = scratchDir("joined-labels-marker-full-");
  olderLabelsSaved(dir, true, "key");
  disk.fails = (path) => path.endsWith("crew-labels-short.json");
  try {
    const joined = new JoinedHome(dir);
    expect(() =>
      joined.setLook({
        appearance: { ...DEFAULT_APPEARANCE, crewLabels: "model", showCrewModelNames: true },
        layout: DEFAULT_LAYOUT,
      }),
    ).toThrow();
    expect(olderLabelsRead(dir)).toBe("key");
  } finally {
    disk.fails = null;
  }
  pickLabels(dir, "model");
  expect(labelsShown(dir)).toBe("model");
});

// Formal verification, bounded check: every order of up to three steps, from
// each look an older version saves, run on the real files and compared with
// the rule's own answer after each step.
it("moves this window's look at most once and reads back every later choice, in every order of three steps", () => {
  const dir = scratchDir("joined-labels-orders-");
  const snapshot = () =>
    new Map(readdirSync(dir).map((name) => [name, readFileSync(join(dir, name), "utf8")]));
  // Puts back only the files a step changed, so each order costs a few file writes.
  const restore = (saved: Map<string, string>) => {
    const now = snapshot();
    for (const name of now.keys()) if (!saved.has(name)) rmSync(join(dir, name));
    for (const [name, text] of saved)
      if (now.get(name) !== text) writeFileSync(join(dir, name), text);
  };
  let read: CrewLabels | null = null;
  const apply = (op: LabelsOp) => {
    if (op.kind === "read") read = labelsShown(dir);
    else if (op.kind === "pick") pickLabels(dir, op.label);
    else if (op.kind === "older") olderLabelsSave(dir, op.label);
    else olderSwitchSave(dir, op.on);
  };
  const check = (expected: { label: CrewLabels }, op: LabelsOp, path: readonly LabelsOp[]) => {
    if (op.kind === "read") expect(read, opWords(path)).toBe(expected.label);
    expect(olderLabelsRead(dir), opWords(path)).toBe(expected.label);
  };
  let orders = 0;
  for (const start of LABELS_STARTS) {
    for (const name of readdirSync(dir)) rmSync(join(dir, name));
    olderLabelsSaved(dir, start.showNames, start.kept);
    orders += exploreLabels(3, labelsAtStart(start), { snapshot, restore, apply, check });
  }
  // 5 starts, each with every order of 3 of the 11 steps.
  expect(orders).toBe(5 * 11 ** 3);
});

import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_DICTATION, dictationKeySchema } from "@shared/dictation";
import { DEFAULT_LIVE_VOICE_STYLE } from "@shared/liveVoiceStyle";
import { appearanceSchema, DEFAULT_CREW_LABELS } from "@shared/preferences";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ComputerDictation } from "./computerDictation";
import { openInMemoryDatabase } from "./db";
import { SettingsStore } from "./settingsStore";

/**
 * The captain's presentation choices live in the core's `settings` table
 * (src/shared/preferences.ts), which is what makes them survive a relaunch
 * with a fresh window profile. A row the schema does not recognise is not a
 * reason to fail: the store answers the default, the way every other KV here
 * does, so a value written by a future version cannot brick the window.
 */
describe("SettingsStore preferences", () => {
  function store(): SettingsStore {
    return new SettingsStore(openInMemoryDatabase());
  }

  // INF-6406: the sound button's on/off is the switch's, so music an older
  // build saved paused reads as off and never starts playing after the update.
  it("reads music an older build saved paused as off, and the next save drops the pause", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    settings.setAppearance({ theme: "dark", ambientMusic: true, ambientVolume: 65 });
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run("ambient-paused", "true");
    const readRow = (key: string) =>
      (
        db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
          | { value: string }
          | undefined
      )?.value;
    const read = new SettingsStore(db).getAppearance();
    expect(read).toMatchObject({ ambientMusic: false, ambientVolume: 65 });
    expect(read).not.toHaveProperty("ambientPaused");
    expect(readRow("ambient-paused")).toBe("true");

    settings.setAppearance({ theme: "light" });
    expect(readRow("ambient-paused")).toBeUndefined();
    expect(JSON.parse(readRow("ambient-music") ?? "null")).toEqual({ on: false, volume: 65 });

    // An older view's pause button still sends one; it is saved as off.
    settings.setAppearance({ theme: "light", ambientMusic: true, ambientPaused: true });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({ ambientMusic: false });
    expect(readRow("ambient-paused")).toBeUndefined();
  });

  // The ambient styles (INF-5056's kept choices): the chosen style lives in
  // its own row, so an older build still reads the switch and volume, and a
  // style a newer build saved survives a save from this one.
  it("keeps the ambient style in its own row beside the older ambient-music row", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    settings.setAppearance({ theme: "dark", ambientMusic: true, ambientVolume: 65 });
    const readRow = (key: string) =>
      db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    const music = readRow("ambient-music");
    expect(new SettingsStore(db).getAppearance().ambientStyle).toBeUndefined();
    settings.setAppearance({ theme: "dark", ambientStyle: "harbor-dawn" });
    expect(readRow("ambient-music")).toEqual(music);
    expect(new SettingsStore(db).getAppearance()).toMatchObject({
      ambientMusic: true,
      ambientVolume: 65,
      ambientStyle: "harbor-dawn",
    });
    settings.setAppearance({ theme: "dark", ambientStyle: "a-newer-style" });
    settings.setAppearance({ theme: "light" });
    expect(new SettingsStore(db).getAppearance().ambientStyle).toBe("a-newer-style");
  });

  // INF-5541's approved plan: a person's own styles live in their own row,
  // so an older build never meets them, a save that leaves them out keeps
  // them, and removing the last one removes the row.
  it("keeps a person's own ambient styles in their own row", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    settings.setAppearance({ theme: "dark", ambientMusic: true, ambientVolume: 65 });
    const readRow = (key: string) =>
      db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    const music = readRow("ambient-music");
    const warm = {
      id: "own-warm-sleep",
      name: "Warm sleep",
      words: "Like Cold sleep, but warmer and a little faster, in a major key, with no heartbeat",
      like: "cold-sleep" as const,
      bpm: 60,
      key: "G" as const,
      scale: "lydian" as const,
      mix: { kick: -60 },
    };
    settings.setOwnList({ styles: [warm] });
    settings.setAppearance({ theme: "dark", ambientStyle: warm.id });
    expect(readRow("ambient-music")).toEqual(music);
    settings.setAppearance({ theme: "light" });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({
      ambientStyle: warm.id,
      ambientOwnStyles: [warm],
    });
    // INF-9312's approved plan, part 2: the list is one, and a look carrying
    // an older copy of it, as a window's save does, changes nothing.
    settings.setAppearance({ theme: "light", ambientOwnStyles: [] });
    expect(new SettingsStore(db).getOwnList().styles).toEqual([warm]);
    settings.setOwnList({ styles: [] });
    expect(readRow("ambient-own-styles")).toBeUndefined();
    expect(new SettingsStore(db).getAppearance().ambientOwnStyles).toBeUndefined();
  });

  // INF-5528's answer, the captain's choice: the music pauses while nobody
  // is at the computer unless Keep playing was chosen, kept in its own row
  // so an older build still reads the switch and volume.
  it("keeps playing while away only in its own row, and only while chosen", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    settings.setAppearance({ theme: "dark", ambientMusic: true, ambientVolume: 65 });
    const readRow = (key: string) =>
      db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    const music = readRow("ambient-music");
    expect(new SettingsStore(db).getAppearance().ambientPlaysWhenAway).toBeUndefined();
    settings.setAppearance({ theme: "dark", ambientPlaysWhenAway: true });
    expect(readRow("ambient-music")).toEqual(music);
    settings.setAppearance({ theme: "light" });
    expect(new SettingsStore(db).getAppearance().ambientPlaysWhenAway).toBe(true);
    settings.setAppearance({ theme: "light", ambientPlaysWhenAway: false });
    expect(readRow("ambient-away-plays")).toBeUndefined();
    expect(new SettingsStore(db).getAppearance().ambientPlaysWhenAway).toBeUndefined();
  });

  // INF-6955's plan: grouping the crew animation by project is off on a
  // fresh or older install and kept in its own row, which an older build's
  // stricter look never meets; a later write of the look keeps the choice.
  it("keeps grouping the crew animation by project only in its own row, and only while chosen", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const readRow = (key: string) =>
      db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    expect(settings.getAppearance().crewGrouping).toBeUndefined();
    settings.setAppearance({ theme: "dark", crewGrouping: "project" });
    expect(readRow("crew-grouping")).toBeDefined();
    expect(String((readRow("appearance") as { value: string }).value)).not.toContain(
      "crewGrouping",
    );
    settings.setAppearance({ theme: "light", washStrength: 30 });
    expect(new SettingsStore(db).getAppearance().crewGrouping).toBe("project");
    settings.setAppearance({ theme: "light", crewGrouping: "computer" });
    expect(readRow("crew-grouping")).toBeUndefined();
    expect(new SettingsStore(db).getAppearance().crewGrouping).toBeUndefined();
  });

  // INF-14053's plan: No grouping is kept in the same row, never in the look
  // an older build reads strictly, and By computer removes the row again.
  it("keeps No grouping in the crew grouping row, and drops the row for By computer", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const readRow = (key: string) =>
      db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    settings.setAppearance({ theme: "dark", crewGrouping: "none" });
    expect(new SettingsStore(db).getAppearance().crewGrouping).toBe("none");
    expect(String((readRow("appearance") as { value: string }).value)).not.toContain("none");
    settings.setAppearance({ theme: "dark", crewGrouping: "computer" });
    expect(readRow("crew-grouping")).toBeUndefined();
  });

  // INF-10197's approved plan: "Show views side by side on wide windows" is
  // on by default and its off is kept in its own row, which an older build's
  // stricter look never meets; a later write of the look keeps the choice.
  it("keeps side-by-side views turned off only in their own row, and reads on without one", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const readRow = (key: string) =>
      db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    expect(settings.getAppearance().sideBySideViews).toBeUndefined();
    settings.setAppearance({ theme: "dark", sideBySideViews: false });
    expect(readRow("side-by-side-views")).toBeDefined();
    expect(String((readRow("appearance") as { value: string }).value)).not.toContain(
      "sideBySideViews",
    );
    settings.setAppearance({ theme: "light", washStrength: 30 });
    expect(new SettingsStore(db).getAppearance().sideBySideViews).toBe(false);
    settings.setAppearance({ theme: "light", sideBySideViews: true });
    expect(readRow("side-by-side-views")).toBeUndefined();
    expect(new SettingsStore(db).getAppearance().sideBySideViews).toBeUndefined();
  });

  // Hiding personal details on screen is on from the start (docs/private-details.md); showing them is kept in its own
  // row only while on, so an older build's strict read of the appearance row never meets it.
  it("keeps personal details shown only in their own row, and hides them without one", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const readRow = (key: string) =>
      db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    expect(settings.getAppearance().privateDetailsShown).toBeUndefined();
    settings.setAppearance({ theme: "dark", privateDetailsShown: true });
    expect(readRow("private-details-shown")).toBeDefined();
    expect(String((readRow("appearance") as { value: string }).value)).not.toContain(
      "privateDetailsShown",
    );
    settings.setAppearance({ theme: "light", washStrength: 30 });
    expect(new SettingsStore(db).getAppearance().privateDetailsShown).toBe(true);
    settings.setAppearance({ theme: "light", privateDetailsShown: false });
    expect(readRow("private-details-shown")).toBeUndefined();
    expect(new SettingsStore(db).getAppearance().privateDetailsShown).toBeUndefined();
  });

  // #430's approved plan: Size gains 90% and 80%, kept in a row of their own
  // while the appearance row keeps 100, because an older build reads that row
  // strictly and would reset the whole look on a size it does not know.
  // Bounded check: every saved size (or none) followed by every size chosen.
  it("reads back every size it saved, and leaves the appearance row a size an older build knows", () => {
    const OLDER_BUILD_SIZES = [100, 110, 125, 150];
    const CHOSEN = [80, 90, 100, 110, 125, 150] as const;
    for (const before of [undefined, ...CHOSEN]) {
      for (const size of CHOSEN) {
        const db = openInMemoryDatabase();
        const settings = new SettingsStore(db);
        const row = (key: string) => {
          const read = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
            | { value: string }
            | undefined;
          return read && JSON.parse(read.value);
        };
        if (before !== undefined) settings.setAppearance({ theme: "dark", size: before });
        settings.setAppearance({ theme: "light", size });
        const where = `${before ?? "none"} then ${size}`;
        expect(new SettingsStore(db).getAppearance().size, where).toBe(size);
        expect(OLDER_BUILD_SIZES, where).toContain(row("appearance").size);
        expect(row("smaller-size"), where).toBe(size < 100 ? size : undefined);
        // A later write without a size, such as a theme switch, keeps it.
        settings.setAppearance({ theme: "dark" });
        expect(new SettingsStore(db).getAppearance().size, `${where}, theme switched`).toBe(size);
      }
    }
  });

  it("lets a size an older build chose since win over a kept size below 100", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const write = (value: unknown) =>
      db
        .prepare("UPDATE settings SET value = ? WHERE key = 'appearance'")
        .run(JSON.stringify(value));
    settings.setAppearance({ theme: "dark", size: 90 });
    // An older build switched the theme: the row still holds 100, so 90 stays.
    write({ theme: "light", size: 100 });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({ theme: "light", size: 90 });
    // An older build chose 125.
    write({ theme: "light", size: 125 });
    expect(new SettingsStore(db).getAppearance().size).toBe(125);
  });

  // INF-8704's plan: "the app reopens in List" once List is chosen; a saved
  // look without the choice reads as the stack, and the choice lives in its
  // own row, which an older build's stricter look never meets.
  it("keeps the card list view in its own row across a relaunch, and only while chosen", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const readRow = (key: string) =>
      db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    expect(settings.getAppearance().cardView).toBeUndefined();
    settings.setAppearance({ theme: "dark", cardView: "list" });
    expect(readRow("card-view")).toBeDefined();
    expect(String((readRow("appearance") as { value: string }).value)).not.toContain("cardView");
    settings.setAppearance({ theme: "light", washStrength: 30 });
    expect(new SettingsStore(db).getAppearance().cardView).toBe("list");
    settings.setAppearance({ theme: "light", cardView: "stack" });
    expect(readRow("card-view")).toBeUndefined();
    expect(new SettingsStore(db).getAppearance().cardView).toBeUndefined();
  });

  it("persists an OpenRouter decision pick and versioned consent without a credential", () => {
    const settings = store();
    const decisions = {
      version: 1 as const,
      answerer: { kind: "openrouter" as const, model: "typesafe/jev-1.13" },
      egress: {
        openrouter: { enabled: true, consentedVersion: 1 },
        jev: { enabled: true, consentedVersion: 1 },
      },
    };
    settings.setDecisions(decisions);
    expect(settings.getDecisions()).toEqual(decisions);
  });

  // Intent: a bug report that the window was unreadable over a bright
  // desktop; the fix moves saved 0% to the 40% default once. Saved 20% went
  // to 0% on an earlier move, so it lands at 40% too.
  it.each([
    { washStrength: 0, answered: 40 },
    { washStrength: 19, answered: 19 },
    { washStrength: 20, answered: 40 },
    { washStrength: 21, answered: 21 },
    { washStrength: 35, answered: 35 },
    { washStrength: 100, answered: 100 },
  ])(
    "moves saved 0 to the 40 default once (saved $washStrength answers $answered)",
    ({ washStrength, answered }) => {
      const db = openInMemoryDatabase();
      const settings = new SettingsStore(db);
      const appearance = { theme: "light", washStrength, size: 150, showCrewModelNames: false };
      const write = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
      write.run("appearance", JSON.stringify(appearance));
      write.run("wash-opacity-v2", "true");
      const expected = { ...appearance, washStrength: answered };
      expect(settings.getAppearance()).toEqual(expected);
      expect(
        JSON.parse(
          (
            db.prepare("SELECT value FROM settings WHERE key = ?").get("appearance") as {
              value: string;
            }
          ).value,
        ),
      ).toEqual(expected);
      for (const flag of ["wash-default-zero-v1", "wash-default-forty-v1"])
        expect(db.prepare("SELECT value FROM settings WHERE key = ?").get(flag)).toEqual({
          value: "true",
        });
      settings.setAppearance({ theme: "light", washStrength: 0 });
      expect(new SettingsStore(db).getAppearance().washStrength).toBe(0);
      settings.setAppearance({ theme: "light", washStrength: 20 });
      expect(new SettingsStore(db).getAppearance().washStrength).toBe(20);
    },
  );

  it("keeps a 20% chosen after the earlier move to 0% when the move to 40% runs", () => {
    const db = openInMemoryDatabase();
    const write = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
    write.run("appearance", JSON.stringify({ theme: "dark", washStrength: 20 }));
    write.run("wash-opacity-v2", "true");
    write.run("wash-default-zero-v1", "true");
    expect(new SettingsStore(db).getAppearance().washStrength).toBe(20);
    expect(
      db.prepare("SELECT value FROM settings WHERE key = ?").get("wash-default-forty-v1"),
    ).toEqual({ value: "true" });
  });

  it("records the move on a fresh install before a later 0% choice", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    expect(settings.getAppearance().washStrength).toBe(40);
    expect(
      db.prepare("SELECT value FROM settings WHERE key = ?").get("wash-default-forty-v1"),
    ).toEqual({ value: "true" });
    settings.setAppearance({ theme: "dark", washStrength: 0 });
    expect(new SettingsStore(db).getAppearance().washStrength).toBe(0);
    settings.setAppearance({ theme: "dark", washStrength: 20 });
    expect(new SettingsStore(db).getAppearance().washStrength).toBe(20);
  });

  it("answers the 40% default when a saved appearance never recorded a wash", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const write = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
    write.run("appearance", JSON.stringify({ theme: "light" }));
    write.run("wash-opacity-v2", "true");
    expect(settings.getAppearance()).toEqual({
      theme: "light",
      washStrength: 40,
      size: 100,
      showCrewModelNames: true,
      crewLabels: DEFAULT_CREW_LABELS,
    });
  });

  it("preserves a chosen wash when only the theme changes", () => {
    const settings = store();
    settings.setAppearance({ theme: "dark", washStrength: 35 });
    settings.setAppearance({ theme: "light" });
    expect(settings.getAppearance()).toEqual({
      theme: "light",
      washStrength: 35,
      size: 100,
      showCrewModelNames: true,
      crewLabels: DEFAULT_CREW_LABELS,
    });
  });

  it("converts legacy wash values once, moving the former default through 20% and 0% to 40%", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
      "appearance",
      JSON.stringify({ theme: "light", washStrength: 100 }),
    );
    expect(settings.getAppearance()).toEqual({
      theme: "light",
      washStrength: 40,
      size: 100,
      showCrewModelNames: true,
      crewLabels: DEFAULT_CREW_LABELS,
    });
    settings.setAppearance({ theme: "light", washStrength: 100 });
    expect(settings.getAppearance()).toEqual({
      theme: "light",
      washStrength: 100,
      size: 100,
      showCrewModelNames: true,
      crewLabels: DEFAULT_CREW_LABELS,
    });
  });

  it("preserves a non-default legacy wash as its approximate actual opacity", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
      "appearance",
      JSON.stringify({ theme: "dark", washStrength: 50 }),
    );
    expect(settings.getAppearance()).toEqual({
      theme: "dark",
      washStrength: 39,
      size: 100,
      showCrewModelNames: true,
      crewLabels: DEFAULT_CREW_LABELS,
    });
    expect(settings.getAppearance()).toEqual({
      theme: "dark",
      washStrength: 39,
      size: 100,
      showCrewModelNames: true,
      crewLabels: DEFAULT_CREW_LABELS,
    });
  });

  it("persists hidden crew names without losing the choice on partial appearance writes", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    settings.setAppearance({ theme: "dark", showCrewModelNames: false });
    expect(new SettingsStore(db).getAppearance().showCrewModelNames).toBe(false);
    settings.setAppearance({ theme: "light", washStrength: 60 });
    expect(settings.getAppearance()).toEqual({
      theme: "light",
      washStrength: 60,
      size: 100,
      showCrewModelNames: false,
    });
    settings.setAppearance({ theme: "light", showCrewModelNames: true });
    expect(new SettingsStore(db).getAppearance().showCrewModelNames).toBe(true);
  });

  // The captain's ask (INF-13224): crew labels show the model, the task key, a
  // short title, or nothing. A key or short choice keeps its own row, so an
  // older build reading only the switch still shows labels.
  it("keeps a key or short title label choice through restarts and partial writes", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    settings.setAppearance({ theme: "dark", crewLabels: "short", showCrewModelNames: true });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({
      crewLabels: "short",
      showCrewModelNames: true,
    });
    settings.setAppearance({ theme: "light", washStrength: 60 });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({
      theme: "light",
      crewLabels: "short",
      showCrewModelNames: true,
    });
    settings.setAppearance({ theme: "light", crewLabels: "off", showCrewModelNames: false });
    const off = new SettingsStore(db).getAppearance();
    expect(off.showCrewModelNames).toBe(false);
    expect(off.crewLabels).toBeUndefined();
    settings.setAppearance({ theme: "light", crewLabels: "key", showCrewModelNames: true });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({
      crewLabels: "key",
      showCrewModelNames: true,
    });
    settings.setAppearance({ theme: "light", crewLabels: "model", showCrewModelNames: true });
    const model = new SettingsStore(db).getAppearance();
    expect(model.showCrewModelNames).toBe(true);
    expect(model.crewLabels).toBeUndefined();
  });

  it("persists size and preserves it through partial appearance writes", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    settings.setAppearance({ theme: "dark", size: 150 });
    settings.setAppearance({ theme: "light", washStrength: 35 });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({
      size: 150,
      theme: "light",
      washStrength: 35,
    });
  });

  // The captain's ask (INF-3152): once a card is maximized, every card stays
  // maximized until one is restored, and that lasts through a restart; an
  // older build still reads theme, size and wash from the appearance row.
  it("keeps Keep cards maximized and the maximized state apart from the row an older build reads", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    settings.setAppearance({ theme: "light", size: 125, washStrength: 35 });
    expect(settings.getAppearance().keepCardsMaximized).toBeUndefined();
    settings.setAppearance({ theme: "light", keepCardsMaximized: true, cardsMaximized: true });
    // A later write without them, such as a theme change, keeps them.
    settings.setAppearance({ theme: "dark" });
    expect(new SettingsStore(db).getAppearance()).toEqual({
      theme: "dark",
      size: 125,
      washStrength: 35,
      showCrewModelNames: true,
      crewLabels: DEFAULT_CREW_LABELS,
      keepCardsMaximized: true,
      cardsMaximized: true,
    });
    const row = JSON.parse(
      (
        db.prepare("SELECT value FROM settings WHERE key = ?").get("appearance") as {
          value: string;
        }
      ).value,
    );
    const olderBuild = appearanceSchema.omit({ keepCardsMaximized: true, cardsMaximized: true });
    expect(olderBuild.parse(row)).toEqual({
      theme: "dark",
      size: 125,
      washStrength: 35,
      showCrewModelNames: true,
    });
    settings.setAppearance({ theme: "dark", cardsMaximized: false });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({
      keepCardsMaximized: true,
      cardsMaximized: false,
    });
  });

  // The approved Wrapped plan (INF-8916): "The app remembers" Wrapped's
  // options, in a row an older build never meets, and an older view's look,
  // which lacks them, keeps them.
  it("keeps Wrapped's options in their own row, through a look written without them", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const usageWrapped = {
      look: "orbit",
      colors: "ember",
      period: "all",
      name: "@ada",
      order: ["peak", "tasks", "cost"],
    };
    settings.setAppearance({ theme: "dark", size: 125, usageWrapped });
    settings.setAppearance({ theme: "light", size: 125 });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({ theme: "light", usageWrapped });
    const row = JSON.parse(
      (
        db.prepare("SELECT value FROM settings WHERE key = ?").get("appearance") as {
          value: string;
        }
      ).value,
    );
    // The store writes its own defaults with the look.
    expect(appearanceSchema.omit({ usageWrapped: true }).strict().parse(row)).toEqual({
      theme: "light",
      size: 125,
      washStrength: 40,
      showCrewModelNames: true,
    });
  });

  // INF-9541's plan, part 1: the top bar's December door turns to an icon once
  // Wrapped opened that December, so the day it opened is kept in a row an
  // older build never meets, and a look written without it keeps it.
  it("keeps the day Wrapped last opened in its own row, through a look written without it", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    settings.setAppearance({ theme: "dark", size: 125, usageWrappedOpened: "2026-12-05" });
    settings.setAppearance({ theme: "light", size: 125 });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({
      theme: "light",
      usageWrappedOpened: "2026-12-05",
    });
    const row = JSON.parse(
      (
        db.prepare("SELECT value FROM settings WHERE key = ?").get("appearance") as {
          value: string;
        }
      ).value,
    );
    expect(row).not.toHaveProperty("usageWrappedOpened");
  });

  // The approved plan (INF-3674): a Settings choice overrides the computer's
  // language, and an older build still reads the rest of the look.
  it("keeps the language choice in its own row, and a look without one follows the computer", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    settings.setAppearance({ theme: "light", size: 125, language: "ja" });
    // A theme change writes the whole look it read, language included.
    settings.setAppearance({ ...settings.getAppearance(), theme: "dark" });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({
      theme: "dark",
      size: 125,
      language: "ja",
    });
    const row = JSON.parse(
      (
        db.prepare("SELECT value FROM settings WHERE key = ?").get("appearance") as {
          value: string;
        }
      ).value,
    );
    expect(appearanceSchema.omit({ language: true }).safeParse(row).success).toBe(true);
    expect(row.language).toBeUndefined();
    const { language: _chosen, ...followComputer } = settings.getAppearance();
    settings.setAppearance(followComputer);
    expect(new SettingsStore(db).getAppearance().language).toBeUndefined();
    expect(new SettingsStore(db).getAppearance().theme).toBe("dark");
  });

  // The approved plan for color themes (INF-6888, part 1): the theme is its own row beside
  // its base, an older build reads the appearance row unchanged, and when that older build
  // switches Dark or Light the base wins and the theme is dropped.
  it("keeps the color theme in its own row, and drops it when an older build switches the base", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    settings.setAppearance({ theme: "dark", washStrength: 30, colorTheme: "dracula" });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({
      theme: "dark",
      washStrength: 30,
      colorTheme: "dracula",
    });
    const readRow = (key: string) =>
      JSON.parse(
        (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string })
          .value,
      );
    expect(readRow("color-theme")).toEqual({ theme: "dracula", base: "dark" });
    const row = readRow("appearance");
    expect(row.colorTheme).toBeUndefined();
    expect(appearanceSchema.omit({ colorTheme: true }).safeParse(row).success).toBe(true);

    // An older build knows only the appearance row: it switches to Light there.
    db.prepare("UPDATE settings SET value = ? WHERE key = ?").run(
      JSON.stringify({ ...row, theme: "light" }),
      "appearance",
    );
    expect(new SettingsStore(db).getAppearance().theme).toBe("light");
    expect(new SettingsStore(db).getAppearance().colorTheme).toBeUndefined();

    // Picking Dark or Light is a look with no color theme: the row goes.
    settings.setAppearance({ theme: "dark", colorTheme: "tokyo-night" });
    settings.setAppearance({ theme: "light" });
    expect(db.prepare("SELECT 1 FROM settings WHERE key = ?").get("color-theme")).toBeUndefined();
  });

  // The approved plan for color themes (INF-6888, part 2): the person's own themes are a row
  // of their own, a look without them keeps them, an empty list removes the row, and an
  // older build still reads the appearance row.
  it("keeps the person's own color themes in their own row", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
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
    settings.setOwnList({ themes: [terminal] });
    settings.setAppearance({ theme: "dark", colorTheme: "own-old-terminal" });
    const readRow = (key: string) =>
      JSON.parse(
        (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string })
          .value,
      );
    expect(readRow("own-color-themes")).toEqual({ themes: [terminal] });
    expect(
      appearanceSchema
        .omit({ colorTheme: true, ownColorThemes: true })
        .safeParse(readRow("appearance")).success,
    ).toBe(true);
    expect(readRow("appearance").ownColorThemes).toBeUndefined();

    // A look sent without them, as a view that does not read them sends it, keeps them.
    settings.setAppearance({ theme: "light" });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({
      theme: "light",
      ownColorThemes: [terminal],
    });
    // INF-9312's approved plan, part 2: a look carrying an older copy of the list changes nothing.
    settings.setAppearance({ theme: "light", ownColorThemes: [] });
    expect(new SettingsStore(db).getOwnList().themes).toEqual([terminal]);
    settings.setOwnList({ themes: [] });
    expect(new SettingsStore(db).getAppearance().ownColorThemes).toBeUndefined();
    expect(
      db.prepare("SELECT 1 FROM settings WHERE key = ?").get("own-color-themes"),
    ).toBeUndefined();
  });

  // The approved plan (INF-3982, direction B): any installed font for the
  // app, reading and code, kept across a restart, while an older build,
  // which reads the appearance row strictly, still reads the rest of the look.
  it("keeps the font choice in its own row, and a look without one takes Infinitary's own", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    settings.setAppearance({ theme: "light", fonts: { app: "Inter", code: "ui-monospace" } });
    settings.setAppearance({ ...settings.getAppearance(), theme: "dark" });
    expect(new SettingsStore(db).getAppearance()).toMatchObject({
      theme: "dark",
      fonts: { app: "Inter", code: "ui-monospace" },
    });
    const row = JSON.parse(
      (
        db.prepare("SELECT value FROM settings WHERE key = ?").get("appearance") as {
          value: string;
        }
      ).value,
    );
    expect(appearanceSchema.omit({ fonts: true, language: true }).safeParse(row).success).toBe(
      true,
    );
    const { fonts: _chosen, ...ownFonts } = settings.getAppearance();
    settings.setAppearance(ownFonts);
    expect(new SettingsStore(db).getAppearance().fonts).toBeUndefined();
    expect(new SettingsStore(db).getAppearance().theme).toBe("dark");
  });

  it("keeps the panels the captain moved", () => {
    const settings = store();
    settings.setLayout({
      collapsedPanels: { activity: false, now: true },
      hiddenPanels: {},
      placements: {},
    });
    expect(settings.getLayout()).toEqual({
      collapsedPanels: { activity: false, now: true },
      hiddenPanels: {},
      placements: {},
    });
  });

  // INF-2344: the arrangement lives in a row of its own, because a build
  // from before it reads the `layout` row strictly and would drop every
  // collapse choice on a key it does not know (docs/saved-data-compatibility.md).
  it("keeps the arrangement and the More pick out of the layout row an older build reads", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const arrangement = {
      left: { top: [], bottom: ["activity"] },
      right: { top: ["tokyo-clock"], bottom: ["now", "knowledge"] },
    };
    settings.setLayout({
      collapsedPanels: { now: true },
      hiddenPanels: {},
      placements: {},
      arrangement,
      morePick: "tokyo-clock",
    });
    const row = (key: string) =>
      JSON.parse(
        (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string })
          .value,
      );
    // The keys the layout row held before the arrangement existed.
    expect(Object.keys(row("layout")).sort()).toEqual([
      "collapsedPanels",
      "hiddenPanels",
      "placements",
    ]);
    expect(row("panel-arrangement")).toEqual({ arrangement, morePick: "tokyo-clock" });
    // A write without an arrangement, as an older build makes, keeps it.
    settings.setLayout({ collapsedPanels: {}, hiddenPanels: { now: true }, placements: {} });
    expect(settings.getLayout()).toEqual({
      collapsedPanels: {},
      hiddenPanels: { now: true },
      placements: {},
      arrangement,
      morePick: "tokyo-clock",
    });
  });

  // INF-12223: each panel's projects live in a row of their own for the same
  // reason, and Reset to defaults and an older build's writes keep them.
  it("keeps each panel's projects out of the layout row an older build reads, and through a write that carries none", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const row = (key: string) =>
      (
        db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
          | { value: string }
          | undefined
      )?.value;
    settings.setLayout({
      collapsedPanels: {},
      hiddenPanels: {},
      placements: {},
      panelProjects: { now: ["proj-api", "proj-site"] },
    });
    expect(Object.keys(JSON.parse(row("layout") ?? "{}")).sort()).toEqual([
      "collapsedPanels",
      "hiddenPanels",
      "placements",
    ]);
    expect(JSON.parse(row("panel-projects") ?? "null")).toEqual({
      panels: { now: ["proj-api", "proj-site"] },
    });
    settings.setLayout({ collapsedPanels: { now: true }, hiddenPanels: {}, placements: {} });
    expect(new SettingsStore(db).getLayout()).toEqual({
      collapsedPanels: { now: true },
      hiddenPanels: {},
      placements: {},
      panelProjects: { now: ["proj-api", "proj-site"] },
    });
    // Every panel back on All projects leaves no row.
    settings.setLayout({
      collapsedPanels: {},
      hiddenPanels: {},
      placements: {},
      panelProjects: {},
    });
    expect(row("panel-projects")).toBeUndefined();
    expect(settings.getLayout().panelProjects).toBeUndefined();
  });

  it("answers the default for an unreadable row rather than throwing", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const write = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
    write.run("appearance", JSON.stringify({ theme: "sepia" }));
    write.run("layout", "{not json");
    expect(settings.getAppearance()).toEqual({
      theme: "dark",
      washStrength: 40,
      size: 100,
      showCrewModelNames: true,
      crewLabels: DEFAULT_CREW_LABELS,
    });
    expect(settings.getLayout()).toEqual({ collapsedPanels: {}, hiddenPanels: {}, placements: {} });
  });
});

describe("dictation", () => {
  // A move carries the first mate's database, never the microphone choice (docs/view.md).
  it("keeps the old switch, key and first hold on the original computer alone", async () => {
    const db = openInMemoryDatabase();
    const dir = scratchDir("dictation-previous-");
    const previous = { enabled: false, key: "MetaRight" };
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
      "dictation",
      JSON.stringify(previous),
    );
    new SettingsStore(db).setFlag("voice-mic-primed", true);
    const original = await new SettingsStore(db).openDictation(dir);
    expect(original.choice).toEqual(previous);
    expect((await original.read()).primed).toBe(true);
    const destination = await new SettingsStore(db, "ControlRight").openDictation(
      scratchDir("dictation-destination-"),
    );
    expect(destination.choice).toEqual({ enabled: true, key: "ControlRight" });
    expect((await destination.read()).primed).toBe(false);
    const reopened = await new SettingsStore(db).openDictation(dir);
    expect(reopened.choice).toEqual(previous);
    expect((await reopened.read()).primed).toBe(true);
    db.close();
  });

  it("defaults on and retains the selected key while off, including in a fresh store", async () => {
    const db = openInMemoryDatabase();
    const dir = scratchDir("dictation-choice-");
    const settings = await new SettingsStore(db).openDictation(dir);
    expect(settings.choice).toEqual(DEFAULT_DICTATION);
    await settings.set({ enabled: false, key: "ControlRight" });
    const reopened = await new SettingsStore(db).openDictation(dir);
    expect(reopened.choice).toEqual({ enabled: false, key: "ControlRight" });
    db.close();
  });

  // The first hold and a handoff to a view can arrive while settings are saving (docs/saved-data-compatibility.md).
  it("keeps a first hold between two edits in order through an immediate reopen", async () => {
    const choices = dictationKeySchema.options.flatMap((key) =>
      [false, true].map((enabled) => ({ enabled, key })),
    );
    for (const first of choices) {
      for (const last of choices) {
        const dir = scratchDir("dictation-handoff-");
        const local = await ComputerDictation.open(dir, "AltRight");
        const [, , between, , reopened] = await Promise.all([
          local.set(first),
          local.prime(),
          local.read(),
          local.set(last),
          ComputerDictation.open(dir, "AltRight"),
        ]);
        expect(between).toMatchObject({ choice: first, primed: first.enabled });
        expect(local.choice).toEqual(last);
        expect(await reopened.read()).toMatchObject({ choice: last, primed: first.enabled });
      }
    }
  });

  it("never enables the microphone from an unreadable file or a failed save, then accepts a later edit", async () => {
    const dir = scratchDir("dictation-unreadable-");
    const path = join(dir, "dictation.json");
    await mkdir(path);
    const local = await ComputerDictation.open(dir, "AltRight");
    expect(local.choice.enabled).toBe(false);
    await expect(local.set(DEFAULT_DICTATION)).rejects.toThrow();
    expect(local.choice.enabled).toBe(false);
    await rm(path, { recursive: true });
    await local.set(DEFAULT_DICTATION);
    expect(local.choice).toEqual(DEFAULT_DICTATION);
  });
});

it("keeps personal resources off until explicitly enabled and persists the choice", () => {
  const db = openInMemoryDatabase();
  try {
    const settings = new SettingsStore(db);
    expect(settings.getPersonalResourcesEnabled()).toBe(false);
    settings.setPersonalResourcesEnabled(true);
    expect(new SettingsStore(db).getPersonalResourcesEnabled()).toBe(true);
    settings.setPersonalResourcesEnabled(false);
    expect(new SettingsStore(db).getPersonalResourcesEnabled()).toBe(false);
  } finally {
    db.close();
  }
});

/**
 * INF-16688's plan keeps how calls sound in a row of its own, `live-voice-style`,
 * apart from `live-voice`, whose strict schema in older builds would read an
 * extra key as no pick (docs/saved-data/how-calls-sound.md).
 */
describe("how calls sound, saved", () => {
  const write = (db: ReturnType<typeof openInMemoryDatabase>, key: string, value: unknown) =>
    db
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
      .run(key, JSON.stringify(value));
  const row = (db: ReturnType<typeof openInMemoryDatabase>, key: string) =>
    JSON.parse(
      (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string }).value,
    );

  it("reads Standard with no speaker when nothing was saved, and when a later build's value cannot be read", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    expect(settings.getLiveVoiceStyle()).toEqual({
      version: 1,
      pace: "standard",
      wait: "standard",
      speakers: {},
    });
    write(db, "live-voice-style", { version: 2, pace: "slowest" });
    expect(settings.getLiveVoiceStyle()).toEqual(DEFAULT_LIVE_VOICE_STYLE);
  });

  it("writes its own row and leaves the pick's row as an older build reads it", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const pick = {
      version: 1,
      pick: { source: "xai", model: "grok-voice-latest" },
      approvals: { xai: 1 },
    };
    settings.setLiveVoice(pick as Parameters<SettingsStore["setLiveVoice"]>[0]);
    settings.setLiveVoiceStyle({
      ...DEFAULT_LIVE_VOICE_STYLE,
      pace: "slower",
      speakers: { "xai/grok-voice-latest": "ara" },
    });
    expect(row(db, "live-voice")).toEqual(pick);
    expect(row(db, "live-voice-style")).toEqual({
      version: 1,
      pace: "slower",
      wait: "standard",
      speakers: { "xai/grok-voice-latest": "ara" },
    });
  });

  it("keeps a later build's own keys through this build's read and write", () => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    write(db, "live-voice-style", {
      version: 1,
      pace: "faster",
      wait: "longer",
      speakers: {},
      refused: { "xai/grok-voice-latest": { pace: "faster", wait: "standard", loudness: "soft" } },
      laterKey: { kept: true },
    });
    settings.setLiveVoiceStyle({ ...settings.getLiveVoiceStyle(), pace: "standard" });
    expect(row(db, "live-voice-style")).toEqual({
      version: 1,
      pace: "standard",
      wait: "longer",
      speakers: {},
      refused: { "xai/grok-voice-latest": { pace: "faster", wait: "standard", loudness: "soft" } },
      laterKey: { kept: true },
    });
  });
});

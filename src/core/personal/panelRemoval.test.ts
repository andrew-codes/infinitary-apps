import type { FmEvent } from "@shared/events";
import type { PersonalExtensionView, PersonalSnapshot } from "@shared/personal/manifest";
import { describe, expect, it } from "vitest";
import { ShellPreferencesService } from "../preferences/shellPreferences";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { removePanel } from "./panelRemoval";
import type { PersonalRemoval } from "./personalExtensions";

/**
 * The one removal behind every door (the captain's report that a panel
 * could not be removed by hand): Settings → Panels, the main window's
 * remove zone and the first mate's `personalize remove` take away the same
 * things, the captain's press in the panel among them (its sound waits for a
 * new press, docs/live-prototype-security.md "Sound"), and leave the same
 * feed line, and a panel a live turn is building
 * stays, its refusal naming that task by its key.
 */

function view(id: string, title: string, more: Partial<PersonalExtensionView> = {}) {
  return {
    id,
    source: "yours",
    by: null,
    frame: null,
    title,
    placement: { x: "right", y: "top" },
    order: 100,
    size: "content",
    present: true,
    ownPresence: false,
    moves: false,
    running: false,
    reads: [],
    sql: [],
    panel: null,
    server: null,
    cardViews: [],
    cards: {},
    header: [],
    commands: [],
    error: null,
    ...more,
  } satisfies PersonalExtensionView;
}

function setup(extensions: PersonalExtensionView[], answer: PersonalRemoval) {
  const settings = new SettingsStore(openInMemoryDatabase());
  const preferences = new ShellPreferencesService(settings, () => {});
  settings.setLayout({
    collapsedPanels: {},
    hiddenPanels: {},
    placements: Object.fromEntries(
      extensions.map((extension) => [extension.id, { x: "left", y: "bottom" }]),
    ),
  });
  let snapshot: PersonalSnapshot = { extensions };
  const events: FmEvent[] = [];
  const asked: string[] = [];
  const deps = {
    personal: () => snapshot,
    removePersonal: async (id: string) => {
      asked.push(`personal:${id}`);
      if (answer.removed)
        snapshot = { extensions: snapshot.extensions.filter((entry) => entry.id !== id) };
      return answer;
    },
    uninstallPlugin: async (id: string) => {
      asked.push(`installed:${id}`);
      snapshot = { extensions: snapshot.extensions.filter((entry) => entry.id !== id) };
      return { removed: true };
    },
    clearPanel: (id: string) => preferences.clearPanel(id),
    forgetPress: (source: string, id: string) => {
      asked.push(`forget press:${source}:${id}`);
    },
    broadcastEvent: (event: FmEvent) => events.push(event),
    task: (id: string) => (id === "t-7" ? { key: "INF-7", title: "Build the clock" } : undefined),
  };
  const feed = () => events.flatMap((event) => (event.type === "personalized" ? [event.text] : []));
  return { deps, settings, asked, feed };
}

describe("removePanel", () => {
  it("removes the captain's own panel through the workspace, forgets its place and says so in the feed", async () => {
    const { deps, settings, asked, feed } = setup([view("tokyo-clock", "Tokyo clock")], {
      removed: true,
      committed: true,
    });
    expect(await removePanel(deps, "tokyo-clock")).toEqual({
      removed: true,
      title: "Tokyo clock",
      committed: true,
    });
    expect(asked).toEqual(["personal:tokyo-clock", "forget press:yours:tokyo-clock"]);
    expect(settings.getLayout().placements).toEqual({});
    expect(feed()).toEqual(["Tokyo clock removed"]);
  });

  it("takes an added panel away through its installer with its maker in the feed line", async () => {
    const { deps, settings, asked, feed } = setup(
      [view("open-prs", "Open PRs", { source: "installed", by: "Acme Tools" })],
      { removed: false, committed: false },
    );
    expect(await removePanel(deps, "open-prs")).toEqual({
      removed: true,
      title: "Open PRs",
      committed: false,
    });
    expect(asked).toEqual(["installed:open-prs", "forget press:installed:open-prs"]);
    expect(settings.getLayout().placements).toEqual({});
    expect(feed()).toEqual(['removed "Open PRs", a panel by Acme Tools']);
  });

  it("keeps a panel a live turn is building and names that task by its key", async () => {
    const { deps, settings, feed } = setup([view("tokyo-clock", "Tokyo clock")], {
      removed: false,
      committed: false,
      building: "t-7",
    });
    expect(await removePanel(deps, "tokyo-clock")).toEqual({
      removed: false,
      why: "building",
      title: "Tokyo clock",
      task: { id: "t-7", key: "INF-7", title: "Build the clock" },
    });
    expect(settings.getLayout().placements).toEqual({
      "tokyo-clock": { x: "left", y: "bottom" },
    });
    expect(feed()).toEqual([]);
  });

  it("removes nothing for a runbook's panel or an id that is no panel", async () => {
    const desk = view("desk-reading", "Reading", {
      source: "installed",
      by: "Reading desk",
      runbook: "desk",
    });
    const { deps, asked, feed } = setup([desk], { removed: true, committed: true });
    expect(await removePanel(deps, "desk-reading")).toEqual({ removed: false, why: "runbook" });
    expect(await removePanel(deps, "../etc")).toEqual({ removed: false, why: "unknown" });
    expect(asked).toEqual([]);
    expect(feed()).toEqual([]);
  });
});

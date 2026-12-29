import type { AddedPanelView } from "@shared/addedItems";
import type { ThisMac } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import type { MineItem, ShareRequest } from "@shared/listingShare";
import type { Listing } from "@shared/listings";
import type { RunbookView } from "@shared/runbooks";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { fakeBridge } from "./bridge";
import { afterNextFrame, button, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { foundIn } from "./sharedList";
import { openSize, openWindow } from "./window";

/**
 * Settings, Community in tabs (its approved plan: "Find, Added, Mine, and
 * GitHub, Discord and X ... opens on Find, then on the tab last used until
 * the window closes"): what each tab says of one item in every state, its
 * buttons, its address as a link and its keys. What the home answers is
 * given here; the journeys drive the tabs against a real home.
 */

const listing = (id: string, change: Partial<Listing> = {}): Listing => ({
  id,
  kind: "panel",
  name: id.replaceAll("-", " "),
  description: `What ${id} is for.`,
  author: "ana-r",
  repository: "https://github.com/ana-r/desk",
  repositoryId: 123_456_789,
  folder: id,
  license: "MIT",
  versions: [
    { version: "1.0.0", commit: "a".repeat(40), listedOn: "2026-12-20" },
    { version: "1.2.0", commit: "b".repeat(40), listedOn: "2026-12-24" },
  ],
  ...change,
});

const from = (id: string, version: string, commit?: string) => ({
  id,
  author: "ana-r",
  source: `https://github.com/ana-r/desk/${id}`,
  version,
  ...(commit ? { commit } : {}),
});

const LISTED = [
  listing("tokyo-clock", { author: "octo", repository: "https://github.com/octo/clock" }),
  listing("older-clock"),
  listing("newest-clock"),
  listing("free-clock"),
];

const PANELS: AddedPanelView[] = [
  {
    title: "older clock",
    added: { ...from("older-clock", "1.0.0", "a".repeat(40)), update: "1.2.0" },
  },
  { title: "newest clock", added: from("newest-clock", "1.2.0", "b".repeat(40)) },
  {
    title: "bad clock",
    added: { ...from("bad-clock", "1.0.0"), withdrawn: "harmful", stopped: true },
  },
  { title: "folder clock", added: { ...from("folder-clock", "1.0.0"), source: "/work/clock" } },
];

/** Every way an item of the person's own can stand, with the line it draws and its buttons; one the list holds opens its page by its name. */
const MINE: [MineItem, string, string[]][] = [
  [
    { kind: "panel", id: "tokyo-clock", name: "Tokyo", stands: "shared", version: "1.2.0" },
    "Shared as version 1.2.0.",
    ["Tokyo", "Share a new version of Tokyo", "Take Tokyo back"],
  ],
  [
    { kind: "panel", id: "drafts", name: "Drafts", stands: "unshared" },
    "Not shared.",
    ["Share Drafts"],
  ],
  [
    { kind: "panel", id: "back", name: "Back", stands: "taken-back", version: "1.0.0" },
    "You took it back. People who added it keep their copy.",
    ["Back", "Share a new version of Back"],
  ],
  [
    { kind: "panel", id: "sharing", name: "Sharing", stands: "unshared", open: "share" },
    "Being shared. A card asks you before anything is public.",
    [],
  ],
  [
    { kind: "panel", id: "bad", name: "Bad", stands: "harmful", version: "1.0.0" },
    "Withdrawn from Community as harmful.",
    ["Bad"],
  ],
  [
    { kind: "panel", id: "lost", name: "Lost", stands: "gone", version: "1.0.0" },
    "Its files are gone from your repository, so Community no longer offers it.",
    ["Lost", "Share a new version of Lost"],
  ],
  [
    { kind: "panel", id: "whose", name: "Whose", stands: "signed-out" },
    "Sign in to GitHub in Settings to see whether it is shared.",
    ["Share Whose"],
  ],
];

const active = () => document.activeElement as HTMLElement;
const tab = (name: string) => page.getByRole("tab", { name, exact: true });
const panel = (id: string) => shown(`[data-community-panel="${id}"]:not([hidden])`);
const chosen = () =>
  document.querySelector<HTMLElement>('[data-community-tab][aria-selected="true"]')?.dataset
    .communityTab;
const names = (root: Element) =>
  [...root.querySelectorAll("button")].map(
    (one) => one.getAttribute("aria-label") ?? one.textContent,
  );

test("Community's tabs: find, what was added, what the person made, and the project's pages", async () => {
  const home = freshHome();
  const bridge = fakeBridge(home);
  const opened: string[] = [];
  bridge.answer("inf:app:open-external", (url) => {
    opened.push(url);
    return { ok: true };
  });
  bridge.answer("inf:settings:listings:find", (ask) =>
    foundIn(
      {
        state: "ready",
        readAt: Date.now(),
        listings: LISTED,
        added: ["newest-clock"],
        behind: ["older-clock"],
        mine: ["tokyo-clock"],
      },
      ask,
    ),
  );
  let mine: MineItem[] = [];
  bridge.answer("inf:settings:listings:mine", () => mine);
  let panels: AddedPanelView[] = [];
  bridge.answer("inf:settings:added-panels:get", () => panels);
  await openSize();
  await openWindow(bridge);
  const openCommunity = async () => {
    await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
    await userEvent.click(tab("Community"));
  };
  const leave = () => useShellStore.getState().setView("home");

  // It opens on Find; the arrows move through the tabs and Home and End reach its ends.
  await openCommunity();
  await panel("find");
  const strip = await shown('[role="tablist"][aria-label="Community"]');
  expect([...strip.querySelectorAll('[role="tab"]')].map((one) => one.textContent)).toEqual([
    "Find",
    "Added",
    "Mine",
    "GitHub, Discord and X",
  ]);
  strip.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  for (const [key, id] of [
    ["{ArrowRight}", "added"],
    ["{ArrowRight}", "mine"],
    ["{End}", "links"],
    ["{Home}", "find"],
    ["{ArrowRight}", "added"],
  ] as const) {
    await userEvent.keyboard(key);
    await panel(id);
    expect(active().dataset.communityTab).toBe(id);
    expect(document.querySelectorAll("[data-community-panel]:not([hidden])")).toHaveLength(1);
  }

  // Nothing added and nothing made: each list says so.
  const empty = await panel("added");
  await expect.poll(() => empty.textContent).toContain("You added no panels yet.");
  expect(empty.textContent).toContain("You added no runbooks yet.");
  await userEvent.click(tab("Mine"));
  await expect
    .poll(async () => (await panel("mine")).textContent)
    .toContain("You made no panels yet. Ask the first mate to make one.");
  expect((await panel("mine")).textContent).toContain(
    "You made no runbooks yet. Ask the first mate to make one.",
  );

  // Left and opened again, it is on the tab last used, with what changed meanwhile.
  leave();
  mine = MINE.map(([item]) => item);
  panels = PANELS;
  bridge.answer("inf:settings:runbooks:get", [
    ...(home["inf:settings:runbooks:get"] as RunbookView[]),
    {
      id: "standup-notes",
      name: "Standup notes",
      description: "One morning note.",
      enabled: true,
      source: "installed",
      added: from("standup-notes", "1.0.0"),
    },
  ]);
  await openCommunity();
  expect(chosen()).toBe("mine");

  // Mine: each state's line, and only the buttons that state can take.
  for (const [item, line, buttons] of MINE) {
    const row = await shown(`[data-setting="community-mine-panel-${item.id}"]`);
    expect(row.querySelector("[data-mine-stands]")?.textContent, item.id).toBe(line);
    expect(names(row), item.id).toEqual(buttons);
  }

  // Its page opens from its name by keys, and Escape goes back to it (the item page's approved plan).
  const mineTitle = button(
    await shown('[data-setting="community-mine-panel-tokyo-clock"]'),
    "Tokyo",
  );
  mineTitle.focus();
  await userEvent.keyboard("{Enter}");
  await shown('[data-community-item="tokyo-clock"]');
  await userEvent.keyboard("{Escape}");
  await expect.poll(active).toBe(mineTitle);
  expect(chosen()).toBe("mine");

  // Take back asks the item's share task, by keys; the row then says so and keeps the focus.
  const asked: ShareRequest[] = [];
  bridge.answer("inf:settings:share", (request) => {
    asked.push(request);
    mine = mine.map((one) =>
      one.id === request.id ? { ...one, open: request.ask ?? "share" } : one,
    );
    return { started: true, taskId: "t-share", title: "Take back Tokyo", already: false };
  });
  const tokyo = () => shown('[data-setting="community-mine-panel-tokyo-clock"]');
  button(await tokyo(), "Take Tokyo back").focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(async () => (await tokyo()).textContent)
    .toContain("Being taken back. A card asks you before anything changes.");
  expect(asked).toEqual([{ kind: "panel", id: "tokyo-clock", ask: "take-back" }]);
  expect(names(await tokyo())).toEqual(["Tokyo"]);
  await expect.poll(() => active().dataset.mineOpen).toBe("take-back");

  // Its task closes: the public list is asked for again, and the row follows it.
  const reads = bridge.requests("inf:settings:listings:find").length;
  mine = mine.map(({ open: _, ...one }) =>
    one.id === "tokyo-clock" ? { ...one, stands: "taken-back" } : one,
  );
  useShellStore.setState({ crewActivity: { "t-share": "running" } });
  await afterNextFrame();
  useShellStore.setState({ crewActivity: {} });
  await expect
    .poll(async () => (await tokyo()).textContent)
    .toContain("You took it back. People who added it keep their copy.");
  await expect
    .poll(() => bridge.requests("inf:settings:listings:find").slice(reads))
    .toContainEqual([{ words: "", each: true, read: "newest" }]);

  // A press that starts nothing says why, and keeps the button.
  bridge.answer("inf:settings:share", { started: false, why: "could-not-start" });
  mine = MINE.map(([item]) => item);
  await userEvent.click(tab("Find"));
  await userEvent.click(tab("Mine"));
  await expect.poll(async () => names(await tokyo())).toContain("Take Tokyo back");
  button(await tokyo(), "Take Tokyo back").click();
  await expect
    .poll(async () => (await tokyo()).querySelector("[data-share-said]")?.textContent)
    .toBe("Taking it back could not start. Try again.");

  // Added: each item's address is a link to the files of the version added; a folder's is not one.
  await userEvent.click(tab("Added"));
  const added = (id: string) => shown(`[data-setting="community-added-${id}"]`);
  const older = await added("older-clock");
  expect(older.querySelector("[data-added-from]")?.textContent).toBe(
    "By ana-r · github.com/ana-r/desk/older-clock · version 1.0.0",
  );
  const link = button(older, "github.com/ana-r/desk/older-clock");
  expect(getComputedStyle(link).textDecorationLine).toBe("underline");
  link.focus();
  await userEvent.keyboard("{Enter}");
  // One whose record names no commit opens its folder as it is now.
  button(await added("bad-clock"), "github.com/ana-r/desk/bad-clock").click();
  await expect
    .poll(() => opened)
    .toEqual([
      `https://github.com/ana-r/desk/tree/${"a".repeat(40)}/older-clock`,
      "https://github.com/ana-r/desk/tree/HEAD/bad-clock",
    ]);
  expect(names(await added("folder-clock"))).toEqual(["Remove folder clock"]);
  expect(names(await added("newest-clock"))).toEqual([
    "newest clock",
    "github.com/ana-r/desk/newest-clock",
    "Remove newest clock",
  ]);
  await added("standup-notes");

  // Turn back on, and Remove, which asks once and gives its focus back.
  bridge.answer("inf:settings:added:turn-on", (id) => {
    panels = panels.map((one) =>
      one.added.id === id ? { ...one, added: from("bad-clock", "1.0.0") } : one,
    );
    return { ok: true };
  });
  button(await added("bad-clock"), "Turn bad clock back on").click();
  await expect
    .poll(async () => names(await added("bad-clock")))
    .toEqual(["github.com/ana-r/desk/bad-clock", "Remove bad clock"]);
  bridge.answer("inf:settings:added-panels:remove", (id) => {
    panels = panels.filter((one) => one.added.id !== id);
    return panels;
  });
  const remove = button(await added("bad-clock"), "Remove bad clock");
  remove.focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => active().dataset.runbookRemoveConfirm).toBe("");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => active().dataset.addedRemove).toBe("bad-clock");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => active().dataset.runbookRemoveConfirm).toBe("");
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => document.querySelector('[data-setting="community-added-bad-clock"]'))
    .toBeNull();

  // Find: the person's own item says Mine, an added one Added or Update, and any other offers Add.
  await userEvent.click(tab("Find"));
  const found = (id: string) => shown(`[data-shared-item="${id}"]`);
  const own = await found("tokyo-clock");
  expect(own.textContent).toContain("Mine");
  expect(own.querySelectorAll("button")).toHaveLength(1);
  expect((await found("newest-clock")).textContent).toContain("Added");
  button(await found("free-clock"), "Add free clock");
  bridge.answer("inf:settings:added:update", { went: "refused" });
  button(await found("older-clock"), "Update older clock to version 1.2.0").click();
  await expect
    .poll(async () => (await found("older-clock")).querySelector('[role="alert"]')?.textContent)
    .toBe(m.settingsAddedUpdateFailed());
  expect(bridge.requests("inf:settings:added:update")).toEqual([["older-clock"]]);

  // A first mate's computer that has the lists but not these tabs keeps Find, and is never asked for the rest.
  const askedMine = bridge.requests("inf:settings:listings:mine").length;
  const view: ThisMac = {
    role: "view",
    deviceId: "air",
    name: "Mac mini",
    address: "192.168.1.20",
    joinedAt: Date.now() - 3_600_000,
    contact: "in-reach",
    readOnly: null,
    heardAt: Date.now(),
    caughtUp: 0,
    communityTabsNeedUpdateThere: true,
  };
  bridge.push("inf:devices:this-mac", view);
  await userEvent.click(tab("Added"));
  expect((await shown('[data-community-older="added"]')).textContent).toBe(
    "Update Infinitary on Mac mini to see what you added and made.",
  );
  await userEvent.click(tab("Mine"));
  await shown('[data-community-older="mine"]');
  await userEvent.click(tab("Find"));
  await found("free-clock");
  expect(bridge.requests("inf:settings:listings:mine")).toHaveLength(askedMine);
});

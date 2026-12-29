import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import type { Listing } from "@shared/listings";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  authorDesk,
  DESK,
  itemFiles,
  listed,
  listedHarness,
} from "../../../tests/helpers/listedAdds";
import { manifest, PANEL } from "../../../tests/helpers/pluginInstallerHarness";
import { withdrawnCardId } from "./addedListings";
import { consentCardId } from "./pluginInstaller";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * The approved registry plan's part "updates-and-withdrawals" (INF-17153):
 * what a read of the public list does to items already added, on the real
 * installer, records, list reader and git. The rules that hold in every case
 * are in listedUpdates.bounded.test.ts.
 */

const CLOCK = "tokyo-clock";
const NOTES = "standup-notes";

type Desk = ReturnType<typeof authorDesk>;
type Harness = Awaited<ReturnType<typeof listedHarness>>;
let open: Harness[] = [];
afterEach(() => {
  for (const h of open) h.personal.dispose();
  open = [];
});

async function start() {
  const desk = authorDesk();
  const h = await listedHarness(desk.dir);
  open.push(h);
  return { desk, h };
}

async function press(h: Harness, card: string, action: string) {
  h.supervisor.cardActions.act(card, action);
  await h.settled();
}

async function addNotes(h: Harness, desk: Desk): Promise<Listing> {
  const listing = listed("runbook", NOTES, [
    ["1.0.0", desk.commit(NOTES, itemFiles("runbook", NOTES, "1.0.0", "one"))],
  ]);
  h.list(listing);
  await h.installer.install({ source: "listed", spec: NOTES });
  await press(h, consentCardId(NOTES), "add");
  return listing;
}

async function addClock(h: Harness, desk: Desk): Promise<Listing> {
  const listing = listed("panel", CLOCK, [
    ["1.0.0", desk.commit(CLOCK, itemFiles("panel", CLOCK, "1.0.0", "one"))],
  ]);
  h.list(listing);
  await h.installer.install({ source: "listed", spec: CLOCK });
  await press(h, consentCardId(CLOCK), "add");
  return listing;
}

const newer = (listing: Listing, version: string, commit: string): Listing => ({
  ...listing,
  versions: [...listing.versions, { version, commit, listedOn: "2026-12-25" }],
});
const mark = (h: Harness, id: string) =>
  readFileSync(join(h.paths.pluginsDir, id, "mark.txt"), "utf8");
const notes = (h: Harness) =>
  h.events.flatMap((event) => (event.type === "firstmate_note" ? [event.text] : []));

describe("a newer listed version", () => {
  it("is one Activity line and a mark, never a card or an update by itself", async () => {
    const { desk, h } = await start();
    const listing = await addNotes(h, desk);
    const two = desk.commit(NOTES, itemFiles("runbook", NOTES, "1.1.0", "two"));
    h.list(newer(listing, "1.1.0", two));
    await h.read();
    await h.read();
    // An older answer from GitHub's cache forgets nothing the person was told.
    h.list(listing);
    await h.read();
    h.list(newer(listing, "1.1.0", two));
    await h.read();
    expect(notes(h)).toEqual([
      '"Standup notes" has a newer version in Community, 1.1.0. Update it in Settings.',
    ]);
    expect(h.cards()).toEqual([]);
    expect(mark(h, NOTES)).toBe("one");
    expect(h.books.list().find((book) => book.id === NOTES)?.added).toEqual({
      id: NOTES,
      author: "ana-r",
      source: `${DESK}/${NOTES}`,
      version: "1.0.0",
      commit: listing.versions[0]?.commit,
      update: "1.1.0",
    });
  });

  it("shows each changed file of a runbook before and after, and keeps a switch its owner turned off", async () => {
    const { desk, h } = await start();
    const listing = await addNotes(h, desk);
    h.books.set(NOTES, false);
    const long = "Read the board first.\n".repeat(2000);
    const files = {
      ...itemFiles("runbook", NOTES, "1.1.0", "one"),
      "guide.md": "Gather yesterday and <b>today</b>.\n",
      "extra.md": "Name each blocker.\n",
      "long.md": long,
    };
    h.list(newer(listing, "1.1.0", desk.commit(NOTES, files)));
    await h.read();
    expect(await h.installer.update(NOTES)).toEqual({ went: "asking", card: consentCardId(NOTES) });
    const [card] = h.cards();
    expect(card?.title).toBe("Update Standup notes?");
    expect(card?.actions.map((action) => action.label)).toEqual(["Update it", "Keep the old one"]);
    const body = card?.body ?? "";
    expect([...body.matchAll(/data-inf-changed-file="([^"]+)"/g)].map((one) => one[1])).toEqual([
      "extra.md",
      "guide.md",
      "long.md",
      "runbook.json",
    ]);
    expect(body).toContain(
      "<blockquote data-inf-before>Gather yesterday.\n</blockquote><blockquote data-inf-after>Gather yesterday and &lt;b&gt;today&lt;/b&gt;.\n</blockquote>",
    );
    expect(body).toContain("<pre>Name each blocker.\n</pre>");
    // A file past what a card shows is named, said not shown and linked at the listed commit.
    expect(body).toContain(m.cardUpdateFileUnshown());
    expect(body).toMatch(new RegExp(`${DESK}/blob/[0-9a-f]{40}/${NOTES}/long\\.md`));

    await press(h, consentCardId(NOTES), "decline");
    expect(mark(h, NOTES)).toBe("one");
    expect(existsSync(join(h.paths.pluginsDir, NOTES, "extra.md"))).toBe(false);
    expect(h.records.view(NOTES)?.update).toBe("1.1.0");

    await h.installer.update(NOTES);
    await press(h, consentCardId(NOTES), "add");
    expect(readFileSync(join(h.paths.pluginsDir, NOTES, "extra.md"), "utf8")).toBe(
      "Name each blocker.\n",
    );
    expect(h.records.view(NOTES)).toMatchObject({ version: "1.1.0" });
    expect(h.records.view(NOTES)?.update).toBeUndefined();
    expect(h.books.isOn(NOTES)).toBe(false);
    expect(h.feed().at(-1)).toBe('Updated "Standup notes", a runbook by ana-r, to 1.1.0');
  });

  // Review finding: long files with one changed line each were left unshown, as if their unchanged lines were shown too.
  it("shows a small edit in every one of many long files", async () => {
    const { desk, h } = await start();
    const names = Array.from({ length: 8 }, (_, at) => `part-${at}.md`);
    const long = (first: string) => `${first}\n${"Read the board first.\n".repeat(600)}`;
    const files = (version: string) => ({
      ...itemFiles("runbook", NOTES, version, "one"),
      ...Object.fromEntries(names.map((name) => [name, long(`${name} in ${version}`)])),
    });
    const listing = listed("runbook", NOTES, [["1.0.0", desk.commit(NOTES, files("1.0.0"))]]);
    h.list(listing);
    await h.installer.install({ source: "listed", spec: NOTES });
    await press(h, consentCardId(NOTES), "add");
    h.list(newer(listing, "1.1.0", desk.commit(NOTES, files("1.1.0"))));
    await h.read();
    await h.installer.update(NOTES);
    const body = h.cards()[0]?.body ?? "";
    for (const name of names) expect(body).toContain(`<blockquote data-inf-after>${name} in 1.1.0`);
    expect(body).toContain(m.cardUpdateFileCut());
    expect(body).not.toContain(m.cardUpdateFileUnshown());
  });

  it("says a refused update changed nothing, and that no answer from the list is one", async () => {
    const { desk, h } = await start();
    const listing = await addClock(h, desk);
    h.list(newer(listing, "1.1.0", "0".repeat(40)));
    await h.read();
    expect(await h.installer.update(CLOCK)).toEqual({ went: "refused" });
    h.state.index = null;
    expect(await h.installer.update(CLOCK)).toEqual({ went: "refused" });
    expect(mark(h, CLOCK)).toBe("one");
  });
});

describe("a withdrawn listing", () => {
  it("found harmful, stops its panel and runbook and says why on one card each", async () => {
    const { desk, h } = await start();
    const clock = await addClock(h, desk);
    const book = await addNotes(h, desk);
    expect(h.installed().map((panel) => panel.id)).toEqual([CLOCK]);
    expect(h.books.firstmateGuide(NOTES).text).toContain("Gather yesterday.");
    const harmful = [clock, book].map((one) => ({
      ...one,
      withdrawn: { reason: "harmful" as const },
    }));
    h.list(...harmful);
    await h.read();
    await h.read();
    expect(h.installed()).toEqual([]);
    expect(h.books.isOn(NOTES)).toBe(false);
    expect(
      h
        .cards()
        .map((card) => card.id)
        .sort(),
    ).toEqual([withdrawnCardId(CLOCK), withdrawnCardId(NOTES)].sort());
    expect(() => h.books.firstmateGuide(NOTES)).toThrow();
    expect(() => h.books.crewPart(NOTES)).toThrow("Standup notes is stopped");
    // Neither its switch nor another add serves it: only its owner's Turn back on.
    expect(() => h.books.set(NOTES, true)).toThrow(m.settingsAddedStopped());
    expect(await h.installer.install({ source: "listed", spec: CLOCK })).toContain("Not added");

    await h.added.turnOn(CLOCK);
    await h.read();
    expect(h.installed().map((panel) => panel.id)).toEqual([CLOCK]);
    expect(h.cards().map((card) => card.id)).toEqual([withdrawnCardId(NOTES)]);
    expect(h.records.view(CLOCK)).toMatchObject({ withdrawn: "harmful" });

    await h.installer.install({ source: "path", spec: NOTES, action: "remove" });
    expect(h.cards()).toEqual([]);
    expect(existsSync(join(h.paths.pluginsDir, NOTES))).toBe(false);
  });

  it("taken back by its author or gone, changes nothing but its row", async () => {
    const { desk, h } = await start();
    const clock = await addClock(h, desk);
    const book = await addNotes(h, desk);
    h.list(
      { ...clock, withdrawn: { reason: "author" } },
      { ...book, withdrawn: { reason: "gone" } },
    );
    await h.read();
    expect(h.records.view(CLOCK)?.withdrawn).toBe("author");
    expect(h.records.view(NOTES)?.withdrawn).toBe("gone");
    expect(h.installed().map((panel) => panel.id)).toEqual([CLOCK]);
    expect(h.books.isOn(NOTES)).toBe(true);
    expect(h.cards()).toEqual([]);
    expect(notes(h)).toEqual([]);
  });
});

it("leaves an item added by its address as it was, whatever the list says of its repository", async () => {
  const { desk, h } = await start();
  const one = desk.commit("", itemFiles("runbook", NOTES, "1.0.0", "one"));
  await h.installer.install({ source: "git", spec: DESK });
  await press(h, consentCardId(NOTES), "add");
  const row = h.records.view(NOTES);
  const two = desk.commit("", itemFiles("runbook", NOTES, "1.1.0", "two"));
  for (const withdrawn of [undefined, { reason: "harmful" as const }]) {
    h.list({
      ...listed(
        "runbook",
        NOTES,
        [
          ["1.0.0", one],
          ["1.1.0", two],
        ],
        { folder: undefined },
      ),
      ...(withdrawn ? { withdrawn } : {}),
    });
    await h.read();
  }
  expect(h.records.view(NOTES)).toEqual(row);
  expect(row).toEqual({ id: NOTES, author: "Ana", source: DESK, version: "1.0.0" });
  expect(h.books.isOn(NOTES)).toBe(true);
  expect(h.books.firstmateGuide(NOTES).text).toContain("Gather yesterday.");
  expect(h.cards()).toEqual([]);
  expect(notes(h)).toEqual([]);
});

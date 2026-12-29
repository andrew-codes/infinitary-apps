import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import type { Listing } from "@shared/listings";
import { expect, it, vi } from "vitest";
import { authorDesk, itemFiles, listed, listedHarness } from "../../../tests/helpers/listedAdds";
import { manifest, PANEL } from "../../../tests/helpers/pluginInstallerHarness";
import { withdrawnCardId } from "./addedListings";
import { consentCardId } from "./pluginInstaller";
import { PluginRecords } from "./pluginRecords";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * The approved registry plan's three rules for the part
 * "updates-and-withdrawals" (INF-17153), each over every case up to a bound
 * on the real installer, records, list reader, panel host and git.
 */

type Harness = Awaited<ReturnType<typeof listedHarness>>;

const READS = ["tasks.board", "feed.recent"] as const;
const READ_LINES = { "tasks.board": m.panelReadsTasks, "feed.recent": m.panelReadsActivity };
const REACHES: (typeof READS)[number][][] = [[], [READS[0]], [READS[1]], [...READS]];

/** What of `READS` the item's panel is served now. */
function served(h: Harness, id: string): string[] {
  const panel = h
    .installed()
    .find((one) => one.id === id || (one.runbook && one.id.startsWith(id)));
  return [...(panel?.reads ?? [])].sort();
}

function reachFiles(kind: "panel" | "runbook", id: string, version: string, reads: string[]) {
  const panel = {
    "manifest.json": manifest({ version, sql: undefined, reads }),
    "panel.tsx": PANEL,
  };
  if (kind === "panel") return panel;
  return {
    ...itemFiles("runbook", id, version, version),
    "runbook.json": JSON.stringify({
      id,
      name: "Standup notes",
      description: "Gathers yesterday into one note.",
      author: "Ana",
      version,
      firstmate: "guide.md",
      panels: ["board"],
    }),
    "board/manifest.json": panel["manifest.json"],
    "board/panel.tsx": panel["panel.tsx"],
  };
}

it.each(["panel", "runbook"] as const)(
  "never widens what a %s reaches without a card naming the new reach",
  { timeout: 120_000 },
  async (kind) => {
    const desk = authorDesk();
    const h = await listedHarness(desk.dir);
    let cases = 0;
    try {
      for (const before of REACHES)
        for (const after of REACHES) {
          const id = `item-${kind}-${cases++}`;
          const label = `[${before}] to [${after}]`;
          const commit = (version: string, reads: string[]) =>
            desk.commit(id, reachFiles(kind, id, version, reads));
          const one = commit("1.0.0", before);
          h.list(listed(kind, id, [["1.0.0", one]]));
          await h.installer.install({ source: "listed", spec: id });
          h.supervisor.cardActions.act(consentCardId(id), "add");
          await h.settled();
          expect(served(h, id), label).toEqual([...before].sort());

          h.list(
            listed(kind, id, [
              ["1.0.0", one],
              ["1.1.0", commit("1.1.0", after)],
            ]),
          );
          await h.read();
          expect(served(h, id), `${label}: listed only`).toEqual([...before].sort());

          await h.installer.update(id);
          const card = h.cards().find((each) => each.id === consentCardId(id));
          const wider = after.filter((read) => !before.includes(read));
          if (wider.length > 0) {
            expect(card, `${label}: a card asks`).toBeDefined();
            const body = card?.body.toLowerCase() ?? "";
            for (const read of wider)
              expect(body, `${label}: names ${read}`).toContain(READ_LINES[read]().toLowerCase());
          }
          // Until the click, what serves is no more than what was agreed to.
          if (card) expect(served(h, id), `${label}: while it asks`).toEqual([...before].sort());
          // A panel asks only when its reach changes; a runbook always asks.
          const same = String([...before].sort()) === String([...after].sort());
          expect(card === undefined, `${label}: went in unasked`).toBe(kind === "panel" && same);
          if (card) {
            h.supervisor.cardActions.act(card.id, "add");
            await h.settled();
          }
          expect(served(h, id), `${label}: updated`).toEqual([...after].sort());
          expect(h.records.get(id)?.version, label).toBe("1.1.0");
        }
      expect(cases).toBe(16);
    } finally {
      h.personal.dispose();
    }
  },
);

const EVENTS = [
  "listed",
  "newer",
  "harmful",
  "withdrawn by its author",
  "gone",
  "off the list",
  "turn back on",
  "switch on",
  "update",
] as const;
type Event = (typeof EVENTS)[number];
const LENGTH = 3;

function sequences(length: number): Event[][] {
  if (length === 0) return [[]];
  return sequences(length - 1).flatMap((head) => EVENTS.map((event) => [...head, event]));
}

/** Every file of the kept copy, by name and content. */
function filesOf(h: Harness, id: string): string {
  const root = join(h.paths.pluginsDir, id);
  const hash = createHash("sha256");
  for (const name of readdirSync(root, { recursive: true, encoding: "utf8" }).sort()) {
    hash.update(name);
    hash.update(readFileSync(join(root, name)));
  }
  return hash.digest("hex");
}

it.each(["panel", "runbook"] as const)(
  "a withdrawal only ever pauses a %s, and a paused one serves nothing until turned back on",
  { timeout: 300_000 },
  async (kind) => {
    const desk = authorDesk();
    const h = await listedHarness(desk.dir);
    const id = `item-${kind}`;
    const commits = {
      one: desk.commit(id, itemFiles(kind, id, "1.0.0", "one")),
      two: desk.commit(id, itemFiles(kind, id, "1.1.0", "two")),
    };
    const one = listed(kind, id, [["1.0.0", commits.one]]);
    const both = listed(kind, id, [
      ["1.0.0", commits.one],
      ["1.1.0", commits.two],
    ]);
    const answers: Partial<Record<Event, Listing[]>> = {
      listed: [one],
      newer: [both],
      harmful: [{ ...both, withdrawn: { reason: "harmful" } }],
      "withdrawn by its author": [{ ...both, withdrawn: { reason: "author" } }],
      gone: [{ ...both, withdrawn: { reason: "gone" } }],
      "off the list": [],
    };
    const serves = () =>
      kind === "panel" ? h.installed().some((panel) => panel.id === id) : h.books.isOn(id);
    /** Which of the first mate's two reads of a runbook's text answer. */
    const reads = () =>
      [() => h.books.firstmateGuide(id).text, () => h.books.crewPart(id).sections[0]?.text].map(
        (read) => {
          try {
            return read();
          } catch {
            return "refused";
          }
        },
      );
    const fresh = async () => {
      if (h.records.get(id)?.version !== "1.0.0") {
        if (h.records.get(id)) await h.installer.uninstall(id);
        h.list(one);
        await h.installer.install({ source: "listed", spec: id });
        h.supervisor.cardActions.act(consentCardId(id), "add");
        await h.settled();
      }
      for (const card of h.cards()) h.supervisor.cards.hostCards.withdrawHostCard(card.id, "test");
      h.records.setListingState(id, {});
      h.list(one);
      await h.personal.refresh();
    };
    let cases = 0;
    let pauses = 0;
    try {
      for (const events of sequences(LENGTH)) {
        cases++;
        await fresh();
        // The rule itself, kept apart from the code: a harmful mark pauses unless its owner already
        // answered that same mark, and only Turn back on ends a pause.
        let paused = false;
        let answered = false;
        let list: Event = "listed";
        let files = filesOf(h, id);
        for (const [at, event] of events.entries()) {
          const label = `${events.slice(0, at + 1).join(", ")}`;
          const answer = answers[event];
          if (answer) {
            list = event;
            h.list(...answer);
            await h.read();
            if (event === "harmful" && !answered) paused = true;
            // An index without the listing says nothing about it.
            if (event !== "harmful" && event !== "off the list") answered = false;
          } else if (event === "turn back on") {
            await h.added.turnOn(id);
            if (paused) answered = true;
            paused = false;
          } else if (event === "switch on") {
            try {
              if (kind === "runbook") h.books.set(id, true);
            } catch {
              expect(paused, `${label}: refused`).toBe(true);
            }
          } else {
            const updates = !paused && list === "newer" && h.records.get(id)?.version === "1.0.0";
            await h.installer.update(id);
            if (h.cards().some((card) => card.id === consentCardId(id)))
              h.supervisor.cardActions.act(consentCardId(id), "add");
            await h.settled();
            const now = filesOf(h, id);
            expect(now !== files, `${label}: files`).toBe(updates);
            files = now;
          }
          if (paused) pauses++;
          expect(filesOf(h, id), `${label}: files`).toBe(files);
          expect(serves(), `${label}: serves`).toBe(!paused);
          if (kind === "runbook")
            expect(reads(), `${label}: read by the first mate`).toEqual(
              paused
                ? ["refused", "refused"]
                : ["Gather yesterday.", "End each report with a line for the notes."],
            );
          expect(h.records.view(id)?.stopped === true, `${label}: row`).toBe(paused);
          expect(
            h.cards().some((card) => card.id === withdrawnCardId(id)),
            `${label}: card`,
          ).toBe(paused);
          // A start reads the same stop from the saved record alone.
          expect(new PluginRecords(h.db).stopped().has(id), `${label}: after a start`).toBe(paused);
        }
      }
      expect(cases).toBe(EVENTS.length ** LENGTH);
      expect(pauses).toBeGreaterThan(200);
    } finally {
      h.personal.dispose();
    }
  },
);

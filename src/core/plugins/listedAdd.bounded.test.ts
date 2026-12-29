import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { authorDesk, itemFiles, listed, listedHarness } from "../../../tests/helpers/listedAdds";
import { consentCardId } from "./pluginInstaller";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * The approved registry plan's rule for this part: "a registry add never keeps files from a commit
 * other than the one the index lists for that version". The index and the
 * repository are looked at only twice, at the ask and at the click, and each has few answers, so every
 * mix of them runs on the real installer, list reader and git, which a written spec of them would only
 * copy. Each commit's files carry its own mark, so what was kept says which it was. A second ask while
 * the card waits and a restart before the click are not among the mixes.
 *
 * A look at a listing (INF-17153's part "community-lists": a row's details read the item's files) runs
 * first in every mix, for the rule: looking at a listed item shows only the files of the commit its
 * listing names, and adds, stages and asks nothing.
 */

type Commit = "listed" | "other" | "nowhere";

/** What the index says when the first mate asks. */
const AT_ASK: Commit[] = ["listed", "nowhere"];
/** Which commit the repository hands over for the one asked for. */
const HANDED: ("asked" | "other")[] = ["asked", "other"];
/** What was already added by this listing: nothing, version 1.0.0 at other files, or an earlier version. */
const BEFORE = ["nothing", "same version, other files", "earlier version"] as const;
/** What the index says at the Add it click. */
const AT_CLICK = [
  "the same",
  "a newer version too",
  "other files for the version",
  "the version gone",
  "the listing gone",
  "withdrawn",
  "no answer",
  "a later kind of index",
] as const;

/** The click takes what its card showed only while the last answer it has still lists it. */
const STILL_LISTED: readonly string[] = [
  "the same",
  "a newer version too",
  "no answer",
  "a later kind of index",
];

describe("an add by a listing, over every mix of what the index and the repository say at the ask and at the click", () => {
  it.each(["panel", "runbook"] as const)(
    "keeps a %s only at the commit listed for its version",
    { timeout: 120_000 },
    async (kind) => {
      const desk = authorDesk();
      const h = await listedHarness(desk.dir);
      let cases = 0;
      let added = 0;
      try {
        for (const ask of AT_ASK)
          for (const handed of HANDED)
            for (const before of BEFORE)
              for (const click of AT_CLICK) {
                const id = `item-${kind}-${cases++}`;
                const label = `${ask}, handed ${handed}, ${before}, then ${click}`;
                const make = (version: string, mark: string) =>
                  desk.commit(id, itemFiles(kind, id, version, mark));
                const commits: Record<Commit | "earlier" | "newer", string> = {
                  earlier: make("0.9.0", "earlier"),
                  other: make("1.0.0", "other"),
                  listed: make("1.0.0", "listed"),
                  newer: make("1.1.0", "newer"),
                  nowhere: "0".repeat(40),
                };
                const one = (...versions: [string, string][]) => listed(kind, id, versions);
                const kept = () => {
                  const file = join(h.paths.pluginsDir, id, "mark.txt");
                  return existsSync(file) ? readFileSync(file, "utf8") : null;
                };
                const press = async () => {
                  if (h.cards().some((card) => card.id === consentCardId(id)))
                    h.supervisor.cardActions.act(consentCardId(id), "add");
                  await h.settled();
                };
                h.state.answers = (commit) => commit;
                if (before !== "nothing") {
                  h.list(
                    before === "earlier version"
                      ? one(["0.9.0", commits.earlier])
                      : one(["1.0.0", commits.other]),
                  );
                  await h.installer.install({ source: "listed", spec: id });
                  await press();
                }
                const had = {
                  nothing: null,
                  "same version, other files": "other",
                  "earlier version": "earlier",
                }[before];
                expect(kept(), `${label}: before`).toBe(had);

                h.list(one(["0.9.0", commits.earlier], ["1.0.0", commits[ask]]));
                if (handed === "other") h.state.answers = () => commits.other;
                // Any reading of the list marks a newer version on what is added, so it is read before the look.
                await h.read();
                const cardsBefore = h.cards().length;
                const recordBefore = h.records.get(id);
                const look = await h.installer.lookListed(id);
                const readable = ask === "listed" && handed === "asked";
                expect(look.state, `${label}: looked`).toBe(readable ? kind : "refused");
                if (look.state === "runbook")
                  expect(look.files.find((file) => file.name === "mark.txt")?.text, label).toBe(
                    "listed",
                  );
                if (look.state === "panel")
                  expect(look.reach.reads, label).toEqual(["tasks.board"]);
                expect(kept(), `${label}: looking kept nothing`).toBe(had);
                expect(h.records.get(id), `${label}: looking`).toEqual(recordBefore);
                expect(h.cards().length, `${label}: looking`).toBe(cardsBefore);

                const said = await h.installer.install({ source: "listed", spec: id });
                const asked =
                  ask === "listed" && handed === "asked" && before !== "same version, other files";
                expect(!said.startsWith("Not added"), `${label}: ${said}`).toBe(asked);

                const listedNow = one(["0.9.0", commits.earlier], ["1.0.0", commits[ask]]);
                const answers: Record<(typeof AT_CLICK)[number], () => void> = {
                  "the same": () => {},
                  "a newer version too": () =>
                    h.list({
                      ...listedNow,
                      versions: [...listedNow.versions, ...one(["1.1.0", commits.newer]).versions],
                    }),
                  "other files for the version": () => h.list(one(["1.0.0", commits.other])),
                  "the version gone": () => h.list(one(["0.9.0", commits.earlier])),
                  "the listing gone": () => h.list(),
                  withdrawn: () => h.list({ ...listedNow, withdrawn: { reason: "harmful" } }),
                  "no answer": () => {
                    h.state.index = null;
                  },
                  "a later kind of index": () => {
                    h.state.index = { version: 2, items: [] };
                  },
                };
                answers[click]();
                // A panel that asks for nothing new goes in at the ask, with no card and no click.
                const wentIn = asked && kind === "panel" && before === "earlier version";
                await press();
                const goes = asked && (wentIn || STILL_LISTED.includes(click));
                expect(kept(), label).toBe(goes ? "listed" : had);
                if (goes) added++;
                const record = h.records.get(id);
                expect(record?.pinned ?? null, label).toBe(
                  goes
                    ? commits.listed
                    : had === "other"
                      ? commits.other
                      : had === "earlier"
                        ? commits.earlier
                        : null,
                );
                expect(record?.listing?.version ?? null, label).toBe(
                  goes ? "1.0.0" : had === "other" ? "1.0.0" : had === "earlier" ? "0.9.0" : null,
                );
                expect(record?.pending ?? null, label).toBeNull();
              }
        // 2 × 2 × 3 × 8 mixes. A runbook goes in for 4 of the 8 clicks after nothing or an earlier
        // version; a panel does so after nothing, and after an earlier version at every one.
        expect(cases).toBe(96);
        expect(added).toBe(kind === "runbook" ? 8 : 12);
      } finally {
        h.personal.dispose();
      }
    },
  );
});

/**
 * The registry's rules over every case (docs/public-ci.md, "The registry"). The intent is the
 * approved registry plan's repo part (INF-17153, filed as INF-17176): "nothing merges without a
 * passing check and review of the exact commit; no job touches a pull request based on another
 * branch", "at most 3 an author and 60 in all a day", and the check's refusal of "any changed file
 * but one listing file, another author's listing and a listed version".
 */

import { describe, expect, it } from "vitest";
import {
  changedListing,
  changeRefusals,
  indexText,
  REVIEWS_PER_AUTHOR,
  REVIEWS_PER_DAY,
} from "../scripts/registry/rules.mjs";
import { reserve, settlePull } from "../scripts/registry/settle.mjs";
import { appeal } from "../scripts/registry/upkeep.mjs";
import { type Listing, listingSchema } from "../src/shared/listings";
import { FakeRegistry } from "./helpers/registryGitHub";

const author = { id: 583231, login: "octocat" };
const listed: Listing = {
  id: "tokyo-clock",
  kind: "panel",
  name: "Tokyo clock",
  description: "The time in Tokyo.",
  author: "octocat",
  repository: "https://github.com/octocat/tokyo-clock",
  repositoryId: 1296269,
  license: "MIT",
  versions: [
    {
      version: "1.0.0",
      commit: "7fd1a60b01f91b314f59955a4e4d4e80d8edf11d",
      listedOn: "2026-12-24",
    },
  ],
};

/** A seeded stream (mulberry32), so a failing case is the same case on every run. */
function seeded(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below) | 0;
  };
}

describe("a merge", () => {
  const states = ["open", "closed"];
  const bases = ["registry", "main", "release"];
  const checks = ["review", "takeback", "refused", "other commit"];
  const reviews = ["pass", "refused", "unavailable", "none"];
  const agreements = ["success", "failure", "pending", "none"];

  it("happens only for an open registry pull request whose exact commit passed, or takes a listing back, with the agreement; every case up to these", async () => {
    let cases = 0;
    let merged = 0;
    for (const state of states)
      for (const base of bases)
        for (const check of checks)
          for (const verdict of reviews)
            for (const agreement of agreements) {
              cases++;
              const hub = new FakeRegistry();
              const pull = hub.open(1, author, {
                "listings/tokyo-clock.json": JSON.stringify(listed),
              });
              pull.state = state;
              pull.base.ref = base;
              hub.statuses.set(
                pull.head.sha,
                agreement === "none"
                  ? []
                  : [{ context: "Contributor License Agreement", state: agreement }],
              );
              const main = hub.refs.main;
              const registry = hub.refs.registry;
              const head = check === "other commit" ? "b".repeat(40) : pull.head.sha;
              const checked = {
                action: check === "refused" || check === "takeback" ? check : "review",
                head,
                author: author.id,
                why: ["refused"],
                listing: listed,
              };
              const review = verdict === "none" ? null : { result: verdict, reason: "" };
              await settlePull({ gh: hub.client(), number: 1, checked, review });
              const judged = check === "takeback" || (check === "review" && verdict === "pass");
              const all =
                state === "open" && base === "registry" && judged && agreement === "success";
              const label = `${state} ${base} ${check} ${verdict} ${agreement}`;
              expect(hub.refs.registry !== registry, label).toBe(all);
              expect(hub.refs.main, label).toBe(main);
              if (state !== "open" || base !== "registry") expect(hub.writes, label).toEqual([]);
              if (all) merged++;
            }
    expect({ cases, merged }).toEqual({ cases: 384, merged: 5 });
  });

  it("never starts for a pull request on another base: no count, no label, no appeal", async () => {
    const hub = new FakeRegistry();
    hub.open(1, author, { "listings/tokyo-clock.json": "{}" }, { base: "main" });
    const gh = hub.client();
    const checked = {
      action: "review",
      head: hub.pulls.get(1)?.head.sha as string,
      author: author.id,
    };
    expect(await reserve({ gh, kind: "pull", number: 1, checked, day: "2026-12-24" })).toBe(
      "leave",
    );
    expect(await appeal({ gh, number: 1, commenter: author.id, body: "/appeal" })).toBe(false);
    expect(hub.writes).toEqual([]);
  });
});

// One request at a time: two at once are kept apart by GitHub's concurrency group, which
// tests/registry-workflow.test.ts holds and no check of this code reaches, so the rule over orders
// of requests is sampled here rather than model-checked.
describe("the day's cap", () => {
  it("is not passed by requests counted one at a time: 40 generated days, seed 3101", async () => {
    const next = seeded(3101);
    let waited = 0;
    for (let run = 0; run < 40; run++) {
      const hub = new FakeRegistry();
      const gh = hub.client();
      const authors = 1 + next(30);
      const granted = new Map<number, number>();
      let total = 0;
      for (let number = 1; number <= 90; number++) {
        const user = { id: 1 + next(authors), login: "someone" };
        const pull = hub.open(number, user, { "listings/tokyo-clock.json": "{}" });
        const go = await reserve({
          gh,
          kind: "pull",
          number,
          checked: { action: "review", head: pull.head.sha, author: user.id },
          day: "2026-12-24",
        });
        const room = (granted.get(user.id) ?? 0) < REVIEWS_PER_AUTHOR && total < REVIEWS_PER_DAY;
        expect(go, `run ${run} request ${number}`).toBe(room ? "review" : "wait");
        if (go === "review") {
          granted.set(user.id, (granted.get(user.id) ?? 0) + 1);
          total++;
        } else waited++;
      }
      expect([REVIEWS_PER_AUTHOR, REVIEWS_PER_DAY]).toEqual([3, 60]);
    }
    expect(waited).toBeGreaterThan(0);
  });
});

describe("a listing change", () => {
  const version = (n: number) => ({
    version: `${n}.0.0`,
    commit: String(n).repeat(40).slice(0, 40),
    listedOn: "2026-12-24",
  });

  it("is taken only when listed versions stay and a harmful mark is left alone: 2,000 generated changes, seed 8207", () => {
    const next = seeded(8207);
    const taken = { added: 0, takenBack: 0, refused: 0 };
    for (let run = 0; run < 2000; run++) {
      const reason = (["none", "author", "gone", "harmful"] as const)[next(4)] as string;
      const before = listingSchema.parse({
        ...listed,
        versions: Array.from({ length: 1 + next(3) }, (_, i) => version(i + 1)),
        ...(reason === "none" ? {} : { withdrawn: { reason } }),
      });
      let versions = before.versions.map((each) => ({ ...each }));
      const edit = next(5);
      if (edit === 1) versions = versions.slice(1);
      if (edit === 2)
        (versions[next(versions.length)] as { commit: string }).commit = "f".repeat(40);
      if (edit === 3) versions.reverse();
      const added = next(3);
      for (let i = 0; i < added; i++) versions.push(version(7 + i));
      const mark = (["none", "keep", "author", "gone"] as const)[next(4)] as string;
      const withdrawn =
        mark === "keep"
          ? before.withdrawn
          : mark === "none"
            ? undefined
            : { reason: mark as "author" | "gone" };
      const after = { ...before, versions, withdrawn };
      if (!withdrawn) delete after.withdrawn;
      const refused =
        changeRefusals({ id: before.id, listing: after, before, author: "OctoCat" }).length > 0;
      const label = `run ${run}: ${reason} edit ${edit} added ${added} mark ${mark}`;
      if (refused) {
        taken.refused++;
        continue;
      }
      expect(before.withdrawn?.reason, label).not.toBe("harmful");
      expect(after.versions.slice(0, before.versions.length), label).toEqual(before.versions);
      expect(after.withdrawn?.reason ?? "author", label).toBe("author");
      if (after.versions.length === before.versions.length + 1) taken.added++;
      else {
        expect(after.versions.length, label).toBe(before.versions.length);
        expect(after.withdrawn, label).toEqual({ reason: "author" });
        taken.takenBack++;
      }
    }
    expect(taken.added).toBeGreaterThan(0);
    expect(taken.takenBack).toBeGreaterThan(0);
    expect(taken.refused).toBeGreaterThan(0);
  });

  it("is one listing file, added or changed: every pairing of these paths and states", () => {
    const paths = [
      "listings/tokyo-clock.json",
      "listings/../index.json",
      "listings/a/b.json",
      "listings/Tokyo.json",
      "index.json",
      ".github/workflows/x.yml",
    ];
    const statuses = ["added", "modified", "removed", "renamed"];
    const one = paths.flatMap((filename) => statuses.map((status) => ({ filename, status })));
    for (const file of one) {
      const fine =
        file.filename === paths[0] && (file.status === "added" || file.status === "modified");
      expect("id" in changedListing([file]), `${file.status} ${file.filename}`).toBe(fine);
      for (const other of one) expect("refusal" in changedListing([file, other])).toBe(true);
    }
    expect("refusal" in changedListing([])).toBe(true);
  });

  it("indexes by id, whatever order the listings arrive in", () => {
    const other = { ...listed, id: "amber" };
    expect(indexText([listed, other])).toBe(indexText([other, listed]));
    expect(JSON.parse(indexText([listed, other])).listings.map((each: Listing) => each.id)).toEqual(
      ["amber", "tokyo-clock"],
    );
  });
});

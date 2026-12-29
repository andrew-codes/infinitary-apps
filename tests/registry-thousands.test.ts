/**
 * The registry's jobs at thousands of listings (docs/public-ci.md, "The registry"). The intent is the
 * approved Community plan's part "registry-thousands" (INF-19239, built as INF-19743): the nightly
 * check asks "in batches", looks at "part of the list each night when the whole does not fit, longest
 * unchecked first", commits "what it found as it goes" and leaves most of the hour's requests to other
 * workflows; "an answer it could not get never marks an item gone"; the hourly start stops once the
 * day's reviews are spent; a listing three days in line reaches a maintainer; and the index holds one
 * listing a line. GitHub is ./helpers/registryGitHub.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADDS_PATH } from "../scripts/registry/adds.mjs";
import { DETAILS_PATH, detailsText, type ItemDetails } from "../scripts/registry/details.mjs";
import { CHECKED_PATH, markGone } from "../scripts/registry/gone.mjs";
import {
  blobId,
  commentBody,
  INDEX_NOTICE_BYTES,
  indexText,
  listingPath,
  listingText,
} from "../scripts/registry/rules.mjs";
import { listingsAt, settlePull, settleReport } from "../scripts/registry/settle.mjs";
import { startDetails, sweep } from "../scripts/registry/upkeep.mjs";
import { type Listing, readListingIndex } from "../src/shared/listings";
import { manyDetails, manyListings, newestOf, publish, repositoryOf } from "./helpers/manyListings";
import { FakeRegistry } from "./helpers/registryGitHub";

/** What the captain approved: most of GitHub's standard 1,000 requests an hour stay for other workflows. */
const MOST_OF_THE_HOUR = 500;
const DAY_MS = 86_400_000;
const NOW = Date.parse("2026-12-26T18:00:00Z");
const DAY = "2026-12-26";

// The pauses before a retry are real seconds, and what is asked again is the same either way.
beforeEach(() => {
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((done: () => void) => {
    queueMicrotask(done);
    return 0;
  }) as unknown as typeof setTimeout);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const commitsOn = (hub: FakeRegistry) =>
  hub.writes.filter(({ method, path }) => method === "PATCH" && path.startsWith("/git/refs"))
    .length;
const listed = (hub: FakeRegistry) =>
  JSON.parse(hub.files()["index.json"] as string).listings as Listing[];
const markedGone = (hub: FakeRegistry) =>
  listed(hub)
    .filter((listing) => listing.withdrawn?.reason === "gone")
    .map(({ id }) => id);
const served = async () => true;

describe("the nightly check of 5,000 listings", () => {
  it("marks exactly the gone ones, commits as it goes, and leaves most of the hour's requests", async () => {
    const hub = new FakeRegistry();
    const listings = manyListings(5_000);
    publish(hub, listings);
    const at = (i: number) => listings[i] as Listing;
    // Deleted, made private, and a force push that dropped the listed commit, across the whole list.
    const deleted = [10, 1_400, 4_990].map(at);
    for (const each of deleted) hub.repositories.delete(new URL(each.repository).pathname.slice(1));
    const hidden = at(2_500);
    repositoryOf(hub, hidden).private = true;
    const dropped = at(3_700);
    repositoryOf(hub, dropped).branch = [
      { oid: "c".repeat(40), committedDate: "2026-12-20T10:00:00Z" },
    ];
    // Listed from a branch that is not the default one, which a clone holds.
    const elsewhere = at(600);
    repositoryOf(hub, elsewhere).branch = [
      { oid: "d".repeat(40), committedDate: "2026-12-20T10:00:00Z" },
    ];
    repositoryOf(hub, elsewhere).others = [
      { oid: newestOf(elsewhere), committedDate: "2026-12-01T10:00:00Z" },
    ];
    const cloned: string[] = [];
    const night = await markGone({
      gh: hub.client(),
      now: () => NOW,
      served: async (address, commit) => {
        cloned.push(address);
        return commit !== newestOf(dropped);
      },
    });
    const gone = [...deleted, hidden, dropped].map(({ id }) => id).sort();
    expect(markedGone(hub)).toEqual(gone);
    for (const id of gone)
      expect(JSON.parse(hub.files()[`listings/${id}.json`] as string).withdrawn).toEqual({
        reason: "gone",
      });
    expect(night).toMatchObject({ looked: 5_000, left: 0 });
    expect(cloned.sort()).toEqual([dropped.repository, elsewhere.repository].sort());
    expect(hub.requests.length).toBe(night.requests);
    expect(hub.requests.length).toBeLessThan(MOST_OF_THE_HOUR);
    expect(commitsOn(hub)).toBeGreaterThan(1);
    expect(hub.files()[CHECKED_PATH]).toBeUndefined();
  });

  // The approved discovery plan's part "list-facts" (INF-19767): "Keep INF-19743's request limits".
  it("keeps the adds, and merges and starts an hour, beside 5,000 entries for a few requests more", async () => {
    const hub = new FakeRegistry();
    const listings = manyListings(5_000);
    const entries = manyDetails(listings);
    publish(hub, listings, indexText(listings), { [DETAILS_PATH]: detailsText(entries) });
    const counted = new Map(listings.map(({ id }, i) => [id, { total: 10 + i, month: 10 }]));
    const answer = { through: "2026-12-25", flagged: 0, adds: counted };
    const night = await markGone({
      gh: hub.client(),
      served,
      adds: async () => answer,
      now: () => NOW,
    });
    expect(night).toMatchObject({ looked: 5_000, left: 0 });
    expect(night.requests).toBeLessThan(400);
    const lines = (path: string) => (hub.files()[path] as string).trimEnd().split("\n");
    expect(lines(ADDS_PATH)).toHaveLength(5_002);
    expect(lines(DETAILS_PATH)).toHaveLength(5_002);

    const asked = async (job: () => Promise<unknown>) => {
      const before = hub.requests.length;
      expect(await job()).toEqual(expect.anything());
      return hub.requests.length - before;
    };
    // The branch, the index and the details; the one listing with no entry is started besides.
    hub.refs.registry = hub.commit([hub.refs.registry as string], {
      ...Object.fromEntries(
        Object.entries(hub.files()).map(([path, content]) => [path, { content, mode: "100644" }]),
      ),
      [DETAILS_PATH]: { content: detailsText(entries.slice(1)), mode: "100644" },
    });
    expect(await asked(() => startDetails({ gh: hub.client(), now: NOW }))).toBe(4);
    expect(hub.dispatches).toEqual([{ details: entries[0]?.id }]);

    const [shape] = manyListings(1) as [Listing];
    const added = { ...shape, id: "tokyo-clock", author: "octocat" };
    const octocat = { id: 583231, login: "octocat" };
    const merge = async (number: number, listing: Listing, item?: ItemDetails) => {
      const pull = hub.open(number, octocat, {
        [listingPath(listing.id)]: listingText(listing),
      });
      const checked = { action: "review", head: pull.head.sha, author: octocat.id, listing, item };
      return settlePull({
        gh: hub.client(),
        number,
        checked,
        review: { result: "pass", reason: "" },
      });
    };
    const without = await asked(() => merge(1, added));
    const item = { ...(entries[0] as ItemDetails), id: "tokyo-time", commit: newestOf(added) };
    expect(await asked(() => merge(2, { ...added, id: "tokyo-time" }, item))).toBe(without + 1);
    expect(lines(DETAILS_PATH)).toHaveLength(5_002);
  });

  it("keeps what it found when GitHub stops answering part way", async () => {
    const hub = new FakeRegistry();
    const listings = manyListings(3_000);
    publish(hub, listings);
    const inOrder = listings.map(({ id }) => id).sort();
    const first = listings.find(({ id }) => id === inOrder[5]) as Listing;
    hub.repositories.delete(new URL(first.repository).pathname.slice(1));
    let batches = 0;
    hub.instead = ({ query }) => {
      if (!query.includes("databaseId isPrivate")) return undefined;
      return ++batches > 40 ? { errors: [{ type: "RATE_LIMITED", message: "limit" }] } : undefined;
    };
    const night = await markGone({ gh: hub.client(), served, now: () => NOW });
    expect(markedGone(hub)).toEqual([first.id]);
    expect(night.stopped).toContain("limit");
    expect(night.looked + night.left).toBe(3_000);
    expect(Object.keys(JSON.parse(hub.files()[CHECKED_PATH] as string))).toHaveLength(night.looked);
  });

  it("does not judge a version listed while it was looking", async () => {
    const hub = new FakeRegistry();
    const [listing] = manyListings(1) as [Listing];
    publish(hub, [listing]);
    hub.repositories.delete(new URL(listing.repository).pathname.slice(1));
    const next = {
      ...listing,
      versions: [
        ...listing.versions,
        { version: "2.0.0", commit: "e".repeat(40), listedOn: "2026-12-26" },
      ],
    };
    hub.instead = ({ path }) => {
      if (path.startsWith("/repositories/")) publish(hub, [next]);
      return path.startsWith("/repositories/") ? 404 : undefined;
    };
    await markGone({ gh: hub.client(), served, now: () => NOW });
    expect(listed(hub)).toEqual([next]);
  });
});

/**
 * "An answer it could not get never marks an item gone." Every combination of what GitHub and git can
 * answer about one listing is one listing of a single night here.
 */
describe("an answer it could not get", () => {
  const BATCHED = [
    "at its head",
    "behind its head",
    "commit elsewhere",
    "no commit",
    "empty repository",
    "another repository",
    "private",
    "not found",
    "forbidden",
    "never answered",
  ] as const;
  const HISTORY = ["answered", "failed"] as const;
  const NUMBERED = ["public", "private", 404, 403, 451, 429, 500] as const;
  const CLONED = [true, false, null] as const;

  /** The rule, by itself: GitHub's or git's own word that something is missing, and nothing less. */
  const isGone = (
    batched: (typeof BATCHED)[number],
    history: (typeof HISTORY)[number],
    numbered: (typeof NUMBERED)[number],
    cloned: (typeof CLONED)[number],
  ) => {
    if (batched === "at its head") return false;
    if (batched === "behind its head" && history === "answered") return false;
    const known = ["behind its head", "commit elsewhere", "no commit", "empty repository"];
    if (known.includes(batched)) return cloned === false;
    if (numbered === 404 || numbered === "private") return true;
    return numbered === "public" && cloned === false;
  };

  // A history that fails does so for all it was asked about at once, so each of its answers has a night of its own.
  it.each(HISTORY)(
    "marks nothing gone, in every combination of answers, history %s",
    async (history) => {
      const cases = BATCHED.flatMap((batched) =>
        NUMBERED.flatMap((numbered) =>
          CLONED.map((cloned) => ({ batched, history, numbered, cloned })),
        ),
      );
      expect(cases).toHaveLength(210);
      const listings = manyListings(cases.length);
      const hub = new FakeRegistry();
      publish(hub, listings);
      const of = new Map(
        listings.map((listing, i) => [listing, cases[i] as (typeof cases)[number]]),
      );
      const later = { oid: "f".repeat(40), committedDate: "2026-12-20T10:00:00Z" };
      for (const [listing, { batched }] of of) {
        const repository = repositoryOf(hub, listing);
        const own = { oid: newestOf(listing), committedDate: "2026-12-01T10:00:00Z" };
        repository.branch = [own, later];
        if (batched === "at its head") repository.branch = [own];
        if (batched === "commit elsewhere")
          Object.assign(repository, { branch: [later], others: [own] });
        if (batched === "no commit") repository.branch = [later];
        if (batched === "empty repository") repository.branch = [];
        if (batched === "another repository") repository.id = 5;
        if (batched === "private") repository.private = true;
        if (batched === "forbidden") repository.forbidden = true;
        if (batched === "not found")
          hub.repositories.delete(new URL(listing.repository).pathname.slice(1));
      }
      const asked = (query: string, listing: Listing) =>
        query.includes(`"${new URL(listing.repository).pathname.split("/")[2]}"`);
      hub.instead = ({ path, query }) => {
        const number = Number(path.match(/^\/repositories\/(\d+)$/)?.[1]);
        if (number) {
          const [, answer] = [...of].find(([{ repositoryId }]) => repositoryId === number) ?? [];
          if (typeof answer?.numbered === "number") return answer.numbered;
          return { id: number, private: answer?.numbered === "private" };
        }
        if (query.includes("history(") && history === "failed")
          return { errors: [{ message: "Something went wrong while executing your query" }] };
        if (!query.includes("databaseId isPrivate")) return undefined;
        const failing = [...of].some(
          ([listing, { batched }]) => batched === "never answered" && asked(query, listing),
        );
        return failing ? 502 : undefined;
      };
      // One of a kind a batch, so a batch of nothing but failures does not read as GitHub being down.
      const shuffled = listings.map((listing, i) => ({ listing, at: (i * 187) % listings.length }));
      const checked = Object.fromEntries(
        shuffled.map(({ listing, at }) => [
          listing.id,
          `2026-01-01 ${String(at).padStart(4, "0")}`,
        ]),
      );
      hub.refs.registry = hub.commit([hub.refs.registry as string], {
        ...hub.commits.get(hub.refs.registry as string)?.files,
        [CHECKED_PATH]: { content: JSON.stringify(checked), mode: "100644" },
      });
      const night = await markGone({
        gh: hub.client(),
        now: () => NOW,
        requests: 100_000,
        served: async (address) => {
          const [, answer] = [...of].find(([{ repository }]) => repository === address) ?? [];
          return answer?.cloned ?? null;
        },
      });
      expect(night).toMatchObject({ looked: cases.length, left: 0 });
      const expected = [...of]
        .filter(([, c]) => isGone(c.batched, c.history, c.numbered, c.cloned))
        .map(([{ id }]) => id);
      expect(expected.length).toBeGreaterThan(0);
      expect(markedGone(hub)).toEqual(expected.sort());
    },
  );

  it("ends the night and marks nothing when GitHub answers nothing at all", async () => {
    const hub = new FakeRegistry();
    publish(hub, manyListings(300));
    hub.instead = ({ query }) => (query ? 502 : undefined);
    const night = await markGone({ gh: hub.client(), served: async () => false, now: () => NOW });
    expect(night).toMatchObject({ gone: [], looked: 0, left: 300 });
    expect(night.stopped).toContain("502");
    expect(markedGone(hub)).toEqual([]);
  });

  // The review of INF-19743 (INF-19780): neighbors like these ended every night at the same place.
  it("does not end the night at a whole batch of neighbors GitHub cannot answer for", async () => {
    const hub = new FakeRegistry();
    const listings = manyListings(300);
    publish(hub, listings);
    const inOrder = listings.toSorted((a, b) => (a.id < b.id ? -1 : 1));
    const unanswerable = inOrder.slice(0, 50).map(({ id }) => id);
    hub.instead = ({ query }) =>
      unanswerable.some((id) => query.includes(`"${id}"`)) ? 502 : undefined;
    const last = inOrder[299] as Listing;
    hub.repositories.delete(new URL(last.repository).pathname.slice(1));
    const night = await markGone({ gh: hub.client(), served, now: () => NOW });
    expect(night.stopped).toBeUndefined();
    expect(night).toMatchObject({ gone: [last.id], looked: 300, left: 0 });
  });
});

describe("one listing's change beside 5,000 others", () => {
  /** Has another listing land first at each of the first `races` tries, as GitHub answers a lost one. */
  const lose = (hub: FakeRegistry, listings: Listing[], races: number) => {
    const others = manyListings(5_000 + races).slice(5_000);
    let lost = 0;
    hub.instead = ({ method, path }) => {
      if (method !== "PATCH" || !path.startsWith("/git/refs") || lost >= races) return undefined;
      publish(hub, [...listings, ...others.slice(0, ++lost)]);
      return 422;
    };
    return others;
  };
  const queries = (hub: FakeRegistry) => hub.requests.filter((each) => each === "POST /graphql");
  const indexReads = (hub: FakeRegistry) =>
    hub.requests.filter((each) => each.startsWith("GET /git/blobs/"));

  // GitHub's standard allowance is 1,000 GraphQL points an hour and a day lists up to 60 (INF-19780).
  it("merges after lost races by asking only for the files that changed", async () => {
    const hub = new FakeRegistry();
    const listings = manyListings(5_000);
    publish(hub, listings);
    const [shape] = manyListings(1) as [Listing];
    const added = { ...shape, id: "tokyo-clock", author: "octocat" };
    const octocat = { id: 583231, login: "octocat" };
    const pull = hub.open(1, octocat, { "listings/tokyo-clock.json": JSON.stringify(added) });
    const others = lose(hub, listings, 4);
    const checked = { action: "review", head: pull.head.sha, author: octocat.id, listing: added };
    const review = { result: "pass" as const, reason: "" };
    expect(await settlePull({ gh: hub.client(), number: 1, checked, review })).toBe("merged");
    const ids = [...listings, ...others, added].map(({ id }) => id).sort();
    expect(listed(hub).map(({ id }) => id)).toEqual(ids);
    expect(queries(hub).length).toBeLessThanOrEqual(4);
    expect(indexReads(hub)).toHaveLength(1);
  });

  it("withdraws a harmful one the same way", async () => {
    const hub = new FakeRegistry();
    const listings = manyListings(5_000);
    publish(hub, listings);
    const harmful = listings[1_234] as Listing;
    hub.report(7, { id: 5, login: "mona" }, "words");
    lose(hub, listings, 1);
    const checked = { action: "review", head: newestOf(harmful), author: 5, listing: harmful };
    const review = { result: "harmful" as const, reason: "" };
    expect(await settleReport({ gh: hub.client(), number: 7, checked, review })).toBe("withdrawn");
    expect(listed(hub).filter(({ withdrawn }) => withdrawn)).toEqual([
      { ...harmful, withdrawn: { reason: "harmful" } },
    ]);
    expect(queries(hub).length).toBeLessThanOrEqual(1);
    expect(indexReads(hub)).toHaveLength(1);
  });

  it("reads a file the index holds another way, or not at all, from the file itself", async () => {
    const hub = new FakeRegistry();
    const listings = manyListings(300);
    const stale = listings.slice(1).map((each, i) => (i === 0 ? { ...each, name: "Old" } : each));
    publish(hub, listings, indexText(stale));
    const read = await listingsAt(hub.client(), "registry");
    expect(new Map(read.map((each) => [each.id, each]))).toEqual(
      new Map(listings.map((each) => [each.id, each])),
    );
    publish(hub, listings, "{ broken");
    expect(await listingsAt(hub.client(), "registry")).toHaveLength(300);
  });
});

describe("a list too long for one night", () => {
  /** The ids one night looked at, by its own batches. */
  const nightOf = async (hub: FakeRegistry, day: number, requests: number) => {
    const names: string[] = [];
    const before = hub.instead;
    hub.instead = (request) => {
      if (request.query.includes("databaseId isPrivate"))
        names.push(...[...request.query.matchAll(/name: "(.+?)"/g)].map(([, id]) => id as string));
      return before(request);
    };
    const night = await markGone({
      gh: hub.client(),
      served,
      now: () => NOW + day * DAY_MS,
      requests,
    });
    hub.instead = before;
    return { ids: [...new Set(names)], night };
  };

  // Every list of up to 6 batches with every room of 1 to 5 batches a night.
  it("is looked at longest unchecked first, so every listing's turn comes before any other's second", async () => {
    for (let batches = 1; batches <= 6; batches++) {
      for (let room = 1; room <= 5; room++) {
        const hub = new FakeRegistry();
        const listings = manyListings(batches * 50 - 3);
        publish(hub, listings);
        const lastSeen = new Map(listings.map(({ id }) => [id, -1]));
        for (let day = 0; day < 6; day++) {
          // Reading the branch and its order takes four requests and the last commit keeps thirty;
          // a batch takes two.
          const { ids, night } = await nightOf(hub, day, 34 + room * 2);
          expect(ids.length).toBeGreaterThan(0);
          expect(night.looked).toBe(ids.length);
          const oldestLeft = Math.min(
            ...listings
              .filter(({ id }) => !ids.includes(id))
              .map(({ id }) => lastSeen.get(id) ?? 0),
          );
          for (const id of ids) expect(lastSeen.get(id)).toBeLessThanOrEqual(oldestLeft);
          for (const id of ids) lastSeen.set(id, day);
        }
      }
    }
  });

  it("starts no batch once its time is up, and still commits", async () => {
    const hub = new FakeRegistry();
    publish(hub, manyListings(500));
    let clock = NOW;
    hub.instead = ({ query }) => {
      if (query.includes("databaseId isPrivate")) clock += 9 * 60_000;
      return undefined;
    };
    const night = await markGone({ gh: hub.client(), served, now: () => clock });
    expect(night).toMatchObject({ looked: 150, left: 350 });
    expect(Object.keys(JSON.parse(hub.files()[CHECKED_PATH] as string))).toHaveLength(150);
  });
});

describe("the index", () => {
  it("holds one listing a line, which the app reads as it read the old layout", () => {
    const listings = manyListings(5_000);
    const text = indexText(listings);
    const old = JSON.stringify({ version: 1, listings }, null, 2);
    const byId = (a: Listing, b: Listing) => (a.id < b.id ? -1 : 1);
    expect(readListingIndex(JSON.parse(text))).toEqual(
      readListingIndex(JSON.parse(old))?.sort(byId),
    );
    // The opening line, one for each listing and the closing one.
    expect(text.trimEnd().split("\n")).toHaveLength(5_002);
    expect(text.length).toBeLessThan(old.length * 0.75);
    expect(readListingIndex(JSON.parse(indexText([])))).toEqual([]);
  });

  it("names a file as git does", () => {
    // `echo hello | git hash-object --stdin`
    expect(blobId("hello\n")).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });

  it("is not committed again when nothing changed, though GitHub answers no text for a file this long", async () => {
    const hub = new FakeRegistry();
    publish(hub, manyListings(3_000));
    expect(Buffer.byteLength(hub.files()["index.json"] as string)).toBeGreaterThan(1024 * 1024);
    await markGone({ gh: hub.client(), served, now: () => NOW });
    expect(hub.writes).toEqual([]);
  });

  it("is made again after a maintainer's edit to a listing", async () => {
    const hub = new FakeRegistry();
    const listings = manyListings(3);
    publish(hub, listings, indexText(listings.slice(0, 2)));
    await markGone({ gh: hub.client(), served, now: () => NOW });
    expect(hub.files()["index.json"]).toBe(indexText(listings));
  });

  it("reaches a maintainer once when it passes 8 MB", async () => {
    // As many versions as a listing file may hold, so few listings make a long index.
    const versions = Array.from({ length: 200 }, (_, v) => ({
      version: `1.${v}.0`,
      commit: String(v).padStart(40, "a"),
      listedOn: "2026-12-01",
    }));
    const long = manyListings(500).map((listing) => ({ ...listing, versions }));
    const size = Buffer.byteLength(indexText(long));
    expect(size).toBeGreaterThan(INDEX_NOTICE_BYTES);
    const hub = new FakeRegistry();
    publish(hub, long);
    const issues = () => hub.writes.filter(({ path }) => path === "/issues");
    await markGone({ gh: hub.client(), served, now: () => NOW });
    expect(issues()).toHaveLength(1);
    expect(issues()[0]?.body).toMatchObject({ labels: ["registry listing", "needs maintainer"] });
    // Closed by the maintainer who read it.
    for (const issue of hub.issues.values()) issue.state = "closed";
    await markGone({ gh: hub.client(), served, now: () => NOW + DAY_MS });
    expect(issues()).toHaveLength(1);
    const short = new FakeRegistry();
    publish(short, long.slice(0, 300));
    await markGone({ gh: short.client(), served, now: () => NOW });
    expect(short.writes).toEqual([]);
  });
});

describe("the hourly start", () => {
  const HOUR_MS = 3_600_000;
  /** `count` listings in line, `each` from an author, the first opened `age` before now. */
  const line = (count: number, { each = 1, age = HOUR_MS } = {}) => {
    const hub = new FakeRegistry();
    for (let i = 0; i < count; i++) {
      hub.now = () => new Date(NOW - age + i * 1_000).toISOString();
      const author = { id: 1_000 + Math.floor(i / each), login: `maker-${Math.floor(i / each)}` };
      const [listing] = manyListings(1) as [Listing];
      hub.open(i + 1, author, { [`listings/waits-${i}.json`]: JSON.stringify(listing) });
    }
    hub.now = () => new Date(NOW).toISOString();
    return hub;
  };
  /** Records on an item what the registry's own comment would. */
  const record = (hub: FakeRegistry, issue: number, reviews: number, result?: string) => {
    const head = hub.pulls.get(issue)?.head.sha ?? "0".repeat(40);
    hub.comments.push({
      id: hub.comments.length + 1,
      issue,
      user: { login: "github-actions[bot]" },
      body: commentBody(
        {
          reviews: Array.from({ length: reviews }, (_, i) => ({
            day: DAY,
            author: 9_000 + i,
            head,
          })),
          verdicts: result ? [{ head, result }] : [],
        },
        "words",
      ),
    });
  };
  const start = (hub: FakeRegistry) => sweep({ gh: hub.client(), day: DAY, now: NOW });
  const labeled = (hub: FakeRegistry) =>
    [...hub.pulls.keys()].filter((number) => hub.labels(number).includes("needs maintainer"));

  it("starts only as many as the day still holds, oldest first and three an author, with no request for each", async () => {
    const hub = line(1_000, { each: 5 });
    record(hub, 5_000, 50);
    const started = await start(hub);
    // Ten places left: three from each of the first three authors, and one from the fourth.
    expect(started.map(({ pull }) => Number(pull))).toEqual([1, 2, 3, 6, 7, 8, 11, 12, 13, 16]);
    expect(hub.requests.length).toBeLessThan(50);
  });

  it("starts no review once the day's 60 are spent, and still lets a passed listing merge", async () => {
    const hub = line(1_000);
    record(hub, 5_000, 60);
    record(hub, 900, 0, "pass");
    hub.report(7_000, { id: 2, login: "mona" }, "### Listing\n\nwaits-1\n");
    expect(await start(hub)).toEqual([{ pull: "900" }]);
    expect(hub.requests.length).toBeLessThan(50);
  });

  it("starts a report before any listing", async () => {
    const hub = line(100);
    record(hub, 5_000, 59);
    hub.report(7_000, { id: 2, login: "mona" }, "### Listing\n\nwaits-1\n");
    expect(await start(hub)).toEqual([{ report: "7000" }]);
  });

  it("reads past an item's first comments for the registry's own, and takes no person's for it", async () => {
    const hub = line(2);
    const mine = (issue: number, body: string, login: string) =>
      hub.comments.push({ id: hub.comments.length + 1, issue, user: { login }, body });
    for (let i = 0; i < 12; i++) mine(1, "nice", "mona");
    record(hub, 1, 0, "refused");
    const head = hub.pulls.get(2)?.head.sha as string;
    const forged = commentBody({ reviews: [], verdicts: [{ head, result: "refused" }] }, "words");
    mine(2, forged, "github-actions");
    expect(await start(hub)).toEqual([{ pull: "2" }]);
  });

  it("brings a listing to a maintainer once its newest version has waited three days", async () => {
    const hub = line(6, { age: 3 * DAY_MS });
    const ago = (ms: number) => new Date(NOW - ms).toISOString();
    const pull = (number: number) =>
      hub.pulls.get(number) as { createdAt: string; events: object[] };
    // 1 has waited exactly three days, and 2 to 6 a few seconds less until they are made older here.
    for (const number of [3, 4, 5, 6]) pull(number).createdAt = ago(4 * DAY_MS);
    pull(3).events.push({ __typename: "HeadRefForcePushedEvent", createdAt: ago(DAY_MS) });
    record(hub, 4, 0, "refused");
    record(hub, 5, 0, "failed");
    // Labeled and taken off again by a maintainer.
    pull(6).events.push({
      __typename: "LabeledEvent",
      createdAt: ago(HOUR_MS),
      label: { name: "needs maintainer" },
    });
    // The day's reviews are spent, as they are when a line this long forms.
    record(hub, 5_000, 60);
    await start(hub);
    expect(labeled(hub)).toEqual([1, 5]);
    const before = hub.writes.length;
    await start(hub);
    expect(hub.writes).toHaveLength(before);
  });

  it("finds the listing an agreement check lets go on among a long line, in a few requests", async () => {
    const hub = line(1_000);
    record(hub, 300, 0, "pass");
    // Its author has just accepted the agreement in a comment.
    Object.assign(hub.pulls.get(300) as object, { updatedAt: new Date(NOW).toISOString() });
    const started = await sweep({ gh: hub.client(), day: DAY, now: NOW, agreed: true });
    expect(started).toEqual([{ pull: "300" }]);
    expect(hub.requests.length).toBeLessThan(5);
  });
});

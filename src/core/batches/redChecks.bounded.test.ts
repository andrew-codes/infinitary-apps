import type { BatchRecord } from "@shared/batches";
import {
  type CheckKind,
  checkKinds,
  namedCheck,
  redChecks,
  shortCheckNames,
} from "@shared/checkNames";
import { AUTOMATIC_COMPUTER } from "@shared/placement";
import { expect, it } from "vitest";
import real from "../../../tests/fixtures/batches/batch-checks-3211.json";
import type { ForgeCheck, ForgeChecks } from "../forge";
import { checksReading, heldChecks } from "./redChecks";
import { batchesView } from "./view";

// Intent: the approved plan for the captain's ask about a held batch's wall of 63 check names.
// As one rule: each check that did not pass shows exactly once, as failed or as cancelled, and one
// that both failed and was cancelled shows as failed.
// Bounded check: every reading of up to three rows, each one of two checks that passed, failed,
// timed out, was cancelled or skipped, still runs or says nothing, a job or a row that sums up its run, through the hold, the panel's answer and the list
// the card draws. Then every set of nine names that share prefixes, paths and brackets.

const FAILED = ["failure", "timed_out"] as const;
const STATES = [...FAILED, "success", "cancelled", "skipped", "pending", "neutral"] as const;
const failedIn = (item: ForgeCheck) => (FAILED as readonly string[]).includes(item.state);
const HEAD = "3".repeat(40);

const rows: ForgeCheck[] = ["unit-tests", "lint"].flatMap((name) =>
  STATES.flatMap((state): ForgeCheck[] => [
    { name, state },
    { name, state, summary: true },
  ]),
);

function* readings(): Generator<ForgeCheck[]> {
  for (const a of rows) {
    yield [a];
    for (const b of rows) {
      yield [a, b];
      for (const c of rows) yield [a, b, c];
    }
  }
}

/** The held batch as `batches.list` answers it: what the card reads. */
function shownHold(checks: ForgeChecks) {
  const batch: BatchRecord = {
    line: [],
    receipts: [],
    leftOut: [],
    open: {
      branch: "infinitary-batch/31",
      base: "0".repeat(40),
      head: HEAD,
      since: 1_000,
      number: 31,
      members: [],
      hold: { reason: "checks", at: 2_000, head: HEAD, ...heldChecks(checks.items, checks) },
    },
  };
  const hold = batchesView({
    repos: [
      {
        id: "repo-meter",
        name: "meter",
        path: "/projects/meter",
        setupKind: "clone",
        kind: "project",
        origin: null,
        host: { kind: "github", name: "github.com" },
        delivery: "queue-pr",
        autonomy: false,
        rigor: "standard",
        runsOn: AUTOMATIC_COMPUTER,
        batch,
      },
    ],
    projectOf: () => undefined,
    place: () => "GitHub",
    reading: () => undefined,
    task: () => undefined,
    approval: () => undefined,
    review: () => undefined,
    practice: () => undefined,
    now: 3_000,
  }).repos[0]?.open?.hold;
  if (!hold) throw new Error("the held batch is not in the view");
  return hold;
}

const namesOf = (kinds: readonly CheckKind[]) =>
  kinds.flatMap((kind) => kind.members.map((member) => member.name)).sort();

it("shows each check that did not pass once, as failed whenever it failed in any run", () => {
  let tried = 0;
  for (const items of readings()) {
    tried += 1;
    const said = JSON.stringify(items);
    const checks: ForgeChecks = { items };
    const failed = new Set(items.filter(failedIn).map((i) => i.name));
    const red = new Set(
      items.filter((i) => failedIn(i) || i.state === "cancelled").map((i) => i.name),
    );
    const cancelled = [...red].filter((name) => !failed.has(name));
    if (red.size > 0) {
      const hold = shownHold(checks);
      const shown = redChecks(hold.checks, hold.cancelled, hold.firstFailed);
      expect(namesOf(checkKinds(shown.failed)), said).toEqual([...failed].sort());
      expect(namesOf(checkKinds(shown.cancelled)), said).toEqual(cancelled.sort());
      expect(shown.unknown, said).toEqual([]);
      // A rerun must cover every check that did not pass, however the card tells them apart.
      expect([...hold.checks].sort(), said).toEqual([...red].sort());
      // No check is said to have failed first when none failed.
      if (failed.size === 0)
        expect(namedCheck(shown), said).toEqual({ count: red.size, how: "cancelled" });
    }
    const reading = checksReading(HEAD, 1, items, checks);
    expect([reading.failed, reading.cancelled], said).toEqual([failed.size, cancelled.length]);
    expect(reading.passed, said).toBe(items.filter((i) => i.state === "success").length);
  }
  expect(tried).toBe(28 + 28 ** 2 + 28 ** 3);
});

it("says which check failed first only where the host's own times say so", () => {
  const names = ["unit-tests", "lint", "build"];
  const times = [undefined, 10, 20, 30];
  for (const a of times)
    for (const b of times)
      for (const c of times) {
        const ends = [a, b, c];
        const items = names.map((name, at): ForgeCheck => {
          const finishedAt = ends[at];
          return { name, state: "failure", ...(finishedAt === undefined ? {} : { finishedAt }) };
        });
        const hold = shownHold({ items });
        const earliest = Math.min(...ends.map((end) => end ?? Number.NaN));
        const first = names.filter((_, at) => ends[at] === earliest);
        const said = namedCheck(redChecks(hold.checks, hold.cancelled, hold.firstFailed));
        expect(said, String(ends)).toEqual(
          first.length === 1
            ? { check: first[0], whole: first[0], more: 2 }
            : { count: 3, how: "failed" },
        );
      }
});

it("says only that they did not pass where the reading was incomplete", () => {
  for (const items of readings()) {
    const red = [
      ...new Set(items.filter((i) => failedIn(i) || i.state === "cancelled").map((i) => i.name)),
    ];
    if (items.length > 2 || red.length === 0) continue;
    const hold = shownHold({ items, complete: false });
    const shown = redChecks(hold.checks, hold.cancelled, hold.firstFailed);
    expect(shown).toEqual({ failed: [], cancelled: [], unknown: red });
    expect(namedCheck(shown)).toEqual({ count: red.length, how: "unknown" });
    const reading = checksReading(HEAD, 1, items, { items, complete: false });
    expect([reading.failed, reading.failedNames]).toEqual([red.length, red]);
    expect(reading).not.toHaveProperty("cancelled");
  }
});

it("keeps every name of any set once, under names that never stand for two checks", () => {
  const names = [
    "ci / Tests (Mac; group 1/2)",
    "ci / Tests (Mac; group 2/2)",
    "nightly / Tests (Mac; group 1/2)",
    "ci / Tests",
    "Team · ci / Team · Tests",
    "Team · ci / Team · lint",
    "lint",
    "lint (Windows) (extra)",
    ...real.failed.slice(0, 1),
  ];
  for (let set = 0; set < 2 ** names.length; set++) {
    const some = names.filter((_, at) => set & (2 ** at));
    const short = shortCheckNames(some);
    expect(new Set(short.values()).size, some.join(" | ")).toBe(some.length);
    expect(namesOf(checkKinds(some)), some.join(" | ")).toEqual([...some].sort());
  }
});

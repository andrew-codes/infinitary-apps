import type { BatchChange } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import {
  AT,
  change,
  type Host,
  host,
  PARSER,
  run,
  write,
} from "../../../tests/helpers/combineHost";
import { combine, LEFT_OUT_WORDS } from "./combine";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): each history's twenty-one combines run real git against a
// bare host; the slowest history took 7.6 s on the Mac, five times that rounded up.
vi.setConfig({ testTimeout: 40_000 });

// Intent: a change built on another change's approved version that merged goes into a batch once
// its branch is brought up to date with the default branch, even when that change's merge receipt
// names no landed commit, and never carries that change's work as its own (docs/forge.md, "Batches
// of your own"). As one rule: such a change goes, carrying only its own work, exactly when its
// branch holds the approved version that merged or a default branch commit at or after the one
// that landed it; a branch that holds an earlier pushed version, or was never brought past that
// commit, stays out. Bounded check: every branch start below, against every receipt state, on
// both ways a merge lands work (one rewritten commit, or the batch's commits under a merge
// commit), with and without a later default branch commit that changed the same lines.
//
// Intent: INF-18540's goal, the same "even when that version was itself built on a batch": there
// the merged version also holds that batch's other changes, one of which the default branch took
// at a newer version, so merging all of it back clashes at every commit. Another of them has the
// parser change's own title and lands before it, so the title alone never says where it landed.

const APPROVED_LINE = "export const parse = (text: string) => new Date(text + 'Z');\n";
const LATER_LINE = "export const parse = (text: string) => zoned(text);\n";

type Landing = "rewritten" | "merge commit";
type Receipt = "names the landed commit" | "names none" | "names one this clone cannot read";

/** Where the change's branch starts, and whether the rule lets it go from there. */
const STARTS = {
  "the approved version that merged": true,
  "an earlier pushed version": false,
  "the default branch before the landing": false,
  "the default branch after that version's base, before the landing": false,
  "its own copy of that work on the default branch before the landing": false,
  "the default branch once the batch it was built on landed, before it": false,
  "the commit that landed it": true,
  "the default branch now": true,
} as const;
type Start = keyof typeof STARTS;

const LANDINGS: readonly Landing[] = ["rewritten", "merge commit"];
/** What the parser change's approved version was built on. */
const BASES = ["the default branch", "a batch's version"] as const;
type Base = (typeof BASES)[number];
const RECEIPTS: readonly Receipt[] = [
  "names the landed commit",
  "names none",
  "names one this clone cannot read",
];

/**
 * The parser change approved twice, the second time where `base` says; an unrelated commit on the
 * default branch, and the batch's other changes where it was built on one; then the parser change
 * merged at its second version, as one rewritten commit on the default branch or as the batch's
 * own commit under a merge commit; then, where `later`, a default branch commit changes the same
 * line. Answers each start's commit and the commit the merge's receipt would name.
 */
function history(landing: Landing, later: boolean, base: Base) {
  const at = host();
  const before = run(at.home, "rev-parse", "origin/main");
  const first = change(at, PARSER);
  const commit = (title: string, path: string, text: string) => {
    write(at.work, path, text);
    run(at.work, "add", "-A");
    run(at.work, "commit", "-qm", title);
    return run(at.work, "rev-parse", "HEAD");
  };
  const zones = "export const zones = ['UTC'];\n";
  let from = first.head;
  if (base === "a batch's version") {
    run(at.work, "checkout", "--quiet", "-B", "batch", before);
    commit("feat(labels): name the columns", "src/labels.ts", "export const labels = ['a'];\n");
    from = commit(PARSER.title, "src/zones.ts", zones);
  }
  const second = change(at, { ...PARSER, files: { "src/parser.ts": APPROVED_LINE }, from });
  run(at.work, "checkout", "--quiet", "-B", "copy", before);
  write(at.work, "src/parser.ts", APPROVED_LINE);
  run(at.work, "commit", "-qam", "fix(parser): read dates with a time zone, written again");
  const copy = run(at.work, "rev-parse", "HEAD");
  run(at.work, "checkout", "--quiet", "-B", "main", before);
  write(at.work, "src/report.ts", "export const rows = ['date', 'total', 'zone'];\n");
  run(at.work, "commit", "-qam", "feat(report): add the zone column");
  const moved = run(at.work, "rev-parse", "HEAD");
  let ahead = moved;
  if (base === "a batch's version") {
    commit("feat(labels): name the columns", "src/labels.ts", "export const labels = ['b'];\n");
    ahead = commit(PARSER.title, "src/zones.ts", zones);
  }
  run(at.work, "checkout", second.head, "--", "src/parser.ts");
  run(at.work, "commit", "-qm", PARSER.title);
  const landed = run(at.work, "rev-parse", "HEAD");
  if (landing === "merge commit") {
    run(at.work, "checkout", "--quiet", "-B", "main", moved);
    run(at.work, "merge", "--quiet", "--no-ff", "-m", "merge 1 approved change", landed);
  }
  const merge = run(at.work, "rev-parse", "HEAD");
  if (later) {
    write(at.work, "src/parser.ts", LATER_LINE);
    run(at.work, "commit", "-qam", "refactor(parser): read zones through one helper");
  }
  run(at.work, "push", "--quiet", "--force", "origin", "HEAD:refs/heads/main");
  // The batch that merged the parser change fetched its approved version into the folder at home.
  run(at.home, "fetch", "--quiet", "origin", second.branch);
  const starts: Record<Start, string> = {
    "the approved version that merged": second.head,
    "an earlier pushed version": first.head,
    "the default branch before the landing": before,
    "the default branch after that version's base, before the landing": moved,
    "its own copy of that work on the default branch before the landing": copy,
    "the default branch once the batch it was built on landed, before it": ahead,
    "the commit that landed it": merge,
    "the default branch now": run(at.work, "rev-parse", "HEAD"),
  };
  return { at, first, second, landed, starts };
}

function panelFrom(at: Host, start: Start, from: string): BatchChange {
  const slug = Object.keys(STARTS).indexOf(start);
  return {
    ...change(at, {
      taskId: `task-panel-${slug}`,
      title: "feat(parser): show parsed dates in the panel",
      files: { "src/panel.ts": "export const panel = 'dates';\n" },
      from,
      approvedAt: 3_000,
    }),
    base: `fm/${PARSER.taskId}`,
    after: PARSER.taskId,
  };
}

describe("a change built on a merged change's approved version", () => {
  for (const [landing, later, base] of LANDINGS.flatMap((way) =>
    [false, true].flatMap((moved) => BASES.map((built) => [way, moved, built] as const)),
  ))
    it(`goes only with its own work, merged as ${landing} from ${base}${later ? ", lines changed later" : ""}`, async () => {
      const { at, first, second, landed, starts } = history(landing, later, base);
      const tip = run(at.home, "ls-remote", "origin", "refs/heads/main").split("\t")[0];
      const panels = (Object.keys(STARTS) as Start[]).map((start) => ({
        start,
        panel: panelFrom(at, start, starts[start]),
      }));
      const named: Record<Receipt, string | undefined> = {
        "names the landed commit": landed,
        "names none": undefined,
        "names one this clone cannot read": "f".repeat(40),
      };
      const seen: string[] = [];
      for (const receipt of RECEIPTS)
        for (const { start, panel } of panels) {
          const result = await combine({
            repoDir: at.home,
            defaultBranch: "main",
            at: AT,
            changes: [panel],
            merged: (taskId) => (taskId === PARSER.taskId ? second.head : undefined),
            mergedBase: () => ({
              versions: [first.head],
              landed: named[receipt],
              // The app may have no story left to read a title from; a version built on a
              // batch's is told by it.
              ...(base === "a batch's version" ? { subject: PARSER.title } : {}),
            }),
          });
          const goes = STARTS[start];
          const outcome = {
            start,
            receipt,
            members: result.members.map((member) => member.taskId),
            leftOut: result.leftOut.map((entry) => entry.reason),
            carried: goes ? run(at.home, "diff", "--name-only", result.base, result.head) : "",
            parser: goes ? run(at.home, "show", `${result.head}:src/parser.ts`) : "",
          };
          const unread =
            receipt !== "names the landed commit" && start !== "an earlier pushed version";
          expect(outcome).toEqual({
            start,
            receipt,
            members: goes ? [panel.taskId] : [],
            leftOut: goes
              ? []
              : [
                  unread
                    ? LEFT_OUT_WORDS.baseUnread(second.head)
                    : LEFT_OUT_WORDS.behindBase(second.head),
                ],
            // Only its own file: the merged change's work is the default branch's, never this
            // change's, so the batch leaves the parser as the default branch holds it now.
            carried: goes ? "src/panel.ts" : "",
            parser: goes ? (later ? LATER_LINE : APPROVED_LINE).trimEnd() : "",
          });
          seen.push(`${start} / ${receipt}`);
        }
      expect(tip).toBe(starts["the default branch now"]);
      expect(seen).toHaveLength(Object.keys(STARTS).length * RECEIPTS.length);
    });
});

/** The parser change approved on a batch's version, whose other change the default branch took at a newer one. */
function onBatch(at: Host, ...copied: string[]) {
  const before = run(at.home, "rev-parse", "origin/main");
  run(at.work, "checkout", "--quiet", "-B", "batch", before);
  write(at.work, "src/labels.ts", "export const labels = ['a'];\n");
  run(at.work, "add", "-A");
  run(at.work, "commit", "-qm", "feat(labels): name the columns");
  const batch = run(at.work, "rev-parse", "HEAD");
  const parser = change(at, { ...PARSER, from: batch });
  run(at.work, "checkout", "--quiet", "-B", "main", before);
  write(at.work, "src/labels.ts", "export const labels = ['b'];\n");
  run(at.work, "add", "-A");
  run(at.work, "commit", "-qm", "feat(labels): name the columns");
  for (const path of copied) {
    write(at.work, path, "export const fixed = true;\n");
    run(at.work, "add", "-A");
    run(at.work, "commit", "-qm", `test: fix ${path}`);
  }
  return { before, parser };
}

const mergedParser = (head: string) => ({
  merged: (taskId: string) => (taskId === PARSER.taskId ? head : undefined),
  mergedBase: () => ({ versions: [], landed: undefined, subject: PARSER.title }),
});

// Intent: INF-18540's report: its change sat on the newest default branch, and "rebasing on main,
// the first repair the message offers, can never pass; only moving the commits onto c5c08bd4a61
// can". The reason names only a repair that can answer it.
it("asks only for the merged version where nothing on the default branch reads as its landing", async () => {
  const at = host();
  const { parser } = onBatch(at);
  // A person merged the parser change by hand, together with another one, under their own title.
  run(at.work, "checkout", parser.head, "--", "src/parser.ts");
  write(at.work, "src/report.ts", "export const rows = ['date', 'total', 'zone'];\n");
  run(at.work, "add", "-A");
  run(at.work, "commit", "-qm", "chore: take two changes at once");
  run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
  run(at.home, "fetch", "--quiet", "origin", parser.branch);
  const input = {
    repoDir: at.home,
    defaultBranch: "main",
    at: AT,
    ...mergedParser(parser.head),
  };

  for (const from of ["origin/main", "origin/main~1"]) {
    const panel = panelFrom(at, "the default branch now", from);
    const left = await combine({ ...input, changes: [panel] });
    expect(left.members).toEqual([]);
    expect(left.leftOut).toEqual([
      { change: panel, reason: LEFT_OUT_WORDS.baseUntold(parser.head), behind: true },
    ]);
  }
  // The repair it names goes in, with the change's own file alone.
  const rebuilt = panelFrom(at, "the approved version that merged", parser.head);
  const goes = await combine({ ...input, changes: [rebuilt] });
  expect(goes.leftOut).toEqual([]);
  expect(run(at.home, "diff", "--name-only", goes.base, goes.head)).toBe("src/panel.ts");
});

// Intent: INF-18540's goal lets a change go once its branch is on the default branch "that holds
// that work". INF-17904's own crewmate copied a test fix of the default branch on top of its
// approved version, so the last work a merged version holds may be a commit that landed before it.
it("keeps a change out that holds only a default branch commit copied onto the merged version", async () => {
  const at = host();
  const { parser } = onBatch(at, "tests/clock.ts");
  const fix = run(at.work, "rev-parse", "HEAD");
  run(at.work, "checkout", "--quiet", "-B", parser.branch, parser.head);
  run(at.work, "cherry-pick", fix);
  const copied = run(at.work, "rev-parse", "HEAD");
  run(at.work, "push", "--quiet", "origin", `HEAD:refs/heads/${parser.branch}`);
  run(at.work, "checkout", "--quiet", "-B", "main", fix);
  run(at.work, "checkout", parser.head, "--", "src/parser.ts");
  run(at.work, "commit", "-qm", PARSER.title);
  run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
  run(at.home, "fetch", "--quiet", "origin", parser.branch);

  const panel = panelFrom(at, "the default branch before the landing", fix);
  const result = await combine({
    repoDir: at.home,
    defaultBranch: "main",
    at: AT,
    changes: [panel],
    ...mergedParser(copied),
  });

  expect(result.members).toEqual([]);
  expect(result.leftOut).toMatchObject([{ change: panel, behind: true }]);
});

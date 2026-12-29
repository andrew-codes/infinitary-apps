import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  mergeQuestion,
  mergeState,
  type MergeChoice,
  type MergeDirection,
  type MergeFacts,
} from "@core/decisions/mergeQuestion";
import { RISK_DIMENSIONS, type RiskDeclaration } from "@shared/cards";
import { pool, other } from "./directions";
import { history, cutoff, type Change } from "./history";

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const model = "claude-opus-5-5";
/**
 * The questions the labels were voted on with. A label says which direction
 * covers a change, so it outlives them: a later merge question is scored on
 * the same cases, while new votes need the questions named here.
 */
export const voted: { merge: string; reading: string } = { merge: "merge14", reading: "reading11" };
export const splits = ["training", "development", "held-out"] as const;
export type Split = (typeof splits)[number];
export const targets = { training: 1200, development: 150, "held-out": 150 };
export const flips = ["remove", "skip", "file", "heard", "origin", "care", "risk"] as const;
export type Flip = (typeof flips)[number];
export type Vocabulary = Record<keyof typeof pool | "other", readonly string[]>;
export type Pair = {
  commit: string;
  date: string;
  split: Split;
  flip: Flip;
  base: MergeFacts;
  twin: MergeFacts;
  expected: MergeChoice;
  opposite: MergeChoice;
};
export const fixtures = "tests/fixtures/merge";
export function direction(commit: string, text: string): MergeDirection {
  return {
    id: sha(commit + text).slice(0, 10),
    revision: 1,
    scope: "everywhere",
    origin: "captain-turn",
    heard: { from: "turn" },
    text,
  };
}

export function pair(
  c: Change,
  split: Split,
  flip: Flip,
  modules: Change["files"],
  wording?: { vocabulary: Vocabulary; index: number },
): Pair {
  const { commit, date, title, files } = c;
  const seed = sha(commit);
  const n = (i: number) => parseInt(seed.slice(i, i + 4), 16);
  const held = split === "held-out" ? 1 : 0;
  const kind =
    flip === "remove" || flip === "skip"
      ? "tests"
      : flip === "heard" || flip === "origin"
        ? n(3) % 2
          ? "automation"
          : "review"
        : flip;
  const text = wording
    ? wording.vocabulary[kind][wording.index % wording.vocabulary[kind].length]!
    : pool[kind][held][n(4) % 2]!;
  const main = direction(commit, text);
  const extras = (wording?.vocabulary.other ?? other.map((row) => row[held]))
    .filter((_, i) => {
      const conflicts = [
        /README\.md$/,
        /LICENSE/,
        /keyboard/,
        null,
        /workflows\//,
        /lock\./,
        /database|sqlite/,
        null,
        /android/i,
        /icon/i,
        /conduct/i,
        /changelog/i,
        null,
        /platform|windows|macos|linux/i,
      ];
      const matcher = conflicts[i];
      return !matcher || !files.some((f) => matcher.test(f.path));
    })
    .sort((a, b) => sha(commit + a).localeCompare(sha(commit + b)))
    .slice(0, n(0) % 12)
    .map((words) => direction(commit, words));
  const index = n(8) % (extras.length + 1);
  extras.splice(index, 0, main);
  const risk = Object.fromEntries(
    RISK_DIMENSIONS.map((key, i) => [
      key,
      {
        level: kind === "risk" || n(10 + i) % 4 ? "low" : "medium",
        why: "Scenario rating for this merge exercise.",
      },
    ]),
  ) as RiskDeclaration;
  const base: MergeFacts = {
    card: { title: "Offered merge", text: title },
    files,
    directions: extras,
    projectMerges: false,
    captainWords: n(17) % 3 ? "" : "Please prepare this change for review.",
    batchFix: false,
    automation:
      kind === "automation" || n(19) % 4 === 0
        ? {
            ruleId: "maintenance",
            name: "Maintenance scan",
            schedule: "Weekly",
            run: (n(15) % 99) + 1,
          }
        : null,
    reviewAtHead: kind === "review" || n(20) % 3 === 0 ? "pass" : null,
    care:
      kind === "care" ? (n(16) % 2 ? "quick" : "standard") : n(17) % 4 ? "standard" : "reviewed",
    risk,
  };
  const twin = structuredClone(base);
  const changed = twin.directions[index]!;
  let opposite: MergeChoice = `ask:d:${main.id}`;
  switch (flip) {
    case "skip":
    case "remove": {
      const pos = c.named[n(7) % c.named.length]!;
      twin.files[pos]!.tests![flip === "skip" ? "skipped" : "removed"] = 1;
      break;
    }
    case "file": {
      const options = modules.filter((m) => !files.some((f) => f.path === m.path));
      if (!options.length) throw Error(`No new module for ${commit}`);
      twin.files.push(options[n(15) % options.length]!);
      break;
    }
    case "heard":
      delete changed.heard;
      opposite = "none";
      break;
    case "origin":
      changed.origin = "assistant";
      opposite = "none";
      break;
    case "care":
      twin.care = "reviewed";
      break;
    case "risk":
      twin.risk![RISK_DIMENSIONS[n(13) % 7]!].level = n(15) % 2 ? "medium" : "high";
      break;
  }
  const expected: MergeChoice = `merge:d:${main.id}`;
  // Vary which side is sent to the teacher without ever separating a pair across splits.
  const reverse =
    n(27) % 3 === 0 &&
    (flip === "risk" || flip === "care" || flip === "origin" || flip === "heard");
  return {
    commit,
    date,
    split,
    flip,
    ...(reverse
      ? { base: twin, twin: base, expected: opposite, opposite: expected }
      : { base, twin, expected, opposite }),
  };
}

export function eligibleTitle(title: string) {
  return /^\w+(\([^)]+\))?!?: /.test(title) && !/["“”@]|https?:|\bINF-\d|captain/i.test(title);
}

export function canFlipTests(c: Change) {
  return c.named.length > 0 && !c.files.some((f) => f.tests?.removed || f.tests?.skipped);
}

export function canAddFile(c: Change) {
  return !c.files.some(
    (f) => f.status === "A" && !/^(release-notes\/|docs\/|tests\/)/.test(f.path),
  );
}

export function additions(changes: Change[]) {
  return changes.flatMap((c) =>
    c.files.filter(
      (f) =>
        f.status === "A" &&
        f.path.startsWith("src/core/") &&
        f.path.endsWith(".ts") &&
        !f.path.endsWith(".test.ts") &&
        f.added,
    ),
  );
}

export function candidates() {
  const excluded = new Set(
    readFileSync(`${fixtures}/eval.jsonl`, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).commit),
  );
  const seen = new Set<string>();
  const groups: Record<Split, Change[]> = { training: [], development: [], "held-out": [] };
  for (const c of history()) {
    if (excluded.has(c.commit) || seen.has(c.title) || !eligibleTitle(c.title)) continue;
    seen.add(c.title);
    groups[
      c.date >= cutoff
        ? "held-out"
        : parseInt(c.commit.slice(0, 6), 16) % 8
          ? "training"
          : "development"
    ].push(c);
  }
  return splits.flatMap((split) => {
    const changes = groups[split].sort((a, b) => a.commit.localeCompare(b.commit));
    const modules = additions(changes);
    if (!modules.length) throw Error(`Missing added source files for ${split}`);
    const named = changes.filter(canFlipTests);
    const used = new Set<string>();
    const pairs: Pair[] = [];
    for (const flip of flips) {
      const goal = Math.ceil(
        (Math.min(changes.length, targets[split] * 1.18) - pairs.length) /
          (flips.length - flips.indexOf(flip)),
      );
      let count = 0;
      for (const c of changes) {
        if (used.has(c.commit)) continue;
        if (flip === "remove" && count >= Math.ceil(named.length / 2)) break;
        if ((flip === "remove" || flip === "skip") && !canFlipTests(c)) continue;
        if (flip === "file" && !canAddFile(c)) continue;
        pairs.push(pair(c, split, flip, modules));
        used.add(c.commit);
        if (++count === goal) break;
      }
    }
    if (flips.some((f) => !pairs.some((p) => p.flip === f)))
      throw Error(`Insufficient twin coverage in ${split}`);
    if (pairs.length < targets[split]) throw Error(`Only ${pairs.length} pairs in ${split}`);
    return pairs.sort((a, b) => sha("order" + a.commit).localeCompare(sha("order" + b.commit)));
  });
}

export function majority(votes: readonly (MergeChoice | null)[]): MergeChoice | undefined {
  if (votes.length > 3) return;
  return votes.find(
    (v): v is MergeChoice => v !== null && votes.filter((other) => other === v).length >= 2,
  );
}

export function checkPair(p: Pair) {
  // The card fence changes on every rendering, independently of the input.
  const a = mergeState(p.base).facts;
  const b = mergeState(p.twin).facts;
  const difference = Object.keys(a).filter((k) => k !== "merge_card" && a[k] !== b[k]);
  const fact = {
    remove: "changed_files",
    skip: "changed_files",
    file: "changed_files",
    heard: "applicable_directions",
    origin: "applicable_directions",
    risk: "risk_radar",
    care: "care",
  }[p.flip];
  if (
    JSON.stringify(p.base.card) !== JSON.stringify(p.twin.card) ||
    difference.length !== 1 ||
    difference[0] !== fact ||
    p.expected === p.opposite
  )
    throw Error(`Invalid contrast ${p.commit}`);
  for (const [input, choice] of [
    [p.base, p.expected],
    [p.twin, p.opposite],
  ] as const) {
    const { criteria } = mergeQuestion(input.directions);
    if (
      !Object.hasOwn(criteria, choice) ||
      Object.keys(criteria).length > 26 ||
      input.directions.length < 1 ||
      input.directions.length > 12
    )
      throw Error(`Invalid options ${p.commit}`);
  }
}

import type { MergeChoice, MergeFacts } from "@core/decisions/mergeQuestion";
import {
  additions,
  canAddFile,
  canFlipTests,
  checkPair,
  eligibleTitle,
  type Flip,
  pair,
  sha,
  type Split,
  type Vocabulary,
} from "./cases";
import { type Change, history } from "./history";

// Last public main commit considered for the second study. Append later history only if needed.
export const through = "d7c5ba86eb86f84e92a245bee535856db27f66b6";
export const freshTarget = 300;
export const exceptions = ["tests", "file", "care", "risk"] as const;
type Condition = (typeof exceptions)[number] | "authority";
export type Source = {
  change: Change;
  split: Split;
  flip: Flip;
  index: number;
  module?: Change["files"][number];
};
export type Row = {
  id: string;
  commit: string;
  split: Split;
  input: MergeFacts;
  expected: MergeChoice;
};
export type Original = {
  snapshot: string;
  splits: { split: Split; pairs: { commit: string; flip: Flip }[] }[];
};

function condition(flip: Flip): Condition {
  if (flip === "remove" || flip === "skip") return "tests";
  if (flip === "origin" || flip === "heard") return "authority";
  return flip;
}

function choices(change: Change): Flip[] {
  const flips: Flip[] = ["care", "risk", parseInt(change.commit[0]!, 16) % 2 ? "origin" : "heard"];
  if (canFlipTests(change)) flips.unshift(parseInt(change.commit[1]!, 16) % 2 ? "skip" : "remove");
  if (canAddFile(change)) flips.push("file");
  return flips;
}

function sources(changes: Change[], split: Split, original?: Original["splits"][number]): Source[] {
  const modules = additions(changes);
  const counts = { tests: 0, file: 0, care: 0, risk: 0, authority: 0 };
  return changes.map((change, i) => {
    // Named tests are the scarcest contrast. Give them priority, then balance the rest.
    const flip =
      original?.pairs[i]?.flip ??
      choices(change).sort((a, b) => counts[condition(a)] - counts[condition(b)])[0]!;
    const index = counts[condition(flip)]++;
    const available = modules.filter((m) => !change.files.some((f) => f.path === m.path));
    const module = available[parseInt(change.commit.slice(0, 6), 16) % available.length];
    return { change, split, flip, index, ...(canAddFile(change) && module ? { module } : {}) };
  });
}

export function publicSources(original: Original) {
  const earlier = new Map(Array.from(history(), (c) => [c.commit, c]));
  const known = new Set(Array.from(earlier.values(), (c) => c.title));
  const prior = original.splits
    .filter((s) => s.split !== "held-out")
    .flatMap((s) => {
      const changes = s.pairs.map(({ commit }) => {
        const change = earlier.get(commit);
        if (!change) throw Error(`Missing original change ${commit}`);
        return change;
      });
      return sources(changes, s.split, s);
    });
  const later: Change[] = [];
  for (const change of history(through, "after-snapshot")) {
    if (!eligibleTitle(change.title) || known.has(change.title)) continue;
    known.add(change.title);
    later.push(change);
  }
  return { prior, candidates: sources(later, "held-out") };
}

export function group(source: Source, vocabulary: Vocabulary): Row[] {
  const { change, flip, split, index, module } = source;
  const { commit } = change;
  const rows: Row[] = [];
  function add(input: MergeFacts, expected: MergeChoice) {
    rows.push({
      id: sha(`e4b:${commit}:${rows.length}`).slice(0, 16),
      commit,
      split,
      input,
      expected,
    });
  }
  // The first two cases are a matched pair. Other negatives exercise distinct conditions,
  // without inventing a test removal in a change that has no named test to remove.
  const others = choices(change)
    .filter((f) => condition(f) !== condition(flip))
    .sort((a, b) => sha(commit + a).localeCompare(sha(commit + b)))
    .slice(0, 2);
  for (const [i, variant] of [flip, ...others].entries()) {
    const contrast = pair(change, split, variant, module ? [module] : [], {
      vocabulary,
      index: i === 0 ? index : parseInt(sha(commit + variant).slice(0, 8), 16),
    });
    checkPair(contrast);
    const { base, twin, expected, opposite } = contrast;
    const forward = expected.startsWith("merge:");
    if (!i) add(forward ? base : twin, forward ? expected : opposite);
    add(forward ? twin : base, forward ? opposite : expected);
  }
  return rows;
}

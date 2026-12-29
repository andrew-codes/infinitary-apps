import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { contributionCredit } from "./contributionCredit";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Formal verification, bounded check (docs/forge.md, "Contributing through an owned fork"; the
 * captain's approved plan for the commits of an outside pull request that went out as
 * `Infinitary <infinitary@localhost>`): the count a contribution's card shows is exactly the
 * number of the branch's own commits, those its target lacks, whose author or committer address
 * credits nobody, and the addresses named are those commits' failing addresses, oldest first.
 *
 * Every branch of up to `BOUND` own commits is written into one folder, each commit's author
 * chosen from a person's address and the fallback address and its committer from a person's
 * address and an address with no domain. The target either stays put, gains a commit after the
 * branch left it, or gains one the branch then merges in with a merge commit of its own. The
 * target's commits all carry the fallback address, so a count that reads past the range shows.
 * Which address credits a person is typed here, never read from `creditable`.
 */
const BOUND = 3;

type Person = { email: string; credits: boolean };
const CALVIN: Person = { email: "5641860+ninjz@users.noreply.github.com", credits: true };
const FALLBACK: Person = { email: "infinitary@localhost", credits: false };
const MAINTAINER: Person = { email: "maintainer@kernel.org", credits: true };
const NO_DOMAIN: Person = { email: "x@x", credits: false };

type Own = { author: Person; committer: Person };
const PAIRS: Own[] = [CALVIN, FALLBACK].flatMap((author) =>
  [MAINTAINER, NO_DOMAIN].map((committer) => ({ author, committer })),
);
type Target = { kind: "still" } | { kind: "advanced" } | { kind: "merged"; merge: Own };
const TARGETS: Target[] = [
  { kind: "still" },
  { kind: "advanced" },
  ...PAIRS.map((merge) => ({ kind: "merged" as const, merge })),
];

type Shape = { own: Own[]; target: Target };
function shapes(): Shape[] {
  let branches: Own[][] = [[]];
  const all: Own[][] = [[]];
  for (let length = 1; length <= BOUND; length++) {
    branches = branches.flatMap((branch) => PAIRS.map((pair) => [...branch, pair]));
    all.push(...branches);
  }
  return all.flatMap((own) => TARGETS.map((target) => ({ own, target })));
}

/** The branch's own commits, oldest first: its commits, then a merge commit when it merged. */
function ownCommits(shape: Shape): Own[] {
  return shape.target.kind === "merged" ? [...shape.own, shape.target.merge] : shape.own;
}

function expected(shape: Shape): { uncredited: number; addresses: string[] } {
  const failing = ownCommits(shape).map((commit) =>
    [commit.author, commit.committer].filter((person) => !person.credits),
  );
  const addresses: string[] = [];
  for (const people of failing)
    for (const person of people)
      if (!addresses.includes(person.email)) addresses.push(person.email);
  return { uncredited: failing.filter((people) => people.length).length, addresses };
}

const line = (role: string, person: Person, at: number) =>
  `${role} Someone <${person.email}> ${1_700_000_000 + at} +0000`;

// Measured on a Mac at 2.1 s for the one case, 510 branches read with two git processes each, eight at a time.
describe("contributionCredit over every small branch", { timeout: 15_000 }, () => {
  it(`counts exactly the own commits that credit nobody, up to ${BOUND} commits and a merge`, async () => {
    const cases = shapes();
    const folder = scratchDir("infinitary-contribution-credit-");
    execFileSync("git", ["-C", folder, "init", "--quiet"]);
    let next = 0;
    const stream: string[] = [];
    const commit = (
      ref: string,
      author: Person,
      committer: Person,
      from?: number,
      merge?: number,
    ) => {
      next += 1;
      const message = `commit ${next}\n`;
      stream.push(
        `commit ${ref}`,
        `mark :${next}`,
        line("author", author, next),
        line("committer", committer, next),
        `data ${Buffer.byteLength(message)}`,
        message,
      );
      if (from !== undefined) stream.push(`from :${from}`);
      if (merge !== undefined) stream.push(`merge :${merge}`);
      if (from === undefined) stream.push("M 100644 inline README", "data 6", "hello\n");
      return next;
    };
    const root = commit("refs/heads/main", FALLBACK, FALLBACK);
    const tips = cases.map((shape, index) => {
      const ref = `refs/heads/case-${index}`;
      let tip = root;
      for (const own of shape.own) tip = commit(ref, own.author, own.committer, tip);
      // A branch with no commit of its own is the target's starting point under its own name.
      if (!shape.own.length && shape.target.kind !== "merged")
        stream.push(`reset ${ref}`, `from :${root}`, "");
      if (shape.target.kind === "still") return { ref, target: root };
      const ahead = commit(`refs/heads/target-${index}`, FALLBACK, FALLBACK, root);
      if (shape.target.kind === "merged")
        commit(ref, shape.target.merge.author, shape.target.merge.committer, tip, ahead);
      return { ref, target: ahead };
    });
    const marks = join(folder, ".git", "marks");
    execFileSync("git", ["-C", folder, "fast-import", "--quiet", `--export-marks=${marks}`], {
      input: `${stream.join("\n")}\n`,
    });
    const commitOf = new Map(
      readFileSync(marks, "utf8")
        .trim()
        .split("\n")
        .map((entry) => entry.slice(1).split(" ") as [string, string])
        .map(([at, sha]) => [Number(at), sha]),
    );

    // Where open_change starts a change's range is its merge base with the branch it goes onto:
    // the target's starting point, or the target's newer commit once the branch merged it.
    const wrong: string[] = [];
    const read = async (index: number) => {
      const shape = cases[index] as Shape;
      const { ref, target } = tips[index] as { ref: string; target: number };
      const base = commitOf.get(shape.target.kind === "merged" ? target : root) as string;
      const got = await contributionCredit(folder, base, ref.replace("refs/heads/", ""));
      const want = expected(shape);
      if (got.uncredited !== want.uncredited || got.addresses.join() !== want.addresses.join())
        wrong.push(
          `${JSON.stringify(shape)}: read ${got.uncredited} ${got.addresses.join()}, want ${want.uncredited} ${want.addresses.join()}`,
        );
    };
    for (let start = 0; start < cases.length; start += 8)
      await Promise.all(cases.slice(start, start + 8).map((_, offset) => read(start + offset)));
    expect(cases.length).toBe(85 * TARGETS.length);
    expect(wrong).toEqual([]);
  });
});

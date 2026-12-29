import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { host, run, write } from "../../../tests/helpers/combineHost";
import { LEFTOVER_BRANCH_AGE_MS, removeLeftovers } from "./leftovers";

// This file runs real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts/leftover-batch-branches.md): real git against a bare host.
vi.setConfig({ testTimeout: 20_000 });

// Intent: a push cut at its time limit left two batch branches that no batch named, and the fix
// removes such branches. The rule, in plain words: a branch goes only when it is a batch branch,
// no batch of this home names it, no pull request is open from it, and it was combined a day ago
// or more, since another person's home may have pushed it moments before opening its own.
// Bounded check: every one of the 16 mixes of those four facts, on a real bare repository.

const NOW = Date.UTC(2026, 10, 11, 18, 30);

describe("removing leftover batch branches", () => {
  it("removes exactly the old batch branches no batch and no open pull request names", async () => {
    const at = host();
    const named = new Set<string>();
    const offered = new Set<string>();
    const expected: string[] = [];
    const kept: string[] = ["main"];
    for (let mix = 0; mix < 16; mix++) {
      const [own, isNamed, isOffered, isOld] = [1, 2, 4, 8].map((bit) => (mix & bit) !== 0);
      const branch = `${own ? "infinitary-batch" : "inf"}/mix${mix}`;
      const date = new Date(NOW - LEFTOVER_BRANCH_AGE_MS + (isOld ? 0 : 60_000)).toISOString();
      write(at.work, "src/mix.ts", `export const mix = ${mix};\n`);
      run(at.work, "add", "-A");
      // The committer's date is when the app combined it, which only the environment sets.
      execFileSync("git", ["-C", at.work, "commit", "--quiet", "-m", `chore: mix ${mix}`], {
        env: { ...process.env, GIT_COMMITTER_DATE: date },
      });
      run(at.work, "push", "--quiet", "origin", `HEAD:refs/heads/${branch}`);
      if (isNamed) named.add(branch);
      if (isOffered) offered.add(branch);
      (own && !isNamed && !isOffered && isOld ? expected : kept).push(branch);
    }
    expect(expected).toEqual(["infinitary-batch/mix9"]);

    const removed = await removeLeftovers({
      repoDir: at.home,
      named,
      offered: async (branch) => offered.has(branch),
      now: NOW,
    });

    expect(removed).toEqual(expected);
    expect(
      run(at.bare, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").sort(),
    ).toEqual(kept.sort());
  });
});

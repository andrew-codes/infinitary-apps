import type { BatchChange } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import {
  AT,
  change,
  dropCalls,
  everyDrop,
  type Host,
  host,
  outsidePull,
  PARSER,
  run,
  write,
} from "../../../tests/helpers/combineHost";
import { combine, generatedOnTop, LEFT_OUT_WORDS, pushBatch } from "./combine";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts/dropped-branch-reads.md): each test reads a branch over 24
// connections on real git against a bare host.
vi.setConfig({ testTimeout: 60_000 });

// Intent: outside request #978, a bug being fixed: a dropped connection read as a moved branch.
// As one rule: a change is left out as moved only when its branch really is elsewhere or gone,
// and never carried then, whichever calls to the place the project lives drop.
//
// Bounded check: every set of drops among the first three calls after the default branch's own
// fetch, for a branch at its approved version, one moved past it and one that is gone.
const STATES = ["approved", "moved", "gone"] as const;
/** Turn 0 is the default branch's own fetch. */
const DROPS = everyDrop(3).map((drops) => drops.map((turn) => turn + 1));

/** One approved change of the project itself, or a contributor's, and the ref it is read from. */
const ROUTES: Record<string, (at: Host) => { approved: BatchChange; ref: string }> = {
  "a branch of the project": (at) => {
    const approved = change(at, PARSER);
    return { approved, ref: `refs/heads/${approved.branch}` };
  },
  "an outside pull request": (at) => ({
    approved: outsidePull(at).change,
    ref: "refs/pull/7/head",
  }),
};

describe("a change's branch read over a connection that drops", () => {
  it.each(Object.keys(ROUTES))("never reads %s as moved unless it is", async (route) => {
    const outcomes: string[] = [];
    for (const state of STATES) {
      const at = host();
      const { approved, ref } = (ROUTES[route] as (typeof ROUTES)[string])(at);
      if (state === "moved") run(at.bare, "update-ref", ref, run(at.bare, "rev-parse", "main"));
      if (state === "gone") run(at.bare, "update-ref", "-d", ref);
      for (const drops of DROPS) {
        dropCalls(at, drops);
        const result = await combine({
          repoDir: at.home,
          defaultBranch: "main",
          changes: [approved],
          at: AT,
        }).catch((caught: unknown) => caught as { code?: number });
        const outcome = !("members" in result)
          ? `ended ${result.code}`
          : result.members.length
            ? "carried"
            : (result.leftOut[0]?.reason ?? "missing");
        const allowed =
          state === "approved"
            ? drops.length < 2
              ? ["carried"]
              : ["carried", "ended 128"]
            : [LEFT_OUT_WORDS.moved, ...(drops.length ? ["ended 128"] : [])];
        expect(allowed, `${state}, calls ${drops.join(", ") || "none"} dropped`).toContain(outcome);
        outcomes.push(`${state}: ${outcome}`);
      }
    }
    expect(outcomes).toHaveLength(24);
    // Every outcome the rule allows was reached, so no state passed for want of a drop that bit.
    expect([...new Set(outcomes)].sort()).toEqual([
      "approved: carried",
      "approved: ended 128",
      "gone: ended 128",
      `gone: ${LEFT_OUT_WORDS.moved}`,
      "moved: ended 128",
      `moved: ${LEFT_OUT_WORDS.moved}`,
    ]);
  });
});

// Intent: INF-19887's brief, a bug being fixed: a dropped fetch of the project's own generated commit
// read as no such commit, so the batch was combined again over it and its checks ran again. As one
// rule: that commit is passed over only when the branch really is elsewhere or gone, whichever of
// the three calls that read it drop.
it("never passes over a batch's generated commit for a connection that drops", async () => {
  const at = host();
  const branch = "infinitary-batch/7c41";
  const commit = (words: string, path: string, text: string) => {
    write(at.work, path, text);
    run(at.work, "add", "-A");
    run(at.work, "commit", "--quiet", "-m", words);
  };
  commit("chore: mark the words generated", ".gitattributes", "src/words.ts linguist-generated\n");
  run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
  const { head } = await combine({
    repoDir: at.home,
    defaultBranch: "main",
    changes: [change(at, PARSER)],
    at: AT,
  });
  await pushBatch({ repoDir: at.home, branch, head, expected: null });
  run(at.work, "fetch", "--quiet", "origin");
  run(at.work, "checkout", "--quiet", "--detach", `origin/${branch}`);
  commit("chore: write the words again", "src/words.ts", "export const words = 2;\n");
  run(at.work, "push", "--quiet", "origin", `HEAD:refs/heads/${branch}`);
  const pushed = run(at.work, "rev-parse", "HEAD");

  const outcomes = new Set<string>();
  for (const state of STATES) {
    if (state === "moved") run(at.bare, "update-ref", `refs/heads/${branch}`, head);
    if (state === "gone") run(at.bare, "update-ref", "-d", `refs/heads/${branch}`);
    for (const drops of everyDrop(3)) {
      dropCalls(at, drops);
      const outcome = await generatedOnTop({ repoDir: at.home, branch, head, pushed, at: AT }).then(
        (written) => (written ? "written again" : "passed over"),
        (caught: { code?: number }) => `ended ${caught.code}`,
      );
      const answer = state === "approved" ? "written again" : "passed over";
      const allowed =
        drops.length === 0 || (state === "approved" && drops.length < 2)
          ? [answer]
          : [answer, "ended 128"];
      expect(allowed, `${state}, calls ${drops.join(", ") || "none"} dropped`).toContain(outcome);
      outcomes.add(`${state}: ${outcome}`);
    }
  }
  // Every outcome the rule allows was reached, so no state passed for want of a drop that bit.
  expect([...outcomes].sort()).toEqual([
    "approved: ended 128",
    "approved: written again",
    "gone: ended 128",
    "gone: passed over",
    "moved: ended 128",
    "moved: passed over",
  ]);
});

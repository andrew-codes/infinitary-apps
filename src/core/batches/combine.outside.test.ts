import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  AT,
  CONTRIBUTOR,
  change,
  host,
  outsidePull,
  PARSER,
  run,
  write,
} from "../../../tests/helpers/combineHost";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { combine, LEFT_OUT_WORDS } from "./combine";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git against a bare host, as combine.test.ts.
vi.setConfig({ testTimeout: 10_000 });

// Intent: the captain's question "is there a way to make outside prs join my batches, but we
// don't end up losing attribution and crediting the contributor", answered by the approved
// plan: the batch carries an approved outside pull request unchanged, as the second parent of
// one merge commit, so every contributor commit keeps its id and author and the host reads
// that pull request merged once the batch merges.

const MAINTAINER = "Mae Maintainer";

describe("an outside pull request in a batch", () => {
  it("goes in as a merge commit that keeps the contributor's own commits unchanged", async () => {
    const at = host();
    run(at.home, "config", "user.name", MAINTAINER);
    run(at.home, "config", "user.email", "mae@example.com");
    const parser = change(at, PARSER);
    const outside = outsidePull(at);

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser, outside.change],
      at: AT,
    });

    expect(result.leftOut).toEqual([]);
    const [own, merge] = result.members.map((member) => member.commit) as [string, string];
    expect(result.head).toBe(merge);
    // First parent the batch so far, second the approved head as the contributor pushed it.
    expect(run(at.home, "rev-list", "--parents", "-n", "1", merge)).toBe(
      `${merge} ${own} ${outside.change.head}`,
    );
    expect(run(at.home, "rev-list", "--reverse", `${own}..${merge}^2`).split("\n")).toEqual(
      outside.commits,
    );
    expect(
      run(at.home, "log", "--format=%an|%s", `${own}..${merge}^2`).split("\n").reverse(),
    ).toEqual([
      `${CONTRIBUTOR}|add a total row`,
      `${CONTRIBUTOR}|typo`,
      `${CONTRIBUTOR}|Total row: handle empty`,
    ]);
    expect(run(at.home, "log", "-1", "--format=%an|%cn", merge)).toBe(
      `${MAINTAINER}|${MAINTAINER}`,
    );
    expect(run(at.home, "log", "-1", "--format=%B", merge)).toBe(
      "feat(report): add a total row\n\n- A report ends with its total.\n\nInfinitary-Outside-Pull-Request: lin/meter#7",
    );
    expect(run(at.home, "diff", "--name-only", own, merge)).toBe("src/report.ts");
  });

  // A merge commit lands on the project's public history, so a computer with no git name saved
  // must never put one git guessed from its account and computer names there.
  it("goes in under the app's name when the computer saves no git name", async () => {
    const at = host();
    const outside = outsidePull(at);
    const empty = scratchDir("infinitary-combine-no-name-");
    vi.stubEnv("HOME", empty);
    vi.stubEnv("GIT_CONFIG_GLOBAL", join(empty, ".gitconfig"));
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    for (const name of ["AUTHOR", "COMMITTER"]) {
      vi.stubEnv(`GIT_${name}_NAME`, undefined);
      vi.stubEnv(`GIT_${name}_EMAIL`, undefined);
    }
    try {
      const result = await combine({
        repoDir: at.home,
        defaultBranch: "main",
        changes: [outside.change],
        at: AT,
      });

      expect(run(at.home, "log", "-1", "--format=%an <%ae>|%cn <%ce>", result.head ?? "")).toBe(
        "Infinitary <infinitary@localhost>|Infinitary <infinitary@localhost>",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("leaves it out when its pull request moved past the approved version", async () => {
    const at = host();
    const outside = outsidePull(at);
    write(at.work, "src/report.ts", "export const rows = ['later'];\n");
    run(at.work, "commit", "--quiet", "-am", "a later push");
    run(at.work, "push", "--quiet", "--force", "origin", "HEAD:refs/pull/7/head");

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [outside.change],
      at: AT,
    });

    expect(result.members).toEqual([]);
    expect(result.leftOut).toEqual([{ change: outside.change, reason: LEFT_OUT_WORDS.moved }]);
  });

  it("leaves it out once the project allows no merge commit", async () => {
    const at = host();
    const outside = outsidePull(at);

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      mergeCommits: false,
      changes: [outside.change],
      at: AT,
    });

    expect(result.members).toEqual([]);
    expect(result.leftOut).toEqual([
      { change: outside.change, reason: LEFT_OUT_WORDS.outsideNoMergeCommit, alone: true },
    ]);
  });

  it("leaves a clash with the default branch out without rebuilding it on the batch", async () => {
    const at = host();
    const outside = outsidePull(at);
    run(at.work, "checkout", "--quiet", "-B", "moved", "origin/main");
    write(at.work, "src/report.ts", "export const rows = ['date', 'amount'];\n");
    run(at.work, "commit", "--quiet", "-am", "chore: rename the total");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [outside.change],
      at: AT,
    });

    expect(result.leftOut).toEqual([{ change: outside.change, reason: LEFT_OUT_WORDS.conflict }]);
  });
});

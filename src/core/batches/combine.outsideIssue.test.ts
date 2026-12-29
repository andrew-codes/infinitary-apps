import { describe, expect, it, vi } from "vitest";
import { outsideIssueWork } from "../../../scripts/intake/outside-issue.mjs";
import {
  AT,
  change,
  host,
  outsidePull,
  PARSER,
  run,
  write,
} from "../../../tests/helpers/combineHost";
import { combine } from "./combine";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git against a bare host, as combine.test.ts.
vi.setConfig({ testTimeout: 10_000 });

// Intent: the approved plan's "Prove the line survives a batch merge": the workflow that thanks a
// reporter reads main's commits, so a change's Outside-issue line must reach them as it was
// approved (docs/outside-intake.md, "The line in the commit").

describe("a change's Outside-issue line in a batch", () => {
  it("reaches the batch's commits as approved, and a contributor's own commit names nothing", async () => {
    const at = host();
    const parser = change(at, {
      ...PARSER,
      author: "Bob Okafor",
      body: `${PARSER.body}\n\nOutside-issue: #412 1 of 2`,
    });
    const rows = change(at, {
      taskId: "task-rows",
      title: "fix(report): keep the last row",
      body: "- The last row stays.\n\nOutside-issue: #412 2 of 2\nOutside-issue: #77 on iPhone",
      files: { "src/rows.ts": "export const last = true;\n" },
      approvedAt: 1_500,
    });
    const outside = outsidePull(at);
    // Anyone can write the line in their own branch, which joins main with its commits unchanged.
    write(at.work, "src/report.ts", "export const rows = ['date', 'sum'];\n");
    run(at.work, "commit", "-am", "claim another issue\n\nOutside-issue: #99");
    run(at.work, "push", "--force", "origin", "HEAD:refs/pull/7/head");
    const approved = {
      ...outside.change,
      head: run(at.work, "rev-parse", "HEAD"),
      body: "- A report ends with its total.\n\nOutside-issue: #50",
    };

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser, rows, approved],
      at: AT,
    });

    expect(result.leftOut).toEqual([]);
    run(
      at.home,
      ...["-c", "user.name=Ada Crew", "-c", "user.email=ada@example.com"],
      ...["merge", "--no-ff", "-m", "merge 3 approved changes", result.head!],
    );
    const read = [...outsideIssueWork({ cwd: at.home, ref: "HEAD" })]
      .map(([number, { lines, broken }]) => ({
        number,
        broken,
        lines: lines
          .map(({ part, of, app, commit }) => ({ part, of, app, commit }))
          .sort((a, b) => (a.part ?? 0) - (b.part ?? 0)),
      }))
      .sort((a, b) => a.number - b.number);
    const [first, second, third] = result.members.map((member) => member.commit);
    expect(read).toEqual([
      { number: 50, broken: false, lines: [{ part: null, of: null, app: null, commit: third }] },
      {
        number: 77,
        broken: false,
        lines: [{ part: null, of: null, app: "iPhone", commit: second }],
      },
      {
        number: 412,
        broken: false,
        lines: [
          { part: 1, of: 2, app: null, commit: first },
          { part: 2, of: 2, app: null, commit: second },
        ],
      },
    ]);
  });
});

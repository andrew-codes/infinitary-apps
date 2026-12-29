import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubChecks, REPLACED_RUN_WAIT_MS } from "./checkReads";

// Bounded check of a check cancelled for a newer run GitHub has not listed yet
// (INF-17475). The rule, written from the task's goal before the code: a check
// GitHub says a newer run replaced never reads as failed within ten minutes of
// the cancel, and a check that failed, or was cancelled for any other reason,
// always reads as it ended, unless a listed newer run decides it.

/** GitHub's own words on a cancelled check, as this project's runs carry them. */
const WORDS = {
  newer: [
    "Canceling since a higher priority waiting request for careful-review-check-2706 exists",
    "The operation was canceled.",
  ],
  person: ["The run was canceled by @octocat.", "The operation was canceled."],
  timeLimit: [
    "The job has exceeded the maximum execution time of 20m0s",
    "The operation was canceled.",
  ],
  none: [],
} satisfies Record<string, string[]>;
type Why = keyof typeof WORDS;
const WHYS = Object.keys(WORDS) as Why[];

const HEAD = "059ac8d708b4405a4924ff73718bddd899ed779a";
const NOW = Date.parse("2026-12-24T12:16:22Z");
const MINUTE = 60_000;
const at = (ago: number) => new Date(NOW - ago).toISOString();

const CHECK = ["cancelled", "failure"] as const;
const RUN = ["cancelled", "failure", "in_progress"] as const;
/** What GitHub lists of newer runs: none, one itself cancelled before any job, or one that passed. */
const NEWER = ["unlisted", "cancelled before a job", "passed"] as const;
const AGES = [12_000, 10 * MINUTE - 1, 10 * MINUTE, 60 * MINUTE];
type Case = {
  check: (typeof CHECK)[number];
  why: Why;
  /** Why the run's other check was cancelled, or that it passed. */
  other: Why | "passed";
  run: (typeof RUN)[number];
  newer: (typeof NEWER)[number];
  age: number;
};

function expected(c: Case) {
  if (c.newer === "passed") return "success";
  if (c.check === "failure") return "failure";
  const replaced =
    c.run !== "failure" && (c.why === "newer" || (c.why === "none" && c.other === "newer"));
  // The newer run that was itself cancelled ended 12 seconds ago in every case.
  const age = c.newer === "unlisted" ? c.age : 12_000;
  return replaced && age < 10 * MINUTE ? "pending" : "cancelled";
}

async function read(c: Case) {
  const base = { workflow_id: 7, event: "push", head_sha: HEAD };
  const workflowRuns = [
    {
      ...base,
      id: 1,
      check_suite_id: 10,
      run_number: 2129,
      status: c.run === "in_progress" ? "in_progress" : "completed",
      conclusion: c.run === "in_progress" ? null : c.run,
    },
    ...(c.newer === "unlisted"
      ? []
      : [
          {
            ...base,
            id: 2,
            check_suite_id: 20,
            run_number: 2130,
            status: "completed",
            conclusion: c.newer === "passed" ? "success" : "cancelled",
            updated_at: at(12_000),
          },
        ]),
  ];
  const ended = { status: "completed", completed_at: at(c.age), check_suite: { id: 10 } };
  const checkRuns = [
    { ...ended, id: 100, name: "review", conclusion: c.check },
    {
      ...ended,
      id: 101,
      name: "lint",
      conclusion: c.other === "passed" ? "success" : "cancelled",
    },
    ...(c.newer === "passed"
      ? [{ ...ended, id: 200, name: "review", conclusion: "success", check_suite: { id: 20 } }]
      : []),
  ];
  const words: Record<string, string[]> = {
    100: WORDS[c.why],
    101: c.other === "passed" ? [] : WORDS[c.other],
  };
  const checks = new GitHubChecks({
    place: "GitHub",
    repoPath: "/repos/octo/meter",
    source: "octo/meter",
    read: async () => ({ total_count: workflowRuns.length, workflow_runs: workflowRuns }),
    pages: async <T>(path: string, itemsOf: (page: unknown) => T[]) => {
      const annotated = /\/check-runs\/(\d+)\/annotations$/.exec(path)?.[1];
      return {
        items: annotated
          ? itemsOf((words[annotated] ?? []).map((message) => ({ message })))
          : path.endsWith("/check-runs")
            ? itemsOf({ check_runs: checkRuns })
            : itemsOf({ statuses: [], jobs: [] }),
        complete: true,
      };
    },
  });
  const facts = await checks.read({ url: null, branch: "b", headSha: HEAD });
  return facts.items.filter((item) => item.name === "review").map((item) => item.state);
}

describe("a check cancelled for a newer run GitHub has not listed (bounded)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("every reason, run ending, listing of a newer run and age around the bound", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    expect(REPLACED_RUN_WAIT_MS).toBe(10 * MINUTE);
    let cases = 0;
    for (const check of CHECK)
      for (const why of WHYS)
        for (const other of [...WHYS, "passed"] as const)
          for (const run of RUN)
            for (const newer of NEWER)
              for (const age of AGES) {
                const c = { check, why, other, run, newer, age };
                expect({ ...c, read: await read(c) }).toEqual({ ...c, read: [expected(c)] });
                cases++;
              }
    expect(cases).toBe(2 * 4 * 5 * 3 * 3 * 4);
  });
});

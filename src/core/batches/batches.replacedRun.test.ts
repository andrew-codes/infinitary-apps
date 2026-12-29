import type { BatchChange } from "@shared/batches";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setup } from "../../../tests/helpers/batchesHarness";
import { stub } from "../../../tests/helpers/githubForgeStub";

// Intent: INF-17475. The app pushed a batch's version and rewrote its pull request's
// description 25 seconds later; the Careful review check starts on both and its newer run
// cancelled the older. GitHub had not listed the newer run when the app read the checks, so
// the app held the batch and woke a repair though nothing had failed. The rule: a check
// cancelled because a newer run replaced it never holds a batch, listed or not, and one a
// person cancelled still does.
//
// The runs, jobs, times and annotations are GitHub's own answers for that batch, its project
// and branch renamed; the project and its host are `batchesHarness.ts`.

const HEAD = "059ac8d708b4405a4924ff73718bddd899ed779a";
const BRANCH = "infinitary-batch/2b974298";
const OLDER = {
  id: 51582991550,
  name: "careful-review-check",
  event: "pull_request_target",
  run_number: 2129,
  workflow_id: 415405409,
  check_suite_id: 116828103675,
  status: "completed",
  conclusion: "cancelled",
  run_started_at: "2026-12-24T12:15:43Z",
  updated_at: "2026-12-24T12:16:10Z",
  head_sha: HEAD,
  head_branch: BRANCH,
  head_repository: { full_name: "octo/meter" },
  pull_requests: [{ number: 2706 }],
};
const NEWER = {
  ...OLDER,
  id: 51583058465,
  run_number: 2130,
  check_suite_id: 116828103676,
  conclusion: "success",
  run_started_at: "2026-12-24T12:16:08Z",
  updated_at: "2026-12-24T12:17:00Z",
};
const OLDER_CHECK = {
  id: 159429401924,
  name: "Pull request · Careful review check",
  status: "completed",
  conclusion: "cancelled",
  started_at: "2026-12-24T12:15:44Z",
  completed_at: "2026-12-24T12:16:09Z",
  check_suite: { id: OLDER.check_suite_id },
  app: { slug: "github-actions" },
};
const NEWER_CHECK = {
  ...OLDER_CHECK,
  id: 159429629253,
  conclusion: "success",
  started_at: "2026-12-24T12:16:46Z",
  completed_at: "2026-12-24T12:16:59Z",
  check_suite: { id: NEWER.check_suite_id },
};
const REPLACED =
  "Canceling since a higher priority waiting request for careful-review-check-2706 exists";

const change = (taskId: string, head: string): BatchChange => ({
  taskId,
  branch: `fm/${taskId}`,
  head,
  title: `fix(${taskId}): read dates with a time zone`,
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
});

async function batchReadAt(time: string, annotation: string) {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(time) });
  let listed = false;
  const { forge } = await stub({
    [`GET /repos/octo/meter/commits/${HEAD}/check-runs`]: () => ({
      json: { check_runs: listed ? [NEWER_CHECK, OLDER_CHECK] : [OLDER_CHECK] },
    }),
    [`GET /repos/octo/meter/commits/${HEAD}/status`]: () => ({ json: { statuses: [] } }),
    "GET /repos/octo/meter/actions/runs": () => ({
      json: {
        total_count: listed ? 2 : 1,
        workflow_runs: listed ? [NEWER, OLDER] : [OLDER],
      },
    }),
    [`GET /repos/octo/meter/check-runs/${OLDER_CHECK.id}/annotations`]: () => ({
      json: [{ annotation_level: "failure", message: annotation }],
    }),
  });
  const home = setup();
  home.approve(change("parser", "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0"));
  home.approve(change("export", "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678"));
  await home.pass();
  home.host.ready("clean");
  const pass = async () => {
    const read = await forge.checks({ number: 2706, url: null, branch: BRANCH, headSha: HEAD });
    home.host.report(read.items);
    await home.pass();
  };
  return {
    home,
    pass,
    listNewer: () => {
      listed = true;
    },
  };
}

describe("a batch whose cancelled check a newer run replaced", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits while GitHub has not listed the newer run, wakes nobody, and merges once that run passed", async () => {
    const { home, pass, listNewer } = await batchReadAt("2026-12-24T12:16:22Z", REPLACED);
    await pass();
    expect(home.record().open?.hold).toBeUndefined();
    expect(home.heard.held).toEqual([]);
    expect(home.host.merges).toHaveLength(0);

    listNewer();
    vi.setSystemTime(Date.parse("2026-12-24T12:18:50Z"));
    await pass();
    expect(home.heard.held).toEqual([]);
    expect(home.host.merges).toHaveLength(1);
  });

  it("holds once the newer run is still unlisted ten minutes after the cancel", async () => {
    const { home, pass } = await batchReadAt("2026-12-24T12:16:22Z", REPLACED);
    vi.setSystemTime(Date.parse("2026-12-24T12:26:09Z"));
    await pass();
    expect(home.record().open?.hold?.checks).toEqual([OLDER_CHECK.name]);
    expect(home.heard.held).toHaveLength(1);
  });

  it("holds at once on a check a person cancelled", async () => {
    const { home, pass } = await batchReadAt(
      "2026-12-24T12:16:22Z",
      "The run was canceled by @octocat.",
    );
    await pass();
    expect(home.record().open?.hold?.checks).toEqual([OLDER_CHECK.name]);
    expect(home.heard.held).toHaveLength(1);
  });
});

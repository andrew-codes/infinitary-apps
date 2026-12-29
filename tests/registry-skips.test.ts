/**
 * What leaves listing pull requests and reports to the registry (docs/public-ci.md, "The
 * registry"). The intent is the approved registry plan's repo part (INF-17153, filed as
 * INF-17176): "The check-file flag and Careful review check skip registry pull requests; intake's
 * list leaves out them and report-form issues."
 */

import { describe, expect, it } from "vitest";
import { check as carefulCheck } from "../scripts/careful-review-check.mjs";
import { flag } from "../scripts/check-file-flag.mjs";
import { owedItems } from "../scripts/intake/owed-items.mjs";
import { syncWaiting } from "../scripts/intake-labels.mjs";
import { loadYamlFile } from "./helpers/releaseWorkflows";

const pull = {
  number: 5,
  state: "open",
  base: { ref: "registry" },
  head: { sha: "a".repeat(40), repo: { full_name: "octocat/apps" } },
  user: { id: 583231 },
  labels: [],
};
const context = {
  repo: { owner: "octo-org", repo: "apps" },
  eventName: "pull_request_target",
  payload: { action: "opened", pull_request: pull },
};

/** A client whose every write is kept; a skipped pull request leaves it empty. */
function client() {
  const wrote: string[] = [];
  const write = (name: string) => async () => {
    wrote.push(name);
    return {};
  };
  return {
    wrote,
    github: {
      paginate: async () => [],
      rest: {
        pulls: { get: async () => ({ data: pull }), listFiles: {} },
        issues: { addLabels: write("label"), createComment: write("comment"), listComments: {} },
        repos: { createCommitStatus: write("status") },
      },
    },
  };
}

describe("a listing pull request", () => {
  it.each([
    ["the check-file flag", flag],
    ["the Careful review check", carefulCheck],
    ["the waiting-on-author label", syncWaiting],
  ])("is left alone by %s", async (_name, run) => {
    const { github, wrote } = client();
    const said = await run({ github, context, core: { info() {}, setFailed() {} } } as never);
    expect(said).toBe("registry listing");
    expect(wrote).toEqual([]);
  });

  it("and a listing report are left out of intake's list, whoever filed them", () => {
    const item = (number: number, label: string) => ({
      number,
      created_at: "2026-12-24T10:00:00Z",
      updated_at: "2026-12-24T10:00:00Z",
      comments: 0,
      user: { login: "octocat", type: "User" },
      author_association: "NONE",
      labels: [{ name: label }],
    });
    const listed = owedItems({
      open: [item(1, "registry listing"), item(2, "listing report"), item(3, "idea")],
    });
    expect(listed.batches).toEqual([[3]]);
    // Before its label lands, its base already says which it is.
    const unlabeled = {
      ...item(4, "idea"),
      pull_request: { url: "https://api.github.com/repos/octo-org/apps/pulls/4" },
    };
    const pulls = [{ number: 4, base: { ref: "registry" }, head: { sha: "a".repeat(40) } }];
    expect(owedItems({ open: [unlabeled], pulls }).batches).toEqual([]);
  });

  it("carries the label the report form gives its issue", () => {
    const form = loadYamlFile(".github/ISSUE_TEMPLATE/listing-report.yml") as { labels: string[] };
    expect(form.labels).toEqual(["listing report"]);
  });
});

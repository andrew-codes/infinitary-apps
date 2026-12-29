import { describe, expect, it } from "vitest";
import { stub } from "../../../tests/helpers/githubForgeStub";
import { FakeForge, insertDirectPrTask, setup } from "../../../tests/helpers/prCiHarness";
import { ForgeWriteError } from "../forge";

/**
 * Outside issue #1989: GitHub refused to open a fork contribution's pull
 * request with 404 Not Found while the account held the repository's open
 * pull request limit, and open_change told the crewmate to push a branch
 * already pushed. The real GitHub forge answers against a stand-in GitHub;
 * the error it throws goes through the real open_change refusal words.
 */

const BRANCH = "contribute/fourth-fix";
const UPSTREAM = {
  full_name: "octocat/Hello-World",
  default_branch: "main",
  permissions: { admin: false, maintain: false, push: false, triage: false, pull: true },
};
/** GitHub's answer to the reporter's open, as the report quotes it. */
const NOT_FOUND = {
  status: 404,
  json: {
    message: "Not Found",
    documentation_url: "https://docs.github.com/rest/pulls/pulls#create-a-pull-request",
    status: "404",
  },
};

async function refusedOpen(options: {
  answer: { status: number; json: unknown };
  branchPushed?: boolean;
  canPush?: boolean;
}) {
  const { forge, seen } = await stub(
    {
      "POST /repos/octocat/Hello-World/pulls": () => options.answer,
      "GET /repos/octocat/Hello-World": () => ({
        json: { ...UPSTREAM, permissions: { ...UPSTREAM.permissions, push: !!options.canPush } },
      }),
      [`GET /repos/contributor/Hello-World/git/ref/heads/${encodeURIComponent(BRANCH)}`]: () =>
        options.branchPushed === false
          ? { status: 404, json: { message: "Not Found" } }
          : {
              json: {
                ref: `refs/heads/${BRANCH}`,
                object: { type: "commit", sha: "5a0874c2a566e422e3373b42c7e2c994cd3a5ab1" },
              },
            },
      "GET /user": () => ({ json: { login: "contributor", id: 2 } }),
      // Three open pull requests by the account, none of them drafts: the limit's example.
      "GET /search/issues": (call) => ({
        json: {
          total_count: decodeURIComponent(call.url).includes("draft:true") ? 0 : 3,
          incomplete_results: false,
          items: [],
        },
      }),
    },
    undefined,
    {
      owner: "octocat",
      name: "Hello-World",
      source: { id: 210, fullName: "contributor/Hello-World" },
    },
  );
  const caught = await forge
    .openChange({ branch: BRANCH, title: "fix: the fourth fix", body: "Why", base: "main" })
    .then(
      () => undefined,
      (error: unknown) => error,
    );
  expect(caught).toBeInstanceOf(ForgeWriteError);
  const fake = new FakeForge();
  fake.change = null;
  fake.fail.openChange = caught as Error;
  const notes: string[] = [];
  const { tasks, repos, service } = setup({ forge: fake, onNote: (text) => notes.push(text) });
  await insertDirectPrTask(tasks, repos);
  const said = await service.publication.open("ab12cd34", {
    title: "fix: the fourth fix",
    body: "Contribution story",
  });
  return { error: caught as ForgeWriteError, said, notes, seen };
}

describe("open_change after GitHub refuses to open a pull request (#1989)", () => {
  it("names the open pull request limit for a pushed branch from a sign-in that cannot write, never push advice", async () => {
    const { error, said, notes, seen } = await refusedOpen({ answer: NOT_FOUND });
    expect(error.facts).toEqual({
      branchThere: true,
      canPush: false,
      open: { login: "contributor", project: "octocat/Hello-World", pulls: 3, drafts: 0 },
    });
    expect(said).toBe(
      "GitHub refused to open the change: GitHub answered 404 when opening the pull request. Nothing was written. Not Found. " +
        "This sign-in (contributor) cannot write to octocat/Hello-World and has 3 open pull requests there (0 are drafts). " +
        "GitHub can limit how many open pull requests an account without write access may have in a repository, and only its admins can read that limit. " +
        "If that limit is the cause, another opens once one of them is closed or merged, once one becomes a draft where the repository does not count drafts, or once a maintainer exempts this account from the limit; then call infinitary-change-axi open again. " +
        "Otherwise report this as a blocker.",
    );
    expect(notes).toEqual([]);
    const searches = seen.filter((call) => call.url.startsWith("/search/issues"));
    expect(
      searches.map((call) => decodeURIComponent(call.url.split("q=")[1] ?? "")).sort(),
    ).toEqual([
      "repo:octocat/Hello-World is:pr is:open author:contributor draft:true&per_page=1",
      "repo:octocat/Hello-World is:pr is:open author:contributor&per_page=1",
    ]);
  });

  it("names the limit for a 403 too, without asking the owner for write access", async () => {
    const { said, notes } = await refusedOpen({
      answer: { status: 403, json: { message: "Forbidden" } },
    });
    expect(said).toContain("has 3 open pull requests there (0 are drafts)");
    expect(said).not.toContain("needs write access");
    expect(notes).toEqual([]);
  });

  it("keeps the push advice for a branch GitHub does not have", async () => {
    const { error, said } = await refusedOpen({
      answer: {
        status: 422,
        json: {
          message: "Validation Failed",
          errors: [{ resource: "PullRequest", field: "head", code: "invalid" }],
        },
      },
      branchPushed: false,
    });
    expect(error.facts).toEqual({ branchThere: false });
    expect(said).toBe(
      "GitHub refused to open the change: GitHub answered 422 when opening the pull request. Nothing was written. Validation Failed. Push your branch first (git push), then call infinitary-change-axi open again.",
    );
  });

  it("tells a sign-in that can write its branch is already pushed, and reads no count", async () => {
    const { error, said, seen } = await refusedOpen({
      answer: {
        status: 422,
        json: {
          message: "Validation Failed",
          errors: [{ message: "No commits between main and contribute/fourth-fix" }],
        },
      },
      canPush: true,
    });
    expect(error.facts).toEqual({ branchThere: true, canPush: true });
    expect(said).toBe(
      "GitHub refused to open the change: GitHub answered 422 when opening the pull request. Nothing was written. Validation Failed No commits between main and contribute/fourth-fix. Your branch is already on GitHub, so pushing it again will not change this answer. Act on what GitHub said, or report this as a blocker.",
    );
    expect(seen.some((call) => call.url.startsWith("/search/"))).toBe(false);
  });

  it("ends a host message that already has its period with one period", async () => {
    const { said } = await refusedOpen({
      answer: {
        status: 422,
        json: { message: "Validation Failed", errors: [{ message: "Head sha can't be blank." }] },
      },
      branchPushed: false,
    });
    expect(said).toContain("Head sha can't be blank. Push your branch first");
    expect(said).not.toContain("..");
  });
});

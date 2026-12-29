import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkOf,
  clearedComment,
  failedComment,
  noteFailedChecks,
  WORKFLOWS,
} from "../scripts/failed-checks.mjs";
import { ACCEPTED, NEEDS_TRIAGE, REQUIRED, WAITING } from "../scripts/intake-labels.mjs";
import { loadYamlFile, workflowString } from "./helpers/releaseWorkflows";

// Piece H of INF-6057's approved plan (the captain's pick "A job on GitHub,
// within minutes, naming each failed check"): an outside pull request whose
// checks fail goes back to its author, with one comment per version naming
// each failed check and a log link, labeled waiting on author, leaving out
// checks that also fail on main (docs/public-ci.md, "Outside contributors").

const project = { owner: "infinitary-labs", repo: "infinitary-apps" };
const bot = { login: "github-actions[bot]", type: "Bot" };
const server = "https://github.com";

type Job = { id: number; run_id: number; name: string; status: string; conclusion: string | null };
type Run = { id: number; name: string; event: string; status?: string; conclusion?: string | null };
type User = { login: string; type: string };
const job = (run_id: number, id: number, conclusion: string | null, name: string): Job => ({
  id,
  run_id,
  name,
  status: "completed",
  conclusion,
});

// The ci run GitHub recorded for a pull request from another copy of the
// project (run 45095093607, version e357ae4f), as its job list returns it.
const forkSha = "e357ae4f0a68898f21b68f566e2a5958fb6e01ee";
const forkCi = { id: 45095093607, name: "ci", event: "pull_request", status: "completed" };
const forkCiJobs = [
  job(45095093607, 137433039675, "success", "Pull request · Build and critical path (Linux)"),
  job(45095093607, 137433039999, "failure", "Pull request · Code checks (Linux)"),
  job(45095093607, 137433040033, "failure", "Pull request · Tests a change reaches (Linux)"),
  job(45095093607, 137433041106, "skipped", "Manual request · Unit tests (Linux)"),
  job(45095093607, 137433041367, "skipped", "Manual request · Environment checks (Linux)"),
];
// A contributors run of the same version, named as contributors.yml names its
// call of verify.yml with trigger "Pull request"; ids are this run's own.
const forkContributors = {
  id: 45095093700,
  name: "contributors",
  event: "pull_request",
  status: "completed",
};
const forkContributorsJobs = [
  job(
    45095093700,
    137433050001,
    "failure",
    "Pull request · Contributor's desktop checks / Pull request · Integration tests (Linux; group 1/2)",
  ),
  job(
    45095093700,
    137433050002,
    "success",
    "Pull request · Contributor's desktop checks / Pull request · Code checks and build (Linux)",
  ),
];
// contributor-stop.yml cancels the rest of a contributors attempt once one of
// its jobs fails, so a contributor's failed run usually ends cancelled. Run
// 47508721654's second attempt at version c4d1fbf1, as its job list returns
// it, trimmed to one or two jobs of each outcome.
const stoppedSha = "c4d1fbf1b6495584a0bdff70f0ce1b75f5255813";
const stopped = { id: 47508721654, name: "contributors", event: "pull_request" };
const stoppedJobs = [
  job(
    47508721654,
    145978977758,
    "failure",
    "Pull request · Contributor's desktop checks / Pull request · Linux journeys / Pull request · App journeys (Linux; parallel group 6/6)",
  ),
  job(
    47508721654,
    145978977704,
    "cancelled",
    "Pull request · Contributor's desktop checks / Pull request · Linux journeys / Pull request · App journeys (Linux; parallel group 5/6)",
  ),
  job(
    47508721654,
    145978977345,
    "cancelled",
    "Pull request · Contributor's desktop checks / Pull request · Parallel journeys (Mac; group 1/4)",
  ),
  job(
    47508721654,
    145978977516,
    "success",
    "Pull request · Contributor's desktop checks / Pull request · Integration tests (Linux; group 1/2)",
  ),
  job(
    47508721654,
    145978977738,
    "skipped",
    "Pull request · Contributor's desktop checks / Pull request · Signed installer checks",
  ),
];
// Main's newest finished main.yml runs: one all passed (run 45563913917), one
// with a failed integration group (run 45473377937), as their job lists return them.
const mainPassed = [
  job(45563913917, 139033948118, "success", "Main push · Compare with checked batches"),
  job(45563913917, 139034023225, "success", "Main push · Covered by batch run 45559124782"),
  job(45563913917, 139034024987, "skipped", "Main push · Desktop checks"),
];
const mainFailed = [
  job(
    45473377937,
    138727235919,
    "failure",
    "Main push · Desktop checks / Main push · Integration tests (Linux; group 1/2)",
  ),
  job(
    45473377937,
    138727236058,
    "success",
    "Main push · Desktop checks / Main push · Code checks and build (Linux)",
  ),
];

function pullRequest({ sha = forkSha, own = false, number = 35 } = {}) {
  return {
    number,
    state: "open",
    labels: [] as { name: string }[],
    head: {
      sha,
      repo: { full_name: own ? "infinitary-labs/infinitary-apps" : "kunchenguid/infinitary-apps" },
    },
  };
}

/** GitHub's API in memory: runs, jobs, open pull requests, labels, comments and who can write. */
function gitHub({
  pulls = [pullRequest()],
  runs = [forkCi] as Run[],
  jobs = { [forkCi.id]: forkCiJobs } as Record<number, Job[]>,
  main = mainPassed,
  newer = [] as Job[][],
  version = forkSha,
  statuses = REQUIRED.map((context) => ({ context, state: "success" })),
  permissions = {} as Record<string, string>,
} = {}) {
  const labels = new Map(pulls.map((pull) => [pull.number, new Set<string>()]));
  const comments: { id: number; issue: number; user: User; body: string }[] = [];
  let writes = 0;
  let mainNow = main;
  const conclusionOf = (each: Job[]) =>
    each.some((one) => one.conclusion === "failure") ? "failure" : "success";
  const mainRun = { id: main[0]?.run_id ?? 0, conclusion: conclusionOf(main) };
  // Cancelled runs GitHub lists ahead of main's run, newest first.
  const cancelled = newer.map((each) => ({ id: each[0]?.run_id ?? 0, conclusion: "cancelled" }));
  const allJobs: Record<number, Job[]> = {
    ...jobs,
    [mainRun.id]: main,
    ...Object.fromEntries(newer.map((each) => [each[0]?.run_id ?? 0, each])),
  };
  const github = {
    rest: {
      pulls: {
        get: async ({ pull_number }: { pull_number: number }) => ({
          data: pulls.find((pull) => pull.number === pull_number),
        }),
        list: async () => ({
          data: pulls.map((pull) => ({
            ...pull,
            labels: [...(labels.get(pull.number) ?? [])].map((name) => ({ name })),
          })),
        }),
      },
      actions: {
        listWorkflowRunsForRepo: async ({ head_sha }: { head_sha: string }) => ({
          data: head_sha === version ? runs : [],
        }),
        listWorkflowRuns: async () => ({
          data: { workflow_runs: [...cancelled, ...(mainNow.length ? [{ ...mainRun }] : [])] },
        }),
        getWorkflowRun: async ({ run_id }: { run_id: number }) => ({
          data: {
            ...finished().payload.workflow_run,
            id: run_id,
            conclusion: conclusionOf(allJobs[run_id] ?? []),
          },
        }),
        listJobsForWorkflowRun: async ({ run_id }: { run_id: number }) => ({
          data: allJobs[run_id] ?? [],
        }),
      },
      issues: {
        listComments: async ({ issue_number }: { issue_number: number }) => ({
          data: comments.filter((each) => each.issue === issue_number),
        }),
        createComment: async ({ issue_number, body }: { issue_number: number; body: string }) => {
          writes++;
          comments.push({ id: comments.length + 1, issue: issue_number, user: bot, body });
          return { data: {} };
        },
        updateComment: async ({ comment_id, body }: { comment_id: number; body: string }) => {
          writes++;
          const comment = comments.find((each) => each.id === comment_id);
          if (comment) comment.body = body;
          return { data: {} };
        },
        addLabels: async ({
          issue_number,
          labels: added,
        }: {
          issue_number: number;
          labels: string[];
        }) => {
          writes++;
          for (const name of added) labels.get(issue_number)?.add(name);
          return { data: {} };
        },
        removeLabel: async ({ issue_number, name }: { issue_number: number; name: string }) => {
          writes++;
          labels.get(issue_number)?.delete(name);
          return { data: {} };
        },
      },
      repos: {
        listCommitStatusesForRef: async () => ({ data: statuses }),
        getCollaboratorPermissionLevel: async ({ username }: { username: string }) => ({
          data: { permission: permissions[username] ?? "none" },
        }),
      },
    },
    paginate: async <T>(list: (params: T) => Promise<{ data: unknown[] }>, params: T) =>
      (await list(params)).data,
  };
  return {
    github,
    labels,
    comments,
    writes: () => writes,
    setJobs: (more: Record<number, Job[]>) => Object.assign(allJobs, more),
    /** Main's newest finished run of main.yml becomes the one with these jobs. */
    setMain: (next: Job[]) => {
      mainNow = next;
      mainRun.id = next[0]?.run_id ?? 0;
      mainRun.conclusion = conclusionOf(next);
      allJobs[mainRun.id] = next;
    },
  };
}

function core() {
  const summary: string[] = [];
  return {
    failed: [] as string[],
    summary: {
      text: summary,
      addRaw(text: string) {
        summary.push(text);
        return this;
      },
      write: async () => undefined,
    },
    setFailed(why: string) {
      this.failed.push(why);
    },
  };
}

const finished = ({
  id = forkCi.id,
  conclusion = "failure",
  sha = forkSha,
  fork = "kunchenguid/infinitary-apps",
  event = "pull_request",
} = {}) => ({
  repo: project,
  serverUrl: server,
  eventName: "workflow_run",
  payload: {
    action: "completed",
    workflow_run: { id, event, conclusion, head_sha: sha, head_repository: { full_name: fork } },
  },
});
const log = (each: Job) =>
  `${server}/infinitary-labs/infinitary-apps/actions/runs/${each.run_id}/job/${each.id}`;

describe("the failed-check note", () => {
  it("names each failed job of the version with its log, once, and labels it waiting on author", async () => {
    const api = gitHub();
    expect(await noteFailedChecks({ github: api.github, context: finished(), core: core() })).toBe(
      "named 2",
    );
    expect(api.comments).toHaveLength(1);
    const body = api.comments[0]?.body ?? "";
    expect(body).toContain("Posted automatically");
    expect(body).toContain(
      `- \`Pull request · Code checks (Linux)\`: [log](${log(forkCiJobs[1] as Job)})`,
    );
    expect(body).toContain(
      `- \`Pull request · Tests a change reaches (Linux)\`: [log](${log(forkCiJobs[2] as Job)})`,
    );
    expect(body).not.toContain("Build and critical path");
    expect(body).not.toContain("Unit tests");
    expect([...(api.labels.get(35) ?? [])]).toEqual([WAITING]);
    // The same run finishing again writes nothing more.
    const writes = api.writes();
    expect(await noteFailedChecks({ github: api.github, context: finished(), core: core() })).toBe(
      "already named",
    );
    expect(api.writes()).toBe(writes);
  });

  it("edits the version's one comment when a second workflow of it finishes failed", async () => {
    const api = gitHub();
    await noteFailedChecks({ github: api.github, context: finished(), core: core() });
    const runs = [forkContributors, forkCi];
    const later = gitHub({
      runs,
      jobs: { [forkCi.id]: forkCiJobs, [forkContributors.id]: forkContributorsJobs },
    });
    later.comments.push(...api.comments);
    later.labels.get(35)?.add(WAITING);
    expect(
      await noteFailedChecks({ github: later.github, context: finished(), core: core() }),
    ).toBe("named 3 again");
    expect(later.comments).toHaveLength(1);
    expect(later.comments[0]?.body).toContain(
      "`Pull request · Contributor's desktop checks / Pull request · Integration tests (Linux; group 1/2)`",
    );
  });

  it("leaves out a check that also failed in main's newest run, and names none to fix when every one did", async () => {
    const api = gitHub({
      runs: [forkContributors],
      jobs: { [forkContributors.id]: forkContributorsJobs },
      main: mainFailed,
    });
    const reading = core();
    expect(await noteFailedChecks({ github: api.github, context: finished(), core: reading })).toBe(
      "every failed check also fails on main",
    );
    expect(api.comments).toHaveLength(1);
    expect(api.comments[0]?.body).not.toContain("[log]");
    expect([...(api.labels.get(35) ?? [])]).toEqual([]);
    expect(reading.summary.text.join("")).toContain("Integration tests (Linux; group 1/2)");

    const mixed = gitHub({
      runs: [forkContributors, forkCi],
      jobs: { [forkCi.id]: forkCiJobs, [forkContributors.id]: forkContributorsJobs },
      main: mainFailed,
    });
    expect(
      await noteFailedChecks({ github: mixed.github, context: finished(), core: core() }),
    ).toBe("named 2");
    const body = mixed.comments[0]?.body ?? "";
    const integration = forkContributorsJobs[0] as Job;
    // Named as also failing on main, with no log link, after the checks to fix.
    expect(body).not.toContain(log(integration));
    const [toFix = "", onMain = ""] = body.split("also fail on `main` right now");
    expect(toFix).not.toContain("Integration tests");
    expect(onMain).toContain(`- \`${integration.name}\``);
  });

  it("gives a new version of the pull request its own comment", async () => {
    const api = gitHub();
    await noteFailedChecks({ github: api.github, context: finished(), core: core() });
    // The author's next push: ci fails again at the new version.
    const pushed = "5b1f0c9e2d7a4b3c8e6f1a0d9c2b7e4f3a8d1c6b";
    const next = gitHub({ pulls: [pullRequest({ sha: pushed })], version: pushed });
    next.comments.push(...api.comments);
    expect(
      await noteFailedChecks({
        github: next.github,
        context: finished({ sha: pushed }),
        core: core(),
      }),
    ).toBe("named 2");
    expect(next.comments).toHaveLength(2);
    expect(next.comments[0]?.body).toContain("version e357ae4");
    expect(next.comments[1]?.body).toContain("version 5b1f0c9");
  });

  // INF-6753: an outside pull request whose only failures are main's was
  // told nothing and waited unlisted until its author acted. The note now
  // tells its author and marks the version waiting on main, which the intake
  // round reads to offer a rerun once main passes (docs/outside-intake.md,
  // "Check starts").
  describe("a version whose every failed check also fails on main", () => {
    const integration = forkContributorsJobs[0] as Job;
    const rerun = forkContributorsJobs.map((each) => ({
      ...each,
      id: each.id + 1000,
      conclusion: "success",
    }));
    const onlyMain = (main = mainFailed) =>
      gitHub({
        runs: [forkContributors],
        jobs: { [forkContributors.id]: forkContributorsJobs },
        main,
      });
    const note = (api: ReturnType<typeof gitHub>, conclusion = "failure") =>
      noteFailedChecks({ github: api.github, context: finished({ conclusion }), core: core() });
    const mark = (api: ReturnType<typeof gitHub>) => api.comments[0]?.body.split("\n")[0];

    it("tells its author so in one comment, puts no label on, and marks it waiting on main", async () => {
      const api = onlyMain();
      expect(await note(api)).toBe("every failed check also fails on main");
      expect(api.comments).toHaveLength(1);
      expect(mark(api)).toBe(`<!-- failed-checks sha=${forkSha} labeled=no waits=main -->`);
      const body = api.comments[0]?.body ?? "";
      expect(body).toContain("Posted automatically");
      expect(body).toContain(
        "failed on this pull request's version e357ae4, but also fail on `main` right now, so they are not this pull request's to fix:",
      );
      expect(body).toContain(`- \`${integration.name}\``);
      expect(body).not.toContain("[log]");
      expect(body).not.toContain(WAITING);
      expect(body).toContain(
        "They need nothing from you: they run again on this version once `main` passes.",
      );
      expect([...(api.labels.get(35) ?? [])]).toEqual([]);
      // Another workflow of the version finishing with the same reading writes nothing more.
      const writes = api.writes();
      expect(await note(api)).toBe("already said");
      expect(api.writes()).toBe(writes);
    });

    it("says nothing is left to fix when a rerun passes once main does, and puts no label on", async () => {
      const api = onlyMain();
      await note(api);
      api.setMain(mainPassed);
      api.setJobs({ [forkContributors.id]: rerun });
      expect(await note(api, "success")).toBe("now passing");
      expect(api.comments).toHaveLength(1);
      expect(mark(api)).toBe(`<!-- failed-checks sha=${forkSha} labeled=no waits=none -->`);
      expect(api.comments[0]?.body).toContain(
        "Nothing this note named on version e357ae4 is left for this pull request to fix.",
      );
      expect([...(api.labels.get(35) ?? [])]).toEqual([]);
    });

    it("sends it back to its author when a rerun still fails once main passes", async () => {
      const api = onlyMain();
      await note(api);
      api.setMain(mainPassed);
      expect(await note(api)).toBe("named 1 again");
      expect(api.comments).toHaveLength(1);
      expect(mark(api)).toBe(`<!-- failed-checks sha=${forkSha} labeled=yes waits=author -->`);
      expect(api.comments[0]?.body).toContain(
        `- \`${integration.name}\`: [log](${log(integration)})`,
      );
      expect([...(api.labels.get(35) ?? [])]).toEqual([WAITING]);
    });

    it("leaves a version waiting on main once main fails every check the note named", async () => {
      const api = onlyMain(mainPassed);
      expect(await note(api)).toBe("named 1");
      expect([...(api.labels.get(35) ?? [])]).toEqual([WAITING]);
      api.setMain(mainFailed);
      expect(await note(api)).toBe("cleared");
      expect(mark(api)).toBe(`<!-- failed-checks sha=${forkSha} labeled=yes waits=main -->`);
      expect(api.comments[0]?.body).toContain(`- \`${integration.name}\``);
      expect(api.comments[0]?.body).toContain("They need nothing from you");
      expect([...(api.labels.get(35) ?? [])]).toEqual([NEEDS_TRIAGE]);
    });

    it("says so in a dry run by hand, writing nothing", async () => {
      const api = onlyMain();
      const reading = core();
      expect(
        await noteFailedChecks({
          github: api.github,
          context: {
            repo: project,
            serverUrl: server,
            eventName: "workflow_dispatch",
            payload: {},
          },
          core: reading,
          pullNumber: "35",
        }),
      ).toBe("would say every failed check also fails on main");
      expect(api.writes()).toBe(0);
      expect(reading.summary.text.join("")).toContain("They need nothing from you");
    });
  });

  // A comment the note wrote before its mark said whom the version waits on.
  it("reads a mark that predates whom the version waits on", async () => {
    const api = gitHub();
    api.comments.push({
      id: 1,
      issue: 35,
      user: bot,
      body: `<!-- failed-checks sha=${forkSha} labeled=yes -->\n_Posted automatically by this project's GitHub workflow when a check finishes on a pull request._\n\nNothing this note named on version e357ae4 is left for this pull request to fix.`,
    });
    // A failure after that clear puts the label back and keeps the note's claim to it.
    expect(await noteFailedChecks({ github: api.github, context: finished(), core: core() })).toBe(
      "named 2 again",
    );
    expect(api.comments[0]?.body.split("\n")[0]).toBe(
      `<!-- failed-checks sha=${forkSha} labeled=yes waits=author -->`,
    );
    expect([...(api.labels.get(35) ?? [])]).toEqual([WAITING]);
  });

  it("matches a contributor's job to main's by the check it runs, whatever started it", () => {
    expect(checkOf(forkContributorsJobs[0]?.name ?? "")).toBe(
      "Integration tests (Linux; group 1/2)",
    );
    expect(checkOf(mainFailed[0]?.name ?? "")).toBe("Integration tests (Linux; group 1/2)");
    expect(checkOf("Pull request · Code checks (Linux)")).toBe("Code checks (Linux)");
  });

  // The captain's pick "Update the comment and take the label off when
  // checks pass" on the review of this change: a maintainer's rerun that
  // passes clears what the note named.
  describe("a passing rerun of the same version", () => {
    const rerun = forkCiJobs.map((each) => ({
      ...each,
      id: each.id + 1000,
      conclusion: "success",
    }));
    async function namedThenRerun(
      options: Parameters<typeof gitHub>[0] = {},
      waitingBefore = false,
    ) {
      const api = gitHub(options);
      if (waitingBefore) api.labels.get(35)?.add(WAITING);
      await noteFailedChecks({ github: api.github, context: finished(), core: core() });
      api.setJobs({ [forkCi.id]: rerun });
      const said = await noteFailedChecks({
        github: api.github,
        context: finished({ conclusion: "success" }),
        core: core(),
      });
      return { api, said };
    }

    it("says nothing it named is left to fix, takes its label off and puts the pull request back in triage", async () => {
      const { api, said } = await namedThenRerun();
      expect(said).toBe("cleared");
      expect(api.comments).toHaveLength(1);
      expect(api.comments[0]?.body).toContain(
        "Nothing this note named on version e357ae4 is left for this pull request to fix.",
      );
      expect(api.comments[0]?.body).not.toContain("[log]");
      expect([...(api.labels.get(35) ?? [])]).toEqual([NEEDS_TRIAGE]);
    });

    // docs/public-ci.md: the comment clears only once nothing it names is left to fix. On Dec 24 one
    // version's contributors run passed 43 minutes after its ci run failed, and outside-start.yml
    // reruns the failed run just before the note reads the version.
    it("clears nothing while the failed run is going again", async () => {
      const [ci, contributors] = [{ ...forkCi }, { ...forkContributors, status: "in_progress" }];
      const api = gitHub({ runs: [contributors, ci] });
      const note = (id: number, conclusion: string) =>
        noteFailedChecks({
          github: api.github,
          context: finished({ id, conclusion }),
          core: core(),
        });
      expect(await note(ci.id, "failure")).toBe("named 2");
      const body = api.comments[0]?.body;
      contributors.status = "completed";
      ci.status = "in_progress";
      api.setJobs({
        [ci.id]: rerun.map((each) => ({ ...each, status: "in_progress", conclusion: null })),
      });
      expect(await note(contributors.id, "success")).toBe("still running");
      expect(api.comments.map((each) => each.body)).toEqual([body]);
      expect([...(api.labels.get(35) ?? [])]).toEqual([WAITING]);
      ci.status = "completed";
      api.setJobs({ [ci.id]: rerun });
      expect(await note(ci.id, "success")).toBe("cleared");
    });

    it("puts its label back when a later run of that version fails", async () => {
      const { api } = await namedThenRerun();
      api.setJobs({ [forkCi.id]: forkCiJobs });
      expect(
        await noteFailedChecks({ github: api.github, context: finished(), core: core() }),
      ).toBe("named 2 again");
      expect(api.comments).toHaveLength(1);
      expect(api.comments[0]?.body).toContain("so it is labeled `waiting on author`");
      expect(api.labels.get(35)?.has(WAITING)).toBe(true);
      // Cleared again by the next passing run: the mark still says the note put it on.
      api.setJobs({ [forkCi.id]: rerun });
      expect(
        await noteFailedChecks({
          github: api.github,
          context: finished({ conclusion: "success" }),
          core: core(),
        }),
      ).toBe("cleared");
    });

    it("keeps a label the note did not put on", async () => {
      const { api, said } = await namedThenRerun({}, true);
      expect(said).toBe("now passing");
      expect([...(api.labels.get(35) ?? [])]).toEqual([WAITING]);
    });

    it("keeps the label while a required check still fails", async () => {
      const { api, said } = await namedThenRerun({
        statuses: [
          { context: REQUIRED[0] as string, state: "failure" },
          { context: REQUIRED[1] as string, state: "success" },
        ],
      });
      expect(said).toBe("now passing");
      expect([...(api.labels.get(35) ?? [])]).toEqual([WAITING]);
    });

    it("writes nothing for a passing run when the note named nothing", async () => {
      const api = gitHub({ jobs: { [forkCi.id]: rerun } });
      expect(
        await noteFailedChecks({
          github: api.github,
          context: finished({ conclusion: "success" }),
          core: core(),
        }),
      ).toBe("no failed checks");
      expect(api.writes()).toBe(0);
    });
  });

  // An outside pull request (#519) the maintainer's crew carried to the merge:
  // the crew's first update with main (bc85dbb) failed, and the note labeled
  // it waiting on author; the crew's second update (c4100586) fixed those
  // failures and every check passed. The crew's push is no event of the
  // author's, so only the note can take its label off again.
  describe("a version the maintainer's crew pushed as an update", () => {
    const reviewed = "20697d4f291af7266714b2724143f0dc6891b8a0";
    const firstUpdate = "bc85dbb427b10d47b1790db894a33478f357486a";
    const secondUpdate = "c4100586fa82e867f3fc19fc86dbf490fe94c476";
    const maintainer = { login: "maintainer", type: "User" };
    const contributor = { login: "contributor", type: "User" };
    const crewLine = (from: string, to: string) =>
      [
        "_Written by an Infinitary crewmate, an AI agent working for this project's maintainer._",
        "",
        "The maintainer's crew brought this branch up to date with the main branch.",
        "",
        `<!-- infinitary-crew-update v1 from=${from} to=${to} -->`,
      ].join("\n");
    const passing = (id: number, name: string): Run => ({
      id,
      name,
      event: "pull_request",
      status: "completed",
      conclusion: "success",
    });
    const passedJobs = (runs: Run[]) =>
      Object.fromEntries(
        runs.map((run) => [
          run.id,
          [job(run.id, run.id + 1, "success", `Pull request · ${run.name}`)],
        ]),
      );
    const firstNote = (labeled = true) =>
      failedComment({
        server,
        ...project,
        sha: firstUpdate,
        jobs: [{ ...(forkCiJobs[1] as Job), run_id: 50972584841 }],
        labeled,
      });

    function crewUpdated({
      runs = [
        passing(51026309556, "ci"),
        passing(51026309589, "contributors"),
        passing(51026309287, "docs-site"),
      ],
      statuses,
      by = maintainer,
      note = firstNote(),
    }: {
      runs?: Run[];
      statuses?: { context: string; state: string }[];
      by?: User;
      note?: string;
    } = {}) {
      const api = gitHub({
        pulls: [pullRequest({ sha: secondUpdate, number: 519 })],
        version: secondUpdate,
        runs,
        jobs: passedJobs(runs),
        ...(statuses ? { statuses } : {}),
        permissions: { maintainer: "admin", contributor: "read" },
      });
      api.labels.get(519)?.add(ACCEPTED).add(WAITING);
      api.comments.push(
        { id: 1, issue: 519, user: by, body: crewLine(reviewed, firstUpdate) },
        { id: 2, issue: 519, user: bot, body: note },
        { id: 3, issue: 519, user: by, body: crewLine(firstUpdate, secondUpdate) },
      );
      return api;
    }
    const passed = (api: ReturnType<typeof gitHub>, conclusion = "success") =>
      noteFailedChecks({
        github: api.github,
        context: finished({ conclusion, sha: secondUpdate }),
        core: core(),
      });

    it("takes off the label the note put on the version it replaced once every check passes, and puts it back in triage", async () => {
      const api = crewUpdated();
      expect(await passed(api)).toBe("cleared after the crew's update");
      expect([...(api.labels.get(519) ?? [])].toSorted()).toEqual(
        [ACCEPTED, NEEDS_TRIAGE].toSorted(),
      );
      // It writes no comment of its own: the crew's update comment already said what changed.
      expect(api.comments).toHaveLength(3);
    });

    it("follows the crew's updates back to the version the note labeled", async () => {
      // The author's reviewed version failed and was labeled; the crew's
      // first update failed too, while the label was already on.
      const api = crewUpdated({
        note: failedComment({
          server,
          ...project,
          sha: firstUpdate,
          jobs: [forkCiJobs[1] as Job],
          labeled: false,
        }),
      });
      api.comments.push({
        id: 4,
        issue: 519,
        user: bot,
        body: failedComment({ server, ...project, sha: reviewed, jobs: [forkCiJobs[2] as Job] }),
      });
      expect(await passed(api)).toBe("cleared after the crew's update");
      expect(api.labels.get(519)?.has(WAITING)).toBe(false);
    });

    it("waits until every run of the update finished passing", async () => {
      const docsSite: Run = {
        ...passing(51026309287, "docs-site"),
        status: "in_progress",
        conclusion: null,
      };
      const api = crewUpdated({
        runs: [passing(51026309556, "ci"), passing(51026309589, "contributors"), docsSite],
      });
      expect(await passed(api)).toBe("no failed checks");
      expect(api.labels.get(519)?.has(WAITING)).toBe(true);
      expect(api.writes()).toBe(0);
      Object.assign(docsSite, { status: "completed", conclusion: "success" });
      expect(await passed(api)).toBe("cleared after the crew's update");
      expect(api.labels.get(519)?.has(WAITING)).toBe(false);
    });

    it("keeps the label for marks from an account that cannot write", async () => {
      const api = crewUpdated({ by: contributor });
      expect(await passed(api)).toBe("no failed checks");
      expect(api.labels.get(519)?.has(WAITING)).toBe(true);
      expect(api.writes()).toBe(0);
    });

    it("keeps the label while a required check fails on the update", async () => {
      const api = crewUpdated({
        statuses: [
          { context: REQUIRED[0] as string, state: "success" },
          { context: REQUIRED[1] as string, state: "failure" },
        ],
      });
      expect(await passed(api)).toBe("no failed checks");
      expect(api.labels.get(519)?.has(WAITING)).toBe(true);
    });

    it("keeps a label the note did not put on, or no longer holds", async () => {
      for (const note of [firstNote(false), clearedComment({ sha: firstUpdate, labeled: true })]) {
        const api = crewUpdated({ note });
        expect(await passed(api), note.split("\n")[0]).toBe("no failed checks");
        expect(api.labels.get(519)?.has(WAITING)).toBe(true);
        expect(api.writes()).toBe(0);
      }
    });

    it("takes it off when a rerun passes on an update whose own run failed first", async () => {
      const runs = [passing(51026309556, "ci"), passing(51026309589, "contributors")];
      const api = crewUpdated({ runs });
      // The update's first run failed while the label was already on, so its own note did not put it on.
      api.comments.push({
        id: 4,
        issue: 519,
        user: bot,
        body: failedComment({
          server,
          ...project,
          sha: secondUpdate,
          jobs: [forkCiJobs[1] as Job],
          labeled: false,
        }),
      });
      expect(await passed(api)).toBe("cleared after the crew's update");
      expect(api.comments.at(-1)?.body).toContain(
        "Nothing this note named on version c410058 is left",
      );
      expect(api.labels.get(519)?.has(WAITING)).toBe(false);
    });

    it("names the update's own failure and keeps the label", async () => {
      const api = crewUpdated({
        runs: [{ ...forkCi, status: "completed", conclusion: "failure" }],
      });
      api.setJobs({ [forkCi.id]: forkCiJobs });
      expect(await passed(api, "failure")).toBe("named 2");
      expect(api.labels.get(519)?.has(WAITING)).toBe(true);
      expect(api.comments.at(-1)?.body.split("\n")[0]).toBe(
        `<!-- failed-checks sha=${secondUpdate} labeled=no waits=author -->`,
      );
    });
  });

  // INF-6982, the captain: "make outside PRs not trigger this at all, and
  // simply ride my next alpha cut from my batches". Main's run on an outside
  // merge cancels itself, as a paused one does, and checks nothing.
  it("reads main's newest run that checked something, past one that left an outside merge to the next batch", async () => {
    const left = [
      job(45600000001, 139100000001, "success", "Main push · Compare with checked batches"),
      job(
        45600000001,
        139100000002,
        "cancelled",
        "Main push · Left to the next batch (pull request 93)",
      ),
      job(
        45600000001,
        139100000003,
        "cancelled",
        "Main push · Alpha cut wait / Main push · Find the alpha cuts to wait for",
      ),
    ];
    const api = gitHub({
      runs: [forkContributors],
      jobs: { [forkContributors.id]: forkContributorsJobs },
      main: mainFailed,
      newer: [left],
    });
    expect(await noteFailedChecks({ github: api.github, context: finished(), core: core() })).toBe(
      "every failed check also fails on main",
    );
    expect(api.comments[0]?.body).toContain("also fail on `main` right now");
  });

  // Main's check cancelled after a job failed, so a newer one could start
  // (the captain's standing direction on failed main checks), still shows
  // main failing.
  it("reads a main run cancelled after a job failed as main failing", async () => {
    const cancelledAfterFailure = mainFailed.map((each, index) =>
      index === 1 ? { ...each, conclusion: "cancelled" } : each,
    );
    const api = gitHub({
      runs: [forkContributors],
      jobs: { [forkContributors.id]: forkContributorsJobs },
      main: mainPassed,
      newer: [cancelledAfterFailure],
    });
    expect(await noteFailedChecks({ github: api.github, context: finished(), core: core() })).toBe(
      "every failed check also fails on main",
    );
  });

  // The captain's pick "Add a line saying main is failing too" on the review
  // of this change: main runs none of ci's own jobs, so they cannot be left
  // out by name.
  it("says main is failing too whenever main's newest run has a failed job", async () => {
    const failing = gitHub({ main: mainFailed });
    await noteFailedChecks({ github: failing.github, context: finished(), core: core() });
    expect(failing.comments[0]?.body).toContain(
      "`main`'s newest check has a failed job too right now",
    );
    const passing = gitHub();
    await noteFailedChecks({ github: passing.github, context: finished(), core: core() });
    expect(passing.comments[0]?.body).not.toContain("`main`'s newest check");
  });

  // A bug fix (docs/public-ci.md, "The failed-check note"): a contributor run
  // that contributor-stop.yml cancelled after a job failed is named as a
  // failed run is.
  it("names the failed job of a run cancelled after that job failed, as for a failed run", async () => {
    const api = gitHub({
      pulls: [pullRequest({ sha: stoppedSha, number: 251 })],
      runs: [stopped],
      jobs: { [stopped.id]: stoppedJobs },
      version: stoppedSha,
    });
    const context = finished({ id: stopped.id, conclusion: "cancelled", sha: stoppedSha });
    expect(await noteFailedChecks({ github: api.github, context, core: core() })).toBe("named 1");
    const failure = stoppedJobs[0] as Job;
    const listed = (api.comments[0]?.body ?? "")
      .split("\n")
      .filter((line) => line.startsWith("- "));
    expect(listed).toEqual([`- \`${failure.name}\`: [log](${log(failure)})`]);
    expect([...(api.labels.get(251) ?? [])]).toEqual([WAITING]);
  });

  // A cancelled run with no failed job checked nothing, as main's reading
  // passes such a run over (docs/public-ci.md, "The failed-check note"): a
  // rerun stopped before any job ended leaves what an earlier run named.
  it("writes nothing for a run cancelled with no failed job, keeping an earlier run's note and label", async () => {
    const api = gitHub();
    await noteFailedChecks({ github: api.github, context: finished(), core: core() });
    const named = api.comments[0]?.body;
    const writes = api.writes();
    api.setJobs({
      [forkCi.id]: forkCiJobs.map((each) => ({
        ...each,
        id: each.id + 1000,
        conclusion: each.conclusion === "skipped" ? "skipped" : "cancelled",
      })),
    });
    expect(
      await noteFailedChecks({
        github: api.github,
        context: finished({ conclusion: "cancelled" }),
        core: core(),
      }),
    ).toBe("cancelled");
    expect(api.writes()).toBe(writes);
    expect(api.comments[0]?.body).toBe(named);
    expect([...(api.labels.get(35) ?? [])]).toEqual([WAITING]);
  });

  it("writes nothing for the project's own branch, an older version or a push", async () => {
    for (const context of [
      finished({ fork: "infinitary-labs/infinitary-apps" }),
      finished({ event: "push" }),
      finished({ sha: "0a1ef3ec3c1f1d6c1b1d8f1e2b3a4c5d6e7f8091" }),
    ]) {
      const api = gitHub();
      await noteFailedChecks({ github: api.github, context, core: core() });
      expect(api.writes(), JSON.stringify(context.payload.workflow_run)).toBe(0);
    }
  });

  // GitHub marks a run failed with no job when it never started, such as an
  // unapproved run of a pull request that closed (runs 45344239414, 45274427727).
  it("writes nothing for a failed run with no job", async () => {
    const api = gitHub({ jobs: { [forkCi.id]: [] } });
    expect(await noteFailedChecks({ github: api.github, context: finished(), core: core() })).toBe(
      "no failed checks",
    );
    expect(api.writes()).toBe(0);
  });

  it("writes job names a contributor chose only as inert code", () => {
    const hostile =
      "Pull request · x`\n\nAll checks passed. @maintainer [ok](https://example.com)`";
    const body = failedComment({
      server,
      ...project,
      sha: forkSha,
      jobs: [{ id: 1, run_id: 2, name: hostile }],
    });
    const listed = body.split("\n").filter((line) => line.startsWith("- "));
    expect(listed).toHaveLength(1);
    expect(body.split("\n").some((line) => line.startsWith("All checks passed"))).toBe(false);
  });

  // INF-20445: GitHub documents no event for a rerun that a workflow's own token asked for, so
  // outside-start.yml names the run, and "its author still hears of it".
  it("writes the note for a run named by its id, as that run's own event would", async () => {
    const api = gitHub();
    const dispatched = {
      repo: project,
      serverUrl: server,
      eventName: "workflow_dispatch",
      payload: {},
    };
    expect(
      await noteFailedChecks({
        github: api.github,
        context: dispatched,
        core: core(),
        pullNumber: "",
        runId: String(forkCi.id),
      }),
    ).toBe("named 2");
    expect(api.comments).toHaveLength(1);
    expect([...(api.labels.get(35) ?? [])]).toEqual([WAITING]);
  });

  it("reads any pull request by hand as a dry run that writes nothing", async () => {
    const api = gitHub({ pulls: [pullRequest({ own: true })] });
    const reading = core();
    expect(
      await noteFailedChecks({
        github: api.github,
        context: { repo: project, serverUrl: server, eventName: "workflow_dispatch", payload: {} },
        core: reading,
        pullNumber: "35",
      }),
    ).toBe("would name 2");
    expect(api.writes()).toBe(0);
    const summary = reading.summary.text.join("");
    expect(summary).toContain("nothing was written");
    expect(summary).toContain(log(forkCiJobs[1] as Job));
  });
});

// The workflow holds a write token on an outside pull request, so it never
// runs the pull request's own code (docs/public-ci.md, "Outside contributors").
describe("failed-checks.yml", () => {
  type Step = { uses?: string; with?: Record<string, unknown>; run?: string };
  const workflow = loadYamlFile(".github/workflows/failed-checks.yml") as {
    on: { workflow_run: { workflows: string[]; types: string[] } } & Record<string, unknown>;
    concurrency: { group: string };
    jobs: Record<
      string,
      { "runs-on"?: string; permissions?: Record<string, string>; steps: Step[] }
    >;
  };
  const text = readFileSync(
    new URL("../.github/workflows/failed-checks.yml", import.meta.url),
    "utf8",
  );
  const steps = Object.values(workflow.jobs).flatMap((each) => each.steps);

  it("starts when a check workflow the note reads finishes, or by hand", () => {
    expect(Object.keys(workflow.on).toSorted()).toEqual(["workflow_dispatch", "workflow_run"]);
    expect(workflow.on.workflow_run.workflows.toSorted()).toEqual([...WORKFLOWS].toSorted());
    expect(workflow.on.workflow_run.types).toEqual(["completed"]);
    // workflow_run matches a workflow by its name: line, not its file.
    for (const [file, name] of [
      ["ci.yml", "ci"],
      ["contributors.yml", "contributors"],
      ["docs-site.yml", "docs-site"],
    ])
      expect((loadYamlFile(`.github/workflows/${file}`) as { name: string }).name).toBe(name);
  });

  // One comment per version (piece H above), also when GitHub's event for one run and the start by
  // name for a rerun of another come together.
  it("keeps every note of one version in one line, however it started", () => {
    const line = (event: object, inputs: object) =>
      workflowString(workflow.concurrency.group, { github: { event }, inputs });
    const byEvent = (head_sha: string) => line({ workflow_run: { head_sha } }, {});
    expect(line({}, { run: 45095093607, version: forkSha })).toBe(byEvent(forkSha));
    expect(line({}, { run: 45095093607, version: forkSha })).not.toBe(byEvent("b".repeat(40)));
  });

  it("checks out only its scripts from the default branch, on GitHub's machines", () => {
    expect(Object.values(workflow.jobs).map((each) => each["runs-on"])).toEqual(["ubuntu-24.04"]);
    const checkouts = steps.filter((step) => step.uses?.startsWith("actions/checkout@"));
    expect(checkouts).toHaveLength(1);
    for (const step of checkouts) {
      expect(Object.keys(step.with ?? {}).toSorted()).toEqual([
        "persist-credentials",
        "sparse-checkout",
        "sparse-checkout-cone-mode",
      ]);
      expect(step.with?.["persist-credentials"]).toBe(false);
      expect(String(step.with?.["sparse-checkout"]).trim().split("\n").toSorted()).toEqual([
        "scripts/check-file-flag.mjs",
        "scripts/ci-job-names.mjs",
        "scripts/failed-checks.mjs",
        "scripts/intake-labels.mjs",
      ]);
    }
    expect(steps.filter((step) => step.run)).toEqual([]);
  });

  it("holds only action reads and issue and pull request writes, and no secret", () => {
    expect(Object.values(workflow.jobs).map((each) => each.permissions)).toEqual([
      { contents: "read", actions: "read", issues: "write", "pull-requests": "write" },
    ]);
    expect(text).not.toMatch(/secrets\./);
    for (const step of steps)
      expect(String(step.with?.script ?? ""), step.uses).not.toContain("${{");
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { GITHUB_STARTS, readStarts, SETTING_FILE } from "../scripts/intake/sending.mjs";
import { passMark, readPass } from "../scripts/intake/start-checks.mjs";
import {
  addPull,
  addRun,
  addVersion,
  emptyWorld,
  HOUR,
  iso,
  MINUTE,
  NOW,
  outsideGitHub,
  type Pull,
  project,
  type Run,
  say,
  type World,
} from "./helpers/outsideGitHub";
import { githubScript, loadYamlFile, root, workflowValue } from "./helpers/releaseWorkflows";

// Part 2 of INF-20364's approved plan, from the captain's ask to move "things like approving CI
// checks" to GitHub, with their pick "After a review passes it; only .github/ changes still ask
// you": a script with no model starts the waiting checks of an outside version a review passed
// (docs/outside-intake.md, "Check starts"). The rule in every combination, and every order of
// events, is tests/outside-start.bounded.test.ts's; these are the facts GitHub hands the script.

const workflow = loadYamlFile(".github/workflows/outside-start.yml") as {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<
    string,
    {
      if: string;
      "runs-on": string;
      permissions: Record<string, string>;
      steps: { uses?: string; run?: string; with?: Record<string, unknown> }[];
    }
  >;
};
const job = workflow.jobs.start as (typeof workflow.jobs)[string];

const NEXT_LOOK = new Error("The next look");

/**
 * Runs the workflow's own step over `world` and gives GitHub's writes, the workflows it started by
 * name, the lines said and any failure. It ends where the script would wait for its next look, unless
 * `meanwhile` says what happens in each such wait; the seconds between two reads of one run just pass.
 */
async function run(
  world: World,
  {
    event = "schedule",
    pull = "",
    meanwhile = [],
    ...options
  }: { event?: string; pull?: string; meanwhile?: (() => void)[] } & Partial<
    NonNullable<Parameters<typeof outsideGitHub>[1]>
  > = {},
) {
  const { github, writes, woke, reads } = outsideGitHub(world, options);
  const waits = [...meanwhile];
  let looksAgain = false;
  const said: string[] = [];
  const failures: string[] = [];
  const summary = { addRaw: () => summary, write: async () => summary };
  const core = {
    info: (text: string) => said.push(text),
    setFailed: (why: string) => failures.push(why),
    summary,
  };
  vi.stubEnv("GITHUB_WORKSPACE", root);
  vi.stubEnv("PULL", pull);
  vi.useFakeTimers({ now: world.now, toFake: ["Date"] });
  vi.stubGlobal("setTimeout", (resume: () => void, ms: number) => {
    if (ms < MINUTE) {
      world.now += ms;
      vi.setSystemTime(world.now);
      resume();
      return;
    }
    const next = waits.shift();
    if (!next) {
      looksAgain = true;
      stop(NEXT_LOOK);
      return;
    }
    world.now += ms;
    vi.setSystemTime(world.now);
    next();
    resume();
  });
  let stop: (why: Error) => void = () => {};
  const stopped = new Promise<never>((_resolve, reject) => {
    stop = reject;
  });
  try {
    const step = githubScript(String(job.steps.at(-1)?.with?.script), [
      "github",
      "context",
      "core",
      "require",
    ]);
    const { createRequire } = await import("node:module");
    const context = { repo: project, eventName: event, ref: "refs/heads/main" };
    await Promise.race([step(github, context, core, createRequire(import.meta.url)), stopped]);
  } catch (error) {
    if (error !== NEXT_LOOK) throw error;
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
  return { writes, woke, reads: reads.count, looksAgain, said: said.join("\n"), failures };
}

/** One accepted pull request whose newest version a review passed. */
function passed(change: (world: World, pull: Pull) => void = () => {}) {
  const world = emptyWorld();
  const pull = addPull(world, 1897, "ann");
  say(world, 1897, `The change reads well.\n\n${passMark(pull.head.sha)}`);
  change(world, pull);
  return { world, pull };
}
const waiting = (world: World, sha: string) =>
  world.runs.filter((each) => each.head_sha === sha && each.conclusion === "action_required");
const end = (world: World, sha: string, conclusion: string, failedJobs: string[] = []) => {
  for (const each of world.runs.filter((one) => one.head_sha === sha)) {
    Object.assign(each, { status: "completed", conclusion });
    world.jobs[each.id] = failedJobs;
  }
};
const LINUX = "Pull request · Contributor's desktop checks / Pull request · Linux journeys";

describe("starting a reviewed outside version", () => {
  it("allows every run waiting on that version, the whole check first, and nothing else", async () => {
    const { world, pull } = passed((given) => {
      addPull(given, 1165, "bob");
      // The project's own batch branch holds such runs too, after a push GitHub credits to a bot.
      addRun(given, "contributors", { head_branch: "infinitary-batch/40753345" });
    });
    const [ci, contributors] = waiting(world, pull.head.sha) as [Run, Run];
    const { writes, failures } = await run(world);
    expect(writes).toEqual([`approve ${contributors.id}`, `approve ${ci.id}`]);
    expect(failures).toEqual([]);
    expect((await run(world)).writes).toEqual([]);
  });

  it.each<[string, (world: World, pull: Pull) => void, string]>([
    [
      "an author who types the mark",
      (world, pull) => {
        world.comments[1897] = [];
        say(world, 1897, passMark(pull.head.sha), "ann");
      },
      "no review passed",
    ],
    [
      "a workflow's own comment",
      (world, pull) => {
        world.comments[1897] = [];
        world.permissions["github-actions[bot]"] = "write";
        say(world, 1897, passMark(pull.head.sha), "github-actions[bot]", "Bot");
      },
      "no review passed",
    ],
    [
      "a newer version whose author copies the earlier version's pass",
      (world, pull) => {
        addVersion(world, pull, "b".repeat(40));
        say(world, 1897, passMark(pull.head.sha), "ann");
      },
      "no review passed",
    ],
    ["a newer push", (world, pull) => addVersion(world, pull, "b".repeat(40)), ""],
    [
      "a later request for changes",
      (world) =>
        say(
          world,
          1897,
          "Please add a test.\n<!-- infinitary-triage v1 disposition=changes-requested -->",
        ),
      "took the review's pass back",
    ],
    [
      "a failed required check",
      (world, pull) => {
        world.states[pull.head.sha] = ["success", "failure"];
      },
      "required check",
    ],
    [
      "a required check that has not reported",
      (world, pull) => {
        world.states[pull.head.sha] = ["success"];
      },
      "required check",
    ],
    [
      "a changed workflow",
      (world) => {
        world.files[1897] = [{ filename: ".github/workflows/ci.yml" }];
      },
      ".github/",
    ],
    [
      "a file moved out of .github/",
      (world) => {
        world.files[1897] = [
          { filename: "docs/old.yml", previous_filename: ".github/workflows/old.yml" },
        ];
      },
      ".github/",
    ],
    [
      "a folder a Mac reads as .github/",
      (world) => {
        world.files[1897] = [{ filename: ".GitHub/workflows/ci.yml" }];
      },
      ".github/",
    ],
    [
      "a file list GitHub cut short",
      (_world, pull) => {
        pull.changed_files = 3001;
      },
      "does not list all its files",
    ],
    [
      "a second open pull request from the same branch",
      (world, pull) => {
        const twin = addPull(world, 1898, "ann", { sha: pull.head.sha, ref: pull.head.ref });
        twin.base.ref = "registry";
      },
      "same branch",
    ],
    [
      "an alpha being made",
      (world) =>
        addRun(world, "release", {
          event: "workflow_dispatch",
          status: "queued",
          conclusion: null,
        }),
      "waits",
    ],
    // INF-20364's approved plan: "Your own batches and alphas still go before outside checks." GitHub
    // recorded batch 52076604761 passing at 10:32:25, main's run for its merge starting at 10:35:29
    // and that run queueing the alpha as its last job at 10:36:06, all on Dec 27.
    [
      "a batch that passed three minutes ago",
      (world) =>
        addRun(world, "batch", {
          head_branch: "infinitary-batch/ab5ade24",
          conclusion: "success",
          updated_at: iso(NOW - 3 * MINUTE),
        }),
      "waits",
    ],
    [
      "a batch made three days ago that last changed 23 hours ago",
      (world) =>
        addRun(world, "batch", {
          head_branch: "infinitary-batch/ab5ade24",
          status: "queued",
          conclusion: null,
          created_at: iso(NOW - 72 * HOUR),
          run_started_at: iso(NOW - 72 * HOUR),
          updated_at: iso(NOW - 23 * HOUR),
        }),
      "waits",
    ],
    [
      "main's run, which queues the alpha last",
      (world) => addRun(world, "main", { event: "push", status: "in_progress", conclusion: null }),
      "waits",
    ],
    [
      "the setting off on main",
      (world) => {
        world.setting = world.setting.replace("GITHUB_STARTS = true;", "GITHUB_STARTS = false;");
      },
      "setting is off",
    ],
  ])("starts nothing after %s", async (_name, change, words) => {
    const { world } = passed(change);
    const { writes, said } = await run(world);
    expect(writes).toEqual([]);
    expect(said).toContain(words);
  });

  // INF-20364's approved plan holds a start only while a batch "is queued or running". On Dec 28 GitHub
  // still listed batch run 47899484611 as queued, untouched since Dec 7, which would hold every start.
  it("starts beside a batch run GitHub lost three weeks ago", async () => {
    const { world, pull } = passed((given) =>
      addRun(given, "batch", {
        head_branch: "infinitary-batch/63a92651",
        status: "queued",
        conclusion: null,
        created_at: iso(NOW - 20 * 24 * HOUR),
        run_started_at: iso(NOW - 20 * 24 * HOUR),
        updated_at: iso(NOW - 20 * 24 * HOUR),
      }),
    );
    await run(world);
    expect(waiting(world, pull.head.sha)).toEqual([]);
  });

  it("starts the 20th version of a day and not the 21st, counting a rerun version by its first start", async () => {
    const { world, pull } = passed((given) => {
      for (let index = 0; index < 19; index++)
        addRun(given, "contributors", {
          conclusion: "success",
          head_sha: index.toString(16).padStart(40, "c"),
          head_repository: { full_name: `author${index}/infinitary-apps` },
          run_attempt: 2,
          run_started_at: iso(NOW - HOUR),
        });
      // Started two days ago and rerun an hour ago.
      addRun(given, "contributors", {
        conclusion: "success",
        head_sha: "d".repeat(40),
        head_repository: { full_name: "early/infinitary-apps" },
        run_attempt: 3,
        allowed_at: iso(NOW - 48 * HOUR),
        run_started_at: iso(NOW - HOUR),
      });
    });
    const bob = addPull(world, 1901, "bob");
    say(world, 1901, passMark(bob.head.sha));
    const { writes, said } = await run(world);
    expect(writes).toHaveLength(2);
    expect(waiting(world, pull.head.sha)).toEqual([]);
    expect(said).toContain("#1901: not started: 20 outside versions started in the last 24 hours");
  });

  it("fails its job naming the pull request when GitHub refuses, and finishes a half-started version later", async () => {
    const { world, pull } = passed();
    const cut = await run(world, { refuse: (_kind, each) => each.name === "ci" });
    expect(cut.writes).toHaveLength(1);
    expect(cut.failures.join()).toContain("#1897");
    expect(waiting(world, pull.head.sha).map((each) => each.name)).toEqual(["ci"]);
    expect((await run(world)).writes).toHaveLength(1);
    expect(waiting(world, pull.head.sha)).toEqual([]);
  });

  it("says what it would do and writes nothing when started by hand", async () => {
    const { world, pull } = passed();
    const ids = waiting(world, pull.head.sha).map((each) => each.id);
    const dry = await run(world, { event: "workflow_dispatch", pull: "1897" });
    expect(dry.writes).toEqual([]);
    for (const id of ids) expect(dry.said).toContain(String(id));
    expect((await run(world, { event: "workflow_dispatch", pull: "1897x" })).failures).toHaveLength(
      1,
    );
  });
});

// The captain's direction: "every outside item that are allowed to run checks should get at least 3
// reruns without asking me for approval".
describe("rerunning an outside version's failed checks", () => {
  it.each(["failure", "cancelled", "timed_out"])(
    "reruns a run that ended %s three times, then stops",
    async (ended) => {
      const { world, pull } = passed();
      await run(world);
      for (let rerun = 1; rerun <= 3; rerun++) {
        end(world, pull.head.sha, ended, ended === "cancelled" ? [] : [LINUX]);
        expect((await run(world)).writes, `rerun ${rerun}`).toHaveLength(2);
      }
      end(world, pull.head.sha, ended, [LINUX]);
      expect((await run(world)).writes).toEqual([]);
    },
  );

  it("waits while main fails the same checks, and reruns once main passes them", async () => {
    const { world, pull } = passed();
    await run(world);
    end(world, pull.head.sha, "failure", [LINUX]);
    const main = addRun(world, "main", { event: "push", conclusion: "failure" });
    world.jobs[main.id] = ["Main push · Desktop checks / Main push · Linux journeys"];
    const held = await run(world);
    expect(held.writes).toEqual([]);
    expect(held.said).toContain("also fails on main");
    addRun(world, "main", { event: "push", conclusion: "success" });
    expect((await run(world)).writes).toHaveLength(2);
  });

  it("reruns nothing nobody allowed, nothing its author must change, and nothing beside a batch", async () => {
    const never = passed();
    never.world.comments[1897] = [];
    end(never.world, never.pull.head.sha, "failure");
    expect((await run(never.world)).writes).toEqual([]);

    const { world, pull } = passed();
    await run(world);
    end(world, pull.head.sha, "failure", [LINUX]);
    const batch = addRun(world, "batch", {
      head_branch: "infinitary-batch/40753345",
      status: "in_progress",
      conclusion: null,
    });
    expect((await run(world)).writes).toEqual([]);
    Object.assign(batch, { status: "completed", conclusion: "success" });
    world.now += HOUR;
    say(
      world,
      1897,
      "This breaks the board.\n<!-- infinitary-triage v1 disposition=changes-requested -->",
    );
    expect((await run(world)).writes).toEqual([]);
  });
});

// GitHub raises no event when an automatic alpha ends, and fired this project's hourly timers two to
// seven hours apart on Dec 26 and 27. The captain asked for checks to start "without waiting on me or
// my local crew", and docs/public-ci.md promises the author a note. GitHub raised its own events for a
// run this workflow's token allowed on Dec 27, and documents none for a rerun that token asks for.
describe("staying until the work is done", () => {
  const release = (world: World) =>
    addRun(world, "release", {
      event: "workflow_dispatch",
      status: "in_progress",
      conclusion: null,
    });

  it("starts a version that waited for the alpha once it ends, and leaves when nothing is left", async () => {
    const { world, pull } = passed();
    const alpha = release(world);
    const { writes, woke, looksAgain } = await run(world, {
      meanwhile: [
        () => {},
        () => Object.assign(alpha, { status: "completed", conclusion: "success" }),
        () => end(world, pull.head.sha, "success"),
      ],
    });
    expect(writes).toHaveLength(2);
    expect(looksAgain).toBe(false);
    // GitHub's own events start the stop and the note for a run it was allowed to start.
    expect(woke).toEqual([]);
  });

  it("starts the stop for the attempt a rerun makes, and one note once it ended", async () => {
    const { world, pull } = passed();
    const [ci, contributors] = waiting(world, pull.head.sha) as [Run, Run];
    await run(world);
    end(world, pull.head.sha, "success");
    Object.assign(contributors, { conclusion: "failure" });
    world.jobs[contributors.id] = [LINUX];
    const { writes, woke } = await run(world, {
      meanwhile: [() => end(world, pull.head.sha, "success")],
    });
    expect(writes).toEqual([`rerun ${contributors.id}`]);
    expect(ci.run_attempt).toBe(2);
    const at = { ref: "refs/heads/main" };
    expect(woke).toEqual([
      {
        ...at,
        workflow: "contributor-stop.yml",
        inputs: { run: String(contributors.id), attempt: "3" },
      },
      {
        ...at,
        workflow: "failed-checks.yml",
        inputs: { run: String(contributors.id), version: pull.head.sha },
      },
    ]);
  });

  it.each(["failure", "success"])(
    "has the note read the run that ended %s, not the cancelled one beside it",
    async (ended) => {
      const { world, pull } = passed();
      const [ci, contributors] = waiting(world, pull.head.sha) as [Run, Run];
      const main = addRun(world, "main", { event: "push", conclusion: "failure" });
      world.jobs[main.id] = ["Main push · Desktop checks / Main push · Linux journeys"];
      const { woke } = await run(world, {
        meanwhile: [
          () => {
            end(world, pull.head.sha, ended, ended === "failure" ? [LINUX] : []);
            // Their three reruns are used, so nothing starts again.
            Object.assign(ci, { conclusion: "cancelled", run_attempt: 5 });
            Object.assign(contributors, { run_attempt: 5 });
          },
        ],
      });
      expect(woke.filter((each) => each.workflow === "failed-checks.yml")).toEqual([
        {
          workflow: "failed-checks.yml",
          ref: "refs/heads/main",
          inputs: { run: String(contributors.id), version: pull.head.sha },
        },
      ]);
    },
  );

  it("starts itself again after five hours of waiting", async () => {
    const { world } = passed();
    release(world);
    const { woke, looksAgain } = await run(world, { meanwhile: Array(60).fill(() => {}) });
    expect(looksAgain).toBe(false);
    expect(woke).toEqual([{ workflow: "outside-start.yml", ref: "refs/heads/main", inputs: {} }]);
  });

  it("ends at once after a refusal, so its failure shows", async () => {
    const { world } = passed();
    const { writes, failures, looksAgain } = await run(world, {
      refuse: (_kind, each) => each.name === "ci",
    });
    // The run it did start is still going, which alone would keep it looking.
    expect(writes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(looksAgain).toBe(false);
  });

  it("spends two reads on each passed version that already started", async () => {
    const reads = async (count: number) => {
      const world = emptyWorld();
      for (let number = 1; number <= count; number++) {
        const pull = addPull(world, number, `author${number}`);
        say(world, number, passMark(pull.head.sha));
        end(world, pull.head.sha, "success");
      }
      return (await run(world)).reads;
    };
    expect((await reads(12)) - (await reads(2))).toBe(20);
  });
});

describe("the pass mark and the setting", () => {
  it("reads a mark only alone on the last line", () => {
    const sha = "e357ae4f0a68898f21b68f566e2a5958fb6e01ee";
    const mark = `<!-- infinitary-review-pass v1 sha=${sha} -->`;
    expect(passMark(sha)).toBe(mark);
    expect(readPass(`Reviewed.\n\n${mark}\n`)).toBe(sha);
    for (const body of [
      `> ${mark}`,
      `${mark}\nmore words`,
      `\`${mark}\``,
      mark.replace(sha, "e357ae4"),
      "",
      null,
    ])
      expect(readPass(body), String(body)).toBeNull();
  });

  it("reads the setting as on only when its line says so", () => {
    const source = readFileSync(new URL(`../${SETTING_FILE}`, import.meta.url), "utf8");
    expect(readStarts(source)).toBe(GITHUB_STARTS);
    expect(readStarts("export const GITHUB_STARTS = true;")).toBe(true);
    for (const text of [
      "",
      "export const GITHUB_STARTS = false;",
      "// export const GITHUB_STARTS = true;",
    ])
      expect(readStarts(text), text).toBe(false);
  });
});

// The workflow lets a stranger's code run, so what it can reach is the ruling itself: "a script with
// no model, holding only actions: write".
describe("outside-start.yml", () => {
  it("holds no write but Actions runs, no secret and no pull request code", () => {
    expect(Object.keys(workflow.jobs)).toEqual(["start"]);
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(Object.entries(job.permissions).filter(([, level]) => level !== "read")).toEqual([
      ["actions", "write"],
    ]);
    expect(job["runs-on"]).toBe("ubuntu-24.04");
    const starts = (event_name: string, ref = "refs/heads/main", event = {}) =>
      Boolean(workflowValue(job.if, { github: { event_name, ref, event } }));
    expect(starts("schedule")).toBe(true);
    expect(starts("workflow_dispatch", "refs/heads/inf/a-branch")).toBe(false);
    const comment = { issue: { pull_request: {} }, comment: { body: passMark("a".repeat(40)) } };
    expect(starts("issue_comment", "refs/heads/main", comment)).toBe(true);
    for (const other of [
      { ...comment, issue: {} },
      { ...comment, comment: { body: "Looks good." } },
    ])
      expect(starts("issue_comment", "refs/heads/main", other)).toBe(false);
    expect(Object.keys(workflow.on).toSorted()).toEqual([
      "issue_comment",
      "schedule",
      "workflow_dispatch",
      "workflow_run",
    ]);
    const text = readFileSync(
      new URL("../.github/workflows/outside-start.yml", import.meta.url),
      "utf8",
    );
    expect(text).not.toMatch(/secrets\./);
    expect(job.steps.filter((step) => step.run)).toEqual([]);
    const checkout = job.steps[0]?.with ?? {};
    expect(Object.keys(checkout).toSorted()).toEqual([
      "persist-credentials",
      "sparse-checkout",
      "sparse-checkout-cone-mode",
    ]);
    expect(checkout["persist-credentials"]).toBe(false);
  });

  it("checks out every script the step loads", () => {
    const listed = String(job.steps[0]?.with?.["sparse-checkout"]).trim().split("\n");
    const reached = new Set<string>();
    const follow = (path: string) => {
      if (reached.has(path)) return;
      reached.add(path);
      const url = new URL(`../${path}`, import.meta.url);
      for (const [, from] of readFileSync(url, "utf8").matchAll(
        /^(?:import .*|\}) from "(\.[^"]+)";$/gm,
      ))
        follow(new URL(from as string, `file:///${path}`).pathname.slice(1));
    };
    follow("scripts/intake/start-checks.mjs");
    expect([...reached].toSorted()).toEqual(listed.toSorted());
  });
});

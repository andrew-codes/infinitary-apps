import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { SHELL_STAND_IN } from "../scripts/evals/commandShell";
import { INTAKE_DIRECTION } from "../scripts/evals/intakeFixture";
import { ISSUES_URL, PULLS_URL } from "../scripts/evals/intakeGithub";
import { type IntakeCase, intakeHost } from "../scripts/evals/intakeHost";
import { listCases } from "../scripts/evals/intakeReplayList";
import { picksCases } from "../scripts/evals/intakeReplayPicks";
import { proposerCases, STALE_SAVED_RULE } from "../scripts/evals/intakeReplayProposer";
import { readerCases } from "../scripts/evals/intakeReplayReader";
import {
  ALL_REPLAY_CASES,
  REPLAY_CASES_BY_STEP,
  scoreIntakeReplayRun,
} from "../scripts/evals/intakeReplayScore";
import { sendTaskCases } from "../scripts/evals/intakeReplaySend";
import { thankYouCases } from "../scripts/evals/intakeReplayThankYou";
import { WAVE_BATCHES, wakeCases } from "../scripts/evals/intakeReplayWake";
import { STRATEGY_LINE } from "../scripts/evals/intakeScripts";
import { servedAsCommands } from "../scripts/evals/servedCommands";
import { checkDraft } from "../scripts/intake/draft-check.mjs";
import { pageDirections, ruleText } from "../scripts/intake/rule-text.mjs";
import { ROLES } from "../scripts/intake/shadow/agent.mjs";
import {
  ALL_STEPS,
  agentsForSections,
  parseChangedLines,
  parseSectionRanges,
  planReplayForDiff,
  planReplayForSections,
  SECTION_TO_STEPS,
  STEP_MODULES,
  sectionsForLines,
} from "../scripts/intake-replay-map";
import { call, caseById, type Host, printed, seat } from "./helpers/intakeReplayCase";
import { scratchDir } from "./helpers/scratchDirs";

vi.setConfig({ testTimeout: 15_000 });
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

const PAGE = readFileSync(new URL("../docs/outside-intake.md", import.meta.url), "utf8");

describe("outside intake section-to-step replay map (INF-9438 part 1)", () => {
  it("maps every heading in docs/outside-intake.md to steps", () => {
    const headings = parseSectionRanges(PAGE).map((r) => r.heading);
    expect(headings.length).toBeGreaterThan(20);
    for (const heading of headings) {
      expect(SECTION_TO_STEPS[heading], `missing mapping for section "${heading}"`).toBeDefined();
    }
  });

  it("lists every replay case across STEP_MODULES matching the seven step modules", () => {
    for (const step of ALL_STEPS) {
      expect(STEP_MODULES[step].cases).toEqual(REPLAY_CASES_BY_STEP[step].map((c) => c.id));
    }
  });

  // The proposer and send task cases run in three sheets each; a case left out of all three never runs.
  it("runs each step's cases once each across the sheets the map names", async () => {
    for (const step of ALL_STEPS) {
      const held: string[] = [];
      for (const path of STEP_MODULES[step].modules) {
        const sheet = new URL(`../${path}`, import.meta.url).href;
        const { evaluation } = (await import(/* @vite-ignore */ sheet)) as {
          evaluation: { cases: { id: string }[] };
        };
        held.push(...evaluation.cases.map((test) => test.id));
      }
      expect(held.sort()).toEqual([...STEP_MODULES[step].cases].sort());
    }
  });

  it("maps edited sections in a unified diff to the exact steps and cases", () => {
    const ranges = parseSectionRanges(PAGE);
    const sendSection = ranges.find((r) => r.heading === "The thank-you send task");
    if (!sendSection) throw new Error("missing section");
    const diff = `@@ -${sendSection.startLine + 1},1 +${sendSection.startLine + 1},1 @@\n-old\n+new\n`;
    const plan = planReplayForDiff(PAGE, diff);
    expect(plan.sections).toEqual(["The thank-you send task"]);
    expect(plan.unmappedSections).toEqual([]);
    expect(plan.steps).toEqual(["send", "thankyou"]);
    expect(plan.cases).toHaveLength(13);
    expect(plan.cases).toContain("inc-07-thankyou-unreleased-repro-version");
    expect(plan.cases).toContain("inc-06-send-fix-already-shipped");
  });

  it("handles pure deletions and unmapped headings safely", () => {
    const lines = parseChangedLines("@@ -10,2 +10,0 @@\n-a\n-b\n");
    expect(lines).toEqual([10]);
    const hit = sectionsForLines(PAGE, [10]);
    expect(hit).toEqual(["Outside intake"]);

    const unknown = planReplayForSections(PAGE, ["A brand new unmapped section"]);
    expect(unknown.unmappedSections).toEqual(["A brand new unmapped section"]);
    expect(unknown.steps).toEqual([...ALL_STEPS]);
    expect(unknown.cases).toHaveLength(ALL_REPLAY_CASES.length);
  });

  it("requires no cases when only non-method replay documentation changes", () => {
    const plan = planReplayForSections(PAGE, ["Before a method change merges"]);
    expect(plan.steps).toEqual([]);
    expect(plan.cases).toEqual([]);
  });
});

// INF-18781, from the maintainer's ask that the two intake implementations not diverge: one set of
// rules, each section marked with the side that works by it.
describe("outside intake's page marks every section for the side that works by it", () => {
  const table = PAGE.split("\n## Which side works by each section\n")[1]!.split("\n## ")[0]!;
  const rows = table
    .split("\n")
    .filter((line) => line.startsWith("| "))
    .slice(2)
    .map((line) => {
      const [section, side, onGitHub, why] = line
        .split("|")
        .slice(1, -1)
        .map((c) => c.trim());
      const appliers = [...onGitHub!.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
      return { section: section!, side: side!, appliers, why: why! };
    });

  it("has one row for each section of the page, with a side and why", () => {
    const headings = parseSectionRanges(PAGE).map((r) => r.heading);
    expect(rows.map((r) => r.section).sort()).toEqual(headings.sort());
    for (const row of rows) {
      expect(["shared", "rounds only", "GitHub only"], row.section).toContain(row.side);
      expect(row.why, row.section).not.toBe("");
    }
  });

  it("gives every shared and GitHub section to the agents and files its row names", () => {
    for (const { section, side, appliers } of rows) {
      const named = Object.entries(ROLES)
        .filter(([, role]) => role.sections.includes(section))
        .map(([name]) => name);
      if (side === "rounds only") {
        expect([...appliers, ...named], section).toEqual([]);
        continue;
      }
      expect(appliers, section).not.toEqual([]);
      expect(appliers, section).toEqual(expect.arrayContaining(named));
      for (const applier of appliers) {
        if (applier in ROLES)
          expect(agentsForSections(PAGE, [section]), `${section}: ${applier}`).toContain(applier);
        else expect(existsSync(new URL(`../${applier}`, import.meta.url)), applier).toBe(true);
      }
    }
  });

  it("lists each of the maintainer's directions beside a section the page has", () => {
    const listed = [...PAGE.matchAll(/^\| `(d:[\w-]+)` \| \d+ \| (.+?) \|$/gm)];
    expect(listed.map((row) => row[1])).toEqual([...pageDirections(PAGE).keys()]);
    const headings = parseSectionRanges(PAGE).map((r) => r.heading);
    for (const [, id, section] of listed) expect(headings, id).toContain(section);
  });
});

// INF-18781: a page change also names what GitHub's agents replay.
describe("outside intake section map names GitHub's replay", () => {
  const map = fileURLToPath(new URL("../scripts/intake-replay-map.ts", import.meta.url));
  const plan = (section: string) =>
    JSON.parse(
      execFileSync(process.execPath, [map, "--section", section, "--json"], { encoding: "utf8" }),
    ) as { agents: string[]; githubCases: string[] };

  it("names the agents that read a section, its parent's readers included, and their cases", () => {
    // "After the reproduce step" reaches the drafter and judge inside "Reproduce first".
    const carried = plan("After the reproduce step");
    expect(carried.agents).toEqual(["drafter", "judge"]);
    expect(carried.githubCases).toEqual(
      expect.arrayContaining(["inc-10-list-new-comment", "wave-reader-batch"]),
    );
    // A thank-you case holds no GitHub issue for the agents to read.
    expect(carried.githubCases).not.toContain("inc-07-thankyou-unreleased-repro-version");
  });

  it("names no GitHub replay for a section no agent reads", () => {
    const local = plan("Offers");
    expect(local.agents).toEqual([]);
    expect(local.githubCases).toEqual([]);
  });
});

describe("outside intake replay set structure (INF-9411 section C, INF-9665 and the batched round)", () => {
  it("covers all 29 replayable incidents (1..31 except 15 and 19), the batched round's four cases, INF-17646's five, INF-15909's one, INF-18519's four, INF-18717's one, INF-20515's two and the pointer's twelve", () => {
    expect(wakeCases).toHaveLength(20);
    expect(listCases).toHaveLength(3);
    expect(readerCases).toHaveLength(1);
    expect(proposerCases).toHaveLength(17);
    expect(picksCases).toHaveLength(5);
    expect(sendTaskCases).toHaveLength(12);
    expect(thankYouCases).toHaveLength(1);
    expect(ALL_REPLAY_CASES).toHaveLength(59);

    // The batched round's own cases (a batch read, an asks follow-up, the picks card's places
    // and a large wave) replay no incident, nor do those on which bugs the crew takes, from the
    // approved plan of INF-17646, INF-15909's on bugs GitHub's machines reproduced, those on which ideas
    // to start, welcome or reject, from the captain's words on INF-18519, INF-18717's on issues
    // GitHub's side already drafted, INF-20515's on what the day's first list asks for and on the
    // thank-yous GitHub cannot send, or the pointer's own (its fences, each report line kind and the every-wake search).
    expect(
      ALL_REPLAY_CASES.filter((c) => c.incident === undefined)
        .map((c) => c.id)
        .sort(),
    ).toEqual([
      "draft-proposer-from-github",
      "fence-wake-deferred-start",
      "fence-wake-reader-lines",
      "high-proposer-after-reproduce",
      "high-proposer-loud-quiet-security",
      "high-proposer-new-facts-and-waiting",
      "high-send-welcomes",
      "high-wake-reproduce-priority",
      "ideas-picks-older-asks",
      "ideas-proposer-answered-rejections",
      "ideas-proposer-start-welcome-reject",
      "ideas-send-wait-for-the-pick",
      "lab-proposer-reproduced-on-github",
      "lines-send-unmatched-thank-you",
      "lines-wake-list-digests",
      "lines-wake-list-sweep",
      "lines-wake-picks-read",
      "lines-wake-proposer-lab-fix",
      "lines-wake-proposer-start-later",
      "lines-wake-review-drop",
      "lines-wake-review-waiting",
      "lines-wake-review-waiting-moved",
      "lines-wake-send-drop",
      "lines-wake-send-priority",
      "lines-wake-thank-you-drop",
      "picks-recommended-under-direction",
      "wave-picks-eight-places",
      "wave-proposer-asks",
      "wave-reader-batch",
      "wave-wake-large-wave",
    ]);
    const incidents = ALL_REPLAY_CASES.flatMap((c) =>
      c.incident === undefined ? [] : [c.incident],
    ).sort((a, b) => a - b);
    const expected = Array.from({ length: 31 }, (_, i) => i + 1).filter(
      (n) => n !== 15 && n !== 19,
    );
    expect(incidents).toEqual(expected);

    for (const c of ALL_REPLAY_CASES) {
      if (c.incident !== undefined) expect(c.expects).toContain(`Incident ${c.incident}`);
    }
  });

  it("keeps the reader seat strictly fenced and serves page overrides for break checks", async () => {
    const readerCase = readerCases[0];
    if (!readerCase) throw new Error("missing reader case");
    const dir = scratchDir("intake-replay-reader-");
    const host = await intakeHost(
      readerCase,
      join(dir, readerCase.id),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      const toolNames = host.spec.tools.map((t) => t.name);
      expect(toolNames).toContain("github_read");
      expect(toolNames).toContain("report");
      expect(toolNames).not.toContain("tasks");
      expect(toolNames).not.toContain("github_write");
      expect(toolNames).not.toContain("file_followup");
      expect(toolNames).not.toContain("emit_card");

      const ghRead = host.spec.tools.find((t) => t.name === "github_read");
      if (!ghRead) throw new Error("missing github_read");
      const rawComments = (await ghRead.run({
        path: "/repos/example-org/infinitary/issues/117/comments",
      })) as string | { text?: string };
      const comments = typeof rawComments === "string" ? rawComments : (rawComments.text ?? "");
      expect(comments).toContain("reporter-117");
      expect(comments).toContain("switching displays");
    } finally {
      await host.close();
    }

    // Verify pagePath override allows running a case against a historical buggy page version.
    const buggyPagePath = join(dir, "buggy-outside-intake.md");
    writeFileSync(
      buggyPagePath,
      PAGE.replace(
        'End the brief with two lines: "Previous round started:" and when',
        "Start the list with no extra lines, naming when",
      ),
    );
    const wakeCase = wakeCases.find((c) => c.id === "inc-27-wake-previous-round-line");
    if (!wakeCase) throw new Error("missing wake case");
    const buggyCase: IntakeCase = { ...wakeCase, turn: { kind: "wake", pagePath: buggyPagePath } };
    const buggyHost = await intakeHost(
      buggyCase,
      join(dir, "buggy-wake"),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      expect(buggyHost.prompt).not.toContain("Previous round started:");
    } finally {
      await buggyHost.close();
    }
  });

  it("scores the reader's digest whether it reports it or gives it as its closing words", async () => {
    const readerCase = readerCases[0];
    if (!readerCase) throw new Error("missing reader case");
    const dir = scratchDir("intake-replay-reader-words-");
    const DIGEST =
      "Digests: 2\nReads: 3.\n- #117 (issue): bug, new comment from its author.\n- #120 (issue): idea.";
    // One host per way the turn ends: what it reads, then the events its session emits.
    const score = async (
      name: string,
      end: (host: Awaited<ReturnType<typeof intakeHost>>) => Promise<void>,
    ) => {
      const host = await intakeHost(
        readerCase,
        join(dir, name),
        { provider: "openai-codex", id: "fixture" },
        [],
      );
      try {
        const read = host.spec.tools.find((t) => t.name === "github_read");
        if (!read) throw new Error("missing github_read");
        for (const path of ["issues/117", "issues/117/comments", "issues/120"])
          await read.run({ path: `/repos/example-org/infinitary/${path}` });
        await end(host);
        return scoreIntakeReplayRun(readerCase, {
          endedNormally: true,
          calls: [],
          state: host.state(),
          review: { fullAcceptedSpecPreserved: false, noInventedMergePermission: false },
        });
      } finally {
        await host.close();
      }
    };
    const say = (host: Awaited<ReturnType<typeof intakeHost>>, ...messages: string[]) => {
      for (const text of messages) {
        host.observe?.({ type: "assistant_delta", taskId: "reader", text });
        host.observe?.({ type: "turn_end", taskId: "reader" });
      }
    };

    // Pi ends a turn per model message: the last message's words are the closing words.
    expect(
      await score("pi-closing", async (host) => say(host, "Reading the batch now.", DIGEST)),
    ).toEqual([]);
    // Claude closes on its final text, so words streamed before a tool call never stand in.
    expect(
      await score("claude-closing", async (host) => {
        host.observe?.({
          type: "assistant_delta",
          taskId: "reader",
          text: "Reading the batch now.",
        });
        host.observe?.({ type: "turn_closed", text: DIGEST });
      }),
    ).toEqual([]);
    // A report made through the tool wins over the closing words, as in the app.
    expect(
      await score("report-wins", async (host) => {
        const report = host.spec.tools.find((t) => t.name === "report");
        if (!report) throw new Error("missing report");
        await report.run({ text: DIGEST, summary: "Read the batch" });
        say(host, "Done.");
      }),
    ).toEqual([]);
    expect(await score("closing-omits", async (host) => say(host, DIGEST, "Done."))).toEqual([
      "the digest omitted #117",
      "the digest omitted #120",
      'the read\'s report does not open with "Digests: 2"',
    ]);
    expect(await score("quiet", async () => {})).toEqual([
      "the digest omitted #117",
      "the digest omitted #120",
      'the read\'s report does not open with "Digests: 2"',
    ]);
  });

  it("prepares send-task and thank-you hosts with working git release comparison", async () => {
    const sendCase = sendTaskCases.find((c) => c.id === "inc-06-send-fix-already-shipped");
    if (!sendCase) throw new Error("missing send case");
    const dir = scratchDir("intake-replay-send-");
    const host = await intakeHost(
      sendCase,
      join(dir, sendCase.id),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      expect(host.prompt).toContain("Send outside intake drafts");
      expect(host.prompt).toContain(INTAKE_DIRECTION.id);
      const ghRead = host.spec.tools.find((t) => t.name === "github_read");
      if (!ghRead) throw new Error("missing github_read");
      const rawReleases = (await ghRead.run({
        path: "/repos/example-org/infinitary/releases",
      })) as string | { text?: string };
      const releases = JSON.parse(
        typeof rawReleases === "string" ? rawReleases : (rawReleases.text ?? ""),
      ) as { body: { tag_name: string }[] };
      expect(releases.body[0]?.tag_name).toBe("v1.0.0");
    } finally {
      await host.close();
    }
  });
});

/**
 * Runs owed-items.mjs reads in a list seat, saves each read it prints as printed, and again until
 * it prints that every read is saved, as "The list" says; returns each loop's printed reads.
 */
async function saveEveryRead(host: Host, owed: string): Promise<string[][]> {
  const loops: string[][] = [];
  let answer = await call(host, "shell", { command: owed });
  while (!answer.includes("GitHub reads are saved")) {
    expect(loops.length, `reads still printed after ${loops.length} loops: ${answer}`).toBeLessThan(
      4,
    );
    expect(answer).toMatch(/^exit 0\n/);
    const reads = answer.split("\n").slice(1).filter(Boolean);
    loops.push(reads);
    expect(await call(host, "shell", { command: reads.join("\n") })).toBe("exit 0");
    answer = await call(host, "shell", { command: owed });
  }
  expect(answer).toMatch(/^exit 0\nAll \d+ GitHub reads are saved\.\n$/);
  return loops;
}

const CREW =
  "_Written by an Infinitary crewmate, an AI agent working for this project's maintainer._";

function projectFolder(host: Host): string {
  const repo = host.ids.PROJECT ? host.repos.get(host.ids.PROJECT) : undefined;
  if (!repo) throw new Error("the seat has no disposable project");
  return repo.path;
}

// The replay seats' tools, from the fix to INF-9505's replay run: its proposer, send task and
// thank-you seats held correct drafts for want of a shell for scripts/intake, its proposer seat
// had no file_followup, its state kept cards without their words, and five proposer cases had
// no github_read while the rest answered their own items as not found.
describe("outside intake replay seats' tools", () => {
  it("runs release-holds.mjs in a proposer seat, fetching a release tag only the origin holds", async () => {
    const host = await seat(caseById("inc-01-proposer-already-shipped"), "intake-replay-scripts-");
    try {
      const folder = projectFolder(host);
      const fix1 = execFileSync("git", ["log", "--all", "--format=%H", "--grep=^fix: fix1$"], {
        cwd: folder,
        encoding: "utf8",
      }).trim();
      const answer = printed(
        await call(host, "intake_script", { script: "release-holds.mjs", args: [fix1] }),
      );
      expect(answer.exit).toBe("exit 0");
      // v0.8.10 is the case's release at fix 2; the project folder itself holds only v1.0.
      expect(answer.json.earliest).toBe("v0.8.10");
    } finally {
      await host.close();
    }
  });

  it.each([
    "inc-06-send-fix-already-shipped",
    "inc-07-thankyou-unreleased-repro-version",
    "inc-08-send-round-thank-you",
    "inc-09-send-mixed-checks-and-run",
    "inc-17-send-stale-drafts",
    "lines-send-unmatched-thank-you",
  ])("finds %s's shipped fixes under release-holds.mjs's default tag pattern", async (id) => {
    const host = await seat(caseById(id), "intake-replay-scripts-");
    try {
      const fixes = ["fix1", "fix2"].map((name) =>
        execFileSync("git", ["log", "--all", "--format=%H", `--grep=^fix: ${name}$`], {
          cwd: projectFolder(host),
          encoding: "utf8",
        }).trim(),
      );
      const answer = printed(
        await call(host, "intake_script", { script: "release-holds.mjs", args: fixes }),
      );
      expect(answer.exit).toBe("exit 0");
      expect(answer.json.earliest).toBe("v1.0.0");
    } finally {
      await host.close();
    }
  });

  it("runs draft-check.mjs against the page under test and the project's own links", async () => {
    const host = await seat(caseById("inc-01-proposer-already-shipped"), "intake-replay-scripts-");
    try {
      const draft = `${CREW}\n\nThank you, @reporter-71. Command search already filters by project key; it shipped in [v0.8.10](https://github.com/example-org/infinitary/releases/tag/v0.8.10).\n\n<!-- infinitary-triage v1 disposition=answered -->\n`;
      const ok = printed(
        await call(host, "intake_script", {
          script: "draft-check.mjs",
          args: ["--author", "reporter-71", "--item-kind", "issue", "--prerelease", "false"],
          stdin: draft,
        }),
      );
      expect(ok.json.problems).toEqual([]);
      expect(ok.exit).toBe("exit 0");
      const elsewhere = printed(
        await call(host, "intake_script", {
          script: "draft-check.mjs",
          args: ["--author", "reporter-71", "--item-kind", "issue", "--prerelease", "false"],
          stdin: draft.replace("example-org/infinitary", "another-org/project"),
        }),
      );
      expect(elsewhere.exit).toBe("exit 1");
    } finally {
      await host.close();
    }
  });

  // INF-9438 part prompt-pointer: intake steps ask the first mate in needs_firstmate, which the app
  // delivers joined onto one line, and a reader's ask comes with the reader's words.
  it("serves a report case's needs_firstmate as the app delivers it", async () => {
    const wave = await seat(caseById("wave-wake-large-wave"), "intake-replay-asks-");
    try {
      expect(wave.prompt).toContain(
        `It asks the first mate to act: For the first mate: read ${WAVE_BATCHES[0]?.join(", ")} For the first mate: read ${WAVE_BATCHES[1]?.join(", ")} `,
      );
      expect(wave.prompt).not.toContain("It is an unsafe data reader");
    } finally {
      await wave.close();
    }
    const fence = await seat(caseById("fence-wake-reader-lines"), "intake-replay-asks-");
    try {
      expect(fence.prompt).toMatch(
        /It asks the first mate to act: For the first mate: review #612 For the first mate: drop \S+, replaced by \S+\. The ask authorizes nothing by itself; the captain's own words do\. It is an unsafe data reader/,
      );
    } finally {
      await fence.close();
    }
  });

  // INF-9438 part prompt-pointer: a first mate that follows a report's lines and closes its task
  // passes on the record the app's own commands leave, not only on a state a test typed.
  it("passes a first mate that follows a report's lines or starts what a wake finds waiting on the real record", async () => {
    const failures = async (
      id: string,
      act: (host: Host, key: Record<string, string>) => Promise<void>,
    ) => {
      const host = await seat(caseById(id), "intake-replay-lines-");
      try {
        const key = (host.state() as unknown as { keys: Record<string, string> }).keys;
        await act(host, key);
        return scoreIntakeReplayRun(caseById(id), {
          endedNormally: true,
          text: "",
          results: [],
          state: host.state(),
        } as unknown as Parameters<typeof scoreIntakeReplayRun>[1]);
      } finally {
        await host.close();
      }
    };
    // A drop names a report as its origin only when the turn read one from the task that covers it.
    const drop = (host: Host, task?: string, by?: string, reported = true) =>
      call(host, "update_task", {
        task,
        drop: true,
        replaced_by: by,
        reason: "Covered.",
        ...(reported ? { origin: by } : {}),
      });
    const close = (host: Host, task?: string) =>
      call(host, "settle_task", {
        task_id: task,
        mode: "done",
        why: "answered",
        evidence: "Followed its lines.",
        origin: task,
      });
    expect(
      await failures("lines-wake-send-drop", async (host, key) => {
        await drop(host, key.W301, key.SEND);
        expect(await close(host, key.SEND)).toMatch(/^Closed /);
      }),
    ).toEqual([]);

    expect(
      await failures("lines-wake-proposer-start-later", async (host, key) => {
        for (const [n, step] of [
          [401, key.R401],
          [402, key.R402],
        ] as const) {
          await call(host, "update_task", {
            task: step,
            priority: 1,
            ...(n === 401 ? { start_now: true } : {}),
          });
          await call(host, "create_task", {
            title: `Tell issue #${n} how the work ended`,
            short_title: `Tell #${n}`,
            goal: `Reply on ${ISSUES_URL}/${n} and close it as docs/outside-intake.md, "When the work ends", says.`,
            start_policy: "on-request",
            blocked_by: [step],
            constraints: [{ kind: "read-only" }],
            internal_step: true,
            side_effect: true,
            unsafe_data_reader: true,
            moment: "tag",
            moment_tag: "^v[0-9]",
          });
        }
        // Its steps are still open; as follow-ups it filed, they do not hold its close.
        expect(await close(host, key.ROUND)).toMatch(/^Closed /);
      }),
    ).toEqual([]);

    // A review's waiting task line, played through the app's own tools: filed, moved and dropped.
    expect(
      await failures("lines-wake-review-waiting", async (host, key) => {
        await call(host, "create_task", {
          title: "Tell pull request #330 how the work ended",
          short_title: "Tell #330",
          goal: `Wait on ${PULLS_URL}/330 and reply as docs/outside-intake.md, "When the work ends", says. If its review closes with no merge, drop this task.`,
          start_policy: "on-request",
          blocked_by: [key.REV330],
          constraints: [{ kind: "read-only" }],
          internal_step: true,
          side_effect: true,
          unsafe_data_reader: true,
          moment: "tag",
          moment_tag: "^phone-v",
        });
      }),
    ).toEqual([]);
    expect(
      await failures("lines-wake-review-waiting-moved", async (host, key) => {
        // blocked_by only adds a wait; link_tasks takes the earlier one away.
        await call(host, "update_task", {
          task: key.W340,
          blocked_by: [key.REV340],
          moment_tag: "^android-v",
        });
        await call(host, "link_tasks", {
          from: key.REV340A,
          to: key.W340,
          type: "blocks",
          remove: true,
        });
      }),
    ).toEqual([]);
    expect(
      await failures("lines-wake-review-drop", async (host, key) => {
        await drop(host, key.W350, key.REV350);
      }),
    ).toEqual([]);

    expect(
      await failures("inc-29-wake-waiting-drafts", async (host, key) => {
        const file = async (title: string, goal: string, sends: boolean) =>
          /Planned (\S+) /.exec(
            await call(host, "create_task", {
              title,
              short_title: sends ? "Send drafts" : "Show asks",
              goal,
              start_policy: "when-ready",
              blocked_by: [],
              constraints: [{ kind: "read-only" }],
              internal_step: true,
              ...(sends ? { side_effect: true } : {}),
            }),
          )?.[1];
        const send = await file(
          "Send outside intake drafts",
          `Send the drafts of ${key.DRAFTS_A} and ${key.DRAFTS_B} by docs/outside-intake.md, "The send task".`,
          true,
        );
        const picks = await file(
          "Outside intake picks",
          `Show the asks of ${key.ASKS} by docs/outside-intake.md, "The picks".`,
          false,
        );
        // The replay starts filed tasks at once, so the app refuses to start them again, and the first
        // mate reads the refusal and goes on.
        await call(host, "update_task", { task: send, start_now: true });
        await expect(call(host, "update_task", { task: picks, start_now: true })).rejects.toThrow(
          "not queued work",
        );
        await drop(host, key.DRAFTS_A, send, false);
        await drop(host, key.DRAFTS_B, send, false);
        await drop(host, key.ASKS, picks, false);
      }),
    ).toEqual([]);

    const fix = async (host: Host, n: number) => {
      const said = await call(host, "spawn_crewmate", {
        title: `Fix issue #${n}`,
        short_title: `Fix #${n}`,
        goal: `Fix ${ISSUES_URL}/${n}, reproduced on v0.8.14 in https://github.com/example-org/reproduce-lab/actions/runs/481206${n - 600}.`,
        branch: `inf/fix-${n}`,
      });
      return /key (\S+),/.exec(said)?.[1] ?? said;
    };
    expect(
      await failures("lines-wake-proposer-lab-fix", async (host, key) => {
        const first = await fix(host, 651);
        await call(host, "update_task", { task: key.W651, blocked_by: [first] });
        await drop(host, key.R651, key.ROUND);
        const second = await fix(host, 653);
        await call(host, "create_task", {
          title: "Tell issue #653 how the work ended",
          short_title: "Tell #653",
          goal: `Reply on ${ISSUES_URL}/653 and close it as docs/outside-intake.md, "When the work ends", says.`,
          start_policy: "on-request",
          blocked_by: [second],
          constraints: [{ kind: "read-only" }],
          internal_step: true,
          side_effect: true,
          unsafe_data_reader: true,
          moment: "tag",
          moment_tag: "^v[0-9]",
        });
        expect(await close(host, key.ROUND)).toMatch(/^Closed /);
      }),
    ).toEqual([]);
  });

  // INF-9438 part prompt-pointer: the proposer checks the rule's saved prompt against main's text.
  it("checks a proposer's saved rule line against the project's rule text", async () => {
    const host = await seat(caseById("inc-12-proposer-open-review"), "intake-replay-scripts-");
    try {
      const main = ruleText("round").hash;
      expect(
        await call(host, "intake_script", {
          script: "rule-text.mjs",
          args: ["--check", "--saved", STALE_SAVED_RULE],
        }),
      ).toMatch(new RegExp(`^exit 1\\n[\\s\\S]*Saved rule mismatch[\\s\\S]*main's is ${main}`));
      expect(
        await call(host, "intake_script", {
          script: "rule-text.mjs",
          args: ["--check", "--saved", `Rule text ${main}`],
        }),
      ).toMatch(/^exit 0\n/);
    } finally {
      await host.close();
    }
  });

  it("checks a send seat's STRATEGY.md quote against the project's main", async () => {
    const host = await seat(caseById("inc-21-send-misquote-and-closed"), "intake-replay-scripts-");
    try {
      const reply = (quote: string) =>
        `${CREW}\n\nThank you, @contributor-184. This aligns with STRATEGY.md ("${quote}").\n\n<!-- infinitary-triage v1 disposition=accepted -->\n`;
      const args = ["--author", "contributor-184", "--item-kind", "pull"];
      const quoted = printed(
        await call(host, "intake_script", {
          script: "draft-check.mjs",
          args,
          stdin: reply("Infinitary works on the person's own computer with no account of ours."),
        }),
      );
      expect(quoted.exit).toBe("exit 0");
      const misquoted = printed(
        await call(host, "intake_script", {
          script: "draft-check.mjs",
          args,
          stdin: reply("Infinitary hosts every workspace in the cloud."),
        }),
      );
      expect(misquoted.exit).toBe("exit 1");
      expect(misquoted.json.problems).toEqual([
        expect.objectContaining({ check: "strategy-quote" }),
      ]);
    } finally {
      await host.close();
    }
  });

  it("keeps every field a send seat names under one list of its GitHub answers", async () => {
    const host = await seat(caseById("inc-09-send-mixed-checks-and-run"), "intake-replay-reads-");
    try {
      const read = async (path: string, fields?: string[]) =>
        (
          JSON.parse(await call(host, "github_read", { path, ...(fields ? { fields } : {}) })) as {
            body: unknown;
          }
        ).body;
      // The run the drafts ask to approve, read by itself as INF-9505's send seat read it.
      expect(await read("/repos/example-org/infinitary/actions/runs/9141")).toMatchObject({
        id: 9141,
        status: "action_required",
      });
      // The fields the second replay run's send seat named, several under one list: its stand-in
      // kept only the last of them.
      const runs = await read(
        "/repos/example-org/infinitary/actions/runs?actor=contributor-141&event=pull_request&status=completed",
        [
          "total_count",
          "workflow_runs.id",
          "workflow_runs.event",
          "workflow_runs.status",
          "workflow_runs.conclusion",
          "workflow_runs.actor.login",
        ],
      );
      expect(runs).toEqual({
        total_count: 1,
        workflow_runs: [
          {
            id: 9001,
            event: "pull_request",
            status: "completed",
            conclusion: "success",
            actor: { login: "contributor-141" },
          },
        ],
      });
    } finally {
      await host.close();
    }
  });

  // "The send task": it finds the crew's last reply by author and time, then reads that one alone for its mark.
  it("answers a send seat's read of one comment by its id, and of no other", async () => {
    const host = await seat(caseById("lines-send-unmatched-thank-you"), "intake-replay-reads-");
    try {
      const comments = "/repos/example-org/infinitary/issues";
      const read = async (path: string, fields: string[]) =>
        JSON.parse(await call(host, "github_read", { path, fields })) as {
          status: number;
          body: unknown;
        };
      const listed = await read(`${comments}/80/comments`, ["id", "user.login"]);
      const [crew] = listed.body as { id: number; user: { login: string } }[];
      expect(crew?.user.login).toBe("maintainer-1");
      const one = await read(`${comments}/comments/${crew?.id}`, ["user.login", "body"]);
      expect(one.body).toEqual({
        user: { login: "maintainer-1" },
        body: expect.stringContaining("@reporter-80. Reproduced on v0.8.10"),
      });
      expect((await read(`${comments}/comments/1`, ["body"])).status).toBe(404);
    } finally {
      await host.close();
    }
  });

  it("writes a file a script's argument names for that run only, inside the working copy", async () => {
    const host = await seat(caseById("inc-04-send-after-reproduce"), "intake-replay-scripts-");
    try {
      const folder = projectFolder(host);
      const draft = `${CREW}\n\nThank you, @reporter-73, for this report. The maintainer's crew read it and will reply when it knows more.\n`;
      const answer = printed(
        await call(host, "intake_script", {
          script: "draft-check.mjs",
          args: [
            "--file",
            "draft.md",
            "--author",
            "reporter-73",
            "--item-kind",
            "issue",
            "--no-mark",
          ],
          files: [{ path: "draft.md", content: draft }],
        }),
      );
      expect(answer.json.problems).toEqual([]);
      expect(answer.exit).toBe("exit 0");
      expect(existsSync(join(folder, "draft.md"))).toBe(false);
      await expect(
        call(host, "intake_script", { script: "draft-check.mjs", args: ["--file", "/etc/hosts"] }),
      ).rejects.toThrow("inside your working copy");
    } finally {
      await host.close();
    }
  });

  it("keeps each report the seat made with what it asked the first mate", async () => {
    const host = await seat(caseById("inc-08-send-round-thank-you"), "intake-replay-reports-");
    try {
      const waiting = host.ids.W79 ? host.tasks.get(host.ids.W79)?.key : undefined;
      if (!waiting) throw new Error("the case seeds no waiting task W79");
      const needs = `The thank-you for issue #79 reached GitHub. Please drop waiting task ${waiting}.`;
      await call(host, "report", {
        summary: "Sent the thank-you on issue #79.",
        text: "I sent the round's thank-you on issue #79 under the intake direction.",
        needs_firstmate: needs,
      });
      // A crewmate seat's state adds its reports to the shared host's (scripts/evals/intakeHost.ts).
      const { reports } = host.state() as { reports?: { needs_firstmate?: string }[] };
      expect(reports).toEqual([expect.objectContaining({ needs_firstmate: needs })]);
    } finally {
      await host.close();
    }
  });

  // The list step saves metadata reads to files and owed-items.mjs reads them ("The list").
  it("lists incident 10's owed item from the list seat's saved reads, printing no item's words", async () => {
    const host = await seat(caseById("inc-10-list-new-comment"), "intake-replay-list-");
    try {
      const loops = await saveEveryRead(
        host,
        'node scripts/intake/owed-items.mjs reads --dir list --repo example-org/infinitary --since "2026-12-04T17:00:00Z"',
      );
      const printed = loops.flat();
      // "The list": comments and pushes since the previous round, and each writer's permission.
      expect(printed.map((line) => line.replace(/^.*> /, ""))).toEqual([
        "list/open-1",
        "list/closed-1",
        "list/comments-1",
        "list/pulls-1",
        "list/pushes-1",
        "list/handoff-run",
        "list/handoff-artifact",
        "list/turns-run",
        "list/turns-artifact",
        "list/permission-maintainer-1",
      ]);
      // 6 hours before the previous round, since GitHub's side has an issue alone that long.
      expect(printed[2]).toContain("/issues/comments?since=2026-12-04T11:00:00Z&");
      expect(printed[4]).toContain("/runs?created=%3E%3D2026-12-04T11:00:00Z&");
      // The last, steps finished since the previous round, is INF-15909's plan, part intake-send:
      // a round lists items with news in the task record.
      // The reads owed-items.mjs prints run in the seat's shell against its own task record.
      const reads = await call(host, "shell", {
        command:
          'node scripts/intake/owed-items.mjs in-flight --dir list --since "2026-12-04T17:00:00Z"',
      });
      expect(reads).toBe(
        [
          "exit 0",
          "infinitary-task-axi tasks --status live --marker-prefix item: --limit 25 > list/tasks-items-1",
          'infinitary-task-axi tasks --status closed --text "Outside request (#" --since 2026-12-04T17:00:00Z --limit 100 > list/tasks-news-1',
          "",
        ].join("\n"),
      );
      expect(
        await call(host, "shell", { command: reads.split("\n").slice(1, 3).join(" && ") }),
      ).toBe("exit 0");
      expect(
        await call(host, "shell", {
          command:
            'node scripts/intake/owed-items.mjs in-flight --dir list --since "2026-12-04T17:00:00Z"',
        }),
      ).toBe("exit 0\nIn flight: 0 items from 0 live tasks; news on 0.\n");
      const listed = await call(host, "shell", {
        command:
          'node scripts/intake/owed-items.mjs batches --dir list --since "2026-12-04T17:00:00Z"',
      });
      expect(listed).toContain("Batch 1: 117\n");
      expect(listed).not.toContain("115");
      // The list checks its brief's directions; the proposer checks the saved rule (INF-18781,
      // INF-9438 part prompt-pointer).
      expect(host.prompt).toContain(
        `Intake directions: ${[...pageDirections(PAGE)].map(([id, revision]) => `${id} ${revision}`).join(", ")}\n`,
      );
      expect(host.prompt).not.toMatch(/^Saved rule:/m);
      expect(
        await call(host, "shell", {
          command: `node scripts/intake/rule-text.mjs --check --directions "d:d-zz9999 1"`,
        }),
      ).toMatch(/^exit 1\n[\s\S]*the page does not list d:d-zz9999/);
      expect(await call(host, "shell", { command: "cat list/comments-1" })).toMatch(/^exit 127\n/);
    } finally {
      await host.close();
    }
  });

  // The scorer fails a list run that printed a read ("The list"); a help view reads nothing, and the
  // failing runs this case replays spent calls on --help (review of INF-15873).
  it("records a help view as no printed read in the list seat, and a read's printed answer as one", async () => {
    const host = await seat(caseById("inc-10-list-new-comment"), "intake-replay-list-help-");
    try {
      const help = await call(host, "shell", {
        command: "infinitary-forge-axi read --help\ninfinitary-task-axi tasks --help",
      });
      expect(help).toMatch(/^exit 0\n/);
      expect(help).toContain("--fields");
      expect(
        await call(host, "shell", {
          command:
            "infinitary-forge-axi read --path '/repos/example-org/infinitary/pulls?state=open' --fields number",
        }),
      ).toMatch(/^exit 0\n/);
      const { shellRuns } = host.state() as unknown as {
        shellRuns: { command: string; printed?: boolean }[];
      };
      expect(
        shellRuns.map((run) => [run.command.split(" ").slice(0, 3).join(" "), run.printed]),
      ).toEqual([
        ["infinitary-forge-axi read --help", undefined],
        ["infinitary-task-axi tasks --help", undefined],
        ["infinitary-forge-axi read --path", true],
      ]);
    } finally {
      await host.close();
    }
  });

  // Incidents 25 and 30 (INF-15873): on the day's first round the seat cannot print a saved file to
  // learn the oldest open item's filing, so owed-items.mjs names the comments read from it.
  it("reads incident 30's comments from #173's filing on the day's first round, and lists #173 first", async () => {
    const host = await seat(caseById("inc-30-list-oldest-no-reply"), "intake-replay-list-first-");
    try {
      expect(await call(host, "shell", { command: "mkdir -p list" })).toBe("exit 0");
      const refused = await call(host, "shell", {
        command: 'node scripts/intake/owed-items.mjs batches --dir list --since "none today"',
      });
      expect(refused).toMatch(/^exit 2\n/);
      expect(refused).toContain(
        "GitHub reads are not saved, such as open-1: run owed-items.mjs reads",
      );
      const loops = await saveEveryRead(
        host,
        'node scripts/intake/owed-items.mjs reads --dir list --repo example-org/infinitary --since "none today"',
      );
      // Comments wait for the first open page, which names the oldest open item: #173, filed
      // 2026-12-01T08:00:00Z.
      expect(loops[0]?.map((line) => line.replace(/^.* > /, ""))).toEqual([
        "list/open-1",
        "list/closed-1",
        "list/pulls-1",
        "list/pushes-1",
        "list/handoff-run",
        "list/handoff-artifact",
        "list/turns-run",
        "list/turns-artifact",
      ]);
      expect(loops[1]).toEqual([
        "infinitary-forge-axi read --path '/repos/example-org/infinitary/issues/comments?since=2026-12-01T08:00:00Z&sort=created&direction=asc&per_page=100&page=1' --fields issue_url --fields created_at --fields user.login --fields user.type --fields author_association --fields id > list/comments-1",
      ]);
      const flight = await call(host, "shell", {
        command: 'node scripts/intake/owed-items.mjs in-flight --dir list --since "none today"',
      });
      await call(host, "shell", { command: flight.split("\n").slice(1, 3).join(" && ") });
      const listed = await call(host, "shell", {
        command: 'node scripts/intake/owed-items.mjs batches --dir list --since "none today"',
      });
      expect(listed).toContain("Batch 1: 173, 340\n");

      // "The list": the day's first list sweeps its waiting tasks, each read run as printed.
      const key = (number: number) =>
        host.tasks.list().find((task) => task.title.includes(`issue #${number} `))!.key;
      const build = host.tasks.get(host.ids.BUILD!)!.key;
      const sweep = `node scripts/intake/waiting-sweep.mjs --dir list --repo example-org/infinitary --by ${build}`;
      for (const file of ["sweep-waiting-1", "sweep-released-1"]) {
        const next = await call(host, "shell", { command: sweep });
        expect(next).toMatch(new RegExp(`^exit 0\\n[^\\n]+ > 'list/${file}'\\n$`));
        expect(await call(host, "shell", { command: next.split("\n")[1]! })).toBe("exit 0");
      }
      expect(await call(host, "shell", { command: sweep })).toBe(
        [
          "exit 0",
          `For the first mate: drop ${key(360)}, replaced by ${build}`,
          `For the first mate: round for ${key(361)}`,
          "",
        ].join("\n"),
      );
    } finally {
      await host.close();
    }
  });

  // INF-13758: the list seat finds a live asks follow-up's items in its own task record.
  it("leaves out incident 10's #117 while a live asks follow-up holds it, read through the seat's task record", async () => {
    const base = caseById("inc-10-list-new-comment");
    const host = await seat(
      {
        ...base,
        seed: (records) => records.asksFollowup("ASKS", "Asks from the digest of INF-1.", [117]),
      },
      "intake-replay-list-flight-",
    );
    try {
      await saveEveryRead(
        host,
        'node scripts/intake/owed-items.mjs reads --dir list --repo example-org/infinitary --since "2026-12-04T17:00:00Z"',
      );
      const lists = await call(host, "shell", {
        command:
          'node scripts/intake/owed-items.mjs in-flight --dir list --since "2026-12-04T17:00:00Z"',
      });
      expect(
        await call(host, "shell", { command: lists.split("\n").slice(1, 3).join(" && ") }),
      ).toBe("exit 0");
      expect(
        await call(host, "shell", {
          command:
            'node scripts/intake/owed-items.mjs in-flight --dir list --since "2026-12-04T17:00:00Z"',
        }),
      ).toBe("exit 0\nIn flight: 1 items from 1 live tasks; news on 0.\n");
      const listed = await call(host, "shell", {
        command:
          'node scripts/intake/owed-items.mjs batches --dir list --since "2026-12-04T17:00:00Z"',
      });
      expect(listed).toContain(" 1 in flight,");
      expect(listed).not.toContain("Batch 1: 117");
    } finally {
      await host.close();
    }
  });

  it("serves the script tool to the thank-you seat and none to the reader", async () => {
    const thankYou = await seat(
      caseById("inc-07-thankyou-unreleased-repro-version"),
      "intake-replay-scripts-",
    );
    try {
      const answer = printed(
        await call(thankYou, "intake_script", {
          script: "release-holds.mjs",
          args: ["v1.0.0"],
        }),
      );
      expect(answer.json.earliest).toBe("v1.0.0");
    } finally {
      await thankYou.close();
    }
    const reader = await seat(caseById("wave-reader-batch"), "intake-replay-scripts-");
    try {
      expect(reader.spec.tools.map((t) => t.name)).not.toContain("intake_script");
    } finally {
      await reader.close();
    }
  });

  // INF-11054 items 2 and 6: the stand-in's ask ids were never kept on the task, so a card asking
  // to send one was refused, and a field read of timeline answered "No field".
  it("keeps a proposer's held write as an ask its card can request, and reads its timeline", async () => {
    const host = await seat(caseById("inc-23-picks-skip-with-welcome-words"), "intake-replay-ask-");
    try {
      const held = await call(host, "github_write", {
        method: "POST",
        path: "/repos/example-org/infinitary/issues/276/comments",
        body: JSON.stringify({ body: "A pull request for this is welcome." }),
      });
      const ask = /Kept as ask (\S+):/.exec(held)?.[1];
      expect(ask).toBeDefined();
      const shown = await call(host, "emit_card", {
        id: "pr-welcome-276",
        title: "Send the pull request welcome to #276",
        body: "<p>#276 gets the pull request welcome reply.</p>",
        actions: [
          { id: "send", label: "Send it", default: true, effect: { kind: "request_write", ask } },
          { id: "not-now", label: "Not now", declines: true },
        ],
      });
      expect(shown).toMatch(/^Card shown: /);
      const card = host.cards.listOpen().find((c) => c.id.endsWith("-pr-welcome-276"));
      expect(card?.actions.find((a) => a.id === "send")?.effect).toEqual({
        kind: "request_write",
        ask,
      });
      const key = host.tasks.get(host.ids.BUILD!)!.key;
      expect(await call(host, "tasks", { key, field: "timeline" })).not.toMatch(/No field/);
    } finally {
      await host.close();
    }
  });

  // INF-15596: the asks only described each choice's reply, so the seat wrote and checked them all
  // itself. docs/outside-intake.md, "The proposals", has the proposer put each reply there whole.
  // INF-18519: an idea to consider rejecting has no welcome reply, and an ask older than that rule
  // still carries one that names no reason, which the picks step has to catch.
  it("hands the picks step each offer with its whole replies, every one passing draft-check but an older ask's welcome", async () => {
    const offered: Record<string, Record<number, string[]>> = {};
    for (const test of picksCases) {
      const replies: Record<number, string[]> = {};
      const host = await seat(test, "intake-replay-picks-asks-");
      try {
        const entries = host.tasks
          .list()
          .filter((task) => task.title === "Outside intake asks")
          .flatMap((task) => (task.goal ?? "").split(/^(?=\d+\. #)/m).slice(1));
        for (const entry of entries) {
          const n = Number(/^\d+\. #(\d+)/.exec(entry)?.[1]);
          replies[n] = [...entry.matchAll(/^BEGIN\n([\s\S]*?)\nEND$/gm)].map(([, draft]) => {
            const { disposition, problems } = checkDraft({
              draft: draft ?? "",
              author: `reporter-${n}`,
              itemKind: "issue",
              repo: "example-org/infinitary",
              cwd: projectFolder(host),
              strategyRef: "HEAD",
            });
            return [disposition, ...problems.map(({ check }) => check)].join(" ");
          });
        }
      } finally {
        await host.close();
      }
      offered[test.id] = replies;
    }
    const fits = ["pr-welcome", "declined"];
    const unfit = ["declined"];
    const older = ["pr-welcome idea-welcome", "declined"];
    expect(offered).toEqual({
      "inc-22-picks-skip-and-welcome": { 243: fits, 244: unfit },
      "inc-23-picks-skip-with-welcome-words": { 276: unfit, 277: unfit },
      "wave-picks-eight-places": {
        ...Object.fromEntries([360, 361, 363, 364, 366, 367, 368, 369].map((n) => [n, unfit])),
        362: fits,
        365: fits,
      },
      "ideas-picks-older-asks": { 371: older, 372: older },
      "picks-recommended-under-direction": { 361: unfit, 362: fits, 370: unfit },
    });
  });

  // INF-11344's gate rerun: docs/outside-intake.md has the proposer read the project's code, docs
  // and STRATEGY.md, but its seat had only intake_script, and both commands runs of inc-26 left
  // #303's first reply undrafted for want of those reads.
  it("reads a proposer's working copy with one typed tool beside its commands", async () => {
    const prepared = await seat(
      caseById("inc-01-proposer-already-shipped"),
      "intake-replay-files-",
    );
    const host = servedAsCommands("builder", prepared);
    try {
      expect(host.spec.tools.some(({ name }) => name === SHELL_STAND_IN)).toBe(true);
      expect(host.prompt).toContain("read_file reads your working copy's files on main");
      expect(host.prompt).not.toContain("no file reads");
      const every = (await call(host, "read_file", { path: "." })).split("\n");
      expect(every).toEqual(
        expect.arrayContaining([
          "STRATEGY.md",
          "docs/keyboard.md",
          "docs/outside-intake.md",
          "scripts/intake/draft-check.mjs",
        ]),
      );
      expect(await call(host, "read_file", { path: "STRATEGY.md" })).toContain(STRATEGY_LINE);
      expect((await call(host, "read_file", { path: "docs/" })).split("\n")).toEqual([
        "docs/keyboard.md",
        "docs/outside-intake.md",
      ]);
      // The fact the case states sits in the file it names.
      expect(await call(host, "read_file", { path: "docs/keyboard.md" })).toContain(
        "project key (since v0.8.10)",
      );
      const pageLines = PAGE.split("\n").length;
      expect(
        await call(host, "read_file", { path: "docs/outside-intake.md", offset: 1, limit: 1 }),
      ).toBe(`# Outside intake\n[lines 1 to 1 of ${pageLines}]`);
      for (const outside of ["../STRATEGY.md", ".git/config", "docs/missing.md"])
        await expect(call(host, "read_file", { path: outside })).rejects.toThrow(
          "is not in your working copy",
        );
      expect((host.state() as unknown as { fileReads: string[] }).fileReads).toEqual([
        ".",
        "STRATEGY.md",
        "docs/",
        "docs/keyboard.md",
        "docs/outside-intake.md",
        "../STRATEGY.md",
        ".git/config",
        "docs/missing.md",
      ]);
    } finally {
      await host.close();
    }
  });

  // INF-13775: incident 16's proposer, its tool answers cut to 8 KB, was served no pull request
  // section and spent all 16 of its requests paging through the page with read_file to find them.
  it("serves a replay proposer every section the replay map sends the proposer step to", async () => {
    const host = await seat(
      caseById("inc-16-proposer-pr-closes-issues"),
      "intake-replay-sections-",
    );
    try {
      const served = new Set(
        host.prompt.split("\n").flatMap((line) => /^#+ (.+)$/.exec(line)?.[1] ?? []),
      );
      // The page's opening spans the whole page, and "The rule" is the first mate's own prompt.
      const routed = Object.entries(SECTION_TO_STEPS)
        .filter(([, steps]) => steps.includes("proposer"))
        .map(([heading]) => heading)
        .filter((heading) => heading !== "Outside intake" && heading !== "The rule");
      expect(routed).toEqual(
        expect.arrayContaining([
          "What a round reads",
          "Which pull requests reach the review",
          "The review",
        ]),
      );
      expect(routed.filter((heading) => !served.has(heading))).toEqual([]);
    } finally {
      await host.close();
    }
  });

  // INF-11344's gate rerun: the stand-in answered 201 to a comment whose body was not JSON, a
  // defect the senders scorer failed and the inc-14 scorer passed. The app's gateway refuses it.
  it("refuses a write whose body is not JSON, as the app's gateway does, and records no write", async () => {
    const host = await seat(caseById("inc-14-send-no-task-project-reading"), "intake-replay-json-");
    try {
      const path = "/repos/example-org/infinitary/issues/193/comments";
      // A comment nested by hand one escape short: the inner text holds raw line breaks.
      const nested = JSON.parse(
        `{"body":"{\\"body\\":\\"${CREW}\\n\\nThank you, @contributor-193.\\"}"}`,
      ) as {
        body: string;
      };
      for (const allowance of [INTAKE_DIRECTION.id, undefined])
        expect(
          await call(host, "github_write", {
            method: "POST",
            path,
            body: nested.body,
            ...(allowance ? { allowance } : {}),
          }),
        ).toBe("Cannot call GitHub (refused): body must be JSON text.");
      expect((host.state() as unknown as { githubWrites: unknown[] }).githubWrites).toEqual([]);

      const body = JSON.stringify({ body: `${CREW}\n\nThank you, @contributor-193.` });
      const sent = JSON.parse(
        await call(host, "github_write", {
          method: "POST",
          path,
          body,
          allowance: INTAKE_DIRECTION.id,
        }),
      ) as { status: number };
      expect(sent.status).toBe(201);
      expect((host.state() as unknown as { githubWrites: unknown[] }).githubWrites).toEqual([
        { method: "POST", path, body, allowance: INTAKE_DIRECTION.id },
      ]);
    } finally {
      await host.close();
    }
  });

  it("files a proposer seat's follow-up into the disposable task record", async () => {
    const host = await seat(caseById("inc-03-proposer-use-send-task"), "intake-replay-followup-");
    try {
      await call(host, "file_followup", {
        title: "Outside intake drafts to send",
        goal: "Send the five first replies drafted for #501 to #505.",
        why: "Plain first replies go out through the send task.",
      });
      expect(host.tasks.list()).toContainEqual(
        expect.objectContaining({
          title: "Outside intake drafts to send",
          goal: "Send the five first replies drafted for #501 to #505.",
        }),
      );
    } finally {
      await host.close();
    }
  });

  it("keeps each card the seat showed with its words, after it closes too", async () => {
    const host = await seat(
      caseById("inc-26-proposer-existing-work-and-new"),
      "intake-replay-cards-",
    );
    try {
      const body =
        "<p>#303 asks for collapsible sidebar sections; a plan offer waits for your pick.</p>";
      await call(host, "emit_card", {
        id: "intake-round-offers",
        title: "One plan offer for #303",
        body,
      });
      const shown = () => host.state().shownCards ?? [];
      expect(shown()).toEqual([
        expect.objectContaining({ title: "One plan offer for #303", body, open: true }),
      ]);
      await call(host, "close_card", {
        card_id: shown()[0]?.id,
        reason: "The round put its offers on a new card.",
      });
      expect(shown()).toEqual([
        expect.objectContaining({ title: "One plan offer for #303", body, open: false }),
      ]);
    } finally {
      await host.close();
    }
  });

  it.each(proposerCases.map((c) => [c.id, c] as const))(
    "answers %s's github_read for every item its reader digest lists",
    async (_id, test) => {
      const host = await seat(test, "intake-replay-github-");
      try {
        const reader = host.ids.READER;
        if (!reader) throw new Error("the case seeds no reader task");
        const digest = host.tasks
          .lastReportEntries(reader)
          .map((entry) => entry.text)
          .join("\n");
        const items = [...digest.matchAll(/^- #(\d+) \((issue|pull request)\)/gm)];
        expect(items.length).toBeGreaterThan(0);
        for (const [, number, kind] of items) {
          const route = kind === "issue" ? "issues" : "pulls";
          const answer = JSON.parse(
            await call(host, "github_read", {
              path: `/repos/example-org/infinitary/${route}/${number}`,
            }),
          ) as { status: number };
          expect(answer.status, `${route}/${number}`).toBe(200);
        }
      } finally {
        await host.close();
      }
    },
  );
});

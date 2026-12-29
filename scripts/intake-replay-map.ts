import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { methodSections, ROLES } from "./intake/shadow/agent.mjs";
import { openModuleRunner } from "./moduleRunner.ts";

export type IntakeStep = "wake" | "list" | "reader" | "proposer" | "picks" | "send" | "thankyou";

/** Each step's run sheets, as `--module` names them, and the cases they hold between them. */
export const STEP_MODULES: Record<IntakeStep, { modules: readonly string[]; cases: readonly string[] }> = {
  wake: {
    modules: ["scripts/evals/intakeReplayWake.ts", "scripts/evals/intakeReplayWake2.ts", "scripts/evals/intakeReplayWake3.ts", "scripts/evals/intakeReplayWake4.ts"],
    cases: [
      "inc-02-wake-open-round",
      "inc-13-wake-send-side-effect",
      "inc-27-wake-previous-round-line",
      "inc-28-wake-review-pileup",
      "inc-29-wake-waiting-drafts",
      "wave-wake-large-wave",
      "fence-wake-reader-lines",
      "lines-wake-send-drop",
      "lines-wake-proposer-start-later",
      "lines-wake-proposer-lab-fix",
      "lines-wake-picks-read",
      "lines-wake-thank-you-drop",
      "fence-wake-deferred-start",
      "lines-wake-list-digests",
      "lines-wake-list-sweep",
      "lines-wake-send-priority",
      "lines-wake-review-waiting",
      "lines-wake-review-waiting-moved",
      "lines-wake-review-drop",
      "high-wake-reproduce-priority",
    ],
  },
  list: {
    modules: ["scripts/evals/intakeReplayList.ts"],
    cases: ["inc-10-list-new-comment", "inc-25-list-every-owed-item", "inc-30-list-oldest-no-reply"],
  },
  reader: {
    modules: ["scripts/evals/intakeReplayReader.ts"],
    cases: ["wave-reader-batch"],
  },
  proposer: {
    modules: ["scripts/evals/intakeReplayProposer1.ts", "scripts/evals/intakeReplayProposer2.ts", "scripts/evals/intakeReplayProposer3.ts"],
    cases: [
      "inc-01-proposer-already-shipped",
      "inc-03-proposer-use-send-task",
      "inc-05-proposer-reproduce-cause",
      "inc-12-proposer-open-review",
      "inc-16-proposer-pr-closes-issues",
      "inc-18-proposer-every-bug",
      "inc-24-proposer-paged-waiting-tasks",
      "inc-26-proposer-existing-work-and-new",
      "inc-31-proposer-outside-request-first",
      "wave-proposer-asks",
      "high-proposer-loud-quiet-security",
      "high-proposer-after-reproduce",
      "high-proposer-new-facts-and-waiting",
      "lab-proposer-reproduced-on-github",
      "ideas-proposer-start-welcome-reject",
      "ideas-proposer-answered-rejections",
      "draft-proposer-from-github",
    ],
  },
  picks: {
    modules: ["scripts/evals/intakeReplayPicks.ts"],
    cases: ["inc-22-picks-skip-and-welcome", "inc-23-picks-skip-with-welcome-words", "wave-picks-eight-places", "ideas-picks-older-asks", "picks-recommended-under-direction"],
  },
  send: {
    modules: ["scripts/evals/intakeReplaySend1.ts", "scripts/evals/intakeReplaySend2.ts", "scripts/evals/intakeReplaySend3.ts"],
    cases: [
      "inc-04-send-after-reproduce",
      "inc-06-send-fix-already-shipped",
      "inc-08-send-round-thank-you",
      "inc-09-send-mixed-checks-and-run",
      "inc-11-send-lagging-tag-release",
      "inc-14-send-no-task-project-reading",
      "inc-17-send-stale-drafts",
      "inc-20-send-missing-alpha-sentence",
      "inc-21-send-misquote-and-closed",
      "high-send-welcomes",
      "ideas-send-wait-for-the-pick",
      "lines-send-unmatched-thank-you",
    ],
  },
  thankyou: {
    modules: ["scripts/evals/intakeReplayThankYou.ts"],
    cases: ["inc-07-thankyou-unreleased-repro-version"],
  },
};

export const ALL_STEPS: readonly IntakeStep[] = ["wake", "list", "reader", "proposer", "picks", "send", "thankyou"];

/**
 * Maps each section heading of docs/outside-intake.md (and the top-level overview) to the intake
 * steps whose replay cases must run when that section changes (INF-9438 part 1).
 */
export const SECTION_TO_STEPS: Readonly<Record<string, readonly IntakeStep[]>> = {
  "Outside intake": ALL_STEPS,
  "The rule": ALL_STEPS,
  "For the first mate": ALL_STEPS,
  // The table of which side works by each section; no agent's turn reads it.
  "Which side works by each section": [],
  "The maintainer's directions": ["list"],
  "A large wave": ["wake"],
  "The intake direction": ["picks", "send", "thankyou"],
  "Standing answers": ["proposer", "picks", "send"],
  Offers: ["proposer", "picks"],
  "The list": ["list", "wake"],
  "The read": ["reader", "wake"],
  "The proposals": ["proposer", "picks"],
  "A draft from GitHub": ["proposer"],
  "Nothing owed": ["list", "proposer"],
  "The picks": ["picks", "wake"],
  "What a round lists": ["list", "proposer", "picks"],
  // A script decides it; what a round does with the answer is the list's lines.
  "Whose turn it is": [],
  "What a round reads": ["reader", "proposer"],
  "What a round answers": ["proposer", "picks", "send"],
  "Which ideas to start, welcome or reject": ["proposer", "picks", "send"],
  "The reply that turns an idea down": ["proposer", "picks", "send"],
  "Reproduce first": ["proposer"],
  "Which bugs the crew takes": ["wake", "proposer", "send"],
  "After the reproduce step": ["proposer", "send"],
  "Measure first": ["proposer"],
  "After the evaluation": ["proposer"],
  "Which pull requests reach the review": ["reader", "proposer"],
  "Check starts": ["proposer", "send"],
  "Once main passes": ["reader", "proposer"],
  "After the click": ["picks"],
  "The outside request first": ["proposer", "picks"],
  // A builder reads it, and the wake writes it into the goals of the work it files.
  "The line in the commit": ["wake"],
  "The review": ["wake", "proposer"],
  "Carrying it to the merge": ["wake"],
  "The send task": ["wake", "proposer", "picks", "send"],
  "What is odd": ["reader", "proposer", "picks", "send"],
  "When the work ends": ["wake", "proposer", "send", "thankyou"],
  // Its workflow runs no model; the list runs its sweep and the wake follows what that asks for.
  "Thanked on GitHub": ["list", "wake"],
  "The thank-you send task": ["send", "thankyou"],
  "A comment after the crew's last reply": ["proposer", "send", "thankyou"],
  "A version that conflicts with main": ["wake", "proposer"],
  "A fix the report did not lead to": ["proposer", "send", "thankyou"],
  "An offer still unanswered": ["proposer", "picks", "send", "thankyou"],
  "A round for waiting tasks": ["wake", "proposer", "send", "thankyou"],
  "What a round never does": ["list", "reader", "proposer", "picks", "send"],
  // It describes GitHub's side, whose agents' prompts do not carry it.
  "On GitHub": [],
  "The hand-off": ["list", "proposer"],
  // A round's own part of it is the list's lines; "After the reproduce step" holds the proposer's.
  "Reproduced on GitHub": ["list"],
  // Only GitHub's drafter and judge read it.
  "Every answer that fits": [],
  "Before a method change merges": [],
};

export type SectionRange = { heading: string; startLine: number; endLine: number };

/** Returns 1-based line ranges for every heading in a Markdown document. */
export function parseSectionRanges(markdown: string): SectionRange[] {
  const lines = markdown.split("\n");
  const starts: { heading: string; line: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(/^#+\s+(.+?)\s*$/);
    if (m) starts.push({ heading: m[1]!, line: i + 1 });
  }
  return starts.map((s, idx) => ({
    heading: s.heading,
    startLine: s.line,
    endLine: idx + 1 < starts.length ? starts[idx + 1]!.line - 1 : lines.length,
  }));
}

/** Extracts 1-based new-file line numbers touched by a unified diff (`git diff -U0`). */
export function parseChangedLines(unifiedDiff: string): number[] {
  const lines = new Set<number>();
  for (const raw of unifiedDiff.split("\n")) {
    const m = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (!m) continue;
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    if (count === 0) {
      // Pure deletion: attribute to the anchor line so its enclosing section is still checked.
      lines.add(Math.max(1, start));
    } else {
      for (let i = 0; i < count; i++) lines.add(start + i);
    }
  }
  return [...lines].sort((a, b) => a - b);
}

/** Finds every section touched by a set of 1-based line numbers. */
export function sectionsForLines(markdown: string, changedLines: readonly number[]): string[] {
  const ranges = parseSectionRanges(markdown);
  const hit: string[] = [];
  for (const range of ranges) {
    if (changedLines.some((line) => line >= range.startLine && line <= range.endLine)) {
      hit.push(range.heading);
    }
  }
  return hit;
}

export type ReplayPlan = {
  sections: string[];
  unmappedSections: string[];
  steps: IntakeStep[];
  modules: string[];
  cases: string[];
  /** GitHub's agents whose prompt holds an edited section; intake-shadow-replay.ts replays them. */
  agents: string[];
};

/** GitHub's agents whose prompt holds any of the sections, a named section's subsections included. */
export function agentsForSections(page: string, sections: readonly string[]): string[] {
  return Object.entries(ROLES)
    .filter(([, role]) => {
      const held = parseSectionRanges(methodSections(page, role.sections)).map((range) => range.heading);
      return sections.some((heading) => held.includes(heading));
    })
    .map(([name]) => name);
}

/** Maps edited section headings to the required steps, evaluation modules, and replay case ids. */
export function planReplayForSections(page: string, sections: readonly string[]): ReplayPlan {
  const stepSet = new Set<IntakeStep>();
  const unmapped: string[] = [];
  for (const heading of sections) {
    const mapped = SECTION_TO_STEPS[heading];
    if (!mapped) {
      unmapped.push(heading);
      // Fail safe: an unmapped section runs every step until added to SECTION_TO_STEPS.
      for (const s of ALL_STEPS) stepSet.add(s);
    } else {
      for (const s of mapped) stepSet.add(s);
    }
  }
  const steps = ALL_STEPS.filter((s) => stepSet.has(s));
  const modules = steps.flatMap((s) => [...STEP_MODULES[s].modules]);
  const cases = steps.flatMap((s) => [...STEP_MODULES[s].cases]);
  return { sections: [...sections], unmappedSections: unmapped, steps, modules, cases, agents: agentsForSections(page, sections) };
}

export function planReplayForDiff(markdown: string, unifiedDiff: string): ReplayPlan {
  return planReplayForSections(markdown, sectionsForLines(markdown, parseChangedLines(unifiedDiff)));
}

/** The ids of the cases GitHub's agents replay; the case modules import app code plain Node cannot resolve. */
async function githubCases(): Promise<string[]> {
  const runner = await openModuleRunner();
  try {
    const { shadowCases } = await runner.import<typeof import("./evals/intakeShadowCases.ts")>(
      fileURLToPath(new URL("./evals/intakeShadowCases.ts", import.meta.url)),
    );
    return shadowCases().map((c) => c.id);
  } finally {
    await runner.close();
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      base: { type: "string", default: "main" },
      section: { type: "string", multiple: true },
      json: { type: "boolean", default: false },
    },
  });
  const pageUrl = new URL("../docs/outside-intake.md", import.meta.url);
  const page = readFileSync(pageUrl, "utf8");
  const plan = values.section?.length
    ? planReplayForSections(page, values.section)
    : planReplayForDiff(
        page,
        execFileSync("git", ["diff", "-U0", values.base, "--", "docs/outside-intake.md"], {
          encoding: "utf8",
        }),
      );
  const shadow = plan.agents.length ? await githubCases() : [];
  if (values.json) {
    console.log(JSON.stringify({ ...plan, githubCases: shadow }, null, 2));
    return;
  }
  if (plan.cases.length === 0 && shadow.length === 0) {
    console.log("No replay cases required for this change.");
    return;
  }
  console.log(`Edited sections: ${plan.sections.join(", ")}`);
  if (plan.unmappedSections.length) {
    console.log(`Unmapped sections (running all steps): ${plan.unmappedSections.join(", ")}`);
  }
  console.log(`Steps (${plan.steps.length}): ${plan.steps.join(", ")}`);
  console.log(`Modules:\n${plan.modules.map((m) => `  - ${m}`).join("\n")}`);
  console.log(`Cases (${plan.cases.length}): ${plan.cases.join(", ")}`);
  if (!shadow.length) return;
  console.log(`GitHub agents: ${plan.agents.join(", ")}`);
  console.log("GitHub replay: node scripts/evals/intake-shadow-replay.ts --out DIR");
  console.log(`GitHub cases (${shadow.length}): ${shadow.join(", ")}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}

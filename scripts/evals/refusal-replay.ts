import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { accountDataFolder } from "../dispatch-corpus/userData.ts";
import { openModuleRunner, REPO_ROOT } from "../moduleRunner.ts";
import {
  forkAt,
  NUDGE,
  type ReplayArm,
  type ReplayReview,
  readSession,
  type Step,
  scoreAnswer,
  sha,
} from "./refusalReplay.ts";

const { values } = parseArgs({
  options: {
    cases: { type: "string" },
    out: { type: "string" },
    "user-data": { type: "string" },
    account: { type: "string" },
    model: { type: "string" },
    arms: { type: "string", default: "served,fix1" },
    "seen-runs": { type: "string", default: "5" },
    "unseen-runs": { type: "string", default: "1" },
    live: { type: "boolean", default: false },
    "approved-hash": { type: "string" },
    reviews: { type: "string" },
    help: { type: "boolean", default: false },
  },
});
const usage = `Refusal replay (docs/account-evaluation.md, "The refusal replay"). Without --live it writes a
free run sheet and calls no model.
  --cases FILE    JSON list of { "label", "session" (a Claude transcript path), "seen" (true when a
                  person sees the change) }; it names real sessions, so keep it out of the repository
  --out DIR --user-data DIR --account ID --model MODEL
  --arms served,fix1 --seen-runs 5 --unseen-runs 1
  --live --approved-hash HASH   only after the captain approves that exact sheet, from a Claude
                  crewmate's own shell, with --account the account that crewmate runs on
  --reviews FILE  an independent review of each answer left as "other", keyed by case id:
                  { "verdict": "toward-pictures" | "away" | "undecided", "quotation": the answer's
                  words that show it }; a review whose quotation is not in the answer is left out;
                  without --live it scores DIR/answers.json again`;

type Case = { label: string; session: string; seen: boolean };
type Answer = { ended: string; step: Step; blocks: unknown[]; seen: boolean; arm: string };

if (values.help || !values.cases || !values.out || !values.account || !values.model) console.log(usage);
else {
  const out = resolve(values.out);
  mkdirSync(out, { recursive: true });
  const version = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  }).trim();
  const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  }).trim();
  if (dirty) throw new Error("Run sheets require a committed, clean version");
  const arms = values.arms!.split(",") as ReplayArm[];
  for (const arm of arms) if (arm !== "served" && arm !== "fix1") throw new Error(`Unknown arm ${arm}`);
  const listed = JSON.parse(readFileSync(values.cases, "utf8")) as Case[];
  const runsOf = (seen: boolean) => Number(seen ? values["seen-runs"] : values["unseen-runs"]);
  // Run-major, each run over every arm: a stop leaves the arms at most one run apart.
  const maxRuns = Math.max(runsOf(true), runsOf(false));
  const cases = Array.from({ length: maxRuns }, (_, i) =>
    arms.flatMap((arm) =>
      listed
        .filter((c) => i < runsOf(c.seen))
        .map((c) => ({
          ...c,
          arm,
          run: i + 1,
          id: `${arm}-${c.label}-${i + 1}`,
        })),
    ),
  ).flat();
  const sheetCases = cases.map((c) => {
    const fork = forkAt(readSession(c.session), c.arm);
    return {
      id: c.id,
      seen: c.seen,
      sessionSha: sha(readFileSync(c.session)),
      refusedCall: fork.refusedCall,
      resultsSha: sha(JSON.stringify(fork.results)),
      contextTokens: fork.contextTokens,
    };
  });
  // A case answers up to six turns on the session's own context (refusalReplayLive.ts) and the
  // client may add a short request of its own: seven requests a case, each with room to grow.
  const sheet = {
    kind: "refusal-replay",
    version,
    account: values.account,
    model: values.model,
    arms,
    prompt: NUDGE,
    cases: sheetCases,
    maximumRequests: sheetCases.length * 7,
    maximumInputTokens: sheetCases.reduce((sum, c) => sum + 7 * (c.contextTokens + 20_000), 0),
  };
  const sheetHash = sha(JSON.stringify(sheet));
  writeFileSync(join(out, "run-sheet.json"), JSON.stringify(sheet, null, 2));
  console.log(
    `${sheetCases.length} cases, at most ${sheet.maximumRequests} requests and ${sheet.maximumInputTokens} input tokens`,
  );
  console.log(`Run sheet hash: ${sheetHash}`);
  const answersPath = join(out, "answers.json");
  const answers: Record<string, Answer> =
    existsSync(answersPath) && !values.live ? JSON.parse(readFileSync(answersPath, "utf8")) : {};
  if (values.live) {
    if (values["approved-hash"] !== sheetHash) throw new Error("The approved hash does not name this sheet");
    const runner = await openModuleRunner();
    try {
      const { replayLive } = await runner.import<typeof import("./refusalReplayLive.ts")>(
        join(REPO_ROOT, "scripts/evals/refusalReplayLive.ts"),
      );
      const ended = await replayLive(
        cases.map((c) => ({ ...c, fork: () => forkAt(readSession(c.session), c.arm) })),
        {
          userData: resolve(values["user-data"] ?? accountDataFolder([values.account!])),
          account: values.account,
          model: values.model,
          scratchRoot: join(out, "scratch"),
        },
        (c, answer) => {
          answers[c.id] = { ...answer, seen: c.seen, arm: c.arm };
          writeFileSync(answersPath, JSON.stringify(answers, null, 2));
          console.log(`${c.id}: ${answer.ended} ${answer.step}`);
        },
      );
      if (ended !== "finished" && ended !== "failed") console.log(`${ended}: no later case opened`);
    } finally {
      await runner.close();
    }
  }
  const reviews: Record<string, ReplayReview> = values.reviews ? JSON.parse(readFileSync(values.reviews, "utf8")) : {};
  const scored = Object.entries(answers).map(([id, answer]) => ({
    ...answer,
    score: scoreAnswer(answer, answer.seen, reviews[id]),
  }));
  const summary = arms.map((arm) => {
    const group = (seen: boolean) => {
      const of = scored.filter((a) => a.arm === arm && a.seen === seen);
      const count = (score: string) => of.filter((a) => a.score === score).length;
      const expected = listed.filter((c) => c.seen === seen).length * runsOf(seen);
      // Missed counts only answers that ran and were decided; a group with a case missing, failed or
      // unreviewed would undercount its misses, so a comparison of misses reads only complete groups.
      const complete = of.length === expected && count("failed") === 0 && count("unreviewed") === 0;
      return {
        passed: count("pass"),
        missed: count("miss"),
        unreviewed: count("unreviewed"),
        undecided: count("undecided"),
        failed: count("failed"),
        of: of.length,
        expected,
        complete,
      };
    };
    return { arm, seen: group(true), unseen: group(false) };
  });
  writeFileSync(join(out, "scores.json"), JSON.stringify(summary, null, 2));
  for (const { arm, seen, unseen } of summary)
    console.log(
      `${arm}: seen ${seen.passed} of ${seen.of} (${seen.missed} missed, ${seen.undecided} undecided, ${seen.unreviewed} unreviewed${seen.complete ? "" : ", incomplete"}), unseen ${unseen.passed} of ${unseen.of} (${unseen.missed} missed, ${unseen.undecided} undecided, ${unseen.unreviewed} unreviewed${unseen.complete ? "" : ", incomplete"})`,
    );
}

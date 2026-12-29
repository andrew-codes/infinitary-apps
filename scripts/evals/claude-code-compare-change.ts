import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { openModuleRunner, REPO_ROOT } from "../moduleRunner.ts";
import { type ChangeScore, limitLines, plannedLimits, plannedSpread, type Selection, type SeatName } from "./claudeCodeCompareChange.ts";

const { values } = parseArgs({
  options: {
    manifest: { type: "string" }, out: { type: "string" }, account: { type: "string" }, "user-data": { type: "string" }, before: { type: "string" },
    seats: { type: "string", default: "firstmate,infinitary" }, tasks: { type: "string" }, repeats: { type: "string", default: "1" },
    ceiling: { type: "string" }, earlier: { type: "string" }, live: { type: "boolean", default: false }, "approved-hash": { type: "string" },
    help: { type: "boolean", default: false },
  },
});
const USAGE = `Run this version beside the version before it, on one computer, and score the change.
  --manifest FILE     the comparison's manifest (docs/account-evaluation.md); its root, ceiling and filters are replaced
  --out DIR           a new folder outside the repository and the app's data, for both versions' records
  --account ID        the Claude account of the crewmate that runs this
  --user-data DIR     the app's data folder that keeps the account; found by the account unless named
  --before COMMIT     the version before; where this branch left origin/main unless named
  --seats LIST --tasks LIST --repeats LIST    firstmate,infinitary  t01,t05  1,2
  --ceiling TOKENS    the most input each run sheet may read
  --earlier FILE      an earlier comparison's score.json, whose repeats say how small a drop these runs can show
CLAUDE_COMPARE_RECORDED names the recorded round, a private file kept outside the repository.
Without --live it writes every run sheet for free and prints one hash for them all.
  --live --approved-hash HASH    runs those exact sheets from a Claude crewmate's own shell, then scores them`;

type Side = "before" | "after";
type Planned = { name: string; side: Side; out: string; manifest: string; hash: string };
type Plan = { before: string; after: string; tree: string; ceiling: number; sheets: Planned[] };
const hashOf = (plan: Plan) => createHash("sha256").update(JSON.stringify(plan)).digest("hex");
const need = (name: "manifest" | "out" | "account") => {
  const value = values[name];
  if (!value) throw new Error(`Name --${name}`);
  return value;
};
/** A version that still had two ways to serve the app's tools ran typed tools unless told, and a later one refuses the flag. */
const servedByArm = (tree: string) => existsSync(join(tree, "scripts/evals/toolArm.ts")) ? ["--arm", "commands"] : [];
const list = (value: string | undefined) => value?.split(",").map((item) => item.trim()).filter(Boolean);

async function main() {
  const runner = await openModuleRunner();
  try {
    const { shellScriptEnv } = await runner.import<typeof import("../../src/core/hostEnv.ts")>(join(REPO_ROOT, "src/core/hostEnv.ts"));
    const { accountDataFolder } = await runner.import<typeof import("../dispatch-corpus/userData.ts")>(join(REPO_ROOT, "scripts/dispatch-corpus/userData.ts"));
    const env = shellScriptEnv();
    const recorded = process.env.CLAUDE_COMPARE_RECORDED ? { CLAUDE_COMPARE_RECORDED: process.env.CLAUDE_COMPARE_RECORDED } : {};
    const account = need("account");
    const userData = values["user-data"] ?? accountDataFolder([account]);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: REPO_ROOT, env, encoding: "utf8" }).trim();
    const out = resolve(need("out"));
    const planFile = join(out, "plan.json");
    const trees: Record<Side, string> = { before: join(out, "version-before"), after: REPO_ROOT };
    const dropTree = () => {
      if (existsSync(trees.before)) git("worktree", "remove", "--force", trees.before);
    };
    const evaluate = (planned: Pick<Planned, "side" | "out" | "manifest">, extra: string[]) => {
      const role = (name: string) => [`--${name}-account`, account, `--${name}-provider`, "anthropic-claude", `--${name}-model`, "claude-opus-5-5"];
      return spawnSync(process.execPath, ["scripts/evals/account-eval.ts", "--module", "scripts/evals/claudeCodeCompare.ts", ...servedByArm(trees[planned.side]),
        "--user-data", userData, "--out", planned.out, ...role("firstmate"), ...role("builder"), ...extra],
      { cwd: trees[planned.side], env: { ...env, CLAUDE_COMPARE_CASES: planned.manifest, ...recorded }, stdio: ["ignore", "ignore", "inherit"] }).status;
    };

    if (values.live) {
      const plan = JSON.parse(readFileSync(planFile, "utf8")) as Plan;
      if (values["approved-hash"] !== hashOf(plan)) throw new Error("Live runs need the hash of the sheets written here");
      if (git("rev-parse", "HEAD") !== plan.after) throw new Error("This version moved since its sheets were written");
      try {
        for (const sheet of plan.sheets) {
          console.log(`${sheet.name}: running`);
          const status = evaluate(sheet, ["--live", "--approved-hash", sheet.hash, "--claude-crew-turn"]);
          if (!existsSync(join(sheet.out, "comparison-budget.json"))) throw new Error(`${sheet.name} did not run (exit ${status})`);
        }
      } finally {
        dropTree();
      }
      const dirs = (side: Side) => plan.sheets.filter((sheet) => sheet.side === side).flatMap((sheet) => [`--${side}`, sheet.out]);
      const score = spawnSync(process.execPath, ["scripts/evals/claude-code-compare-score.ts", ...dirs("after"), ...dirs("before")],
        { cwd: REPO_ROOT, env: { ...env, ...recorded }, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 * 1024 * 1024 });
      if (score.status !== 0) throw new Error("The runs ended but could not be scored");
      writeFileSync(join(out, "score.json"), score.stdout);
      console.log(score.stdout);
      return;
    }

    if (existsSync(planFile)) throw new Error("This folder already holds run sheets; name a new one");
    const manifest = JSON.parse(readFileSync(resolve(need("manifest")), "utf8")) as { pairs?: unknown; root: string; cases: { id: string }[] };
    const before = git("rev-parse", `${values.before ?? git("merge-base", "HEAD", "origin/main")}^{commit}`);
    const after = git("rev-parse", "HEAD");
    const tasks = list(values.tasks);
    const earlier = values.earlier ? JSON.parse(readFileSync(resolve(values.earlier), "utf8")) as Pick<ChangeScore, "parts"> : undefined;
    mkdirSync(out, { recursive: true });
    try {
      git("worktree", "add", "--quiet", "--detach", trees.before, before);
      const installed = spawnSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: trees.before, env, stdio: ["ignore", "ignore", "inherit"] });
      if (installed.status !== 0) throw new Error("The version before did not install");
      const ceiling = Number(values.ceiling ?? 100_000_000);
      const sheets: Planned[] = [];
      for (const [index, repeat] of (list(values.repeats) ?? []).map(Number).entries()) {
        // The version that goes first alternates, so a slow hour weighs on both alike.
        const order: Side[] = index % 2 === 0 ? ["before", "after"] : ["after", "before"];
        for (const side of order) {
          const name = `${side}-${repeat}`;
          const only: Selection = { seats: list(values.seats) as SeatName[], repeats: [repeat], ...(tasks ? { tasks } : {}) };
          const file = join(out, `${name}.json`);
          const { pairs: _pairs, ...kept } = manifest;
          writeFileSync(file, JSON.stringify({ ...kept, root: join(manifest.root, name), inputCeiling: ceiling, only }, null, 2));
          const planned = { name, side, out: join(out, name), manifest: file };
          if (evaluate(planned, []) !== 0) throw new Error(`${name} wrote no run sheet`);
          const sheet = JSON.parse(readFileSync(join(planned.out, "run-sheet.json"), "utf8")) as { sheetHash: string; comparison: { timing: string; ceiling: { says: string } } };
          if (!sheets.length) console.log(`${sheet.comparison.timing}\n${sheet.comparison.ceiling.says}`);
          sheets.push({ ...planned, hash: sheet.sheetHash });
        }
      }
      const seats = list(values.seats) as SeatName[];
      const names = tasks ?? manifest.cases.map(({ id }) => id);
      const repeats = list(values.repeats)?.length ?? 1;
      const band = plannedSpread(seats, names.length, repeats);
      const percent = (key: "weightedTokens" | "wallMs") => band[key] ? `${Math.round((1 - band[key].low) * 100)}%` : "an unknown share";
      if (band.weightedTokens) console.log(`With these runs an unchanged version can score ${percent("weightedTokens")} fewer tokens or ${percent("wallMs")} less time by chance; more tasks and repeats show a smaller change.`);
      else console.log("No recorded round tells how far chance can move these runs; name its file in CLAUDE_COMPARE_RECORDED.");
      console.log(`The smallest real drop each score shows 8 times in 10, from how ${earlier ? "the earlier comparison's" : "these tasks' recorded"} runs differ (medians: the whole recorded round's):`);
      // Three and six runs a task are the two sizes a change chooses between (docs/account-evaluation.md, "Measuring one change").
      for (const runs of [...new Set([repeats, 3, 6])].sort((a, b) => a - b))
        console.log([`  ${runs} ${runs === 1 ? "run" : "runs"} a task on either side${runs === repeats ? ", as planned here" : ""}`, ...limitLines(plannedLimits(seats, names, runs, earlier))].join("\n    "));
      const plan: Plan = { before, after, tree: trees.before, ceiling, sheets };
      writeFileSync(planFile, JSON.stringify(plan, null, 2));
      console.log(`${sheets.length} run sheets, up to ${ceiling * sheets.length} input tokens in all.\nApproved hash: ${hashOf(plan)}`);
    } catch (error) {
      dropTree();
      throw error;
    }
  } finally {
    await runner.close();
  }
}

if (values.help) console.log(USAGE);
else
  await main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "The comparison stopped");
    process.exitCode = 2;
  });

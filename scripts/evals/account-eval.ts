import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { accountDataFolder, defaultUserDataDir } from "../dispatch-corpus/userData.ts";
import { openModuleRunner, REPO_ROOT } from "../moduleRunner.ts";
import type * as Eval from "./runner.ts";

const { values } = parseArgs({
  options: {
    module: { type: "string" },
    case: { type: "string", multiple: true },
    "resume-provider-failures": { type: "string" },
    out: { type: "string", default: "test-results/account-eval" },
    "user-data": { type: "string" },
    live: { type: "boolean", default: false },
    "approved-hash": { type: "string" },
    "claude-crew-turn": { type: "boolean", default: false },
    "firstmate-account": { type: "string" },
    "firstmate-provider": { type: "string" },
    "firstmate-model": { type: "string" },
    "builder-account": { type: "string" },
    "builder-provider": { type: "string" },
    "builder-model": { type: "string" },
    help: { type: "boolean", default: false },
  },
});
if (values.help) {
  console.log(`Developer account evaluation: default mode writes a free run sheet, never calls a model.
  --out DIR --module PATH (optional exported evaluation module)
  --user-data DIR
    The app data folder that holds the named accounts. Without it, the installed app's folder,
    or its work/ folder on a computer that runs another computer's work, whichever holds them.
  --case ID (repeatable)
    Prepare only the named module cases in a fresh output folder.
  --resume-provider-failures PRIOR_DIR
    On a fresh sheet, include only module cases whose prior trial ended in provider failure.
  --firstmate-account ID --firstmate-provider PROVIDER --firstmate-model MODEL
    Omit all three to read only the two Firstmate settings rows.
  --builder-account ID --builder-provider PROVIDER --builder-model MODEL
  --live --approved-hash HASH
    Only after the captain approves that exact sheet. Never permission to merge.
  --claude-crew-turn
    Run from a Claude crewmate's own shell and hold the turn until the run exits.
    The runner refuses to start, or stops, when it is not under that crewmate's client.
    Each Claude role names the account that crewmate runs on; its sessions open in that account's folder.
Review responses.json independently, then use approval-handoff.ts --responses.`);
} else {
  const runner = await openModuleRunner();
  try {
    const module = await runner.import<typeof Eval>(join(REPO_ROOT, "scripts/evals/runner.ts"));
    const { hostEnv, shellScriptEnv } = await runner.import<typeof import("../../src/core/hostEnv.ts")>(
      join(REPO_ROOT, "src/core/hostEnv.ts"),
    );
    const named = [values["firstmate-account"], values["builder-account"]].filter(
      (id): id is string => Boolean(id),
    );
    const userData = resolve(
      values["user-data"] ?? (named.length ? accountDataFolder(named) : defaultUserDataDir()),
    );
    console.error(`App data folder: ${userData}`);
    const ref = (role: "firstmate" | "builder") => {
      const accountId = values[`${role}-account`];
      const provider = values[`${role}-provider`];
      const model = values[`${role}-model`];
      if (!accountId && !provider && !model) return undefined;
      if (!accountId || !provider || !model) throw new Error(`Name all three ${role} fields`);
      return { accountId, provider, model };
    };
    const version = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: REPO_ROOT,
      env: hostEnv(),
      encoding: "utf8",
    }).trim();
    const diff = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
      cwd: REPO_ROOT,
      env: hostEnv(),
      encoding: "utf8",
    });
    if (diff.trim()) throw new Error("Run sheets require a committed, clean version");
    if (values.module) {
      const path = relative(REPO_ROOT, resolve(values.module));
      if (path === ".." || path.startsWith(`..${sep}`))
        throw new Error("Evaluation modules must belong to the committed version");
    }
    let evaluation = values.module
      ? (await runner.import<{ evaluation: Eval.EvaluationModule }>(resolve(values.module)))
          .evaluation
      : undefined;
    if (values.module && !evaluation) throw new Error("The evaluation module has no configured cases");
    if (evaluation?.comparison) {
      const main = execFileSync("git", ["ls-remote", "origin", "refs/heads/main"], {
        cwd: REPO_ROOT, env: shellScriptEnv(), encoding: "utf8", timeout: 30_000,
      }).trim().split(/\s+/)[0];
      const continuation = evaluation.comparison.continuation;
      const ancestor = (continuation || !!evaluation.comparison.only) && !!main && spawnSync("git", ["merge-base", "--is-ancestor", version, main], {
        cwd: REPO_ROOT, env: hostEnv(), stdio: "ignore", timeout: 30_000,
      }).status === 0;
      evaluation.comparison.mergedVersion = main === version || ancestor;
      // A filtered sheet measures a change before it merges, so it runs from any committed version.
      if (!evaluation.comparison.mergedVersion && !evaluation.comparison.only) throw new Error(continuation
        ? "Fetch origin/main and check out the round's first version; it must still be in main history"
        : "Compare from current origin/main, then regenerate the run sheet");
    }
    const prior = values["resume-provider-failures"];
    if (values.case !== undefined) {
      const wanted = new Set(values.case);
      const selected = evaluation?.cases.filter(({ id }) => wanted.has(id)) ?? [];
      if (!evaluation || selected.length !== wanted.size || prior)
        throw new Error("Name cases of one module without a resume");
      evaluation = { ...evaluation, cases: selected };
    }
    if (prior) {
      const read = (file: string) => JSON.parse(readFileSync(join(prior, file), "utf8"));
      if (
        !evaluation ||
        resolve(prior) === resolve(values.out) ||
        read("run-sheet.json").module !== evaluation.name ||
        read("usage.json").stop !== "provider failure"
      )
        throw new Error("Resume needs a matching provider-stopped module and a new output folder");
      evaluation = {
        ...evaluation,
        cases: evaluation.cases.filter(({ id }) => {
          const trial = read(`${id}.json`);
          return trial.id === id && trial.reason === "provider failure";
        }),
      };
    }
    const result = await module.runEvaluation(
      {
        out: resolve(values.out),
        version,
        sourceHash: version,
        roles: module.accountModels(userData, ref("firstmate"), ref("builder")),
        userData,
        live: values.live,
        approvedHash: values["approved-hash"],
        claudeCrewTurn: values["claude-crew-turn"],
      },
      { module: evaluation },
    );
    console.log(module.artifact(result.sheet));
    console.log(`Run sheet hash: ${result.sheetHash}`);
    if (result.responses && Object.values(result.responses).some((run) => !run.endedNormally))
      process.exitCode = 1;
  } catch (error) {
    // Never print a provider's exception: it can contain headers or credentials. A free run calls no provider.
    if (!values.live && error instanceof Error) console.error(error.message);
    console.error(
      "Evaluation refused or stopped. Check explicit model/account fields, the approved hash, the Claude crewmate's client and the account it runs on, a comparison manifest's Claude client and its version, and clean version. No automatic retry.",
    );
    process.exitCode = 2;
  } finally {
    await runner.close();
  }
}

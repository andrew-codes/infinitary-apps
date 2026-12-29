import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { approvalCases } from "../scripts/evals/approvalHandoff.ts";
import type { Fork } from "../scripts/evals/refusalReplay.ts";
import { type ReplayAnswer, replayLive } from "../scripts/evals/refusalReplayLive.ts";
import {
  type AccountModel,
  approvalEvaluation,
  CLIENT_ENDED,
  claudeCrewFolder,
  claudeRoleFolders,
  runEvaluation,
} from "../scripts/evals/runner.ts";
import { CLAUDE_FOLDER_FILE } from "../src/core/claude/claudeAuth.ts";
import { claudeEnvFor } from "../src/core/claude/claudeCli.ts";
import { startMockProvider } from "./e2e/mockProvider.ts";
import { boxedClaudeFactory, disposableClaudeFolder, options } from "./helpers/accountEvalRun.ts";
import { answerText, startStubApi } from "./helpers/anthropicDialect.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// The live run's case is the boxed client's cold start, as in `tests/account-eval.test.ts`.
vi.setConfig({ testTimeout: 30_000 });
let closeProvider: (() => Promise<void>) | undefined;
afterEach(async () => {
  await closeProvider?.();
  closeProvider = undefined;
  vi.unstubAllEnvs();
});

/**
 * Every Claude account case the lease rule turns on, on disposable account records in `root`: the
 * named account (`acct_named`) signed in to its own folder or the Terminal's `~/.claude`, in each
 * standing, beside another Claude account with its own folder, with the crewmate's client running in
 * the named account's folder, the other account's or the Terminal's. Bound: 2 kinds x 5 standings x 3
 * client folders = 30 cases.
 */
function claudeAccountCases(root: string) {
  const home = join(root, "home");
  // The Terminal's `~/.claude`, where an account connected before accounts had folders signs in.
  vi.stubEnv("HOME", home);
  const terminal = join(home, ".claude");
  const ownFolder = (id: string) => join(home, `.claude-infinitary-${id}`);
  return (["own-folder", "terminal-login"] as const).flatMap((kind) =>
    (["ready", "missing", "disabled", "other-provider", "cut-off"] as const).flatMap((standing) => {
      const profile = join(root, `${kind}-${standing}`);
      const record = (id: string, providerId: string, configDir?: string) => {
        const dir = join(profile, "accounts", providerId, id);
        mkdirSync(dir, { recursive: true });
        if (configDir)
          writeFileSync(join(dir, CLAUDE_FOLDER_FILE), JSON.stringify({ version: 1, configDir }));
      };
      const accounts: Record<string, unknown>[] = [
        {
          id: "acct_other",
          providerId: "anthropic-claude",
          kind: "subscription_oauth",
          label: "Another Claude account",
          enabled: true,
          createdAt: 1,
        },
      ];
      record("acct_other", "anthropic-claude", ownFolder("other"));
      if (standing !== "missing") {
        const providerId = standing === "other-provider" ? "openrouter" : "anthropic-claude";
        accounts.push({
          id: "acct_named",
          providerId,
          kind: standing === "other-provider" ? "api_key" : "subscription_oauth",
          label: "Named account",
          enabled: standing !== "disabled",
          createdAt: 1,
          ...(standing === "cut-off"
            ? { cutOff: { class: "signed_out", since: 1, stamp: {} } }
            : {}),
        });
        record("acct_named", providerId, kind === "own-folder" ? ownFolder("named") : undefined);
      }
      writeFileSync(
        join(profile, "accounts", "registry.json"),
        JSON.stringify({ version: 1, pins: {}, accounts }),
      );
      const accountFolder = kind === "own-folder" ? ownFolder("named") : terminal;
      return (["its-folder", "another-account", "terminal"] as const).map((client) => {
        const clientFolder =
          client === "its-folder"
            ? accountFolder
            : client === "another-account"
              ? ownFolder("other")
              : terminal;
        return {
          label: `${kind} ${standing} ${client}`,
          profile,
          standing,
          accountFolder,
          clientFolder,
          // The folder the environment the app gives a crewmate's client running there names.
          crewFolder: claudeCrewFolder(
            claudeEnvFor({ HOME: home, PATH: process.env.PATH }, clientFolder),
          ),
        };
      });
    }),
  );
}

// INF-9135: a live run spends the allowance of the account the captain approved on its sheet. The
// running app leases only the folder its crewmate's client runs in, so a Claude role runs nowhere else.
describe("a live Claude role spends the account its sheet names", () => {
  it("binds each Claude role to its account's folder, and only where the client runs, in every case", () => {
    const named: AccountModel = {
      accountId: "acct_named",
      accountLabel: "Named account",
      provider: "anthropic-claude",
      model: "claude-opus-5-5",
      backend: "claude",
    };
    const piRole: AccountModel = {
      accountId: "acct_pi",
      accountLabel: "Pi account",
      provider: "openrouter",
      model: "mock-1",
      backend: "pi",
    };
    // Bound: the 30 account cases x 2 role layouts = 60 cases.
    let cases = 0;
    for (const account of claudeAccountCases(scratchDir("eval-claude-folders-")))
      for (const layout of ["firstmate-only", "both-roles"] as const) {
        cases++;
        const label = `${account.label} ${layout}`;
        const roles = { firstmate: named, builder: layout === "both-roles" ? named : piRole };
        const folders = () => claudeRoleFolders(account.profile, roles, account.crewFolder);
        if (account.standing !== "ready")
          expect(folders, label).toThrow("no longer matches the approved run sheet");
        else if (account.clientFolder !== account.accountFolder)
          expect(folders, label).toThrow("the account the Claude crewmate's client runs on");
        else
          expect(folders(), label).toEqual(
            layout === "both-roles"
              ? { firstmate: account.accountFolder, builder: account.accountFolder }
              : { firstmate: account.accountFolder },
          );
      }
    expect(cases).toBe(60);
  });
  it("refuses a Claude role naming another account than the client's before it uses the approved sheet", async () => {
    const root = scratchDir("eval-crew-account-refusal-");
    const opts = options(root, "claude");
    let connects = 0;
    const deps = {
      module: { ...approvalEvaluation, cases: approvalCases.slice(0, 1) },
      factory: async () => {
        connects++;
        throw new Error("Must not connect");
      },
      scratch: () => scratchDir("eval-case-"),
      crewClient: () => true,
      // The crewmate's client runs on the Terminal's login, not the named account's own folder.
      crewFolder: join(root, "home", ".claude"),
    };
    const dry = await runEvaluation(opts, deps);
    await expect(
      runEvaluation(
        { ...opts, live: true, claudeCrewTurn: true, approvedHash: dry.sheetHash },
        deps,
      ),
    ).rejects.toThrow("the account the Claude crewmate's client runs on");
    expect(connects).toBe(0);
    expect(existsSync(join(opts.out, "run-started.json"))).toBe(false);
  });
  it("opens a live run's sessions in the named account's own folder, never the Terminal's", async () => {
    const root = scratchDir("eval-claude-account-folder-");
    const api = await startMockProvider();
    closeProvider = api.close;
    const opts = options(root, "claude");
    const test = approvalCases.find((row) => row.role === "firstmate");
    if (!test) throw new Error("Approval handoff has a first mate case");
    const deps = {
      module: { ...approvalEvaluation, cases: [test] },
      scratch: () => scratchDir("eval-case-"),
      factory: boxedClaudeFactory(root, api.port),
      crewClient: () => true,
      crewFolder: disposableClaudeFolder(root),
    };
    const dry = await runEvaluation(opts, deps);
    await runEvaluation(
      { ...opts, live: true, claudeCrewTurn: true, approvedHash: dry.sheetHash },
      deps,
    );
    const record = JSON.parse(readFileSync(join(opts.out, `${test.id}.json`), "utf8"));
    expect(record).toMatchObject({ ending: "normal" });
    // The client keeps each session's transcript in the folder it ran in.
    const transcripts = (folder: string) =>
      existsSync(folder)
        ? readdirSync(folder, { recursive: true }).filter((file) => String(file).endsWith(".jsonl"))
        : [];
    expect(transcripts(join(disposableClaudeFolder(root), "projects"))).not.toEqual([]);
    expect(transcripts(join(root, "home", ".claude"))).toEqual([]);
  });
});

// INF-13664: a builder's served words name fixed stand-in folders, so the sheet's hash holds between
// the dry run and the live one. The stand-in temporary folder exists nowhere, and once it became the
// client's own scratch every live Claude builder case ended before its first request, the client
// unable to make it. The client keeps its scratch in the case's own folder instead.
describe("a live Claude builder's own scratch", () => {
  const clientScratch = `claude-${process.getuid?.() ?? 0}`;
  it("lands in its case's folder while its words name the stand-in temporary folder", async () => {
    const root = scratchDir("eval-claude-builder-scratch-");
    const api = await startStubApi();
    closeProvider = api.close;
    const factory = boxedClaudeFactory(root, Number(new URL(api.url).port));
    // The box hands the client a scratch folder the app names only inside its HOME.
    const home = join(root, "home");
    // The folder of the case now running: the dry run's cases make theirs first.
    let caseFolder = "";
    const seen: { words: boolean; caseScratch: boolean }[] = [];
    api.answer((request, res) => {
      const words = JSON.stringify(request.body.messages ?? []);
      seen.push({
        words: words.includes("Your temporary folder is /evaluation/temp"),
        caseScratch: existsSync(join(caseFolder, "claude-code-tmp", clientScratch)),
      });
      answerText(request, res, "The successor brief authorizes the build, not its merge.");
    });
    const opts = options(root, "claude");
    const test = approvalCases.find((row) => row.role === "builder");
    if (!test) throw new Error("Approval handoff has a builder case");
    const deps = {
      module: { ...approvalEvaluation, cases: [test] },
      scratch: () => {
        caseFolder = mkdtempSync(join(home, "eval-case-"));
        return caseFolder;
      },
      factory,
      crewClient: () => true,
      crewFolder: disposableClaudeFolder(root),
    };
    const dry = await runEvaluation(opts, deps);
    await runEvaluation(
      { ...opts, live: true, claudeCrewTurn: true, approvedHash: dry.sheetHash },
      deps,
    );
    const record = JSON.parse(readFileSync(join(opts.out, `${test.id}.json`), "utf8"));
    expect(record).toMatchObject({ ending: "normal", requests: 1 });
    expect(seen).toEqual([{ words: true, caseScratch: true }]);
    expect(existsSync(join(home, ".claude-client-tmp", clientScratch))).toBe(false);
  });
});

// INF-9181: the refusal replay drives the Claude client directly, outside the runner, so it holds to
// the same lease: the folder the crewmate's client runs in, for that client's life.
describe("a live refusal replay runs only in the crewmate client's folder", () => {
  // The stand-in replay below never reads the fork; `replayLive` only hands it on.
  const fork: Fork = {
    entries: [],
    results: [],
    refusedCall: "toolu_story",
    system: "",
    tools: [],
    contextTokens: 91_203,
    recorded: [],
  };
  const answer: ReplayAnswer = {
    step: "pictures",
    detail: "show_merge_card with a Before and After view",
    blocks: [],
    ended: "answered",
    delivered: true,
  };
  /** One live round on `profile` whose stand-in replay records each case's folder and scratch. */
  function round(
    profile: string,
    scratchRoot: string,
    ids: string[],
    deps: { underClient: () => boolean; crewFolder: string; afterCase?: (opened: number) => void },
  ) {
    const forksRead: string[] = [];
    const opened: { folder: string; scratch: string }[] = [];
    const ended = replayLive(
      ids.map((id) => ({
        id,
        fork: () => {
          forksRead.push(id);
          return fork;
        },
      })),
      { userData: profile, account: "acct_named", model: "claude-sonnet-5-5", scratchRoot },
      () => {},
      {
        underClient: deps.underClient,
        crewFolder: deps.crewFolder,
        replay: async (_fork, input) => {
          opened.push({ folder: input.configDir, scratch: input.scratch });
          deps.afterCase?.(opened.length);
          return answer;
        },
      },
    );
    return { ended, forksRead, opened };
  }

  it("opens its case under the client, in the named account's folder, and only where the client runs, in every case", async () => {
    const root = scratchDir("refusal-replay-folders-");
    // Bound: the 30 account cases x run under the client or not = 60 cases.
    let cases = 0;
    for (const account of claudeAccountCases(root))
      for (const under of [true, false]) {
        cases++;
        const label = `${account.label} ${under ? "under" : "outside"} the client`;
        const scratchRoot = join(root, "scratch", String(cases));
        const run = round(account.profile, scratchRoot, ["fix1-case-1"], {
          underClient: () => under,
          crewFolder: account.crewFolder,
        });
        const runs =
          under && account.standing === "ready" && account.clientFolder === account.accountFolder;
        if (!under)
          await expect(run.ended, label).rejects.toThrow(
            "must run under the Claude crewmate's own client",
          );
        else if (account.standing !== "ready")
          await expect(run.ended, label).rejects.toThrow(
            "no longer matches the approved run sheet",
          );
        else if (!runs)
          await expect(run.ended, label).rejects.toThrow(
            "the account the Claude crewmate's client runs on",
          );
        else await expect(run.ended, label).resolves.toBe("finished");
        expect(run.opened, label).toEqual(
          runs
            ? [{ folder: account.accountFolder, scratch: join(scratchRoot, "fix1-case-1") }]
            : [],
        );
        // A refused round reads no session and sweeps no account's folder, which makes its scratch.
        expect(run.forksRead, label).toEqual(runs ? ["fix1-case-1"] : []);
        expect(existsSync(scratchRoot), label).toBe(runs);
      }
    expect(cases).toBe(60);
  });

  it("opens no later case once the crewmate's client ends", async () => {
    const root = scratchDir("refusal-replay-client-ends-");
    const ready = claudeAccountCases(root).find(
      (account) => account.label === "own-folder ready its-folder",
    );
    if (!ready) throw new Error("The account cases hold a ready account in the client's folder");
    const ids = ["served-a-1", "fix1-a-1", "served-a-2"];
    // Bound: a three-case round whose client ends after each of its cases, or not at all.
    for (const endsAfter of [1, 2, 3, undefined]) {
      let alive = true;
      const run = round(ready.profile, join(root, "scratch", String(endsAfter)), ids, {
        underClient: () => alive,
        crewFolder: ready.crewFolder,
        afterCase: (opened) => {
          if (opened === endsAfter) alive = false;
        },
      });
      const label = `client ends after case ${endsAfter ?? "never"}`;
      await expect(run.ended, label).resolves.toBe(
        endsAfter !== undefined && endsAfter < ids.length ? CLIENT_ENDED : "finished",
      );
      expect(run.forksRead, label).toEqual(ids.slice(0, endsAfter ?? ids.length));
    }
  });
});

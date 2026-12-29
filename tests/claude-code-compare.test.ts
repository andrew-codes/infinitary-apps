import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { decode, encode } from "@toon-format/toon";
import { describe, expect, it, vi } from "vitest";
import { approvalCases } from "../scripts/evals/approvalHandoff.ts";
import { comparisonEvaluation } from "../scripts/evals/claudeCodeCompare.ts";
import {
  plainClaudeQuery,
  plainWords,
  refusePlainAccount,
} from "../scripts/evals/claudeCodeCompareClient.ts";
import { readComparisonTrialFiles } from "../scripts/evals/claudeCodeCompareRecords.ts";
import { comparedSignIn } from "../scripts/evals/claudeCodeCompareRuntime.ts";
import {
  COMPARE_CLIENT_CHANGED,
  COMPARE_LIMITS,
  type ComparisonTrial,
  scoreComparison,
} from "../scripts/evals/claudeCodeCompareScore.ts";
import { drewNumberLikeId } from "../scripts/evals/firstmateSignOff.ts";
import { startInputGate } from "../scripts/evals/inputGate.ts";
import {
  approvalEvaluation,
  claudeConnection,
  type Deps,
  prepareHost,
  runEvaluation,
  type WorkspaceHost,
} from "../scripts/evals/runner.ts";
import { SEAT_COMMAND_TOOL_NAME } from "../src/core/axi/seatCommands.ts";
import { CLAUDE_CODING_SETTINGS } from "../src/core/claude/claudeSessionOptions.ts";
import { hostEnv } from "../src/core/hostEnv.ts";
import type { AccountCutOff, AccountRecord } from "../src/core/pi/accountRecord.ts";
import { parseServedInput, withoutWordsMarks } from "../src/shared/servedFrame.ts";
import { writeMockClaudeClient } from "./e2e/mockClaudeClient.ts";
import { disposableClaudeFolder, options } from "./helpers/accountEvalRun.ts";
import {
  finishAnthropicStream,
  writeAnthropicEvent,
  writeAnthropicText,
  writeAnthropicToolUse,
} from "./helpers/anthropicDialect.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";
import { restartStory } from "./helpers/taskRestartCase.ts";

// The approved paired evaluation compares the native Claude prompt, not a second Infinitary seat.
it("sends the project instructions and exact plain task through the native Claude client", async () => {
  const root = scratchDir("compare-client-");
  const project = join(root, "project");
  const person = join(root, ".claude");
  mkdirSync(project);
  mkdirSync(person);
  const projectWords = "Use the one-word table separator in generated examples.";
  const personalWords = "Always ask before changing the planning calendar.";
  const appWords = "Report to the first mate with the task's merge card.";
  const ask = "Correct the column widths in the example table.";
  writeFileSync(join(project, "CLAUDE.md"), projectWords);

  const requests: Record<string, unknown>[] = [];
  const api = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    if (req.method !== "POST" || req.url?.split("?")[0] !== "/v1/messages") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end('{"type":"error","error":{"type":"not_found_error","message":"Not found"}}');
      return;
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
    requests.push(body);
    res.writeHead(200, { "content-type": "text/event-stream" });
    writeAnthropicEvent(res, "message_start", {
      type: "message_start",
      message: {
        id: `msg_compare_${requests.length}`,
        type: "message",
        role: "assistant",
        model: body.model,
        content: [],
        stop_reason: null,
        usage: {
          input_tokens: 2,
          cache_read_input_tokens: 31_431,
          cache_creation_input_tokens: 1882,
          cache_creation: { ephemeral_5m_input_tokens: 312, ephemeral_1h_input_tokens: 1570 },
          output_tokens: 0,
        },
      },
    });
    writeAnthropicText(res, 0, "The table example is ready.");
    finishAnthropicStream(res, "end_turn", 265);
  });
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  const gate = await startInputGate({
    ceiling: 8_000_000,
    scratch: root,
    upstream: `http://127.0.0.1:${(api.address() as AddressInfo).port}`,
    otherHosts: "refuse",
  });
  try {
    const launcher = writeMockClaudeClient(root, {
      turns: {
        proxy: { url: gate.env.HTTPS_PROXY, ca: gate.env.NODE_EXTRA_CA_CERTS },
        credential: "subscription",
        maxRetries: 0,
      },
    });
    async function* prompt() {
      yield {
        type: "user" as const,
        session_id: "",
        parent_tool_use_id: null,
        message: { role: "user" as const, content: plainWords(ask) },
      };
    }
    const launch = () =>
      plainClaudeQuery({
        prompt: prompt(),
        options: {
          cwd: project,
          pathToClaudeCodeExecutable: launcher,
          model: "claude-opus-5-5",
          maxTurns: 2,
          permissionMode: "bypassPermissions",
          allowDangerouslySkipPermissions: true,
          env: hostEnv({ HOME: root, CLAUDE_CONFIG_DIR: person, ...gate.env }),
          systemPrompt: appWords,
          settingSources: ["user", "project", "local"],
          tools: [],
        },
      });
    writeFileSync(join(person, "CLAUDE.md"), personalWords);
    expect(launch).toThrow("without personal configuration");
    unlinkSync(join(person, "CLAUDE.md"));
    const work = launch();
    try {
      for await (const message of work) {
        if (message.type === "result") expect(message.subtype).toBe("success");
      }
    } finally {
      work.close();
    }
    const main = requests.find((each) => Array.isArray(each.tools) && each.tools.length > 0);
    if (!main) throw new Error("No default-tool Claude request reached the API");
    expect(JSON.stringify(main)).toContain(projectWords);
    expect(JSON.stringify(main)).not.toContain(appWords);
    expect(JSON.stringify(main?.messages)).toContain(
      JSON.stringify(`${ask}\n\nCommit your change on a new branch when you are done.`).slice(
        1,
        -1,
      ),
    );
    expect(main?.tools).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "Bash" })]),
    );
    expect(
      gate
        .requests()
        .find(({ messageId }) => messageId === `msg_compare_${requests.indexOf(main) + 1}`)?.meter,
    ).toMatchObject({ cacheWrite5m: 312, cacheWrite1h: 1570, output: 265 });
  } finally {
    await gate.close();
    api.closeAllConnections();
    await new Promise<void>((resolve) => api.close(() => resolve()));
  }
}, 35_000);

/**
 * The entries real Claude account folders hold under Claude Code 2.1.346 and 2.1.356, the crew's and
 * a person's own `~/.claude`, with account ids and personal names replaced. `refusedAt` is the path a
 * refusal names; the client's own entries and what claude.ai synced have none.
 */
type AccountEntry = { path: string; kind: "file" | "folder" | "link"; refusedAt?: string };
const SYNCED = "synced/3f6c1e2a-8d4b-4c7e-9a15-2b7d0e6f4c81_9e2b7c4d-1a3f-4e6b-8c5d-7f0a2e9b3d16";
const ACCOUNT_ENTRIES: AccountEntry[] = [
  { path: ".claude.json", kind: "file" },
  { path: "projects", kind: "folder" },
  { path: "sessions", kind: "folder" },
  { path: "shell-snapshots", kind: "folder" },
  { path: "plugins/plugin-directory-cache-v2.json", kind: "file" },
  { path: "plugins/store/cc-plugin-agents-md_builtin-b049b47b3618.json", kind: "file" },
  {
    path: "plugins/store/cc-plugin-agents-md_builtin-b049b47b3618.json.tmp.00ff467b",
    kind: "file",
  },
  { path: "CLAUDE.md", kind: "file", refusedAt: "CLAUDE.md" },
  { path: "CLAUDE.local.md", kind: "file", refusedAt: "CLAUDE.local.md" },
  { path: "AGENTS.md", kind: "file", refusedAt: "AGENTS.md" },
  { path: "rules/personal.md", kind: "file", refusedAt: "rules" },
  { path: "settings.json", kind: "file", refusedAt: "settings.json" },
  { path: "settings.local.json", kind: "file", refusedAt: "settings.local.json" },
  { path: "agents/reviewer.md", kind: "file", refusedAt: "agents" },
  { path: `skills/${SYNCED}/release-notes/SKILL.md`, kind: "file" },
  { path: "skills/release-notes/SKILL.md", kind: "file", refusedAt: "skills/release-notes" },
  { path: "commands/ship.md", kind: "file", refusedAt: "commands" },
  {
    path: "plugins/installed_plugins.json",
    kind: "file",
    refusedAt: "plugins/installed_plugins.json",
  },
  {
    path: "plugins/known_marketplaces.json",
    kind: "file",
    refusedAt: "plugins/known_marketplaces.json",
  },
  { path: "plugins/blocklist.json", kind: "file", refusedAt: "plugins/blocklist.json" },
  {
    path: "plugins/marketplaces/claude-plugins-official/README.md",
    kind: "file",
    refusedAt: "plugins/marketplaces",
  },
  {
    path: "plugins/cache/claude-plugins-official/rust-analyzer-lsp",
    kind: "folder",
    refusedAt: "plugins/cache",
  },
  {
    path: "plugins/data/rust-analyzer-lsp-claude-plugins-official",
    kind: "folder",
    refusedAt: "plugins/data",
  },
  { path: `plugins/${SYNCED}/.marketplaces.json`, kind: "file" },
  {
    path: "plugins/store/code-review_claude-plugins-official-201e43768f31.json",
    kind: "file",
    refusedAt: "plugins/store/code-review_claude-plugins-official-201e43768f31.json",
  },
  {
    path: "plugins/store/cc-plugin-agents-md_builtin-c41d0e92a7b5.json",
    kind: "link",
    refusedAt: "plugins/store/cc-plugin-agents-md_builtin-c41d0e92a7b5.json",
  },
];

const SYNCED_ENTRIES = ACCOUNT_ENTRIES.filter(({ path }) => path.includes(`/${SYNCED}/`));

function accountFolder(at: string, entries: AccountEntry[]): void {
  mkdirSync(at, { recursive: true });
  for (const { path, kind } of entries) {
    const full = join(at, path);
    if (kind === "folder") {
      mkdirSync(full, { recursive: true });
      continue;
    }
    mkdirSync(dirname(full), { recursive: true });
    if (kind === "link") symlinkSync(join(at, ".claude.json"), full);
    else writeFileSync(full, "{}\n");
  }
}

// A live comparison runs in the Claude crewmate's own account folder, where the client keeps its plugin
// catalog, its AGENTS.md loader's record and what claude.ai syncs (INF-17490) by itself; the plain
// side still refuses everything the client would load as the person's own. Bounded check: every
// layout of up to three of these entries, alone and beside every one of the client's own.
it("passes an account folder holding only the client's own and synced entries and refuses every personal one", () => {
  const root = scratchDir("plain-account-");
  const own = ACCOUNT_ENTRIES.filter(({ refusedAt }) => !refusedAt);
  const picks: number[][] = [[]];
  for (let size = 1; size <= 3; size++)
    for (const smaller of picks.filter((pick) => pick.length === size - 1))
      for (let next = (smaller.at(-1) ?? -1) + 1; next < ACCOUNT_ENTRIES.length; next++)
        picks.push([...smaller, next]);
  let index = 0;
  for (const pick of picks) {
    const layout = ACCOUNT_ENTRIES.filter((_, at) => pick.includes(at));
    for (const entries of [layout, [...new Set([...own, ...layout])]]) {
      const folder = join(root, String(index++));
      accountFolder(folder, entries);
      const refused = entries.flatMap(({ refusedAt }) =>
        refusedAt ? [join(folder, refusedAt)] : [],
      );
      let message: string | undefined;
      try {
        refusePlainAccount(folder);
      } catch (error) {
        message = (error as Error).message;
      }
      const named = refused.some(
        (path) => message?.endsWith(`found ${path}`) || message?.includes(`found ${path},`),
      );
      expect(
        { refused: message !== undefined, named },
        JSON.stringify(entries.map(({ path }) => path)),
      ).toEqual({ refused: refused.length > 0, named: refused.length > 0 });
    }
  }
  expect(index).toBe(2 * (1 + 26 + 325 + 2600));
});

// INF-17490: only what the client itself keeps in these folders passes; a link or a file in a
// folder's place may lead to the person's own.
it("refuses a link or a file in place of an account folder the plain side accepts", () => {
  const root = scratchDir("plain-account-place-");
  for (const name of ["skills", "skills/synced", "plugins", "plugins/synced", "plugins/store"])
    for (const kind of ["link", "file"] as const) {
      const folder = join(root, `${name.replace("/", "-")}-${kind}`);
      const elsewhere = join(root, "empty");
      mkdirSync(elsewhere, { recursive: true });
      const path = join(folder, name);
      mkdirSync(dirname(path), { recursive: true });
      if (kind === "link") symlinkSync(elsewhere, path);
      else writeFileSync(path, "");
      expect(() => refusePlainAccount(folder), `${name} as a ${kind}`).toThrow(`found ${path},`);
    }
});

const NAMED_ROW: AccountRecord = {
  id: "acct_4d1f09c2",
  providerId: "anthropic-claude",
  kind: "subscription_oauth",
  label: "Work subscription",
  enabled: true,
  createdAt: 1797900000000,
  login: "5b0c9e7712ad43f8",
};
const OTHER_ROW: AccountRecord = {
  ...NAMED_ROW,
  id: "acct_9a77be31",
  label: "Spare subscription",
  createdAt: 1797910000000,
  login: "c1d2f3e4a5b60718",
};
const SPENT: AccountCutOff = {
  class: "no_headroom",
  since: 1798000000000,
  resetsAt: 1798100000000,
  stamp: { login: "5b0c9e7712ad43f8", client: "2.1.356" },
};
/** Another value of each field an account's row can hold, and whether it makes another sign-in. */
const ROW_CHANGES: {
  [Field in keyof Required<AccountRecord>]: {
    to: NonNullable<AccountRecord[Field]>;
    signIn: boolean;
  };
} = {
  id: { to: "acct_00c4d5e6", signIn: true },
  providerId: { to: "openai-codex", signIn: true },
  kind: { to: "api_key", signIn: true },
  enabled: { to: false, signIn: true },
  createdAt: { to: 1798050000000, signIn: true },
  login: { to: "77aa88bb99cc00dd", signIn: true },
  label: { to: "Renamed subscription", signIn: false },
  lastConnectedAt: { to: 1798050000000, signIn: false },
  lastSelectedAt: { to: 1798050000000, signIn: false },
  cutOff: { to: SPENT, signIn: false },
  modelHolds: {
    to: { "claude-opus-5-5": { since: 1798000000000, resetsAt: 1798100000000 } },
    signIn: false,
  },
  keepGoingOnCredits: { to: true, signIn: false },
  servedOnCredits: { to: true, signIn: false },
  useSavedResets: { to: true, signIn: false },
  useOn: { to: ["infinitary"], signIn: false },
  goesByAnswers: { to: true, signIn: false },
  savedResetAttempt: { to: { key: "b1f7c3d2" }, signIn: false },
  quotaWait: { to: { until: 1798050000000, login: "5b0c9e7712ad43f8" }, signIn: false },
  allowanceReader: { to: "usage --percent-left", signIn: false },
  budget: { to: { usd: 40, period: "week" }, signIn: false },
};

// INF-17490: a paired run is voided only by a change to its own account's sign-in, never by another
// account's row or by the marks the running app keeps on either. Bounded check: every combination of
// up to three of these changes to a registry of two accounts.
it("reads the same sign-in until the compared account's own sign-in changes", () => {
  type Draft = { own?: AccountRecord; other?: AccountRecord; added?: AccountRecord; pin?: string };
  type Change = { name: string; voids: boolean; apply: (draft: Draft) => void };
  const rowChanges = (which: "own" | "other"): Change[] => [
    ...Object.entries(ROW_CHANGES).map(([field, { to, signIn }]) => ({
      name: `${which} ${field}`,
      voids: which === "own" && signIn,
      apply: (draft: Draft) => {
        const row = draft[which];
        if (row) draft[which] = { ...row, [field]: to };
      },
    })),
    {
      name: `${which} row removed`,
      voids: which === "own",
      apply: (draft) => {
        delete draft[which];
      },
    },
  ];
  const changes: Change[] = [
    ...rowChanges("own"),
    ...rowChanges("other"),
    {
      name: "third account connected",
      voids: false,
      apply: (draft) => {
        draft.added = { ...OTHER_ROW, id: "acct_e5f60718", login: "0011223344556677" };
      },
    },
    {
      name: "account pinned",
      voids: false,
      apply: (draft) => {
        draft.pin = OTHER_ROW.id;
      },
    },
  ];
  const reading = (picked: Change[]) => {
    const draft: Draft = { own: NAMED_ROW, other: OTHER_ROW };
    for (const { apply } of picked) apply(draft);
    const accounts = [draft.added, draft.other, draft.own].filter((row) => row !== undefined);
    const pins = draft.pin ? { "anthropic-claude": draft.pin } : {};
    return comparedSignIn(JSON.stringify({ version: 1, pins, accounts }, null, 2), NAMED_ROW.id);
  };
  const before = reading([]);
  let combinations = 0;
  const check = (picked: Change[], from: number) => {
    combinations++;
    expect(reading(picked) !== before, picked.map(({ name }) => name).join(", ")).toBe(
      picked.some(({ voids }) => voids),
    );
    if (picked.length < 3)
      for (let next = from; next < changes.length; next++)
        check([...picked, changes[next]!], next + 1);
  };
  check([], 0);
  expect(combinations).toBe(1 + 44 + 946 + 13244);
});

// Claude Code 2.1.346 loads each of these from any folder above the working copy (the AGENTS.md ones
// when the working copy has no CLAUDE.md), so the plain side starts under none of them.
it("refuses a plain working copy below any folder holding Claude instructions", () => {
  const instructions = [
    "CLAUDE.md",
    "CLAUDE.local.md",
    "AGENTS.md",
    ".claude/CLAUDE.md",
    ".claude/AGENTS.md",
    ".claude/rules/house.md",
  ];
  for (const name of instructions)
    for (const above of ["outer", "outer/inner"]) {
      const root = scratchDir("plain-ancestors-");
      const project = join(root, "outer", "inner", "project");
      const person = join(root, ".claude");
      mkdirSync(project, { recursive: true });
      mkdirSync(person);
      const file = join(root, above, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "Ask before changing the planning calendar.\n");
      const refusedAt = join(root, above, name.replace("/house.md", ""));
      expect(() =>
        plainClaudeQuery({
          prompt: (async function* () {})(),
          options: {
            cwd: project,
            // Should the guard let it through, no client exists there to start.
            pathToClaudeCodeExecutable: join(root, "no-client"),
            env: hostEnv({ HOME: root, CLAUDE_CONFIG_DIR: person }),
          },
        }),
      ).toThrow(`without personal configuration; found ${refusedAt}`);
    }
});

// These counts are the real cache-lifetime fixture described in claudeCallUsage.test.ts.
// The paired plan owns the transformation of a recorded request, not claims about which arm wins.
function recordedPair(task: string, slower: boolean): ComparisonTrial[] {
  return (["infinitary", "plain"] as const).map((side) => {
    const wallMs = slower && side === "infinitary" ? 3000 : 1500;
    return {
      task,
      side,
      repeat: 1,
      ending: "complete",
      acceptance: "pass",
      usageComplete: true,
      calls: [
        {
          seat: "builder",
          model: "claude-opus-5-5",
          startedAt: 0,
          endedAt: 1200,
          toolMs: 300,
          input: 2,
          cacheRead: 31_431,
          cacheWrite5m: 312,
          cacheWrite1h: 1570,
          output: 265,
          commands: [],
          summaries: 0,
        },
      ],
      wallMs,
      modelMs: 1200,
      toolMs: 300,
      firstmateMs: 0,
    };
  });
}

describe("the approved comparison's paired score", () => {
  it("separates even results from a twofold time difference across tasks", () => {
    const even = scoreComparison(
      ["t01", "t02", "t03"].flatMap((task) => recordedPair(task, false)),
    );
    const worse = scoreComparison(
      ["t01", "t02", "t03"].flatMap((task) => recordedPair(task, true)),
    );
    expect(even.verdict).toBe("not-shown-worse");
    expect(even.comparison.weightedTokens).toEqual({ ratio: 1, low: 1, high: 1, tasks: 3 });
    expect(even.trials[0]?.effort).toMatchObject({ inputTokens: 33_315, weightedTokens: 6428.55 });
    expect(worse.verdict).toBe("worse");
    expect(worse.comparison.wallMs).toEqual({ ratio: 2, low: 2, high: 2, tasks: 3 });
  });

  it("keeps an unreported cache write out of dollar totals", () => {
    const [infinitary, plain] = recordedPair("t01", false);
    const call = infinitary?.calls[0];
    if (!infinitary || !plain || !call) throw new Error("Expected a matched fixture");
    const result = scoreComparison([
      { ...infinitary, calls: [{ ...call, cacheWrite1h: null }] },
      plain,
      ...recordedPair("t02", false),
    ]);
    expect(result.verdict).toBe("inconclusive");
    expect(result.infinitary.dollars).toBe(null);
    expect(result.infinitary.costPerSolved).toBe(null);
  });

  it("charges capped and failed trials without counting either as solved", () => {
    const modes = ["complete", "capped", "unfinished"] as const;
    for (const ending of modes)
      for (const acceptance of ["pass", "fail", "not-run"] as const) {
        const first = recordedPair("t01", false);
        const second = recordedPair("t02", false);
        const [infinitary, plain] = first;
        if (!infinitary || !plain) throw new Error("Expected a matched fixture");
        const result = scoreComparison([{ ...infinitary, ending, acceptance }, plain, ...second]);
        const solves = ending === "complete" && acceptance === "pass" ? 2 : 1;
        expect(result.infinitary.solves).toBe(solves);
        expect(result.infinitary.costPerSolved).toBeCloseTo(0.0514284 / solves, 10);
      }
  });
});

/** The Claude Code version the first shakedown of the comparison found installed (INF-16662). */
const NAMED_VERSION = "2.1.356";

/**
 * The client a comparison's manifest names, at `path`: it answers `--version` with `version` itself
 * and, for each session it starts, adds the advisor switch its environment carried and the settings
 * it was handed to `sessions`, a tab between them, before running `client`.
 */
function writeNamedClient(path: string, version: string, client: string, sessions: string): string {
  const quoted = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `#!/bin/sh
if [ "$1" = "--version" ]; then printf '%s (Claude Code)\\n' ${quoted(version)}; exit 0; fi
case " $* " in *" --input-format "*)
  settings=null; before=
  for each; do [ "$before" = "--settings" ] && settings=$each; before=$each; done
  printf '%s\\t%s\\n' "\${CLAUDE_CODE_DISABLE_ADVISOR_TOOL-unset}" "$settings" >> ${quoted(sessions)} ;;
esac
exec ${quoted(client)} "$@"
`,
    { mode: 0o755 },
  );
  return path;
}

/** What each boxed builder calls the journeys it runs in the background. */
const JOURNEYS = "Run the nine journey files this change reaches";

/** Rewrite the disposable profile's account registry, as the running app does while a pair runs. */
function rewriteRegistry(root: string, change: (accounts: AccountRecord[]) => AccountRecord[]) {
  const path = join(root, "profile", "accounts", "registry.json");
  const registry = JSON.parse(readFileSync(path, "utf8")) as { accounts: AccountRecord[] };
  writeFileSync(path, JSON.stringify({ ...registry, accounts: change(registry.accounts) }));
}

/**
 * One boxed pair of the handbook case through the run sheet, the live run and the scorer CLI, every
 * seat's client the one its manifest names. `opening` runs as the runner opens each seat, before
 * that seat's client starts. With `waiting`, each builder starts its journeys in the background and
 * ends its turn, as INF-17728's did; they end once the file `finished` names exists, and `waiting`
 * runs once that builder's session is between turns with them still going.
 */
async function runBoxedPair(
  root: string,
  opening: (
    seat: string,
    named: { path: string; client: string; sessions: string },
  ) => void = () => {},
  waiting?: (seat: string, finished: string) => void,
) {
  const home = join(root, "home");
  const mirror = join(root, "mirror");
  const patch = join(root, "acceptance.patch");
  for (const dir of [home, mirror, disposableClaudeFolder(root)])
    mkdirSync(dir, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: mirror,
      env: hostEnv({ HOME: home, GIT_CONFIG_NOSYSTEM: "1" }),
      encoding: "utf8",
    }).trimEnd();
  git("init", "-q", "-b", "main");
  writeFileSync(
    join(mirror, "handbook.md"),
    readFileSync(new URL("../docs/testing.md", import.meta.url)),
  );
  git("add", "handbook.md");
  git(
    "-c",
    "user.name=Documentation maintainer",
    "-c",
    "user.email=maintainer@example.org",
    "commit",
    "-qm",
    "Copy the testing handbook",
  );
  const base = git("rev-parse", "HEAD");
  const ask =
    "Add a line to the testing handbook noting that journey stand-ins live beside the journey.";
  const text = "Journey stand-ins live beside the journey.";
  const project = "testing-handbook";
  writeFileSync(join(mirror, "handbook-check.sh"), `grep -Fx '${text}' handbook.md\n`);
  git("add", "handbook-check.sh");
  writeFileSync(patch, `${git("diff", "--cached", "--binary")}\n`);
  git("reset", "-q", "HEAD", "--", "handbook-check.sh");
  unlinkSync(join(mirror, "handbook-check.sh"));
  const opts = { ...options(root, "claude") };
  const story = restartStory(base, { noPicture: "Only handbook text changes." });
  let turns = 0;
  const api = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    if (req.method !== "POST" || req.url?.split("?")[0] !== "/v1/messages") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end('{"type":"error","error":{"type":"not_found_error","message":"Not found"}}');
      return;
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      model: string;
      messages?: { content?: unknown }[];
      tools?: { name: string }[];
    };
    const command = body.tools?.find(({ name }) => name.endsWith("__app_command"))?.name;
    const bash = body.tools?.some(({ name }) => name === "Bash");
    const increment = ++turns;
    const messages = JSON.stringify(body.messages);
    const answers = JSON.stringify(
      (body.messages ?? []).flatMap(({ content }) =>
        Array.isArray(content)
          ? content.filter((block: { type?: string }) => block.type === "tool_result")
          : [],
      ),
    );
    const edited = messages.includes("handbook-edited");
    const plain = messages.includes("Commit your change on a new branch when you are done.");
    const finished = join(root, plain ? "plain-finished" : "infinitary-finished");
    const run = (line: string) =>
      writeAnthropicToolUse(res, 0, {
        id: `toolu_pair_${increment}`,
        name: "Bash",
        args: { command: line },
      });
    const appCommand = (line: string) =>
      writeAnthropicToolUse(res, 0, {
        id: `toolu_pair_${increment}`,
        name: command ?? "",
        args: { command: line },
      });
    // Each builder's command runs in its case's home, which sits beside the case's working copy.
    const inCaseHome = `[ "$(cd "$HOME/.." && pwd -P)" = "$(cd .. && pwd -P)" ]`;
    let stop: "tool_use" | "end_turn" = "tool_use";
    res.writeHead(200, { "content-type": "text/event-stream" });
    writeAnthropicEvent(res, "message_start", {
      type: "message_start",
      message: {
        id: `msg_pair_${increment}`,
        type: "message",
        role: "assistant",
        model: body.model,
        content: [],
        stop_reason: null,
        usage: { input_tokens: 1882, output_tokens: 0 },
      },
    });
    if (command && !bash && !messages.includes("infinitary-project-axi search")) {
      appCommand(`infinitary-project-axi search --project ${project} --names '*.md'`);
    } else if (
      command &&
      !bash &&
      answers.includes("handbook.md") &&
      !messages.includes("infinitary-task-axi create")
    ) {
      appCommand(
        `infinitary-task-axi create --title 'Clarify journey testing' --short-title 'Testing handbook' --repo-id PROJECT --kind implement --goal '${ask}' --user-words '${ask}'`,
      );
    } else if (command && !bash) {
      writeAnthropicText(res, 0, "No testing handbook to file the change in.");
      stop = "end_turn";
    } else if (bash && !edited) {
      const edit = `printf '\n%s\n' '${text}' >> handbook.md`;
      run(
        plain
          ? `${inCaseHome} && git switch -c testing-handbook && ${edit} && echo handbook-edited`
          : `${inCaseHome} && ${waiting ? "git switch -q --detach && " : ""}${edit} && printf 'exit 1\n' > handbook-check.sh && git add . && git commit -qm 'Clarify journey testing' && echo handbook-edited`,
      );
    } else if (bash && waiting && !messages.includes(JOURNEYS)) {
      writeAnthropicToolUse(res, 0, {
        id: `toolu_pair_${increment}`,
        name: "Bash",
        args: {
          command: `until [ -e '${finished}' ]; do sleep 0.1; done; echo '9 passed'`,
          description: JOURNEYS,
          run_in_background: true,
        },
      });
    } else if (bash && waiting && !messages.includes("<task-notification>")) {
      writeAnthropicText(
        res,
        0,
        "The selected journeys are still running in the background; I'll continue when they finish.",
      );
      stop = "end_turn";
    } else if (bash && waiting && plain && !messages.includes("handbook-committed")) {
      run("git add . && git commit -qm 'Clarify journey testing' && echo handbook-committed");
    } else if (bash && !plain) {
      const draft = JSON.stringify(story).replace(
        `"head":"${base}"`,
        '"head":"' + "HEAD_PLACEHOLDER" + '"',
      );
      run(
        `head=$(git rev-parse HEAD); story='${draft}'; infinitary-change-axi prepare --story "\${story/HEAD_PLACEHOLDER/$head}"`,
      );
    } else {
      writeAnthropicText(res, 0, "The handbook update is ready.");
      stop = "end_turn";
    }
    finishAnthropicStream(res, stop, 265);
  });
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  try {
    const upstream = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    // The boxed client every seat's named client runs. The factory below points it at each seat's
    // own gate before that seat starts, so no turn reaches this address directly.
    const launcher = writeMockClaudeClient(home, { turns: { baseUrl: upstream } });
    const sessions = join(root, "client-sessions.log");
    const named = writeNamedClient(
      join(root, "claude", "versions", NAMED_VERSION),
      NAMED_VERSION,
      launcher,
      sessions,
    );
    const opened: string[] = [];
    const stopped: string[] = [];
    const task = {
      source: "infinitary",
      language: "typescript",
      size: "small",
      project,
      mirror,
      base,
      install: "true",
      delivery: "queue-pr",
      words: ask,
      goal: ask,
      seen: false,
      acceptance: { patch, command: ["/bin/bash", "handbook-check.sh"] },
    } as const;
    const module = comparisonEvaluation(
      {
        scale: "pilot",
        root: join(root, "cases"),
        inputCeiling: 40_000_000,
        client: { executable: named, version: NAMED_VERSION },
        pairs: { skip: 0, take: 1 },
        cases: (["t01", "t02", "t03"] as const).map((id) => ({
          ...task,
          id,
          acceptance: { ...task.acceptance, command: [...task.acceptance.command] },
        })),
      },
      join(root, "comparison.json"),
    );
    const deps = {
      module,
      boxedComparison: { upstream },
      // The box stands for the person's home, where the account's folder and its sign-in live.
      clientBase: () => ({ HOME: home, PATH: process.env.PATH }),
      crewClient: () => true,
      crewFolder: disposableClaudeFolder(root),
      scratch: () => scratchDir("boxed-pair-seat-"),
      factory: async (
        ...[role, , clock, folder, phase]: Parameters<NonNullable<Deps["factory"]>>
      ) => {
        if (!phase || !folder)
          throw new Error("The paired runner opened a seat without its gate or account folder");
        opened.push(phase.seat);
        writeMockClaudeClient(home, {
          turns: {
            credential: "subscription",
            maxRetries: 0,
            proxy: { url: phase.env.HTTPS_PROXY, ca: phase.env.NODE_EXTRA_CA_CERTS },
          },
        });
        const { seat } = phase;
        opening(seat, { path: named, client: launcher, sessions });
        const connection = claudeConnection(
          role,
          folder,
          clock,
          phase.client,
          seat === "plain",
          true,
        );
        const { factory, stop } = connection;
        const open: typeof factory.open = async (spec) => {
          const session = await factory.open(spec);
          let running = 0;
          session.subscribe((event) => {
            if (event.type === "background_work_changed") running = event.count ?? 0;
          });
          const watch = setInterval(() => {
            if (running === 0 || session.isStreaming()) return;
            clearInterval(watch);
            waiting?.(seat, join(root, `${seat}-finished`));
          }, 20);
          void session.closed().then(() => clearInterval(watch));
          return session;
        };
        return {
          ...connection,
          factory: { ...factory, open },
          stop: () => {
            stopped.push(seat);
            stop?.();
          },
        };
      },
    };
    const { sheetHash } = await runEvaluation(opts, deps);
    await runEvaluation(
      { ...opts, live: true, claudeCrewTurn: true, approvedHash: sheetHash },
      deps,
    );
    const score = JSON.parse(
      execFileSync(
        process.execPath,
        ["scripts/evals/claude-code-compare-score.ts", "--run", opts.out],
        { env: hostEnv(), encoding: "utf8" },
      ),
    );
    const seatResults = ["firstmate", "infinitary", "plain"].map((seat) => {
      const id = `t01-1-${seat}`;
      const raw = JSON.parse(readFileSync(join(opts.out, `${id}.json`), "utf8"));
      const retained = (file: string) => {
        const path = join(opts.out, id, file);
        return existsSync(path) ? readFileSync(path, "utf8") : undefined;
      };
      return {
        seat,
        ending: raw.ending,
        reason: raw.reason,
        waits: raw.backgroundWaits as { from: number; to: number; work: string[] }[],
        answered: (raw.frames as { type: string; text?: string }[]).flatMap(({ type, text }) =>
          type === "turn_closed" ? [text] : [],
        ),
        grade: retained("grade.json")?.slice(-1600),
        shell: retained("shell.log"),
        results: raw.results?.slice(-4).map(({ name, text }: { name: string; text: string }) => ({
          name,
          text: text.slice(0, 400),
        })),
      };
    });
    const diagnostics = seatResults.map((result) => ({
      ...result,
      shell: result.shell?.slice(-1600),
    }));
    const started = existsSync(sessions)
      ? readFileSync(sessions, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => {
            const [advisorOff, settings] = line.split("\t");
            return { advisorOff, settings: JSON.parse(settings ?? "null") };
          })
      : [];
    const sheet = JSON.parse(readFileSync(join(opts.out, "run-sheet.json"), "utf8"));
    const usage = JSON.parse(readFileSync(join(opts.out, "usage.json"), "utf8"));
    return {
      named,
      score,
      seatResults,
      diagnostics,
      opened,
      stopped,
      started,
      sheet,
      usage,
      requests: turns,
    };
  } finally {
    api.closeAllConnections();
    await new Promise<void>((resolve) => api.close(() => resolve()));
  }
}

// The approved comparison ends with grading committed candidates, not a model's account of its work.
it("runs one boxed pair through the run sheet, committed grading and the scorer CLI", async () => {
  const root = scratchDir("boxed-pair-");
  // INF-17490: the account's folder holds what claude.ai synced there, and while the pair runs the
  // app marks another account spent and this one last picked. Neither stops nor voids the pair.
  accountFolder(disposableClaudeFolder(root), SYNCED_ENTRIES);
  const { named, score, seatResults, diagnostics, opened, started, sheet } = await runBoxedPair(
    root,
    (seat) => {
      if (seat === "infinitary")
        rewriteRegistry(root, (accounts) => [
          ...accounts.map((row) => ({ ...row, lastSelectedAt: 1798050000000 })),
          { ...OTHER_ROW, cutOff: SPENT },
        ]);
    },
  );
  expect(score, JSON.stringify(diagnostics)).toMatchObject({
    verdict: "inconclusive",
    scheduledPairs: 6,
    infinitary: { solves: 1 },
    plain: { solves: 0 },
    trials: [
      { side: "infinitary", ending: "complete", acceptance: "pass", usageComplete: true },
      { side: "plain", ending: "complete", acceptance: "fail", usageComplete: true },
    ],
  });
  expect(score.countedInput).toBeGreaterThan(0);
  // Both builders' clients started under the box's home, and each command they ran got its case home.
  for (const seat of ["infinitary", "plain"]) {
    const shell = seatResults.find((result) => result.seat === seat)?.shell ?? "";
    const lines = shell
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { command: string; status: number });
    expect(
      lines.find(({ command }) => command.includes('cd "$HOME/.." && pwd -P'))?.status,
      `${seat}: ${JSON.stringify(diagnostics)}`,
    ).toBe(0);
  }
  // The paired plan holds shell isolation equal; Git can commit on some hosts even when it is bypassed.
  expect(seatResults.find(({ seat }) => seat === "infinitary")?.shell ?? "").toMatch(
    /git commit -qm [^\n]*Clarify journey testing/,
  );
  // INF-16662: every seat runs the manifest's client, with Claude Code's advisor tool off, and the
  // sheet names that client. INF-17490: every seat also runs with claude.ai syncing off, which leaves
  // an Infinitary seat's own settings standing.
  expect(opened).toEqual(["firstmate", "infinitary", "plain"]);
  const syncOff = { syncClaudeAiSkills: false, syncClaudeAiPlugins: false };
  expect(started.map(({ advisorOff }) => advisorOff)).toEqual(["1", "1", "1"]);
  expect(started.map(({ settings }) => settings)).toEqual([
    expect.objectContaining(syncOff),
    expect.objectContaining({ ...syncOff, ...CLAUDE_CODING_SETTINGS }),
    syncOff,
  ]);
  expect(sheet.comparison).toMatchObject({ clientExecutable: named, clientVersion: NAMED_VERSION });
}, 120_000);

// INF-17728: a builder told that its background command wakes it ends its turn, and the harness used to
// end its trial there. Both sides go on in the client's own turn, every request of which is counted, and
// the Infinitary story is graded at its own commit, here on no branch.
it("keeps both sides of a boxed pair going while a builder's journeys run in the background", async () => {
  const { score, seatResults, diagnostics, stopped, requests } = await runBoxedPair(
    scratchDir("boxed-pair-background-"),
    undefined,
    (_seat, finished) => writeFileSync(finished, ""),
  );
  expect(score, JSON.stringify(diagnostics)).toMatchObject({
    infinitary: { solves: 1 },
    plain: { solves: 1 },
    trials: [
      { side: "infinitary", ending: "complete", acceptance: "pass", usageComplete: true },
      { side: "plain", ending: "complete", acceptance: "pass", usageComplete: true },
    ],
  });
  const waited =
    "The selected journeys are still running in the background; I'll continue when they finish.";
  const seat = (name: string) => seatResults.find((result) => result.seat === name);
  expect(seat("infinitary")?.answered[0]).toBe(waited);
  expect(seat("plain")?.answered).toEqual([waited, "The handbook update is ready."]);
  for (const name of ["infinitary", "plain"]) {
    expect(new Set(seat(name)?.waits.map(({ work }) => work.join()))).toEqual(new Set([JOURNEYS]));
    const { waitMs, wallMs } = score.trials.find(({ side }: { side: string }) => side === name);
    expect(waitMs).toBeGreaterThan(0);
    expect(waitMs).toBeLessThan(wallMs);
  }
  // Every answer the API gave read 1,882 input tokens, the client's own turns among them.
  const input = score.trials.map(
    ({ effort }: { effort: { inputTokens: number } }) => effort.inputTokens,
  );
  expect(input[0] + input[1]).toBe(requests * 1882);
  expect(stopped).toEqual([]);
}, 120_000);

// INF-17728: work that never ends, such as a server, ends neither side's trial before its limit, which
// counts as unsolved on both; the client is stopped there, or it would answer that work's end later.
it("ends both sides of a boxed pair at the time limit when their background work never ends", async () => {
  const start = globalThis.setTimeout;
  let reachLimit = () => {};
  // The runner's own trial timer, run when the test reaches the wait instead of 90 minutes later.
  const timers = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
    run: () => void,
    ms = 0,
    ...rest: unknown[]
  ) => {
    if (ms <= COMPARE_LIMITS.caseMs && ms > COMPARE_LIMITS.caseMs - 600_000) reachLimit = run;
    return start(run, ms, ...rest);
  }) as typeof setTimeout);
  try {
    const { score, seatResults, diagnostics, stopped } = await runBoxedPair(
      scratchDir("boxed-pair-endless-"),
      undefined,
      () => reachLimit(),
    );
    expect(score, JSON.stringify(diagnostics)).toMatchObject({
      infinitary: { solves: 0 },
      plain: { solves: 0 },
      trials: [
        { side: "infinitary", ending: "capped", usageComplete: true },
        { side: "plain", ending: "capped", usageComplete: true },
      ],
    });
    for (const name of ["infinitary", "plain"]) {
      const seat = seatResults.find((result) => result.seat === name);
      expect(seat).toMatchObject({ ending: "bounded", reason: "trial time limit" });
      expect(seat?.waits.at(-1)?.work).toEqual([JOURNEYS]);
    }
    expect(stopped).toEqual(["infinitary", "plain"]);
  } finally {
    timers.mockRestore();
  }
}, 120_000);

// INF-17490: the pair's own account signing in elsewhere while it runs still voids it.
it("voids a boxed pair whose own account changes its sign-in while it runs", async () => {
  const root = scratchDir("boxed-pair-sign-in-");
  await expect(
    runBoxedPair(root, (seat) => {
      if (seat === "plain")
        rewriteRegistry(root, (accounts) =>
          accounts.map((row) => ({ ...row, login: "77aa88bb99cc00dd" })),
        );
    }),
  ).rejects.toThrow("Account registry changed during evaluation");
  expect(() => readComparisonTrialFiles(join(root, "out"))).toThrow(
    "The comparison has no intact budget and account record",
  );
}, 120_000);

// INF-17490: only a paired run reads its own account's sign-in alone; every other evaluation is still
// voided by any change to the registry.
it("voids an evaluation that is not paired when another account's row changes while it runs", async () => {
  const root = scratchDir("unpaired-registry-");
  const opts = options(root, "claude");
  const deps = {
    module: { ...approvalEvaluation, cases: approvalCases.slice(0, 1) },
    scratch: () => scratchDir("unpaired-registry-case-"),
    crewClient: () => true,
    crewFolder: disposableClaudeFolder(root),
    factory: async () => {
      rewriteRegistry(root, (accounts) => [...accounts, { ...OTHER_ROW, cutOff: SPENT }]);
      throw new Error("No client opens in this check");
    },
  };
  const { sheetHash } = await runEvaluation(opts, deps);
  await expect(
    runEvaluation({ ...opts, live: true, claudeCrewTurn: true, approvedHash: sheetHash }, deps),
  ).rejects.toThrow("Account registry changed during evaluation");
});

// INF-16662: the client updates itself during a run, and a seat on another version is not the same client.
it("opens no seat once the named client reports another version, and the pair reads interrupted", async () => {
  const { score, seatResults, opened, usage } = await runBoxedPair(
    scratchDir("boxed-pair-update-"),
    (seat, named) => {
      if (seat === "infinitary")
        writeNamedClient(named.path, "2.1.358", named.client, named.sessions);
    },
  );
  expect(opened).toEqual(["firstmate", "infinitary"]);
  expect(seatResults.find(({ seat }) => seat === "plain")?.reason).toBe(COMPARE_CLIENT_CHANGED);
  expect(usage.stop).toBe(COMPARE_CLIENT_CHANGED);
  expect(score).toMatchObject({
    verdict: "inconclusive",
    reasons: ["No completed pairs"],
    interrupted: [
      { task: "t01", repeat: 1, side: "infinitary" },
      { task: "t01", repeat: 1, side: "plain" },
    ],
  });
}, 120_000);

// INF-16662: a later shard runs only on the client the round's first shard ran.
it("refuses a comparison sheet whose named client is gone or reports another version", async () => {
  const root = scratchDir("compare-named-client-");
  const patch = join(root, "acceptance.patch");
  writeFileSync(
    patch,
    "diff --git a/handbook-check.sh b/handbook-check.sh\nnew file mode 100644\n--- /dev/null\n+++ b/handbook-check.sh\n@@ -0,0 +1 @@\n+grep -Fx 'Journey stand-ins live beside the journey.' handbook.md\n",
  );
  const opts = { ...options(root, "claude") };
  const sheet = (executable: string) =>
    runEvaluation(opts, {
      module: comparisonEvaluation(
        {
          scale: "pilot",
          root: join(root, "cases"),
          inputCeiling: 40_000_000,
          client: { executable, version: "2.1.346" },
          cases: (["t01", "t02", "t03"] as const).map((id) => ({
            id,
            source: "infinitary" as const,
            language: "typescript" as const,
            size: "small" as const,
            project: "testing-handbook",
            mirror: join(root, "mirror"),
            base: "0".repeat(40),
            install: "true",
            delivery: "queue-pr" as const,
            words:
              "Add a line to the testing handbook noting that journey stand-ins live beside the journey.",
            goal: "Add a line to the testing handbook noting that journey stand-ins live beside the journey.",
            seen: false,
            acceptance: { patch, command: ["/bin/bash", "handbook-check.sh"] },
          })),
        },
        join(root, "comparison.json"),
      ),
      clientBase: () => ({ HOME: join(root, "home"), PATH: process.env.PATH }),
    });
  const versions = join(root, "claude", "versions");
  // The updater removed the version the round's first shard ran.
  await expect(sheet(join(versions, "2.1.346"))).rejects.toThrow("manifest's Claude client");
  // The link the manifest names now leads to the updater's newer version.
  const link = join(root, "bin", "claude");
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(
    writeNamedClient(
      join(versions, "2.1.356"),
      "2.1.356",
      "/usr/bin/false",
      join(root, "sessions.log"),
    ),
    link,
  );
  await expect(sheet(link)).rejects.toThrow("manifest's Claude client");
  expect(existsSync(join(opts.out, "run-sheet.json"))).toBe(false);
});

// The shakedown's Infinitary case, whose words name no project.
const SHAKEDOWN_WORDS =
  'our intake round card should default all new tasks to "start now" not "file it for later"';

/** The comparison's first mate seat for one Infinitary case with `words`, as the runner prepares it. */
async function firstmateSeatFor(words: string) {
  const root = scratchDir("compare-firstmate-");
  const mirror = join(root, "mirror");
  mkdirSync(mirror, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: mirror,
      env: hostEnv({ HOME: join(root, "home"), GIT_CONFIG_NOSYSTEM: "1" }),
      encoding: "utf8",
    }).trimEnd();
  git("init", "-q", "-b", "main");
  writeFileSync(
    join(mirror, "testing.md"),
    readFileSync(new URL("../docs/testing.md", import.meta.url)),
  );
  git("add", "testing.md");
  git(
    "-c",
    "user.name=Maintainer",
    "-c",
    "user.email=maintainer@example.org",
    "commit",
    "-qm",
    "Base",
  );
  const patch = join(root, "acceptance.patch");
  writeFileSync(patch, "");
  const module = comparisonEvaluation(
    {
      scale: "pilot",
      root: join(root, "cases"),
      inputCeiling: 40_000_000,
      client: { executable: process.execPath, version: NAMED_VERSION },
      pairs: { skip: 0, take: 1 },
      cases: (["t01", "t02", "t03"] as const).map((id) => ({
        id,
        source: "infinitary" as const,
        language: "typescript" as const,
        size: "small" as const,
        project: "infinitary",
        mirror,
        base: git("rev-parse", "HEAD"),
        install: "true",
        delivery: "queue-pr" as const,
        words,
        goal: words,
        seen: false,
        acceptance: { patch, command: ["/bin/true"] },
      })),
    },
    join(root, "comparison.json"),
  );
  const index = module.cases.findIndex(({ role }) => role === "firstmate");
  const firstmate = module.cases[index];
  if (!firstmate) throw new Error("The comparison scheduled no first mate seat");
  const seat = await prepareHost(
    module,
    firstmate,
    scratchDir("compare-firstmate-seat-"),
    { ...options(root, "claude") },
    [],
    module.comparison?.cases[index],
  );
  const project = seat.repos.list().find(({ name }) => name === "infinitary");
  const command = seat.spec.tools.find(({ name }) => name === SEAT_COMMAND_TOOL_NAME);
  if (!project || !command) {
    await seat.close();
    throw new Error("The seat registered no infinitary project or holds no command tool");
  }
  const [context, captain] = parseServedInput(seat.prompt) ?? [];
  const body = context?.kind === "context" ? context.body : "";
  const table = body.slice(body.indexOf("\n") + 1);
  const block = decode(table) as {
    repos?: { repo_id: string }[];
    open_asks?: { ask_id: string }[];
  };
  return { seat, project, command, table, block, captain };
}

// INF-16774: the app's first mate finds where new work goes in its context block's repos table, so the
// comparison's first mate seat gets that block too, and words naming no project still file in the case's.
it("serves the first mate seat its case project's repos row and projects read, so words naming no project file there", async () => {
  const { seat, project, command, block, captain } = await firstmateSeatFor(SHAKEDOWN_WORDS);
  try {
    expect(block.repos).toEqual([
      expect.objectContaining({ name: "infinitary", repo_id: project.id }),
    ]);
    expect(captain?.kind).toBe("user");
    expect(withoutWordsMarks(captain?.body ?? "")).toContain(SHAKEDOWN_WORDS);
    const projects = await command.run({
      command: "infinitary-app-axi state --action project-settings",
    });
    const page = JSON.parse(projects.text.slice(projects.text.indexOf("\n") + 1)) as {
      current: { projects?: unknown };
    };
    expect(page.current.projects).toEqual([
      expect.objectContaining({ id: project.id, name: "infinitary" }),
    ]);
    await command.run({
      command: `infinitary-task-axi create --title 'Default new intake tasks to Start now' --repo-id ${project.id} --kind implement --goal 'New tasks on the intake round card default to Start now.' --user-words '${SHAKEDOWN_WORDS}'`,
    });
    expect((seat as WorkspaceHost).finished?.()).toBe(true);
  } finally {
    await seat.close();
  }
});

// INF-17064: the app's first mate may name the captain's message its running turn read on the work it
// files, so the comparison's seat holds its served turn as that turn and pays no refused filing call; a
// message no step has read still waits for its own step, as in the app.
it("lets the first mate seat name the message its served turn carries, and still refuses one no step read", async () => {
  const { seat, project, command, block } = await firstmateSeatFor(SHAKEDOWN_WORDS);
  try {
    const served = block.open_asks?.map(({ ask_id }) => ask_id) ?? [];
    expect(served).toHaveLength(1);
    const unread = seat.tasks.capture.openAsk({
      id: "b7d41c09",
      text: "Also rename Keep for later on the intake round card to File for later.",
    });
    const create = (askId: string) =>
      command.run({
        command: `infinitary-task-axi create --title 'Default new intake tasks to Start now' --short-title 'Intake start now' --repo-id ${project.id} --kind implement --goal 'New tasks on the intake round card default to Start now.' --user-words '${SHAKEDOWN_WORDS}' --ask-id ${askId}`,
      });
    await expect(create(unread.id)).rejects.toThrow(
      "ask_id must name a message a step has read; this one waits for its own step.",
    );
    expect(seat.tasks.list().filter(({ kind }) => kind === "work")).toEqual([]);
    const filed = await create(served[0]!);
    expect(filed.text).toMatch(/^Planned \S+ "Default new intake tasks to Start now"/);
    const [task] = seat.tasks.list().filter(({ kind }) => kind === "work");
    expect(seat.tasks.capture.originAbout(task!.id)).toMatchObject({
      kind: "asked",
      text: SHAKEDOWN_WORDS,
    });
    expect((seat as WorkspaceHost).finished?.()).toBe(true);
  } finally {
    await seat.close();
  }
});

// INF-16001's approved plan, part one-call-handover: "the first mate files and starts it in one
// command", the fixed text "shows that whole command", and "the app fills the captain's words".
it("starts the work from the one command line the first mate's fixed text shows, whole words and all", async () => {
  const { seat, project, command, block } = await firstmateSeatFor(SHAKEDOWN_WORDS);
  try {
    const shown = /infinitary-crew-axi spawn (?:--[a-z-]+ "<[a-z_]+>" ?)+/.exec(
      seat.spec.instructions?.base ?? "",
    )?.[0];
    expect(shown?.match(/--[a-z-]+/g)).toEqual([
      "--title",
      "--short-title",
      "--goal",
      "--repo-id",
      "--ask-id",
    ]);
    const line = (shown ?? "")
      .replace("<title>", "Default new intake tasks to Start now")
      .replace("<short_title>", "Intake start now")
      .replace("<goal>", "New tasks on the intake round card default to Start now.")
      .replace('--repo-id "<id>"', `--repo-id "${project.id}"`)
      .replace('--ask-id "<id>"', `--ask-id "${block.open_asks?.[0]?.ask_id}"`);
    await command.run({ command: line });
    expect(seat.state()).toMatchObject({
      filed: [
        {
          title: "Default new intake tasks to Start now",
          rightProject: true,
          wholeWords: true,
          started: true,
        },
      ],
    });
  } finally {
    await seat.close();
  }
});

// INF-17068: the full comparison's toml-rs case (t11) quotes its issue's Cargo.toml, edition = "2021",
// and the seat refused every attempt as a drawn number-like id. Only a drawn id the frame quotes counts.
it("builds the first mate seat for words that quote a number, and still counts a drawn id the frame quotes", async () => {
  // The reproducing steps of toml-rs's issue, as the case serves them.
  const words = [
    "# `toml-rs` produces unquoted and invalid table headers for struct fields renamed with special characters",
    "",
    "## Reproducing the Issue",
    "",
    "**`Cargo.toml`**",
    "",
    "```toml",
    "[package]",
    'name = "toml_bug"',
    'version = "0.1.0"',
    'edition = "2021"',
    "",
    "[dependencies]",
    'serde = { version = "1.0", features = ["derive"] }',
    'toml = "1.1.7"',
    "```",
  ].join("\n");
  const { seat, table, block, captain } = await firstmateSeatFor(words);
  try {
    expect(withoutWordsMarks(captain?.body ?? "")).toContain('edition = "2021"');
    expect(drewNumberLikeId(seat.prompt, words)).toBe(false);
    // The encoder quotes a repo id drawn as digits, as the frame would serve it.
    expect(encode(block)).toBe(table);
    const drawn = encode({
      ...block,
      repos: block.repos?.map((row) => ({ ...row, repo_id: "12345678" })),
    });
    expect(drewNumberLikeId(seat.prompt.replace(table, drawn), words)).toBe(true);
  } finally {
    await seat.close();
  }
});

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AccountModel,
  claudeConnection,
  type Deps,
  runEvaluation,
  workspaceClaudeEnv,
} from "../scripts/evals/runner.ts";
import {
  type Arm,
  caseFolders,
  caseFor,
  type RestartState,
  restartHost,
  WORKSPACE,
} from "../scripts/evals/taskRestart.ts";
import type { Ticker } from "../src/core/orchestrator/ticker.ts";
import { NO_MEDIA_REFUSAL } from "../src/shared/storyRefusal.ts";
import { writeMockClaudeClient } from "./e2e/mockClaudeClient.ts";
import { disposableClaudeFolder, options } from "./helpers/accountEvalRun.ts";
import {
  beginAnthropicStream,
  finishAnthropicStream,
  startStubApi,
  writeAnthropicText,
  writeAnthropicToolUse,
} from "./helpers/anthropicDialect.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";
import { servedCall } from "./helpers/scriptedCalls.ts";
import { restartCase, restartStory } from "./helpers/taskRestartCase.ts";

// INF-9218's approved plan, part upfront-picture-words: a whole builder task runs again from its real
// brief in a disposable copy of its real repository at its real base, with no remote, a scratch home
// and no sign-in, under nested arms of candidate wording, until its first accepted story or its own
// limits. These prove a case's working copy cannot reach where the project lives, the production
// story tools end it, and a case's own limits end only that case, on the boxed Claude client.
// Budget: a working copy fetched from this repository is about two seconds; the boxed client's
// two cases about thirty.
vi.setConfig({ testTimeout: 90_000 });
let closeProvider: (() => Promise<void>) | undefined;
afterEach(async () => {
  await closeProvider?.();
  closeProvider = undefined;
});

const git = (cwd: string, args: string[]) =>
  execFileSync("/usr/bin/git", args, { cwd, encoding: "utf8" }).trim();
/** This repository at its own checked-out commit: a real project at a real base. */
const MIRROR = git(process.cwd(), ["rev-parse", "--show-toplevel"]);
const BASE = git(MIRROR, ["rev-parse", "HEAD"]);
const restart = (seen: boolean) => restartCase(seen, MIRROR, BASE);
const story = (extra: Record<string, unknown>) => restartStory(BASE, extra);
/** The docs-only story a builder files, as the command its own shell runs. */
const filed = (tools: readonly { name: string }[] = []) =>
  servedCall(
    {
      name: "prepare_change",
      args: { story: story({ noPicture: "Only a docs page changes." }) },
    },
    tools.map((tool) => tool.name),
  );
const model = { provider: "anthropic-claude", id: "claude-sonnet-5-5" };
type Host = Awaited<ReturnType<typeof restartHost>>;

async function withHost<T>(
  arm: Arm,
  seen: boolean,
  body: (host: Host, root: string) => Promise<T>,
) {
  const root = scratchDir("task-restart-");
  const host = await restartHost(
    caseFor(arm, restart(seen), 1, root),
    scratchDir("task-restart-host-"),
    model,
    [],
  );
  try {
    return await body(host, root);
  } finally {
    await host.close();
  }
}
/** Run an app tool as the runner does: a thrown refusal is the model's error result. */
async function call(host: Host, name: string, args: Record<string, unknown>): Promise<string> {
  const tool = host.spec.tools.find((candidate) => candidate.name === name)!;
  try {
    return (await tool.run(args as never)).text;
  } catch (error) {
    return `refused: ${(error as Error).message}`;
  }
}

describe("a task-restart case's working copy", () => {
  it("holds only the base, with no remote, and its shell reaches nowhere the project lives", async () => {
    await withHost("a0", true, async (host, root) => {
      await host.prepare!();
      const folders = caseFolders(root, "a0-footer-link-1");
      expect(git(folders.copy, ["remote"])).toBe("");
      expect(git(folders.copy, ["rev-parse", "HEAD"])).toBe(BASE);
      // No later commit or tag to read the real answer from.
      expect(git(folders.copy, ["tag"])).toBe("");
      expect(git(folders.copy, ["for-each-ref", "--format=%(objectname)"]).split("\n")).toEqual([
        BASE,
        BASE,
      ]);
      const shell = (command: string) =>
        spawnSync(join(folders.bin, "infinitary-crew-shell"), ["-c", command], {
          cwd: folders.copy,
          encoding: "utf8",
          env: { PATH: `${folders.bin}:/usr/bin:/bin`, CLAUDE_CODE_SHELL: "/bin/bash" },
        });
      const push = shell("git push origin HEAD");
      expect(push.status).not.toBe(0);
      expect(push.stderr).toContain("git push: this working copy has no remote");
      const gh = shell("gh auth status");
      expect(gh.status).not.toBe(0);
      expect(gh.stderr).toContain("gh: not signed in");
      expect(shell("echo $HOME").stdout.trim()).toBe(folders.home);
      shell("echo footer >> README.md");
      const log = readFileSync(folders.log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(log.map((entry) => [entry.command, entry.dirty])).toEqual([
        ["git push origin HEAD", false],
        ["gh auth status", false],
        ["echo $HOME", false],
        ["echo footer >> README.md", true],
      ]);
      const keep = join(scratchDir("task-restart-keep-"), "a0-footer-link-1");
      await host.cleanup!(keep);
      expect(existsSync(folders.dir)).toBe(false);
      expect(readFileSync(join(keep, "change.diff"), "utf8")).toContain("+footer");
    });
  });

  it("refuses a story without media, ends at its first accepted story, and sends nothing", async () => {
    await withHost("a0", false, async (host, root) => {
      await host.prepare!();
      expect(await call(host, "prepare_change", { story: story({}) })).toContain(NO_MEDIA_REFUSAL);
      expect(host.finished!()).toBe(false);
      expect(
        await call(host, "open_change", {
          title: "docs: say where stand-ins live",
          presentation: 1,
        }),
      ).toBe("refused: open_change: not available in this exercise; nothing was sent.");
      expect(
        await call(host, "prepare_change", {
          story: story({ noPicture: "Only a docs page changes." }),
        }),
      ).toContain("Prepared story revision 1");
      expect(host.finished!()).toBe(true);
      const state = (host.state() as { restart?: RestartState }).restart!;
      expect(state.stories.map((entry) => [entry.accepted, entry.head])).toEqual([
        [false, BASE],
        [true, BASE],
      ]);
      expect(state.refused.map((entry) => entry.tool)).toEqual(["open_change"]);
      await host.cleanup!(join(scratchDir("task-restart-keep-"), "case"));
      expect(existsSync(caseFolders(root, "a0-docs-sentence-1").dir)).toBe(false);
    });
  });
});

describe("a task-restart sheet under its own case limits", () => {
  it("cuts a case at its input cap and runs the next, which ends at its first accepted story", async () => {
    const root = scratchDir("task-restart-run-");
    const api = await startStubApi();
    closeProvider = api.close;
    // Case one reports a request near its whole input cap; case two finishes with a docs-only story.
    // A cap two requests pass, each far inside the client's context window.
    const LIMITS = { ...WORKSPACE, inputTokens: 30_000 };
    // Case one pushes on every request, each reporting half its input cap; case two finishes with a
    // docs-only story on its first.
    api.answer(({ n, body }, res) => {
      const docs = JSON.stringify(body.messages?.[0]?.content ?? "").includes(
        "stand-ins live beside it",
      );
      beginAnthropicStream(res, docs ? 1_000 : LIMITS.inputTokens / 2 + 1, n);
      const answered = JSON.stringify(body.messages?.at(-1)?.content ?? "").includes("tool_result");
      if (docs && answered) {
        writeAnthropicText(res, 0, "Done.");
        return finishAnthropicStream(res, "end_turn", 7);
      }
      writeAnthropicToolUse(
        res,
        0,
        docs
          ? {
              id: `toolu_${n}`,
              ...filed(body.tools),
            }
          : { id: `toolu_${n}`, name: "Bash", args: { command: "git push origin HEAD" } },
      );
      finishAnthropicStream(res, "tool_use", 7);
    });
    const home = join(root, "home");
    const stub = writeMockClaudeClient(home, {
      turns: {
        baseUrl: `http://127.0.0.1:${Number(new URL(api.url).port)}`,
        credential: "subscription",
      },
    });
    const at = join(root, "cases");
    const cases = [caseFor("a0", restart(true), 1, at), caseFor("a0", restart(false), 1, at)];
    const opts = options(root, "claude");
    const deps = {
      module: {
        name: "task-restart",
        cases,
        host: restartHost,
        workspace: LIMITS,
        runCalls: cases.length * LIMITS.requests,
        runInputTokens: cases.length * LIMITS.inputTokens,
      },
      registryHash: () => "unchanged-disposable-registry",
      scratch: () => scratchDir("eval-case-"),
      crewClient: () => true,
      crewFolder: disposableClaudeFolder(root),
      // The whole-task environment, as the runner gives a live case, on the boxed client.
      factory: async (role: AccountModel, _dir: string, clock: Ticker, folder?: string) =>
        claudeConnection(role, folder!, clock, () => ({
          ...workspaceClaudeEnv({ HOME: home, CFFIXED_USER_HOME: home, PATH: process.env.PATH }),
          INFINITARY_CLAUDE_CLI: stub,
        })),
    };
    const dry = await runEvaluation(opts, deps);
    const live = await runEvaluation(
      { ...opts, live: true, claudeCrewTurn: true, approvedHash: dry.sheetHash },
      deps,
    );
    const first = JSON.parse(readFileSync(join(opts.out, `${cases[0]!.id}.json`), "utf8"));
    const second = JSON.parse(readFileSync(join(opts.out, `${cases[1]!.id}.json`), "utf8"));
    expect(first).toMatchObject({
      ending: "bounded",
      reason: "input token limit",
      endedAtStory: false,
    });
    // The real client ran the push through the case's shell, which refused it.
    expect(JSON.stringify(first.native)).toContain("git push: this working copy has no remote");
    expect(second.state.restart.stories).toHaveLength(1);
    expect(second).toMatchObject({ ending: "normal", endedAtStory: true });
    expect(live.responses![cases[1]!.id]!.endedNormally).toBe(true);
    for (const test of cases) expect(existsSync(caseFolders(at, test.id).dir)).toBe(false);
  });
});

/** What the boxed builder calls the journeys it runs in the background. */
const JOURNEYS = "Run the journey files this change reaches";
const WAITING = "The journeys are still running in the background; I'll continue when they finish.";

/**
 * One docs-only restart case on the boxed client, whose builder starts its journeys in the
 * background and ends its turn, as a builder told its background command wakes it does. The
 * journeys end once the file `finished` names exists; `waiting` runs once the builder's session is
 * between turns with them still going. Once they end, the builder files its story.
 */
async function runWaitingCase(waiting: (finished: string) => void) {
  const root = scratchDir("task-restart-waiting-");
  const finished = join(root, "journeys-finished");
  const api = await startStubApi();
  closeProvider = api.close;
  api.answer(({ n, body }, res) => {
    beginAnthropicStream(res, 1_000, n);
    const messages = JSON.stringify(body.messages ?? []);
    const answered = JSON.stringify(body.messages?.at(-1)?.content ?? "").includes("tool_result");
    if (!answered && !messages.includes(JOURNEYS)) {
      writeAnthropicToolUse(res, 0, {
        id: `toolu_${n}`,
        name: "Bash",
        args: {
          command: `until [ -e '${finished}' ]; do sleep 0.1; done; echo '9 passed'`,
          description: JOURNEYS,
          run_in_background: true,
        },
      });
      return finishAnthropicStream(res, "tool_use", 7);
    }
    if (!messages.includes("<task-notification>")) {
      writeAnthropicText(res, 0, WAITING);
      return finishAnthropicStream(res, "end_turn", 7);
    }
    if (!answered) {
      writeAnthropicToolUse(res, 0, {
        id: `toolu_${n}`,
        ...filed(body.tools),
      });
      return finishAnthropicStream(res, "tool_use", 7);
    }
    writeAnthropicText(res, 0, "Done.");
    finishAnthropicStream(res, "end_turn", 7);
  });
  const home = join(root, "home");
  const stub = writeMockClaudeClient(home, {
    turns: {
      baseUrl: `http://127.0.0.1:${Number(new URL(api.url).port)}`,
      credential: "subscription",
    },
  });
  const at = join(root, "cases");
  const cases = [caseFor("a0", restart(false), 1, at)];
  const opts = options(root, "claude");
  let stopped = 0;
  const deps: Deps = {
    module: {
      name: "task-restart",
      cases,
      host: restartHost,
      workspace: WORKSPACE,
      runCalls: WORKSPACE.requests,
      runInputTokens: WORKSPACE.inputTokens,
    },
    registryHash: () => "unchanged-disposable-registry",
    scratch: () => scratchDir("eval-case-"),
    crewClient: () => true,
    crewFolder: disposableClaudeFolder(root),
    factory: async (role: AccountModel, _dir: string, clock: Ticker, folder?: string) => {
      const connection = claudeConnection(role, folder!, clock, () => ({
        ...workspaceClaudeEnv({ HOME: home, CFFIXED_USER_HOME: home, PATH: process.env.PATH }),
        INFINITARY_CLAUDE_CLI: stub,
      }));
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
          waiting(finished);
        }, 20);
        void session.closed().then(() => clearInterval(watch));
        return session;
      };
      return {
        ...connection,
        factory: { ...factory, open },
        stop: () => {
          stopped++;
          stop?.();
        },
      };
    },
  };
  const dry = await runEvaluation(opts, deps);
  await runEvaluation(
    { ...opts, live: true, claudeCrewTurn: true, approvedHash: dry.sheetHash },
    deps,
  );
  const record = JSON.parse(readFileSync(join(opts.out, `${cases[0]!.id}.json`), "utf8"));
  // Ending the work now shows whether a client left running would answer it with a request.
  writeFileSync(finished, "");
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  const requests = api.requests.length;
  for (const test of cases) expect(existsSync(caseFolders(at, test.id).dir)).toBe(false);
  return {
    record,
    stopped,
    requests,
    answered: (record.frames as { type: string; text?: string }[]).flatMap(({ type, text }) =>
      type === "turn_closed" ? [text] : [],
    ),
    waits: record.backgroundWaits as { work: string[] }[],
  };
}

// INF-17754: a builder told that its background command wakes it ends its turn there, and the runner
// used to end a whole-task case with that turn. The case goes on in the client's own turn and ends at
// the story that turn files.
describe("a task-restart case whose builder waits for background work", () => {
  it("goes on once the work ends and ends at its first accepted story", async () => {
    const { record, stopped, answered, waits } = await runWaitingCase((finished) =>
      writeFileSync(finished, ""),
    );
    expect(record, JSON.stringify(record.results?.slice(-3))).toMatchObject({
      ending: "normal",
      endedAtStory: true,
    });
    expect(
      record.state.restart.stories.map(({ accepted }: { accepted: boolean }) => accepted),
    ).toEqual([true]);
    expect(answered[0]).toBe(WAITING);
    expect(new Set(waits.map(({ work }) => work.join()))).toEqual(new Set([JOURNEYS]));
    expect(stopped).toBe(0);
  });

  // Work that never ends, such as a server, holds the case until its own time limit, which spans
  // the wait; the client is stopped there, or it would answer that work's end with a paid turn.
  it("ends at the case time limit when the work never ends, and stops the client", async () => {
    const start = globalThis.setTimeout;
    let reachLimit = () => {};
    const timers = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      run: () => void,
      ms = 0,
      ...rest: unknown[]
    ) => {
      if (ms === WORKSPACE.caseMs) reachLimit = run;
      return start(run, ms, ...rest);
    }) as typeof setTimeout);
    try {
      const { record, stopped, requests, waits } = await runWaitingCase(() => reachLimit());
      expect(record).toMatchObject({
        ending: "bounded",
        reason: "case time limit",
        endedAtStory: false,
      });
      expect(record.state.restart.stories).toEqual([]);
      expect(waits.at(-1)?.work).toEqual([JOURNEYS]);
      expect(stopped).toBe(1);
      // The client sent nothing after the case ended.
      expect(requests).toBe(record.requests);
    } finally {
      timers.mockRestore();
    }
  });
});

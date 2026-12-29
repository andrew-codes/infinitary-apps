import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { writeMockClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import {
  answerText,
  beginAnthropicStream,
  finishAnthropicStream,
  type StubApi,
  type StubRequest,
  startStubApi,
  writeAnthropicToolUse,
} from "../../../tests/helpers/anthropicDialect";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SessionRecordStore } from "../storage/sessionRecordStore";
import { claudeClientVersion, resolveClaudeExecutable } from "./claudeCli";
import { CLAUDE_MODEL_PROVIDER, type ClaudeQueryFactory } from "./claudeQueryCore";
import { CLAUDE_COMMAND_TIME_CEILING_MS, claudeFreesTurn } from "./claudeSessionOptions";
import { resetStoreLeasesForTest } from "./claudeStoreLease";
import { createClaudeSessionFactory } from "./session";

/**
 * Outside request #1246's approved plan: "no shell command holds a Claude
 * crewmate's turn for more than two minutes, so any message gets in", and a
 * run that asked for 3 days "keeps the rest of them". The move is the
 * client's, so this runs on the client the product would run - the override,
 * else the installed one - boxed by the e2e stub, with the app's two minutes
 * shortened to the client's own minimum of two seconds. A client the app does
 * not hand the time to (`claudeFreesTurn`), the SDK's own 2.1.234 among them,
 * has nothing to show here: the options tests hold that it is not handed it.
 */

// What the time is made of: docs/test-cohorts/claude-turn-freed.md.
vi.setConfig({ testTimeout: 20_000 });

const MODEL = "claude-haiku-4-5";
const client = resolveClaudeExecutable();
const version = client ? await claudeClientVersion(client) : undefined;

let api: StubApi;

beforeAll(async () => {
  api = await startStubApi();
});

afterAll(async () => {
  await api.close();
});

function latestTurn(request: StubRequest): string {
  const messages = (request.body.messages ?? []) as { role?: string; content?: unknown }[];
  return JSON.stringify(messages.filter((message) => message.role === "user").at(-1) ?? "");
}

describe.skipIf(!claudeFreesTurn(version))(
  "a command that would hold a Claude crewmate's turn",
  () => {
    it("moves by itself, so a message is read while it runs on with the rest of its 3 days", async () => {
      const home = scratchDir("infinitary-claude-turn-freed-");
      const stub = writeMockClaudeClient(home, {
        ...(version ? { version } : {}),
        turns: { baseUrl: api.url, maxRetries: 0, ...(client ? { client } : {}) },
      });
      const cwd = join(home, "worktree");
      mkdirSync(cwd, { recursive: true });
      const records = new SessionRecordStore(join(home, "record"));
      const handed: (string | undefined)[] = [];
      const sooner: ClaudeQueryFactory = ({ prompt, options }) => {
        handed.push(options.env?.CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS);
        const env = { ...options.env, CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS: "2000" };
        return query({ prompt, options: { ...options, env } });
      };
      const factory = createClaudeSessionFactory({
        configDir: join(home, ".claude"),
        env: () => ({ PATH: process.env.PATH ?? "", HOME: home, INFINITARY_CLAUDE_CLI: stub }),
        clock: { now: () => Date.now(), register: () => () => {} },
        log: () => {},
        // The boxed stub answers `--version` only under this run's HOME, which the app's read is not.
        checkClient: async () => ({
          state: "ready",
          executable: stub,
          ...(version ? { version } : {}),
        }),
        records: () => records,
        query: sooner,
      });

      const release = join(cwd, "release");
      const finished = join(cwd, "finished");
      const sent = "How is it going?";
      const heard: { finished: boolean; words: string }[] = [];
      let ended!: () => void;
      const announced = new Promise<void>((resolve) => {
        ended = resolve;
      });
      let asked = 0;
      api.answer((request, res) => {
        asked += 1;
        if (asked === 1) {
          beginAnthropicStream(res, 42, request.n);
          writeAnthropicToolUse(res, 0, {
            id: "toolu_wait",
            name: "Bash",
            args: {
              command: `until [ -e '${release}' ]; do sleep 0.1; done; echo ok > '${finished}'`,
              description: "Wait for the checks",
              timeout: CLAUDE_COMMAND_TIME_CEILING_MS,
            },
          });
          finishAnthropicStream(res, "tool_use", 7);
          return;
        }
        if (request.raw.includes(sent) && heard.length === 0)
          heard.push({ finished: existsSync(finished), words: request.raw });
        if (latestTurn(request).includes("completed")) ended();
        answerText(request, res, "Heard.");
      });

      const session = await factory.open(
        codingSpec({
          binding: { backend: "claude", accountId: "acct_claude" },
          cwd,
          model: { provider: CLAUDE_MODEL_PROVIDER, id: MODEL },
          recordDir: join(home, "record"),
        }),
      );
      session.subscribe((event) => {
        if (event.type === "tool_start") void session.steer(sent);
      });
      try {
        const turn = session.prompt("Run the checks.");
        // Closing the session after a failed wait rejects this too; a good case awaits it below.
        turn.catch(() => {});
        await vi.waitUntil(() => heard.length > 0, { timeout: 12_000 });
        expect(handed).toEqual(["120000"]);
        expect(heard[0]?.finished).toBe(false);
        // The client tells the model how long the moved command may still run.
        expect(heard[0]?.words).toMatch(/still running after 2d 23h \d+m in the background/);
        writeFileSync(release, "");
        await announced;
        await turn;
        expect(readFileSync(finished, "utf8")).toBe("ok\n");
      } finally {
        // Its shell loops until this file is there, so a failed case ends it too.
        writeFileSync(release, "");
        session.dispose();
        await session.closed();
        resetStoreLeasesForTest();
        await records.flushed();
      }
    });
  },
);

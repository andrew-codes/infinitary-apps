import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { afterEach, expect, it, vi } from "vitest";
import {
  answerText,
  beginAnthropicStream,
  finishAnthropicStream,
  type StubApi,
  startStubApi,
  writeAnthropicToolUse,
} from "../../../tests/helpers/anthropicDialect";
import { CLAUDE_SEAT_MODEL, claudeFlagship } from "../../../tests/helpers/claudeFlagship";
import { setup } from "../../../tests/helpers/firstmateHarness";
import { PI_CONTRACT_MODEL, piContractModels } from "../../../tests/helpers/piContractWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  type SDKUserMessage,
  scriptedClaudeFactory,
  scriptedClaudeQuery,
  scriptedRecordsFlushed,
} from "../../../tests/helpers/scriptedClaudeQuery";
import { encodeClaudeProjectDir } from "../claude/claudeTranscript";
import { catalogRefreshesSettled, createModelRuntime } from "../pi/modelRuntime";
import { createPiSessionFactory } from "../pi/session";
import { BoundsWatcher } from "../session/bounds";
import { boundTool } from "../session/tools";

/*
 * The captain's ask of 2026-12-27 and INF-19806's approved piece "end-turn":
 * an interrupt ends the first mate's turn even when it ignores its stop, and
 * the same conversation goes on. Here on the app's real session code: Pi over
 * a local server, and Claude over a scripted client.
 */

const MESSAGE = "look into the gauge";
const NEXT = "are you there?";
const BY_HAND = "The captain interrupted your last turn by hand";

let api: StubApi | undefined;
afterEach(async () => {
  vi.useRealTimers();
  await scriptedRecordsFlushed();
  await catalogRefreshesSettled();
  await api?.close();
  api = undefined;
});

const watcher = () => new BoundsWatcher({ now: () => Date.now(), register: () => () => {} });
const until = (fact: () => void) => vi.waitFor(fact, { timeout: 5_000, interval: 5 });

/** The first mate on a real Pi session, with one tool of its own that returns only when told. */
async function onPi() {
  const stub = await startStubApi();
  api = stub;
  const modelsPath = piContractModels(stub);
  const runtime = await createModelRuntime({
    authPath: join(modelsPath, "..", "auth.json"),
    modelsPath,
    catalogBaseUrl: stub.url,
  });
  const root = scratchDir("interrupt-pi-");
  const cwd = join(root, "home");
  mkdirSync(cwd);
  const factory = watcher().factory(createPiSessionFactory({ agentDir: join(root, "pi") }));
  const returns: (() => void)[] = [];
  const f = setup({
    now: () => Date.now(),
    piSeat: (spec) =>
      factory.open({
        ...spec,
        cwd,
        binding: { backend: "pi", runtime },
        model: PI_CONTRACT_MODEL,
        tools: [
          ...spec.tools,
          boundTool({
            name: "stuck",
            label: "Stuck",
            description: "Returns only when the test says.",
            parameters: Type.Object({}),
            run: () =>
              new Promise<{ text: string }>((resolve) =>
                returns.push(() => resolve({ text: "the late answer" })),
              ),
          }),
        ],
      }),
  });
  const file = () => String(f.settings.getFirstmateSessionFile());
  const words = (at: number) => JSON.stringify(stub.requests[at]?.body.messages ?? []);
  return { f, stub, returns, file, words };
}

it("ends a hung model request on Pi, and the next turn goes on in the same conversation", async () => {
  const w = await onPi();
  w.stub.answer((request, res) => {
    if (request.n > 1) answerText(request, res, "Here.");
  });
  await w.f.agent.converse(MESSAGE);
  await until(() => expect(w.stub.requests).toHaveLength(1));
  const file = w.file();
  expect(await w.f.agent.stop.interrupt(w.f.agent.stop.interruptible()?.id ?? "")).toBe(
    "interrupted",
  );
  expect(w.f.agent.isBusy()).toBe(false);
  await w.f.agent.converse(NEXT);
  await until(() => expect(w.stub.requests).toHaveLength(2));
  await until(() => expect(w.f.agent.isBusy()).toBe(false));
  expect(w.file()).toBe(file);
  expect(w.words(1)).toContain(NEXT);
  expect(w.words(1)).toContain("It had waited on the model's reply for");
  // The conversation still holds the message the stopped turn read.
  expect(w.words(1)).toContain(MESSAGE);
  w.f.agent.dispose();
});

it("ends a tool that ignores its stop on Pi, whose late return writes nothing to the conversation", async () => {
  const w = await onPi();
  w.stub.answer((request, res) => {
    if (request.n > 1) return answerText(request, res, "Here.");
    beginAnthropicStream(res, 42, request.n);
    writeAnthropicToolUse(res, 0, { id: "toolu_1", name: "stuck", args: {} });
    finishAnthropicStream(res, "tool_use", 7);
  });
  await w.f.agent.converse(MESSAGE);
  await until(() => expect(w.returns).toHaveLength(1));
  const file = w.file();
  expect(await w.f.agent.stop.interrupt(w.f.agent.stop.interruptible()?.id ?? "")).toBe(
    "interrupted",
  );
  expect(w.f.agent.isBusy()).toBe(false);
  await w.f.agent.converse(NEXT);
  await until(() => expect(w.stub.requests).toHaveLength(2));
  await until(() => expect(w.f.agent.isBusy()).toBe(false));
  expect(w.words(1)).toContain(BY_HAND);
  expect(w.words(1)).toContain("your tool call stuck, which had run for");
  const settled = readFileSync(file, "utf8");
  w.returns[0]?.();
  for (let turn = 0; turn < 20; turn += 1) await new Promise((next) => setImmediate(next));
  expect(readFileSync(file, "utf8")).toBe(settled);
  expect(settled).not.toContain("the late answer");
  expect(w.stub.requests).toHaveLength(2);
  w.f.agent.dispose();
}, 30_000);

it("ends a Claude client that ignores its stop before the same conversation opens again", async () => {
  // Only the waits are the test's: the session's own files are real.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const handed: SDKUserMessage[] = [];
  const configDir = scratchDir("interrupt-claude-");
  const script = scriptedClaudeQuery({
    onInput: (input) => {
      handed.push(input);
      // The client's own transcript, without which no conversation can go on.
      const { cwd, sessionId } = script.harness().options;
      if (!cwd || !sessionId) return;
      const dir = join(configDir, "projects", encodeClaudeProjectDir(cwd));
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, `${sessionId}.jsonl`),
        `${JSON.stringify({ type: "user", uuid: input.uuid, sessionId, message: input.message })}\n`,
      );
    },
    ignoresEndOfInput: true,
  });
  const claude = watcher().factory(scriptedClaudeFactory({ configDir, query: script.factory }));
  const alive: number[] = [];
  const f = setup({
    now: () => Date.now(),
    flagship: claudeFlagship(),
    availableModels: () => [CLAUDE_SEAT_MODEL],
    claudeSeat: (spec) => {
      alive.push(script.attachments.filter((client) => !client.closed()).length);
      return claude.open(spec);
    },
  });
  await f.agent.converse(MESSAGE);
  await until(() => expect(handed).toHaveLength(1));
  const first = script.harness();
  first.emit({ type: "system", subtype: "session_state_changed", state: "running" });
  const pressed = f.agent.stop.interrupt(f.agent.stop.interruptible()?.id ?? "");
  await vi.advanceTimersByTimeAsync(5_000);
  expect(await pressed).toBe("interrupted");
  expect(first.interrupts()).toBeGreaterThan(0);
  expect(first.closed()).toBe(true);

  await f.agent.converse(NEXT);
  await until(() => expect(handed).toHaveLength(2));
  expect(alive).toEqual([0, 0]);
  expect(script.attachments).toHaveLength(2);
  expect(first.options.sessionId).toEqual(expect.any(String));
  expect(script.harness().options.resume).toBe(first.options.sessionId);
  const next = JSON.stringify(handed[1]?.message.content);
  expect(next).toContain(NEXT);
  expect(next).toContain(BY_HAND);
  f.agent.dispose();
});

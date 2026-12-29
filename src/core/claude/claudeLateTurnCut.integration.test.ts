import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_COST_LIMIT } from "@shared/costLimit";
import { frameServedInput, typedWords } from "@shared/servedFrame";
import { Type } from "typebox";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sdkBundledClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import {
  answerText,
  beginAnthropicStream,
  finishAnthropicStream,
  type Reply,
  type StubApi,
  type StubRequest,
  startStubApi,
  writeAnthropicError,
  writeAnthropicText,
  writeAnthropicToolUse,
} from "../../../tests/helpers/anthropicDialect";
import {
  answersTool,
  type ClaudeSeatBox,
  claudeSeatBox,
  seatBoxesFlushed,
} from "../../../tests/helpers/claudeSeatHarness";
import { freshDatabase } from "../../../tests/helpers/database";
import {
  CLAUDE_MODEL,
  claudeLogin,
  setupWithFlagship,
} from "../../../tests/helpers/firstmateFlagship";
import { SEAT_COMMAND_TOOL_NAME } from "../axi/seatCommands";
import { CUT_RECOVERY } from "../orchestrator/contextRecovery";
import { firstmateUsage } from "../orchestrator/firstmateUsage";
import type { ModelSession, SessionEvent, SessionResume } from "../session/session";
import { boundTool } from "../session/tools";
import { homeUsage } from "../storage/homeUsage";
import { seedTask } from "../tasks/seedTask";
import { resolveClaudeExecutable } from "./claudeCli";
import { resetStoreLeasesForTest } from "./claudeStoreLease";

/**
 * A late first mate turn's cut copy (INF-18587's approved plan) on the client
 * the product runs, against a stub API: the client resumes the copy under its
 * new id, the original file never changes, and a copy that does not open
 * leaves the turn to the whole conversation. When a turn is late is the
 * seat's to judge (`firstmateAgent.lateTurn.test.ts`); the last case here
 * runs the two together.
 */

// Up to ten turns on one real client, each a few requests: below 6 s locally; allow concurrent CI work.
vi.setConfig({ testTimeout: 30_000 });

const ACCOUNT = "acct_claude";
const LONG = "INF-204 is merged and its crewmate is idle. ".repeat(200);

const report = boundTool({
  name: "crew_status",
  label: "Crew status",
  description: "What the crew is doing.",
  parameters: Type.Object({}),
  run: () => ({ text: LONG }),
});

let api: StubApi;
beforeEach(async () => {
  api = await startStubApi();
});
afterEach(async () => {
  vi.useRealTimers();
  try {
    await seatBoxesFlushed();
  } finally {
    await api.close();
  }
  resetStoreLeasesForTest();
});

const read = (request: StubRequest | undefined) => JSON.stringify(request?.body.messages ?? []);
const size = (request: StubRequest | undefined) => read(request).length;

/** Each turn calls the tool once, then says its number. */
const works: Reply = (request, res) => {
  // The client folds on the usage the API reports, so the stub reports the request's real size.
  beginAnthropicStream(res, Math.ceil(size(request) / 4), request.n);
  if (answersTool(request)) {
    writeAnthropicText(res, 0, `Said in request ${request.n}.`);
    finishAnthropicStream(res, "end_turn", 7);
  } else {
    writeAnthropicToolUse(res, 0, {
      id: `toolu_${request.n}`,
      name: `mcp__infinitary__${SEAT_COMMAND_TOOL_NAME}`,
      args: { command: "infinitary-crew-axi status" },
    });
    finishAnthropicStream(res, "tool_use", 7);
  }
};

const input = (turn: number) =>
  frameServedInput([
    {
      kind: "context",
      body: `[fm-op] context (not the user)\nstate ${turn}\n${"crew row ".repeat(3_000)}`,
    },
    {
      kind: "user",
      origin: "captain",
      body: `[user]\n${typedWords(`Captain's words in turn ${turn}.`)}`,
    },
  ]).text;

async function open(b: ClaudeSeatBox, resume?: SessionResume) {
  const session = await b.factory({
    cwd: b.cwd,
    sessionsDir: join(b.home, "firstmate", "sessions"),
    binding: { backend: "claude", accountId: ACCOUNT },
    model: { provider: "anthropic-claude", id: "claude-opus-5-5" },
    tools: [report],
    instructions: { text: "Answer in one line.", sha: "sha-instructions" },
    requestTimeoutMs: 0,
    turnTimeoutMs: 0,
    ...(resume ? { resume } : {}),
  });
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  return { session, events };
}

const box = () => claudeSeatBox(api, resolveClaudeExecutable() ?? sdkBundledClaudeClient());

/** The conversation after eight turns, cut, with where its files are. */
async function cutAfterEight(b: ClaudeSeatBox) {
  api.answer(works);
  const { session, events } = await open(b);
  for (let turn = 1; turn <= 8; turn += 1) await session.prompt(input(turn));
  const from = session.sessionId;
  await transcriptWhole(b, from);
  // The app's copy otherwise follows only at a turn's end, maybe before the client wrote the turn.
  await b.store.mirror(from, clientFile(b, from));
  await b.store.flushed();
  const files = [clientFile(b, from), b.store.transcriptPath(from)];
  const before = files.map((file) => readFileSync(file, "utf8"));
  expect(await session.cutForLateTurn?.()).toBe(true);
  // The client may add its last lines as it lets go; what it had written stays as it was.
  for (const [at, file] of files.entries())
    expect(readFileSync(file, "utf8").startsWith(before[at] as string)).toBe(true);
  return { session, events, from, files, hashes: files.map(hash) };
}

/** Found by its id alone: the app's own copy, which names its folder, can still be empty after a few turns. */
function clientFile(b: ClaudeSeatBox, id: string): string {
  const projects = join(b.configDir, "projects");
  const file = readdirSync(projects)
    .map((project) => join(projects, project, `${id}.jsonl`))
    .find((path) => existsSync(path));
  if (!file) throw new Error("the client has written no transcript");
  return file;
}

/**
 * The client writes its transcript behind its answers, up to five turns when they follow within
 * milliseconds; an hour later, when a cut reads it, the file is whole.
 */
const transcriptWhole = (b: ClaudeSeatBox, id: string) =>
  vi.waitFor(
    () =>
      expect(readFileSync(clientFile(b, id), "utf8")).toContain(
        `Said in request ${api.requests.at(-1)?.n}.`,
      ),
    10_000,
  );

const hash = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const cuts = (events: SessionEvent[]) => events.filter((event) => event.type === "late_cut");
const failures = (events: SessionEvent[]) => events.filter((event) => event.type === "turn_failed");

async function close(session: ModelSession): Promise<void> {
  session.dispose();
  await session.closed();
}

describe("a late first mate turn on the real Claude client", () => {
  it("goes on in a cut copy under a new id, with the original as it was", async () => {
    const b = box();
    const { session, events, from, files, hashes } = await cutAfterEight(b);
    const whole = api.requests.at(-1);
    expect(session.sessionId).not.toBe(from);
    expect(cuts(events)).toEqual([]);

    const first = api.requests.length;
    await session.prompt(input(9));
    const cut = api.requests[first];
    // Five old states of about 27,000 characters and five answers of about 8,800 went.
    expect((size(whole) - size(cut)) / 2.4).toBeGreaterThan(25_000);
    const words = read(cut);
    for (let turn = 1; turn <= 9; turn += 1)
      expect(words).toContain(`Captain's words in turn ${turn}.`);
    for (let said = 2; said <= 16; said += 2) expect(words).toContain(`Said in request ${said}.`);
    const states = [...words.matchAll(/\\nstate (\d)\\n/g)].map(([, turn]) => turn);
    expect(states).toEqual(["6", "7", "8", "9"]);
    expect(words.split("You ran `infinitary-crew-axi status`")).toHaveLength(6);
    expect(words.split(LONG)).toHaveLength(4);
    expect(cuts(events)).toEqual([{ type: "late_cut", outcome: "answered" }]);
    expect(failures(events)).toEqual([]);

    // The copy is the conversation now: a restart resumes it, and it goes on.
    const { sessionId } = session;
    await close(session);
    expect(files.map(hash)).toEqual(hashes);
    const again = await open(b, { backend: "claude", sessionId });
    expect(again.session.sessionId).toBe(sessionId);
    expect(again.session.takeRenewal()).toBeUndefined();
    const next = api.requests.length;
    await again.session.prompt(input(10));
    expect(read(api.requests[next])).toContain("Captain's words in turn 1.");
    expect(size(api.requests[next])).toBeLessThan(size(whole));
    await close(again.session);
    expect(files.map(hash)).toEqual(hashes);
    // The app's copy of the new conversation is the client's file, whole.
    expect(readFileSync(b.store.transcriptPath(sessionId), "utf8")).toBe(
      readFileSync(clientFile(b, sessionId), "utf8"),
    );
  });

  it("stays whole, on the client it has, when a cut would take too little off", async () => {
    const b = box();
    api.answer(works);
    const { session } = await open(b);
    for (let turn = 1; turn <= 4; turn += 1) await session.prompt(input(turn));
    const from = session.sessionId;
    await transcriptWhole(b, from);
    expect(await session.cutForLateTurn?.()).toBe(false);
    expect(session.sessionId).toBe(from);
    const first = api.requests.length;
    await session.prompt(input(5));
    expect(read(api.requests[first])).toContain("\\nstate 1\\n");
    await close(session);
  });

  it("keeps the last summary, and starts from it", async () => {
    const b = box();
    const summary = "<summary>The captain asked for the harbor chart.</summary>";
    api.answer((request, res) => {
      if (read(request).includes("Please provide your summary based on the conversation so far"))
        answerText(request, res, summary);
      else works(request, res);
    });
    const { session, events } = await open(b);
    for (let turn = 1; turn <= 9; turn += 1) {
      await session.prompt(input(turn));
      if (turn === 2) await session.prompt("/compact");
    }
    expect(events.some((event) => event.type === "context_compacted")).toBe(true);
    await transcriptWhole(b, session.sessionId);
    expect(await session.cutForLateTurn?.()).toBe(true);
    const first = api.requests.length;
    await session.prompt(input(10));
    const words = read(api.requests[first]);
    expect(words).toContain("The captain asked for the harbor chart.");
    expect(words).not.toContain("\\nstate 3\\n");
    expect(words).toContain("Captain's words in turn 3.");
    expect(cuts(events)).toEqual([{ type: "late_cut", outcome: "answered" }]);
    await close(session);
  });

  it("goes on in the whole conversation when the provider refuses the copy", async () => {
    const b = box();
    const { session, events, from, files, hashes } = await cutAfterEight(b);
    const copy = session.sessionId;
    api.answer((request, res) =>
      read(request).includes("You ran `infinitary-crew-axi status`")
        ? writeAnthropicError(res, 400, {
            type: "invalid_request_error",
            message: "messages.3.content.0: Invalid `signature` in `thinking` block",
          })
        : works(request, res),
    );
    const first = api.requests.length;
    await session.prompt(input(9));
    // One prompt, sent again whole and answered: its owner sees no failure.
    expect(failures(events)).toEqual([]);
    expect(cuts(events)).toEqual([{ type: "late_cut", outcome: "refused" }]);
    expect(session.sessionId).toBe(from);
    const served = read(api.requests.at(-1));
    expect(served).toContain("\\nstate 1\\n");
    expect(served.split("Captain's words in turn 9.")).toHaveLength(2);
    expect(api.requests.length).toBeGreaterThan(first + 1);
    await close(session);
    // The original grew by the turn alone, and the refused copy stays on record.
    expect(files.map(hash)).not.toEqual(hashes);
    expect(b.store.entries(copy).length).toBeGreaterThan(0);
  });

  it("goes on in the whole conversation when the copy's file is gone", async () => {
    const b = box();
    const { session, events, from } = await cutAfterEight(b);
    rmSync(clientFile(b, session.sessionId));
    const first = api.requests.length;
    await session.prompt(input(9));
    expect(session.sessionId).toBe(from);
    expect(read(api.requests[first])).toContain("\\nstate 1\\n");
    expect(cuts(events)).toEqual([{ type: "late_cut", outcome: "refused" }]);
    expect(failures(events)).toEqual([]);
    await close(session);
  });

  it("stays on the copy through an outage, and says what a later refusal lost", async () => {
    const b = box();
    const { session, events, from } = await cutAfterEight(b);
    const copy = session.sessionId;
    api.answer((_request, res) =>
      writeAnthropicError(res, 529, { type: "overloaded_error", message: "Overloaded" }),
    );
    await session.prompt(input(9));
    expect(failures(events)).toHaveLength(1);
    expect(cuts(events)).toEqual([]);
    expect(session.sessionId).toBe(copy);
    // What turn 9 read is in the copy alone, so the whole conversation is served again by its owner.
    api.answer((_request, res) =>
      writeAnthropicError(res, 400, { type: "invalid_request_error", message: "refused" }),
    );
    await session.prompt(input(10));
    expect(cuts(events)).toEqual([{ type: "late_cut", outcome: "refused", inputLost: true }]);
    expect(failures(events)).toHaveLength(2);
    expect(session.sessionId).toBe(from);
    api.answer(works);
    const first = api.requests.length;
    await session.prompt(input(11));
    expect(read(api.requests[first])).toContain("\\nstate 1\\n");
    expect(failures(events)).toHaveLength(2);
    await close(session);
  });

  // The whole way: the agent, its seat, its own tools and the usage ledger over the client, an hour apart.
  it("cuts the running first mate's conversation an hour after its last request", async () => {
    const b = box();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const db = freshDatabase();
    const usage = firstmateUsage(
      homeUsage(db, {
        appLimit: () => DEFAULT_COST_LIMIT,
        projectLimit: () => null,
        isTask: () => false,
        hearEvents: () => {},
      }),
    );
    const t = setupWithFlagship({
      claudeSeat: { userData: b.home, sessions: b.sessions },
      accounts: [claudeLogin()],
      availableModels: [CLAUDE_MODEL],
      usage,
    });
    t.settings.setFirstmateModel(CLAUDE_MODEL);
    t.setHeadroom(claudeLogin().id, 80);
    for (let n = 1; n <= 120; n += 1)
      seedTask(t.tasks, {
        id: `task-${n}`,
        title: `Check harbor chart ${n} against the survey the captain sent`,
        status: "running",
      });
    api.answer(works);
    const says = async (words: string) => {
      const first = api.requests.length;
      await t.agent.converse(words);
      await vi.waitFor(() => {
        expect(api.requests.length).toBeGreaterThan(first);
        expect(t.agent.isBusy()).toBe(false);
      }, 10_000);
      return api.requests[first];
    };
    for (let turn = 1; turn <= 10; turn += 1) await says(`Captain's words in turn ${turn}.`);
    const from = t.settings.getFirstmateClaudeSession() as string;
    const quietFor = (ms: number) => vi.setSystemTime((usage.lastRequestAt() as number) + ms);
    quietFor(59 * 60_000);
    const whole = await says("Fifty-nine minutes on.");
    expect(t.settings.getFirstmateClaudeSession()).toBe(from);
    expect(read(whole)).not.toContain("You ran `infinitary-crew-axi status`");

    await transcriptWhole(b, from);
    const file = clientFile(b, from);
    const before = readFileSync(file, "utf8");
    quietFor(60 * 60_000);
    const cut = await says("An hour on.");
    expect(t.settings.getFirstmateClaudeSession()).not.toBe(from);
    expect((size(whole) - size(cut)) / 2.4).toBeGreaterThan(20_000);
    expect(read(cut)).toContain("You ran `infinitary-crew-axi status`");
    expect(read(cut)).toContain("Captain's words in turn 1.");
    // One whole state, compact, with the words that say why, at the end.
    expect(read(cut).split(CUT_RECOVERY.slice(0, 80))).toHaveLength(2);
    expect(read(cut).split("complete, compact after a fold")).toHaveLength(2);
    expect(readFileSync(file, "utf8").startsWith(before)).toBe(true);
    expect(t.events.filter((event) => event.type === "turn_failed")).toEqual([]);
    await t.agent.dispose();
  });
});

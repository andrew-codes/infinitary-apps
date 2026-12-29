import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { frameServedInput, typedWords } from "@shared/servedFrame";
import { Type } from "typebox";
import { afterEach, expect, it, vi } from "vitest";
import {
  answerText,
  beginAnthropicStream,
  finishAnthropicStream,
  type Reply,
  type StubApi,
  type StubRequest,
  startStubApi,
  writeAnthropicError,
  writeAnthropicToolUse,
} from "../../../tests/helpers/anthropicDialect";
import { answersTool } from "../../../tests/helpers/claudeSeatHarness";
import { PI_CONTRACT_MODEL, piContractModels } from "../../../tests/helpers/piContractWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seatSpec } from "../../../tests/helpers/seatSession";
import type { ModelSession, SessionEvent, SessionResume } from "../session/session";
import { boundTool } from "../session/tools";
import { catalogRefreshesSettled, createModelRuntime } from "./modelRuntime";
import { createPiSessionFactory } from "./session";

/**
 * A late first mate turn's cut (INF-18587's approved plan) on the real Pi
 * runtime over a stub API: Pi's own context edits reach the request, last
 * through a restart, and are taken back inside the turn when the provider
 * refuses them.
 */

const LONG = "INF-204 is merged and its crewmate is idle. ".repeat(200);

const opened: ModelSession[] = [];
let api: StubApi | undefined;
afterEach(async () => {
  vi.useRealTimers();
  for (const session of opened.splice(0)) {
    session.dispose();
    await session.closed();
  }
  await catalogRefreshesSettled();
  await api?.close();
  api = undefined;
});

const read = (request: StubRequest | undefined) => JSON.stringify(request?.body.messages ?? []);

/** Each turn calls the tool once, then says which request it was. */
const works: Reply = (request, res) => {
  if (answersTool(request)) {
    answerText(request, res, `Said in request ${request.n}.`);
    return;
  }
  beginAnthropicStream(res, 42, request.n);
  writeAnthropicToolUse(res, 0, { id: `toolu_${request.n}`, name: "crew_status", args: {} });
  finishAnthropicStream(res, "tool_use", 7);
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

async function world() {
  const stub = await startStubApi();
  api = stub;
  stub.answer(works);
  const modelsPath = piContractModels(stub);
  const runtime = await createModelRuntime({
    authPath: join(modelsPath, "..", "auth.json"),
    modelsPath,
    catalogBaseUrl: stub.url,
  });
  const root = scratchDir("infinitary-pi-late-cut-");
  const cwd = join(root, "home");
  mkdirSync(cwd);
  const open = async (resume?: SessionResume) => {
    const session = await createPiSessionFactory({ agentDir: join(root, "pi") }).open(
      seatSpec({
        cwd,
        sessionsDir: join(root, "sessions"),
        binding: { backend: "pi", runtime },
        model: PI_CONTRACT_MODEL,
        tools: [
          boundTool({
            name: "crew_status",
            label: "Crew status",
            description: "What the crew is doing.",
            parameters: Type.Object({}),
            run: () => ({ text: LONG }),
          }),
        ],
        requestTimeoutMs: 0,
        turnTimeoutMs: 0,
        ...(resume ? { resume } : {}),
      }),
    );
    opened.push(session);
    const events: SessionEvent[] = [];
    session.subscribe((event) => events.push(event));
    return { session, events };
  };
  const { session, events } = await open();
  for (let turn = 1; turn <= 8; turn += 1) await session.prompt(input(turn));
  return { stub, open, session, events, file: String(session.recordPath()) };
}

const states = (request: StubRequest | undefined) =>
  [...read(request).matchAll(/\\nstate (\d+)\\n/g)].map(([, turn]) => turn);
const cuts = (events: SessionEvent[]) => events.filter((event) => event.type === "late_cut");

it("serves the turn from the cut conversation in the same session, and again after a restart", async () => {
  const w = await world();
  const whole = read(w.stub.requests.at(-1));
  const before = readFileSync(w.file, "utf8");
  const { sessionId } = w.session;
  expect(await w.session.cutForLateTurn?.()).toBe(true);
  const first = w.stub.requests.length;
  await w.session.prompt(input(9));
  const cut = read(w.stub.requests[first]);
  expect((whole.length - cut.length) / 2.4).toBeGreaterThan(25_000);
  expect(states(w.stub.requests[first])).toEqual(["6", "7", "8", "9"]);
  for (let turn = 1; turn <= 9; turn += 1)
    expect(cut).toContain(`Captain's words in turn ${turn}.`);
  for (let said = 2; said <= 16; said += 2) expect(cut).toContain(`Said in request ${said}.`);
  expect(cut.split("You ran `crew_status`")).toHaveLength(6);
  expect(cut.split(LONG)).toHaveLength(4);
  expect(cuts(w.events)).toEqual([{ type: "late_cut", outcome: "answered" }]);
  expect(w.session.sessionId).toBe(sessionId);
  // Everything the file held stays in it.
  expect(readFileSync(w.file, "utf8").startsWith(before)).toBe(true);

  w.session.dispose();
  await w.session.closed();
  const again = await w.open({ backend: "pi", sessionFile: w.file });
  const next = w.stub.requests.length;
  await again.session.prompt(input(10));
  expect(states(w.stub.requests[next])).toEqual(["6", "7", "8", "9", "10"]);
  expect(read(w.stub.requests[next])).toContain("Captain's words in turn 1.");
});

/** Refuses a request that carries a cut's notes, as a provider that takes no edited history would. */
const refusesCut: Reply = (request, res) => {
  if (read(request).includes("You ran `crew_status`"))
    writeAnthropicError(res, 400, { type: "invalid_request_error", message: "refused" });
  else works(request, res);
};
const failures = (events: SessionEvent[]) =>
  events.filter((event) => event.type === "turn_failed").length;

it("answers the same turn in the whole conversation when the provider refuses the cut one", async () => {
  const w = await world();
  expect(await w.session.cutForLateTurn?.()).toBe(true);
  const first = w.stub.requests.length;
  w.stub.answer(refusesCut);
  const turn = w.session.prompt(input(9));
  // Queued before the refused request goes out, which then carries it.
  await w.session.steer("[user] And the pier lights?");
  await turn;
  expect(states(w.stub.requests[first])).toEqual(["6", "7", "8", "9"]);
  expect(read(w.stub.requests[first])).toContain("And the pier lights?");
  const again = read(w.stub.requests[first + 1]);
  expect(states(w.stub.requests[first + 1])).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
  expect(again.split(LONG)).toHaveLength(9);
  expect(again.split("And the pier lights?")).toHaveLength(2);
  expect(cuts(w.events)).toEqual([{ type: "late_cut", outcome: "refused" }]);
  expect(failures(w.events)).toBe(0);
  expect(w.events.at(-1)).toMatchObject({ type: "turn_closed" });

  w.session.dispose();
  await w.session.closed();
  const later = await w.open({ backend: "pi", sessionFile: w.file });
  const next = w.stub.requests.length;
  await later.session.prompt(input(10));
  expect(states(w.stub.requests[next])).toEqual([
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
    "10",
  ]);
});

it("still goes back after an outage in the cut conversation and a restart", async () => {
  const w = await world();
  expect(await w.session.cutForLateTurn?.()).toBe(true);
  w.stub.answer((_request, res) =>
    writeAnthropicError(res, 401, { type: "authentication_error", message: "signed out" }),
  );
  await w.session.prompt(input(9));
  // An outage says nothing about the cut: the turn fails and the cut stands.
  expect(cuts(w.events)).toEqual([]);
  expect(failures(w.events)).toBe(1);
  w.session.dispose();
  await w.session.closed();

  const again = await w.open({ backend: "pi", sessionFile: w.file });
  w.stub.answer(refusesCut);
  const first = w.stub.requests.length;
  await again.session.prompt(input(10));
  expect(states(w.stub.requests[first])).toEqual(["6", "7", "8", "9", "10"]);
  // What the failed turn told the model is kept beside the whole conversation.
  expect(states(w.stub.requests[first + 1])).toEqual([
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
    "10",
  ]);
  expect(cuts(again.events)).toEqual([{ type: "late_cut", outcome: "refused" }]);
  expect(failures(again.events)).toBe(0);
});

it("takes no edit Pi made while it retried an outage for a cut", async () => {
  const w = await world();
  w.stub.answer((_request, res) =>
    writeAnthropicError(res, 529, { type: "overloaded_error", message: "Overloaded" }),
  );
  // Pi waits 2 and 4 seconds before its two retries.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const failed = w.session.prompt(input(9));
  while (failures(w.events) === 0) await vi.advanceTimersByTimeAsync(500);
  await failed;
  vi.useRealTimers();
  w.session.dispose();
  await w.session.closed();
  // Pi leaves the attempt it retried out of the conversation with an edit of its own.
  expect(readFileSync(w.file, "utf8")).toContain('"type":"context_edit"');

  const again = await w.open({ backend: "pi", sessionFile: w.file });
  const first = w.stub.requests.length;
  w.stub.answer((_request, res) =>
    writeAnthropicError(res, 400, { type: "invalid_request_error", message: "refused" }),
  );
  await again.session.prompt(input(10));
  expect(w.stub.requests).toHaveLength(first + 1);
  expect(failures(again.events)).toBe(1);
  expect(cuts(again.events)).toEqual([]);
  expect(await again.session.cutForLateTurn?.()).toBe(true);
});

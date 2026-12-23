import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  scriptedClaudeFactory,
  scriptedClaudeQuery,
  scriptedRecordsFlushed,
} from "../../../tests/helpers/scriptedClaudeQuery";
import { seatSpec } from "../../../tests/helpers/seatSession";
import { lockedOnWindows } from "../../../tests/helpers/windowsLockedFile";
import { TICK_PERIOD_MS } from "../orchestrator/ticker";
import type { SessionEvent } from "../session/session";
import type { ClaudeCallCost } from "./claudeCallUsage";
import { encodeClaudeProjectDir } from "./claudeTranscript";

afterEach(scriptedRecordsFlushed);

/**
 * Intent: the accepted turn refactor keeps a stop asked during attachment
 * (the startup-stop defect). These are the real client's running, replay,
 * result and idle messages, through the session factory's scripted seam.
 * No real client, credentials or wall-clock delay is needed.
 */
it.each([undefined, "The turn exceeded its bound."])(
  "keeps a startup abort (%s), settles once and accepts the next prompt",
  async (failure) => {
    let stopped = false;
    let finishFirst: (() => void) | undefined;
    const { factory, harness } = scriptedClaudeQuery({
      onInput: (message, emit) => {
        emit({ type: "system", subtype: "session_state_changed", state: "running" });
        emit({ type: "user", isReplay: true, uuid: message.uuid, message: message.message });
        if (message.message.content === "Continue the work.") {
          emit({ type: "result", subtype: "success", is_error: false, result: "Continued." });
          emit({ type: "system", subtype: "session_state_changed", state: "idle" });
        } else {
          // Control and input have separate queues. The real client emits
          // running before its result even if control arrived first.
          finishFirst = () => {
            emit({ type: "result", subtype: "success", is_error: false, result: "" });
            emit({ type: "system", subtype: "session_state_changed", state: "idle" });
          };
          if (stopped) finishFirst();
        }
      },
      onInterrupt: () => {
        stopped = true;
        finishFirst?.();
      },
    });
    const session = await scriptedClaudeFactory({
      configDir: "/accounts/startup-stop",
      query: factory,
    }).open(codingSpec({ binding: { backend: "claude", accountId: "claude" }, cwd: "/worktree" }));
    const events: SessionEvent[] = [];
    session.subscribe((event) => events.push(event));
    const turn = session.prompt("Start the work.");
    // Observe rejection even when a failing assertion ends the stand-in.
    void turn.catch(() => {});
    try {
      // prompt() cannot have attached before this synchronous abort call.
      await session.abort(failure);
      await vi.waitFor(() => expect(harness().inputs).toHaveLength(1));
      expect(harness().interrupts()).toBe(1);
      await turn;
      expect(session.isStreaming()).toBe(false);
      expect(events.filter((event) => event.type === "turn_failed")).toEqual(
        failure ? [{ type: "turn_failed", taskId: "task-1", error: failure }] : [],
      );
      expect(events.filter((event) => event.type === "turn_closed")).toHaveLength(1);
      await session.prompt("Continue the work.");
      expect(harness().interrupts()).toBe(1);
      expect(events.filter((event) => event.type === "turn_closed")).toHaveLength(2);
    } finally {
      // Also release the deliberately unresponsive baseline client after
      // the expected failing assertion; no test-owned query outlives it.
      harness().end();
      await turn.catch(() => {});
      session.dispose();
      await session.closed();
    }
  },
);

it("returns early steers after an attachment failure and releases its lease", async () => {
  const { hasActiveSession } = await import("./claudeStoreLease");
  const configDir = "/accounts/attachment-failure";
  const session = await scriptedClaudeFactory({
    configDir,
    query: () => {
      throw new Error("Client could not start.");
    },
  }).open(codingSpec({ binding: { backend: "claude", accountId: "claude" }, cwd: "/worktree" }));
  const turn = session.prompt("Start the work.");
  await session.steer("Keep this instruction.");
  await expect(turn).rejects.toThrow("Client could not start.");
  expect(session.isStreaming()).toBe(false);
  expect(session.takeUndeliveredSteers()).toEqual(["Keep this instruction."]);
  expect(session.takeUndeliveredSteers()).toEqual([]);
  expect(hasActiveSession(configDir)).toBe(false);
  session.dispose();
  await session.closed();
});

// Intent: row 7 of the implicit state machine audit - a resumed session
// whose transcript copy cannot be read hands its hold on the account's
// store back, or every later renewal stands down until a restart.
it("releases its lease when a resumed session's transcript copy cannot be read", async () => {
  const { hasActiveSession } = await import("./claudeStoreLease");
  const configDir = scratchDir("infinitary-claude-unreadable-copy-");
  const recordDir = scratchDir("infinitary-claude-unreadable-record-");
  const cwd = "/worktree";
  const recorded = "0b7e3a52-5f1c-4c7e-9d3a-2f6b8e1c4a90";
  // The client's transcript, so the session resumes, and the app's copy of
  // it, which cannot be read: its mode refuses this account on a Mac or
  // Linux, and on Windows, which keeps no modes, another holder locks its bytes.
  const line = `${JSON.stringify({ type: "assistant", uuid: "a1", message: { model: "claude-opus-5-5", content: [] } })}\n`;
  const project = join(configDir, "projects", encodeClaudeProjectDir(cwd));
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, `${recorded}.jsonl`), line);
  const copy = join(recordDir, `${recorded}.jsonl`);
  writeFileSync(copy, line);
  const onWindows = process.platform === "win32";
  // Registered with Vitest, so a timed-out run hands the lock back too.
  if (onWindows) onTestFinished(lockedOnWindows(copy));
  else {
    chmodSync(copy, 0o000);
    onTestFinished(() => chmodSync(copy, 0o600));
  }
  // A client that starts fails the prompt at once, so a session that reads
  // past the copy fails this case rather than waiting out its timeout.
  const query = vi.fn(() => {
    throw new Error("The client started.");
  });
  const session = await scriptedClaudeFactory({ configDir, query }).open(
    codingSpec({
      binding: { backend: "claude", accountId: "claude" },
      cwd,
      recordDir,
      resume: { backend: "claude", sessionId: recorded },
    }),
  );
  onTestFinished(async () => {
    session.dispose();
    await session.closed();
  });
  await expect(session.prompt("Carry on.")).rejects.toThrow(onWindows ? /EBUSY/ : /EACCES/);
  expect(query).not.toHaveBeenCalled();
  expect(hasActiveSession(configDir)).toBe(false);
});

it("safe-stops before sending a starting prompt and returns its early steer", async () => {
  const { StoppedBeforeStartError } = await import("../session/session");
  const { factory, attachments } = scriptedClaudeQuery({ onInput: () => {} });
  const session = await scriptedClaudeFactory({
    configDir: "/accounts/starting-safe-stop",
    query: factory,
  }).open(codingSpec({ binding: { backend: "claude", accountId: "claude" }, cwd: "/worktree" }));
  const turn = session.prompt("Start the work.");
  const rejected = expect(turn).rejects.toBeInstanceOf(StoppedBeforeStartError);
  await session.steer("Keep this instruction.");
  await expect(session.stopSafely?.()).resolves.toBe("stopped");
  await rejected;
  expect(attachments.flatMap((attachment) => attachment.inputs)).toEqual([]);
  expect(session.takeUndeliveredSteers()).toEqual(["Keep this instruction."]);
  session.dispose();
  await session.closed();
});

it("disposes a starting prompt only after interrupting the attached client", async () => {
  const { factory, harness } = scriptedClaudeQuery({
    onInput: (message, emit) => {
      emit({ type: "system", subtype: "session_state_changed", state: "running" });
      emit({ type: "user", isReplay: true, uuid: message.uuid, message: message.message });
    },
    onInterrupt: (emit) => {
      emit({ type: "result", subtype: "success", is_error: false, result: "" });
      emit({ type: "system", subtype: "session_state_changed", state: "idle" });
    },
  });
  const session = await scriptedClaudeFactory({
    configDir: "/accounts/starting-dispose",
    query: factory,
  }).open(codingSpec({ binding: { backend: "claude", accountId: "claude" }, cwd: "/worktree" }));
  const turn = session.prompt("Start the work.");
  session.dispose();
  await turn;
  await session.closed();
  expect(harness().inputs).toHaveLength(1);
  expect(harness().interrupts()).toBe(1);
  expect(harness().closed()).toBe(true);
  await expect(session.prompt("Cannot start.")).rejects.toThrow("This Claude session has ended.");
  await expect(session.steer("Cannot steer.")).rejects.toThrow("This Claude session has ended.");
});

it("settles a rejected interrupt at the host tick and remains reusable", async () => {
  const { TICK_PERIOD_MS } = await import("../orchestrator/ticker");
  let now = 0;
  const ticks = new Set<(now: number) => void>();
  const notes: string[] = [];
  const { factory, harness } = scriptedClaudeQuery({
    onInput: (message, emit) => {
      emit({ type: "system", subtype: "session_state_changed", state: "running" });
      emit({ type: "user", isReplay: true, uuid: message.uuid, message: message.message });
    },
    onInterrupt: () => {
      throw new Error("Client did not answer.");
    },
  });
  const session = await scriptedClaudeFactory({
    configDir: "/accounts/interrupt-rejection",
    query: factory,
    log: (line) => notes.push(line),
    clock: {
      now: () => now,
      register: (_name, _every, run) => {
        ticks.add(run);
        return () => {
          ticks.delete(run);
        };
      },
    },
  }).open(codingSpec({ binding: { backend: "claude", accountId: "claude" }, cwd: "/worktree" }));
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  const turn = session.prompt("Start the work.");
  await vi.waitFor(() => expect(harness().inputs).toHaveLength(1));
  await session.abort("The turn exceeded its bound.");
  expect(notes).toContain("interrupt failed: Error: Client did not answer.");
  now += TICK_PERIOD_MS;
  for (const tick of ticks) tick(now);
  await turn;
  expect(events.filter((event) => event.type === "turn_failed")).toEqual([
    { type: "turn_failed", taskId: "task-1", error: "The turn exceeded its bound." },
  ]);
  expect(events.filter((event) => event.type === "turn_closed")).toHaveLength(1);
  expect(session.isStreaming()).toBe(false);
  session.dispose();
  await session.closed();
});

it("still reports a prompt acknowledgement arriving after idle", async () => {
  const { sha256 } = await import("./claudeSessionRecord");
  const text = "Keep the recorded input notification.";
  const { factory } = scriptedClaudeQuery({
    onInput: (message, emit) => {
      emit({ type: "system", subtype: "session_state_changed", state: "running" });
      emit({ type: "result", subtype: "success", is_error: false, result: "Done." });
      emit({ type: "system", subtype: "session_state_changed", state: "idle" });
      emit({ type: "user", isReplay: true, uuid: message.uuid, message: message.message });
    },
  });
  const session = await scriptedClaudeFactory({
    configDir: "/accounts/late-acknowledgement",
    query: factory,
  }).open(codingSpec({ binding: { backend: "claude", accountId: "claude" }, cwd: "/worktree" }));
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  try {
    await session.prompt(text);
    await session.detach();
    expect(events).toContainEqual({
      type: "input_read",
      textSha256: sha256(text),
      entry: expect.stringMatching(/^id:./),
    });
  } finally {
    session.dispose();
    await session.closed();
  }
});

// A prompt the client acknowledges only once the next turn started is still read, by the order its
// owner gave it, so its rows are noted where it was saved, never on the newer prompt.
it("reports a prompt's acknowledgement arriving after the next prompt started, by its order", async () => {
  const { sha256 } = await import("./claudeSessionRecord");
  const uuids: string[] = [];
  const { factory } = scriptedClaudeQuery({
    onInput: (message, emit) => {
      uuids.push(String(message.uuid));
      emit({ type: "system", subtype: "session_state_changed", state: "running" });
      if (uuids.length === 2) {
        emit({ type: "user", isReplay: true, uuid: uuids[0], message: message.message });
        emit({ type: "user", isReplay: true, uuid: uuids[1], message: message.message });
      }
      emit({ type: "result", subtype: "success", is_error: false, result: "Done." });
      emit({ type: "system", subtype: "session_state_changed", state: "idle" });
    },
  });
  const session = await scriptedClaudeFactory({
    configDir: "/accounts/later-acknowledgement",
    query: factory,
  }).open(codingSpec({ binding: { backend: "claude", accountId: "claude" }, cwd: "/worktree" }));
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  try {
    await session.prompt("Do it.", undefined, "order-first");
    await session.prompt("Do it.", undefined, "order-second");
    expect(events.filter((event) => event.type === "input_read")).toEqual([
      {
        type: "input_read",
        textSha256: sha256("Do it."),
        entry: `id:${uuids[0]}`,
        order: "order-first",
      },
      {
        type: "input_read",
        textSha256: sha256("Do it."),
        entry: `id:${uuids[1]}`,
        order: "order-second",
      },
    ]);
  } finally {
    session.dispose();
    await session.closed();
  }
});

// The racing prompt must not be sent again if the SDK puts its replay immediately after idle.
it("keeps a joined prompt read when its replay follows idle", async () => {
  const guidance = "Check the navigation too.";
  let continueWork: (() => void) | undefined;
  let finishWork: (() => void) | undefined;
  const { factory } = scriptedClaudeQuery({
    onInput: (message, emit) => {
      if (message.message.content !== guidance) {
        continueWork = () =>
          emit({ type: "system", subtype: "session_state_changed", state: "running" });
        finishWork = () =>
          emit({ type: "system", subtype: "session_state_changed", state: "idle" });
        continueWork();
        emit({ type: "user", isReplay: true, uuid: message.uuid, message: message.message });
      }
      emit({ type: "result", subtype: "success", is_error: false, result: "The checks passed." });
      emit({ type: "system", subtype: "session_state_changed", state: "idle" });
      if (message.message.content === guidance) {
        continueWork?.();
        emit({ type: "user", isReplay: true, uuid: message.uuid, message: message.message });
      }
    },
  });
  const session = await scriptedClaudeFactory({
    configDir: "/accounts/joined-late-ack",
    query: factory,
  }).open(codingSpec({ binding: { backend: "claude", accountId: "claude" }, cwd: "/worktree" }));
  const starts: boolean[] = [];
  let settled = false;
  session.subscribe((event) => {
    if (event.type === "continuation_started") starts.push(settled);
  });
  try {
    await session.prompt("Check the footer.");
    continueWork?.();
    await vi.waitFor(() => expect(session.isStreaming()).toBe(true));
    expect(session.promptOrJoin).toBeDefined();
    const disposition = await session.promptOrJoin?.(guidance);
    settled = true;
    expect(disposition).toBeUndefined();
    await vi.waitFor(() => expect(starts).toEqual([false, true]));
  } finally {
    finishWork?.();
    session.dispose();
    await session.closed();
  }
});

it("drains a wedged continuation's interrupted result without a new failure", async () => {
  const { TICK_PERIOD_MS } = await import("../orchestrator/ticker");
  let now = 0;
  const ticks = new Set<(now: number) => void>();
  const { factory, harness } = scriptedClaudeQuery({
    onInput: (message, emit) => {
      emit({ type: "system", subtype: "session_state_changed", state: "running" });
      emit({ type: "user", isReplay: true, uuid: message.uuid, message: message.message });
      emit({ type: "result", subtype: "success", is_error: false, result: "Done." });
      emit({ type: "system", subtype: "session_state_changed", state: "idle" });
    },
  });
  const session = await scriptedClaudeFactory({
    configDir: "/accounts/continuation-drain",
    query: factory,
    clock: {
      now: () => now,
      register: (_name, _every, run) => {
        ticks.add(run);
        return () => {
          ticks.delete(run);
        };
      },
    },
  }).open(codingSpec({ binding: { backend: "claude", accountId: "claude" }, cwd: "/worktree" }));
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  await session.prompt("Start the work.");
  harness().emit({ type: "system", subtype: "session_state_changed", state: "running" });
  await vi.waitFor(() => expect(session.isStreaming()).toBe(true));
  await session.abort();
  harness().emit({
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
    errors: ["Interrupted."],
  });
  // The buffered result has not reached the pump when this synchronous
  // tick stops the client. Its result must still classify as interrupted.
  now += TICK_PERIOD_MS;
  for (const tick of ticks) tick(now);
  await session.detach();
  expect(events.filter((event) => event.type === "turn_failed")).toEqual([]);
  expect(events.filter((event) => event.type === "continuation_ended")).toHaveLength(1);
  session.dispose();
  await session.closed();
});

// Intent: a priced first-mate result must not
// announce success before the failure that protects its runaway streak.
it("announces a failed first-mate result before its queued usage boundary", async () => {
  const call: ClaudeCallCost = {
    requestId: "req_failed_cost",
    model: "claude-haiku-4-5",
    input: 42,
    output: 7,
    cost: 0.000077,
  };
  let receive: ((report: ClaudeCallCost) => void) | undefined;
  const { factory } = scriptedClaudeQuery({
    onInput: (_message, emit) => {
      emit({
        type: "stream_event",
        event: { type: "message_start", message: { id: "msg_failed_cost", model: call.model } },
      });
      emit({
        type: "assistant",
        request_id: call.requestId,
        message: { id: "msg_failed_cost", model: call.model, content: [] },
      });
      emit({ type: "stream_event", event: { type: "message_stop" } });
      if (!receive) throw new Error("the cost receiver was not attached");
      receive(call);
      // The pinned client's synthetic output-cap error, after its last API call.
      emit({
        type: "assistant",
        error: "max_output_tokens",
        message: {
          content: [{ type: "text", text: "The response exceeded the output token maximum." }],
        },
      });
      emit({
        type: "result",
        is_error: true,
        result: "The response exceeded the output token maximum.",
        modelUsage: {
          [call.model]: { inputTokens: call.input, outputTokens: call.output, costUSD: call.cost },
        },
      });
    },
  });
  const dir = scratchDir("infinitary-claude-priced-failure-");
  const session = await scriptedClaudeFactory({
    configDir: dir,
    query: factory,
    costReportingAllowed: async () => true,
    costReports: {
      subscribe: async (_id, report) => {
        receive = report;
        return { env: {}, redact: (text) => text, close: () => {} };
      },
    },
  }).open(
    seatSpec({
      cwd: dir,
      sessionsDir: dir,
      binding: { backend: "claude", accountId: "dummy" },
      model: { provider: "anthropic-claude", id: call.model },
      tools: [],
    }),
  );
  const events: SessionEvent[] = [];
  session.subscribe((event) => events.push(event));
  try {
    await session.prompt("Summarize the result.");
    const failure = events.findIndex((event) => event.type === "turn_failed");
    expect(failure).toBeGreaterThanOrEqual(0);
    expect(events.findIndex((event) => event.type === "turn_end")).toBeGreaterThan(failure);
    expect(events.filter((event) => event.type === "turn_end" && event.usage?.cost)).toHaveLength(
      1,
    );
  } finally {
    session.dispose();
    await session.closed();
  }
});

/**
 * INF-17886's approved part, point 3: a message the client took is delivered
 * once, and one it never took is delivered again. The lines are the ones the
 * installed client was measured saying around a steer pushed as a turn closed.
 */
describe("a steer whose turn closed before the client took it", () => {
  async function closedOnASteer() {
    const inputs: { uuid?: string; message: unknown }[] = [];
    const { factory, harness } = scriptedClaudeQuery({
      onInput: (message) => inputs.push(message),
    });
    const checks: ((now: number) => void)[] = [];
    let now = 0;
    const session = await scriptedClaudeFactory({
      configDir: scratchDir("claude-tail-"),
      query: factory,
      clock: {
        now: () => now,
        register: (_name, _period, check) => {
          checks.push(check);
          return () => {};
        },
      },
    }).open(
      seatSpec({
        cwd: scratchDir("claude-tail-home-"),
        sessionsDir: scratchDir("claude-tail-record-"),
        binding: { backend: "claude", accountId: "dummy" },
        model: { provider: "anthropic-claude", id: "claude-opus-5-5" },
        tools: [],
      }),
    );
    const heard: string[] = [];
    session.subscribe((event) => heard.push(event.type));
    const took = (at: number) =>
      harness().emit({
        type: "user",
        isReplay: true,
        uuid: inputs[at]?.uuid,
        message: inputs[at]?.message,
      });
    const state = (value: "running" | "idle") =>
      harness().emit({ type: "system", subtype: "session_state_changed", state: value });
    const prompt = session.prompt("Report on the crew.");
    await vi.waitFor(() => expect(inputs).toHaveLength(1));
    state("running");
    took(0);
    harness().emit({ type: "result", subtype: "success", is_error: false, result: "Idle." });
    await vi.waitFor(() => expect(heard).toContain("turn_closed"));
    await session.steer("Is the chain sound?");
    await vi.waitFor(() => expect(inputs).toHaveLength(2));
    state("idle");
    await prompt;
    const [asked, ...more] = session.steersInQuestion?.() ?? [];
    if (!asked) throw new Error("the session named no steer in question");
    expect(more).toEqual([]);
    expect(asked.text).toBe("Is the chain sound?");
    // Asked after, it is no longer the owner's to deliver at this turn's end.
    expect(session.takeUndeliveredSteers()).toEqual([]);
    const fate: boolean[] = [];
    void asked.taken.then((taken) => fate.push(taken));
    const tick = (ms: number) => {
      now += ms;
      for (const check of checks) check(now);
    };
    return { session, harness, heard, took, state, fate, tick };
  }

  it("says it was taken once the client reads it in a turn of its own", async () => {
    const { session, heard, took, state, fate, tick } = await closedOnASteer();
    state("running");
    await vi.waitFor(() => expect(heard).toContain("continuation_started"));
    // The model can take longer than a tick to answer, and the receipt comes with its answer.
    tick(TICK_PERIOD_MS);
    expect(fate).toEqual([]);
    took(1);
    await vi.waitFor(() => expect(fate).toEqual([true]));
    session.dispose();
  });

  it("says it was not taken once the client is gone", async () => {
    const { session, harness, fate } = await closedOnASteer();
    harness().end();
    await vi.waitFor(() => expect(fate).toEqual([false]));
    session.dispose();
  });

  it("stops a client that stays idle over it for a tick, and then says it was not taken", async () => {
    const { session, harness, fate, tick } = await closedOnASteer();
    tick(TICK_PERIOD_MS - 1);
    expect(harness().closed()).toBe(false);
    tick(1);
    expect(harness().closed()).toBe(true);
    await vi.waitFor(() => expect(fate).toEqual([false]));
    session.dispose();
  });

  it("does not count a read by a client whose input has ended, whose turn nobody hears", async () => {
    const { session, harness, heard, took, state, fate } = await closedOnASteer();
    const reads = heard.filter((type) => type === "input_read").length;
    const detached = session.detach();
    state("running");
    took(1);
    harness().end();
    await detached;
    await vi.waitFor(() => expect(fate).toEqual([false]));
    expect(heard.filter((type) => type === "input_read")).toHaveLength(reads);
    session.dispose();
  });
});

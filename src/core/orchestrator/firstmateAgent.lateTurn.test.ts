import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLAUDE_MODEL,
  claudeLogin,
  setupWithFlagship,
} from "../../../tests/helpers/firstmateFlagship";
import {
  decodeContext,
  type FakeSession,
  fakeClockEachTest,
  resumeOf,
  tick,
} from "../../../tests/helpers/firstmateHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { inSeatCommands } from "../axi/appToolWords";
import { DELIVERY_CHANGES, DELIVERY_COMPACT, DELIVERY_COMPLETE } from "./contextDelivery";
import { CUT_RECOVERY } from "./contextRecovery";

/**
 * When the seat cuts (INF-18587's approved plan, on outside issue #2073): "a
 * first mate turn starts 60 minutes or more after its last request began",
 * the turn "goes on in a cut copy" with "one fresh compact state", and "if the
 * copy does not open, go on in the whole conversation". What a cut takes out
 * is the session's (`lateTurnCut.property.test.ts`).
 */

fakeClockEachTest();
afterEach(() => vi.restoreAllMocks());

const MINUTE = 60_000;

async function answered(session: FakeSession): Promise<void> {
  session.emitTurnEnd("Aye.");
  session.resolveNextPrompt();
  await tick();
}

/** A Claude seat after one answered turn, whose session can cut itself. */
async function seat() {
  let lastRequestAt: number | undefined;
  const t = setupWithFlagship({
    claudeSeat: true,
    accounts: [claudeLogin()],
    availableModels: [CLAUDE_MODEL],
    usage: { lastRequestAt: () => lastRequestAt },
  });
  t.settings.setFirstmateModel(CLAUDE_MODEL);
  t.setHeadroom(claudeLogin().id, 80);
  await t.agent.converse("hello");
  const session = t.sessions[0] as FakeSession;
  const cut = vi.fn(async () => {
    session.sessionId = "claude-cut";
    return true;
  });
  session.cutForLateTurn = cut;
  await answered(session);
  return {
    ...t,
    session,
    cut,
    quietFor: (ms: number) => {
      lastRequestAt = Date.now() - ms;
    },
    said: () => decodeContext(session.prompts.at(-1) as string),
  };
}

describe("a late first mate turn", () => {
  it("cuts 60 minutes after the last request began, and never sooner", async () => {
    const t = await seat();
    t.quietFor(60 * MINUTE - 1);
    await t.agent.converse("not yet");
    expect(t.cut).not.toHaveBeenCalled();
    expect(t.said().delivery).toBe(DELIVERY_CHANGES);
    await answered(t.session);

    t.quietFor(60 * MINUTE);
    await t.agent.converse("an hour on");
    expect(t.cut).toHaveBeenCalledTimes(1);
    expect(t.said()).toMatchObject({
      delivery: inSeatCommands(DELIVERY_COMPACT),
      recovery: inSeatCommands(CUT_RECOVERY),
    });
    expect(t.session.prompts).toHaveLength(3);
  });

  it("counts from when the request began, as the ledger keeps it", async () => {
    const t = await seat();
    await t.agent.converse("how is the crew?");
    const began = Date.now();
    t.session.emit({ type: "request_started" });
    vi.setSystemTime(began + 4 * MINUTE);
    t.session.emitTurnEnd("Idle.", { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 });
    expect(t.usages.at(-1)).toMatchObject({ requestStartedAt: began });
  });

  it("makes the copy its conversation only once the model answers in it", async () => {
    const t = await seat();
    t.settings.setFirstmateReload({ conversation: "claude:claude-session", tokens: 158_000 });
    expect(t.settings.getFirstmateSeatDigest().map((turn) => turn.seat)).toEqual([
      "claude:claude-session",
    ]);
    t.quietFor(90 * MINUTE);
    await t.agent.converse("good morning");
    expect(t.settings.getFirstmateClaudeSession()).toBe("claude-session");

    t.session.emit({ type: "late_cut", outcome: "answered" });
    expect(t.settings.getFirstmateClaudeSession()).toBe("claude-cut");
    // The summary point goes on as it was, and a move back retells none of these turns.
    expect(t.settings.getFirstmateReload()).toEqual({
      conversation: "claude:claude-cut",
      tokens: 158_000,
    });
    await answered(t.session);
    expect(t.settings.getFirstmateSeatDigest().map((turn) => turn.seat)).toEqual([
      "claude:claude-cut",
      "claude:claude-cut",
    ]);
    t.quietFor(0);
    await t.agent.converse("and now?");
    expect(t.said().delivery).toBe(DELIVERY_CHANGES);
    expect(t.said()).not.toHaveProperty("recovery");
  });

  it("opens the original again, and says its state whole, when the app restarts before an answer", async () => {
    const t = await seat();
    t.quietFor(90 * MINUTE);
    await t.agent.converse("good morning");
    // The model read the turn in the copy, and then the provider went away.
    t.session.emitTurnFailed("Overloaded");
    t.session.resolveNextPrompt();
    await tick();
    t.quietFor(0);
    await t.agent.rebind(claudeLogin().id);
    // The failed turn's message waits out its retry on the lane.
    vi.setSystemTime(Date.now() + 20 * MINUTE);
    t.agent.pokeInbox();
    await tick();
    expect(resumeOf(t.specs[1])).toEqual({ backend: "claude", sessionId: "claude-session" });
    const again = decodeContext(t.sessions[1]?.prompts[0] as string);
    expect(again.delivery).toBe(inSeatCommands(DELIVERY_COMPLETE));
    expect(again).not.toHaveProperty("recovery");
  });

  it("goes on whole after a refused copy, and does not cut that conversation again", async () => {
    const t = await seat();
    t.quietFor(90 * MINUTE);
    await t.agent.converse("good morning");
    // The session sent the same prompt to the whole conversation, where it was read.
    t.session.sessionId = "claude-session";
    t.session.emit({ type: "late_cut", outcome: "refused" });
    await answered(t.session);
    expect(t.settings.getFirstmateClaudeSession()).toBe("claude-session");
    await t.agent.converse("still quiet?");
    expect(t.cut).toHaveBeenCalledTimes(1);
    expect(t.said().delivery).toBe(DELIVERY_CHANGES);
  });

  it("says its state whole again when a refused copy held the only reading of it", async () => {
    const t = await seat();
    t.quietFor(90 * MINUTE);
    await t.agent.converse("good morning");
    t.session.sessionId = "claude-session";
    t.session.emit({ type: "late_cut", outcome: "refused", inputLost: true });
    await answered(t.session);
    await t.agent.converse("once more");
    expect(t.said().delivery).toBe(inSeatCommands(DELIVERY_COMPLETE));
    expect(t.said()).not.toHaveProperty("recovery");
  });

  it("runs the turn whole when the cut fails", async () => {
    const t = await seat();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    t.cut.mockRejectedValue(new Error("ENOSPC: no space left on device"));
    t.quietFor(90 * MINUTE);
    await t.agent.converse("good morning");
    expect(t.session.prompts).toHaveLength(2);
    expect(t.said().delivery).toBe(DELIVERY_CHANGES);
    expect(warned).toHaveBeenCalledTimes(1);
  });

  it("cuts once for messages that arrive together, and holds its files meanwhile", async () => {
    const t = await seat();
    let finish: (cut: boolean) => void = () => {};
    t.cut.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    t.quietFor(90 * MINUTE);
    const first = t.agent.converse("good morning");
    const second = t.agent.converse("are you there?");
    await vi.waitFor(() => expect(t.cut).toHaveBeenCalled());
    // The pass over words from outside keeps off the files a cut reads and writes.
    expect(t.agent.conversationBusy()).toBe(true);
    expect(t.session.prompts).toHaveLength(1);
    t.session.sessionId = "claude-cut";
    finish(true);
    await Promise.all([first, second]);
    expect(t.cut).toHaveBeenCalledTimes(1);
    expect(t.session.prompts).toHaveLength(2);
    expect([...t.session.prompts.slice(1), ...t.session.steers].join("\n")).toMatch(
      /good morning[\s\S]*are you there\?/,
    );
  });

  // INF-18513: a purge that removed the folders while the client still wrote there left a copy behind.
  it("lets a purge remove the conversations only once a cut has stopped writing", async () => {
    const t = await seat();
    let stopped: (cut: boolean) => void = () => {};
    t.cut.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          stopped = resolve;
        }),
    );
    t.quietFor(90 * MINUTE);
    const turn = t.agent.converse("good morning");
    await vi.waitFor(() => expect(t.cut).toHaveBeenCalled());
    mkdirSync(t.paths.firstmateClaudeDir, { recursive: true });
    const copy = join(t.paths.firstmateClaudeDir, "claude-cut.jsonl");
    const purge = t.agent.reset();
    // As long as many removals take, since `tick` would wait for the cut itself.
    for (let turn = 0; turn < 20; turn += 1)
      await rm(scratchDir("infinitary-late-purge-"), { recursive: true });
    mkdirSync(t.paths.firstmateClaudeDir, { recursive: true });
    writeFileSync(copy, "the cut's last write");
    stopped(false);
    await purge;
    expect(existsSync(copy)).toBe(false);
    // The message goes on in the conversation that starts after the purge.
    await vi.waitFor(() => expect(t.sessions).toHaveLength(2));
    await answered(t.sessions[1] as FakeSession);
    await turn;
  });
});

/**
 * The carry-on move (INF-17071's approved plan for #657, part carry-on-move):
 * started work whose allowance ran out carries on at its own level where it
 * runs - on another account serving its model with room first, else on the
 * model its own shape routes to now - and waits, saying when its allowance
 * resets, when only a lower level has room. Each case drives the
 * supervisor's own door (`TaskMoves.requestMove`) over the real router.
 */
import { offeringKey } from "@shared/modelSlots";
import { resetWhen } from "@shared/modelWhy";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  type FakeCrewmate,
  fakeCrewTimersEachTest,
} from "../../../tests/helpers/crewHarness";
import { grok, mini, sol, sonnet } from "../../../tests/helpers/levelPool";
import { newestRouting, startedOnGrok } from "../../../tests/helpers/startedOnGrok";
import { formatServedLocalTime } from "../prompts/timeZone";

fakeCrewTimersEachTest();

const DAY = 24 * 60 * 60 * 1000;

/** The Grok account the task runs on, spent until `resetsAt`. */
const spentGrok = (resetsAt: number) => ({
  cutOff: (accountId: string) =>
    accountId === "acct-grok"
      ? { class: "no_headroom" as const, since: Date.now(), resetsAt }
      : undefined,
  providerName: () => "xAI",
});

describe("a carry-on move", () => {
  // Plan: "otherwise route the task's own shape where it runs, shape unchanged".
  it("moves a task whose provider ran out to another provider's model at its level, keeping its work and shape", async () => {
    const h = await startedOnGrok();
    await endTurn(h.opened[0] as FakeCrewmate, h.taskId, "Started on the meter.");
    const before = h.tasks.get(h.taskId);
    h.left.set(offeringKey(grok), 0);

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer.ok).toBe(true);
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(sol)));
    await vi.waitFor(() => expect(h.opens).toHaveLength(2));
    const after = h.tasks.get(h.taskId);
    expect(after).toMatchObject({
      status: "active",
      branch: before?.branch,
      worktreeDir: before?.worktreeDir,
    });
    expect(after?.shape?.level_ask).toBeUndefined();
    expect(after?.shape?.override_model_id).toBeUndefined();
    expect(after?.shape?.premium_ask).toBeUndefined();
    expect(h.opens[1]?.model).toEqual(sol);
    const routed = newestRouting(h, h.taskId);
    expect(routed).toMatchObject({ model: offeringKey(sol), served: "high" });
    expect(routed.reasons).toContain("moved by the first mate to carry on at its level");
  });

  // Plan: "refuse in words when the served level is below the level its newest routing row served, naming the reset".
  it("waits when only a lower level has room, naming when the allowance resets, and changes nothing", async () => {
    const resetsAt = Date.now() + 7 * DAY;
    const h = await startedOnGrok({
      serveability: spentGrok(resetsAt),
    });
    await endTurn(h.opened[0] as FakeCrewmate, h.taskId, "Started on the meter.");
    for (const model of [grok, sol, sonnet]) h.left.set(offeringKey(model), 0);
    const before = h.tasks.get(h.taskId);
    const rows = newestRouting(h, h.taskId);

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer).toEqual({
      ok: false,
      text: `No model for high work can take ${before?.key} "Build the meter" now, so it stays where it runs and its allowance resets at ${formatServedLocalTime(resetsAt)}.`,
    });
    expect(h.tasks.get(h.taskId)).toMatchObject({ model: offeringKey(grok), shape: before?.shape });
    expect(newestRouting(h, h.taskId)).toEqual(rows);
    expect(h.opens).toHaveLength(1);
  });

  // Review INF-17099 (carry-on-refusal-shown): a waiting carry-on refused at the turn's end
  // writes its Activity line as a fact, worded in the reader's language.
  it("refused at the turn's end, names the level and the reset in a line worded where it is shown", async () => {
    const resetsAt = Date.now() + 7 * DAY;
    const h = await startedOnGrok({
      serveability: spentGrok(resetsAt),
    });
    h.left.set(offeringKey(grok), 0);
    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });
    expect(answer.ok).toBe(true);
    for (const model of [sol, sonnet]) h.left.set(offeringKey(model), 0);
    const key = h.tasks.get(h.taskId)?.key;

    h.opened[0]?.finishPrompt();

    await vi.waitFor(() =>
      expect(h.events).toContainEqual({
        type: "firstmate_note",
        taskId: h.taskId,
        text: `No model for high work can take ${key} "Build the meter" now, so it stays where it runs and its allowance resets at ${formatServedLocalTime(resetsAt)}.`,
        said: {
          m: "crewmateCarryOnWaitsReset",
          a: {
            level: { m: "uiSlotHigh" },
            task: `${key} "Build the meter"`,
            time: resetWhen(resetsAt, Date.now()),
          },
        },
      }),
    );
    // Review INF-17099 (carry-on-reset-day): a reset days away names its day, not only its time.
    const note = h.events.find((event) => event.type === "firstmate_note" && event.said);
    const fill = note?.type === "firstmate_note" ? note.said?.a?.time : undefined;
    expect(fill).toMatch(/, \d\d:\d\d$/);
    expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(grok));
  });

  // Plan: "when another account serves the task's model with room (AccountSelector.runOutTarget), switch the account".
  it("switches to another account serving the same model with room before routing anywhere else", async () => {
    const asked: string[][] = [];
    const h = await startedOnGrok({
      runOutTarget: (taskId, provider, from, model) => {
        asked.push([taskId, provider, from, model]);
        return "acct-grok-2";
      },
    });
    await endTurn(h.opened[0] as FakeCrewmate, h.taskId, "Started on the meter.");
    h.left.set(offeringKey(grok), 0);
    const rows = newestRouting(h, h.taskId);
    const conversation = h.tasks.get(h.taskId)?.sessionFile;
    expect(conversation).toBeTruthy();

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer.ok).toBe(true);
    expect(asked).toEqual([[h.taskId, grok.provider, "acct-grok", grok.id]]);
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.accountId).toBe("acct-grok-2"));
    await vi.waitFor(() => expect(h.opens).toHaveLength(2));
    expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(grok));
    expect(h.opens[1]).toMatchObject({ model: grok, binding: { accountId: "acct-grok-2" } });
    expect(h.specs.at(-1)).toMatchObject({ model: grok, resumeToken: conversation });
    expect(newestRouting(h, h.taskId)).toEqual(rows);
    // The switch is the asker's, named without a provider (review INF-17099).
    const key = h.tasks.get(h.taskId)?.key;
    expect(h.tasks.timeline(h.taskId).map((event) => [event.actor, event.text])).toContainEqual([
      "firstmate",
      `${key} "Build the meter" moved to acct-grok-2; it keeps its conversation.`,
    ]);
  });

  // docs/inbox.md: a move asked for this task answers a crash hold; an account switch the host made keeps it.
  it("answers a crash hold when its account way switches, as any move asked for the task does", async () => {
    const h = await startedOnGrok({ runOutTarget: () => "acct-grok-2" });
    await endTurn(h.opened[0] as FakeCrewmate, h.taskId, "Started on the meter.");
    const held = h.inbox.enqueue(h.taskId, "Run the release checklist.");
    for (let end = 0; end < 2; end += 1) {
      h.inbox.markDelivered([held]);
      h.inbox.releaseCut([held], { unexpected: true });
    }
    expect(h.inbox.stuck(h.taskId)).toMatchObject({ crashes: 2 });

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer.ok).toBe(true);
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.accountId).toBe("acct-grok-2"));
    expect(h.inbox.stuck(h.taskId)).toBeUndefined();
  });

  // Plan: the account way comes first at the turn's end too, and the switch waits on the record, so a quit keeps it.
  it("asked while the turn runs with another account there, waits on the record and switches the account once the turn ends", async () => {
    const h = await startedOnGrok({ runOutTarget: () => "acct-grok-2" });
    h.left.set(offeringKey(grok), 0);
    const rows = newestRouting(h, h.taskId);

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer.ok).toBe(true);
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toMatchObject({
      by: "firstmate",
      carryOn: true,
    });
    expect(h.tasks.get(h.taskId)?.accountId).toBe("acct-grok");
    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.accountId).toBe("acct-grok-2"));
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.shape?.model_switch).toBeUndefined());
    expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(grok));
    expect(h.opens[1]).toMatchObject({ model: grok, binding: { accountId: "acct-grok-2" } });
    expect(newestRouting(h, h.taskId)).toEqual(rows);
  });

  // Review INF-17099: a switch refused at the turn's end routes the task's own shape instead of waiting.
  it("routes at its level once the turn ends when the account switch there is refused", async () => {
    const h = await startedOnGrok({
      runOutTarget: () => "acct-grok-2",
      allowsTask: (accountId) => accountId !== "acct-grok-2",
    });
    h.left.set(offeringKey(grok), 0);

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer.ok).toBe(true);
    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(sol)));
    expect(h.tasks.get(h.taskId)?.accountId).not.toBe("acct-grok-2");
    expect(newestRouting(h, h.taskId).reasons).toContain(
      "moved by the first mate to carry on at its level",
    );
  });

  // A carry-on asked mid-turn waits on the record and runs by the same rule at the turn's end.
  it("asked while the turn runs, waits on the record and carries on at its level once the turn ends", async () => {
    const h = await startedOnGrok();
    h.left.set(offeringKey(grok), 0);
    h.left.set(offeringKey(mini), 95);

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer.ok).toBe(true);
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toMatchObject({
      by: "firstmate",
      carryOn: true,
    });
    h.left.set(offeringKey(sol), 0);
    h.left.set(offeringKey(sonnet), 30);
    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(sonnet)));
    const routed = newestRouting(h, h.taskId);
    expect(routed).toMatchObject({ served: "high" });
    expect(routed.reasons).toContain("moved by the first mate to carry on at its level");
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toBeUndefined();
  });

  // Goal (4): the move's line names the spent allowance and its reset, as a fact worded where it is shown.
  it("names the allowance it moved off and its reset, as a saved fact", async () => {
    const resetsAt = Date.now() + 7 * DAY;
    const h = await startedOnGrok({ serveability: spentGrok(resetsAt) });
    await endTurn(h.opened[0] as FakeCrewmate, h.taskId, "Started on the meter.");
    h.left.set(offeringKey(grok), 0);

    const answer = await h.supervisor.turns.unstick(h.taskId, "move");

    expect(answer.ok).toBe(true);
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(sol)));
    const moved = h.tasks.timeline(h.taskId).find((event) => event.data?.moved !== undefined);
    expect(moved).toMatchObject({
      actor: "firstmate",
      text: expect.stringMatching(/: xAI's allowance is used up until .+$/),
      data: {
        said: {
          m: "crewmateSpentMove",
          a: {
            move: { m: "crewmateModelSwitchedProviderFirstmate" },
            spent: {
              m: "crewmateSpentUntil",
              a: { provider: "xAI", time: resetWhen(resetsAt, Date.now()) },
            },
          },
        },
      },
    });
  });

  // Goal (1): the hold a carry-on answers is kept with one asked mid-turn, so its line still names it at the turn's end.
  it("asked mid-turn, keeps the allowance it moves off for the line at the turn's end", async () => {
    const resetsAt = Date.now() + 7 * DAY;
    let spent = true;
    const standing = spentGrok(resetsAt);
    const h = await startedOnGrok({
      serveability: {
        ...standing,
        cutOff: (accountId) => (spent ? standing.cutOff(accountId) : undefined),
      },
    });
    h.left.set(offeringKey(grok), 0);

    const answer = await h.supervisor.turns.unstick(h.taskId, "move");

    expect(answer.ok).toBe(true);
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toMatchObject({
      carryOn: true,
      ranOut: { provider: "xAI", resetsAt },
    });
    spent = false;
    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(sol)));
    expect(h.tasks.timeline(h.taskId).map((event) => event.text)).toContainEqual(
      expect.stringMatching(/ to .+: xAI's allowance is used up until .+$/),
    );
  });

  it("names the allowance on the line of a switch to another account too", async () => {
    const h = await startedOnGrok({
      serveability: spentGrok(Date.now() + 7 * DAY),
      runOutTarget: () => "acct-grok-2",
    });
    await endTurn(h.opened[0] as FakeCrewmate, h.taskId, "Started on the meter.");

    await h.supervisor.turns.unstick(h.taskId, "move");

    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.accountId).toBe("acct-grok-2"));
    const key = h.tasks.get(h.taskId)?.key;
    expect(h.tasks.timeline(h.taskId).map((event) => event.text)).toContainEqual(
      expect.stringMatching(
        new RegExp(
          `^${key} "Build the meter" moved to acct-grok-2; it keeps its conversation. xAI's allowance is used up until .+\\.$`,
        ),
      ),
    );
  });

  // Goal (1): "refusals name what passes".
  it("refuses a restart on a spent allowance, naming the move that passes, and opens nothing", async () => {
    const h = await startedOnGrok({ serveability: spentGrok(Date.now() + 7 * DAY) });
    await endTurn(h.opened[0] as FakeCrewmate, h.taskId, "Started on the meter.");

    const answer = await h.supervisor.turns.unstick(h.taskId, "restart");

    expect(answer.ok).toBe(false);
    expect(answer.text).toContain("unstick move carries it on at its level");
    expect(h.opens).toHaveLength(1);
  });
});

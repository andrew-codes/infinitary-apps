/**
 * Outside issue #1350: the app refused a custom connection's reply by its own
 * text and tool rules, asked again every fifteen minutes with no end, and said
 * only that the server's reply was unsupported. The ask: stop retrying a
 * refusal that can only repeat, and say which limit or rule was met
 * (docs/inbox.md, "Stuck at its provider"). A real CrewSupervisor and its
 * inbox; the stand-in session fails with the reader's own error.
 */
import { recordAttentionOf } from "@shared/recordAttention";
import { atProviderWords, workPostureLabel } from "@shared/workPosture";
import { describe, expect, it } from "vitest";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import {
  failTurn,
  idleLadderHarness,
  minutes,
  settle,
} from "../../../tests/helpers/idleLadderHarness";
import { CustomReplyRefusedError } from "../pi/customApiReplyRefused";
import { ActivityStore } from "../storage/activityStore";
import type { TaskRecord } from "../storage/taskRecords";
import { recentFeed } from "../tasks/taskFeed";
import { TaskProtocol } from "../tasks/taskProtocol";
import { TaskTimeline } from "../tasks/taskTimeline";

fakeCrewTimersEachTest();

type End = { error: string; replyRefused?: { rule: string; conversation?: true } };
const refusedBy = (...met: ConstructorParameters<typeof CustomReplyRefusedError>): End => {
  const { message, rule, conversation } = new CustomReplyRefusedError(...met);
  return { error: message, replyRefused: { rule, ...(conversation ? { conversation } : {}) } };
};
/** How a turn can end. `final`: no later try can pass, so one is enough. */
const ENDS: Record<string, End & { final?: true }> = {
  "a name over the limit": refusedBy("tool-name-long"),
  "a call with no id": refusedBy("call-id-empty"),
  "tools never offered": { ...refusedBy("tool-not-offered"), final: true },
  "a refused conversation": { ...refusedBy("call-id-reused", true), final: true },
  "an outage": { error: "upstream 529 overloaded" },
};

describe("a crewmate whose custom connection's reply the app refuses", () => {
  const { clock, stopped, sweepWhenDue } = idleLadderHarness();
  const stuckWakes = (ops: string[]) => ops.filter((op) => op.includes("is stuck on its custom"));

  async function steered() {
    const harness = await stopped();
    await harness.supervisor.steer.steerCrewmate(harness.taskId, "carry on with the handoff");
    await settle();
    return harness;
  }
  const fail = (harness: Awaited<ReturnType<typeof stopped>>, { error, replyRefused }: End) =>
    failTurn(harness.crewmate, harness.taskId, error, replyRefused ? { replyRefused } : {});

  /** The task's record as a window reads it: what stands at its top, and its Activity lines. */
  function record({ tasks, supervisor, taskId }: Awaited<ReturnType<typeof stopped>>) {
    const protocol = new TaskProtocol({
      tasks,
      workPosture: (task) => supervisor.postures.workPosture(task),
      repos: { get: () => undefined },
      cards: { listOpen: () => [], snapshot: () => [] },
      broadcastEvent: () => {},
      emit: () => {},
      now: () => clock.now,
      timeline: new TaskTimeline({ tasks }),
    });
    const detail = protocol.detail(taskId);
    protocol.dispose();
    return {
      attention: recordAttentionOf(detail, clock.now),
      lines: (detail.timeline ?? []).map(({ entry }) => entry.summary),
    };
  }

  it("stops after the third reply refused by one rule and says the rule, never the provider", async () => {
    const harness = await steered();
    const { crewmate, taskId, tasks, inbox, ops } = harness;
    const prompts = crewmate.promptCalls.length;
    for (let tries = 1; tries <= 3; tries++) {
      if (tries > 1) await sweepWhenDue(harness, taskId);
      await fail(harness, refusedBy("tool-name-long"));
    }
    expect(crewmate.promptCalls).toHaveLength(prompts + 2);
    expect(
      workPostureLabel(harness.supervisor.postures.workPosture(tasks.get(taskId) as TaskRecord)),
    ).toBe(atProviderWords("stuck"));
    expect(
      recentFeed(tasks, new ActivityStore(harness.db), 200)
        .filter((line) => line.taskKey === tasks.get(taskId)?.key)
        .at(-1)?.text,
    ).toMatch(
      /^Stuck at its provider: the model called a tool by a name over 64 characters, the most Infinitary accepts, 3 tries in a row since .+ - the app stopped retrying, and your first mate is choosing what to do$/,
    );
    const [wake, ...more] = stuckWakes(ops);
    expect(more).toEqual([]);
    expect(wake).toContain(
      "the app itself refused its model's reply by one rule, 3 times in a row",
    );
    expect(wake).toContain("a tool by a name over 64 characters, the most Infinitary accepts");
    expect(wake).toContain("infinitary-crew-axi steer with new words");
    expect(wake).not.toContain("the provider refused");
    expect(record(harness).attention).toMatchObject({
      title: "Stuck at its provider",
      guidance:
        "Another try would likely be refused again, so the app stopped retrying and keeps the messages still waiting. Your first mate is choosing whether to restart the task in a new conversation or move it to another model.",
    });
    // The guidance is kept, and the task is still open to move or restart.
    expect(inbox.allFor(taskId)).toHaveLength(1);
    expect(tasks.get(taskId)?.status).toBe("active");
  });

  it("stops at once on a conversation it cannot send, and a restart goes on with the kept words", async () => {
    const harness = await steered();
    const { crewmate, taskId, tasks, supervisor, inbox, ops } = harness;
    await fail(harness, refusedBy("call-id-reused", true));
    expect(inbox.stuck(taskId)).toMatchObject({ refusals: 1 });
    const [wake] = stuckWakes(ops);
    expect(wake).toContain("a tool call id it had already used in this conversation");
    expect(wake).toContain("No later try in that conversation can pass");
    expect(wake).toContain(
      `infinitary-task-axi update task ${tasks.get(taskId)?.key} unstick restart`,
    );
    // New words would join the conversation no request can carry.
    expect(wake).not.toContain("infinitary-crew-axi steer");
    expect(await supervisor.turns.unstick(taskId, "restart")).toMatchObject({ ok: true });
    await settle();
    const reopened = crewmate.promptCalls.at(-1);
    expect(reopened).toContain("carry on with the handoff");
    // One refusal, and the app's own: neither the crewmate nor its record hears of a provider's.
    expect(reopened).toContain(
      "another try in your earlier conversation would likely have been refused again",
    );
    expect(reopened).not.toMatch(/provider (kept refusing|refused)/);
    const { lines } = record(harness);
    expect(lines).toContain(
      "the first mate restarted it in a new conversation, because another try in the earlier one would likely be refused again; the earlier one is kept",
    );
    expect(lines.join("\n")).not.toMatch(/provider (kept refusing|refused)/);
  });

  /** The rule over every order of four endings: a lane stops after three refusals in a row by one rule, or one no later try can pass, and waits for someone; anything else is tried again. */
  it("tries again exactly until then, in every order of four endings", async () => {
    const LENGTH = 4;
    const names = Object.keys(ENDS);
    const wrong: string[] = [];
    /** Orders that stopped early: every longer one that starts so is the same run. */
    const over = new Set<string>();
    let checked = 0;
    for (let n = 0; n < names.length ** LENGTH; n++) {
      const order = Array.from(
        { length: LENGTH },
        (_, at) =>
          names[Math.floor(n / names.length ** (LENGTH - 1 - at)) % names.length] as string,
      );
      if (order.some((_, at) => over.has(order.slice(0, at + 1).join(" > ")))) continue;
      const harness = await steered();
      const { crewmate, taskId, inbox, supervisor } = harness;
      let last = "";
      let inARow = 0;
      let stopped = false;
      for (const [at, name] of order.entries()) {
        const end = ENDS[name] as (typeof ENDS)[string];
        await fail(harness, end);
        inARow = end.replyRefused ? (name === last ? inARow + 1 : 1) : 0;
        last = name;
        stopped = end.final === true || inARow === 3;
        const before = crewmate.promptCalls.length;
        clock.now += minutes(60);
        await supervisor.watch.sweepInbox(clock.now);
        await settle();
        const tried = crewmate.promptCalls.length - before;
        if (tried !== (stopped ? 0 : 1) || Boolean(inbox.stuck(taskId)) !== stopped)
          wrong.push(`${order.join(" > ")}: ${name} was followed by ${tried} tries`);
        if (stopped) {
          over.add(order.slice(0, at + 1).join(" > "));
          break;
        }
      }
      checked++;
    }
    expect(wrong).toEqual([]);
    // Two endings stop at once: 2, then 3 x 2, then 9 x 2 orders end on one, 2 end on a third
    // refusal in a row, and the other 25 of three go on to each of 5 endings.
    expect(checked).toBe(2 + 6 + 18 + 2 + 125);
  }, 60_000);
});

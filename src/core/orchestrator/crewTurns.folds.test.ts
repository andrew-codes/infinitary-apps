/**
 * When a crewmate hears that its conversation folded into a summary, past
 * the plain next turn (`crewTurns.test.ts`): a fold inside a running turn,
 * and a fold no input told before the conversation reopened. INF-8378
 * pick 3, and the captain's answers on its review (INF-8392): "Send the
 * line into the running turn when it folds" and "Save the untold fold on
 * the task record until it is told".
 */

import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";

fakeCrewTimersEachTest();

const FOLDED = "Your conversation was folded into a summary since your last input";

/** The session's word that it read `text`, as Pi's and Claude's sessions say it. */
const readOf = (text: string) => ({
  type: "input_read" as const,
  textSha256: createHash("sha256").update(text).digest("hex"),
});

async function foldingTask() {
  const saved = join(scratchDir("crew-fold"), "s1.jsonl");
  writeFileSync(saved, "");
  const crewmate = fakeCrewmate({ resume: { backend: "pi", sessionFile: saved } });
  const h = setup(crewmate);
  const { taskId } = await h.supervisor.intake.commission({
    title: "Fix the meter",
    intent: intentOf("Make the press meter count every press."),
  });
  await tick();
  const folds = () => crewmate.steers.filter((steer) => steer.text.includes(FOLDED));
  return { h, crewmate, saved, taskId, folds };
}

describe("a fold inside a running turn", () => {
  it.each([
    ["Pi's fold before the turn's next response", "goes-on"],
    ["Claude's fold, which cannot say whether the turn goes on", "unknown"],
  ] as const)(
    "steers the line into the turn once for %s, and the next turn carries none",
    async (_name, turn) => {
      const { h, crewmate, taskId, folds } = await foldingTask();
      crewmate.emit({ type: "request_started" });
      crewmate.emit({ type: "context_compacted", turn });
      await tick();
      expect(folds()).toHaveLength(1);
      expect(folds()[0]?.text).toContain(`tasks (key ${h.tasks.get(taskId)?.key})`);
      // The turn's next request reads it.
      crewmate.emit(readOf(folds()[0]?.text ?? ""));
      crewmate.emit({ type: "request_started" });
      crewmate.finishPrompt();
      await tick();
      await h.supervisor.steer.steerCrewmate(taskId, "Report when the meter passes.");
      await tick();
      expect(crewmate.promptCalls.at(-1)).not.toContain(FOLDED);
      expect(folds()).toHaveLength(1);
    },
  );

  // INF-16001's approved plan, answer `rules`: a task's folders ride its messages, so its prompt is
  // the same for every task, and a summary that drops them leaves the rest of the turn none.
  it("names the task's folders with the line, so the turn it goes on with still has them", async () => {
    const { h, crewmate, taskId, folds } = await foldingTask();
    const evidence = `Your evidence folder is ${join(h.paths.crewmatesDir, taskId, "evidence")}`;
    expect(crewmate.servedPrompts.at(-1)).toContain(evidence);
    crewmate.emit({ type: "request_started" });
    crewmate.emit({ type: "context_compacted", turn: "goes-on" });
    await tick();
    expect(folds()).toHaveLength(1);
    expect(folds()[0]?.text).toContain(evidence);
  });

  it("steers the line ahead of the steers still queued where the session can", async () => {
    const { crewmate, folds } = await foldingTask();
    const first: string[] = [];
    crewmate.steerFirst = async (text) => {
      first.push(text);
    };
    crewmate.emit({ type: "request_started" });
    crewmate.emit({ type: "context_compacted", turn: "goes-on" });
    await tick();
    expect(first).toHaveLength(1);
    expect(first[0]).toContain(FOLDED);
    expect(folds()).toHaveLength(0);
  });

  // Outside issue #1509: Pi retries an overflow once per input it reads, and
  // a line steered after each retry fold let a turn that never fits fold
  // without end.
  it("steers one line after Pi's retry folds, and tells the next one on the next turn (#1509)", async () => {
    const { h, crewmate, taskId, folds } = await foldingTask();
    crewmate.emit({ type: "request_started" });
    crewmate.emit({ type: "context_compacted", turn: "goes-on", retry: true });
    await tick();
    expect(folds()).toHaveLength(1);
    crewmate.emit(readOf(folds()[0]?.text ?? ""));
    crewmate.emit({ type: "request_started" });
    crewmate.emit({ type: "context_compacted", turn: "goes-on", retry: true });
    await tick();
    expect(folds()).toHaveLength(1);
    crewmate.finishPrompt();
    await tick();
    await h.supervisor.steer.steerCrewmate(taskId, "Report when the meter passes.");
    await tick();
    expect(crewmate.promptCalls.at(-1)).toContain(FOLDED);
  });

  it("steers a retry fold's line again once the crewmate made a tool call since the last (#1509)", async () => {
    const { crewmate, taskId, folds } = await foldingTask();
    crewmate.emit({ type: "request_started" });
    crewmate.emit({ type: "context_compacted", turn: "goes-on", retry: true });
    await tick();
    crewmate.emit(readOf(folds()[0]?.text ?? ""));
    crewmate.emit({ type: "request_started" });
    crewmate.emit({ type: "tool_start", taskId, callId: "c1", toolName: "bash" });
    crewmate.emit({ type: "request_started" });
    crewmate.emit({ type: "context_compacted", turn: "goes-on", retry: true });
    await tick();
    expect(folds()).toHaveLength(2);
  });

  it("tells the line on the next turn when a request began before the steer was taken and the turn ended without it", async () => {
    const { h, crewmate, taskId, folds } = await foldingTask();
    crewmate.emit({ type: "request_started" });
    await h.supervisor.steer.steerCrewmate(taskId, "Count the long presses too.");
    await tick();
    crewmate.emit({ type: "request_started" });
    crewmate.holdSteers();
    crewmate.emit({ type: "context_compacted", turn: "goes-on" });
    await tick();
    expect(folds()).toHaveLength(1);
    // Pi's retry after the fold, or Claude's next step, began before the
    // queued line was taken; the turn then ends with it untaken.
    crewmate.emit({ type: "request_started" });
    crewmate.finishPrompt();
    await tick();
    await h.supervisor.steer.steerCrewmate(taskId, "Report when the meter passes.");
    await tick();
    const next = crewmate.promptCalls.at(-1) ?? "";
    expect(next.split(FOLDED)).toHaveLength(2);
    expect(next).not.toContain("Count the long presses too.");
  });

  it("leaves a fold after the turn's last request to the next turn, steering nothing", async () => {
    const { h, crewmate, taskId, folds } = await foldingTask();
    crewmate.emit({ type: "request_started" });
    crewmate.emit({ type: "context_compacted" });
    await tick();
    expect(folds()).toHaveLength(0);
    crewmate.finishPrompt();
    await tick();
    await h.supervisor.steer.steerCrewmate(taskId, "Report when the meter passes.");
    await tick();
    expect(crewmate.promptCalls.at(-1)).toContain(FOLDED);
  });

  it("tells a steered line no request took on the next turn, never handing it back as guidance", async () => {
    const { h, crewmate, taskId, folds } = await foldingTask();
    crewmate.emit({ type: "request_started" });
    // The first mate's steer reached the running turn and was read.
    await h.supervisor.steer.steerCrewmate(taskId, "Count the long presses too.");
    await tick();
    crewmate.emit({ type: "request_started" });
    // The turn takes no further steer before it ends.
    crewmate.holdSteers();
    crewmate.emit({ type: "context_compacted", turn: "goes-on" });
    await tick();
    expect(folds()).toHaveLength(1);
    crewmate.finishPrompt();
    await tick();
    await h.supervisor.steer.steerCrewmate(taskId, "Report when the meter passes.");
    await tick();
    const next = crewmate.promptCalls.at(-1) ?? "";
    expect(next.split(FOLDED)).toHaveLength(2);
    expect(next).toContain("Report when the meter passes.");
    // The read steer is not mistaken for the untaken line and served again.
    expect(next).not.toContain("Count the long presses too.");
  });
});

describe("a fold no input told before the conversation reopened", () => {
  it("is told once on the first turn after the reopen, as weighed before it, and not on the turn after it", async () => {
    const { h, crewmate, saved, taskId } = await foldingTask();
    crewmate.emit({ type: "request_started" });
    // Pi's fold after the turn's last request: the next input would tell it.
    crewmate.emit({ type: "context_compacted" });
    crewmate.finishPrompt();
    await tick();
    await h.supervisor.disposeAll();

    const boot = fakeCrewmate({ resume: { backend: "pi", sessionFile: saved } });
    const fresh = reboot(
      h,
      vi.fn(async () => boot),
    );
    // A line's order is weighed before the conversation opens (`candidateFrameBytes`), with the
    // fold line the reopen then tells.
    const weighed = fresh.sessions.foldToTellOnOpen(taskId) ?? "";
    expect(weighed).toContain(FOLDED);
    await fresh.steer.steerCrewmate(taskId, "Carry on with the meter.");
    await tick();
    const first = boot.promptCalls.at(-1) ?? "";
    expect(first).toContain(weighed);
    expect(first).toContain(saved);
    boot.emit({ type: "request_started" });
    boot.finishPrompt();
    await tick();
    await fresh.steer.steerCrewmate(taskId, "Report when the meter passes.");
    await tick();
    expect(boot.promptCalls.at(-1)).not.toContain(FOLDED);
    await fresh.disposeAll();
  });

  it("is not told again after a reopen once a turn before it read the line", async () => {
    const { h, crewmate, saved, taskId } = await foldingTask();
    crewmate.emit({ type: "request_started" });
    crewmate.emit({ type: "context_compacted" });
    crewmate.finishPrompt();
    await tick();
    await h.supervisor.steer.steerCrewmate(taskId, "Count the long presses too.");
    await tick();
    expect(crewmate.promptCalls.at(-1)).toContain(FOLDED);
    crewmate.emit({ type: "request_started" });
    crewmate.finishPrompt();
    await tick();
    await h.supervisor.disposeAll();

    const boot = fakeCrewmate({ resume: { backend: "pi", sessionFile: saved } });
    const fresh = reboot(
      h,
      vi.fn(async () => boot),
    );
    expect(fresh.sessions.foldToTellOnOpen(taskId)).toBeUndefined();
    await fresh.steer.steerCrewmate(taskId, "Carry on with the meter.");
    await tick();
    expect(boot.promptCalls.at(-1)).not.toContain(FOLDED);
    await fresh.disposeAll();
  });

  it("is not told to a conversation that started over", async () => {
    const { h, crewmate, taskId } = await foldingTask();
    crewmate.emit({ type: "request_started" });
    crewmate.emit({ type: "context_compacted" });
    crewmate.finishPrompt();
    await tick();
    await h.supervisor.disposeAll();

    // The reopen could not open the old conversation and began a new one.
    const other = join(scratchDir("crew-fold"), "s2.jsonl");
    writeFileSync(other, "");
    const boot = fakeCrewmate({
      sessionId: "s2",
      resume: { backend: "pi", sessionFile: other },
    });
    const fresh = reboot(
      h,
      vi.fn(async () => boot),
    );
    await fresh.steer.steerCrewmate(taskId, "Carry on with the meter.");
    await tick();
    expect(boot.promptCalls.at(-1)).not.toContain(FOLDED);
    await fresh.disposeAll();
  });
});

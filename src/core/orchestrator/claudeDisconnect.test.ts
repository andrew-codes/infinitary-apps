import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";

fakeCrewTimersEachTest();

// Disconnect finding 1: a running turn must not ask to restore the account the person removed.
it.each(["success", "signed_out", "unclassified", "no replacement"])(
  "moves at the idle boundary and retries only a failed turn (%s)",
  async (outcome) => {
    const model = { provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5" };
    const first = fakeCrewmate({ model });
    const next = fakeCrewmate({ model });
    const { supervisor, tasks, ops, cards, specs } = setup(first, {
      routedModel: model,
      crewmates: [next],
      accounts: {
        selectForSpawn: () => "max",
        reselectForResume: (_id, accountId) => ({
          ...(accountId ? { accountId } : {}),
          changed: false,
        }),
        labelOf: (id) => id,
      },
    });
    const { taskId, started } = await supervisor.intake.commission({
      title: "Fix the login timeout",
      intent: intentOf("Fix the login timeout."),
    });
    await started;
    await vi.waitFor(() => expect(first.promptCalls).toHaveLength(1));
    const token = tasks.get(taskId)?.sessionFile;
    supervisor.moves.noteDisconnect(taskId);
    if (outcome !== "no replacement") {
      const answer = await supervisor.moves.switchAccount(taskId, "pro", {
        fromLabel: "max",
        disconnect: true,
        queueIfBusy: true,
      });
      expect(answer.ok).toBe(true);
    }
    expect(tasks.get(taskId)?.accountId).toBe("max");
    if (outcome !== "success")
      first.emit({
        type: "turn_failed",
        taskId,
        error: "Not logged in · Please run /login",
        ...(outcome === "signed_out" ? { cutOff: { class: "signed_out" as const } } : {}),
      });
    await endTurn(first, taskId, outcome === "success" ? "I fixed the timeout." : undefined);
    expect(ops.join("\n")).not.toContain("Not logged in");
    expect(cards()).toHaveLength(0);
    if (outcome === "no replacement") {
      expect(tasks.get(taskId)?.accountId).toBe("max");
      expect(next.promptCalls).toHaveLength(0);
      return;
    }
    await vi.waitFor(() => expect(tasks.get(taskId)?.accountId).toBe("pro"));
    if (outcome !== "success") await vi.waitFor(() => expect(next.promptCalls).toHaveLength(1));
    else expect(next.promptCalls).toHaveLength(0);
    expect(specs.at(-1)?.resumeToken).toBe(token);

    expect(
      tasks
        .timeline(taskId)
        .some(
          (e) =>
            e.actor === "host" &&
            e.text.includes("pro") &&
            e.text.includes("keeps its conversation"),
        ),
    ).toBe(true);
  },
);

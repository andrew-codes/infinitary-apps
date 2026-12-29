import { expect, it } from "vitest";
import { CUT_CLOCK } from "../scripts/evals/heartbeatHandoffs";
import { evaluation } from "../scripts/evals/heartbeatRecovery";
import { heartbeatInventory } from "../src/core/orchestrator/heartbeatHandoffs";
import { FIRST_LOOK_MS } from "../src/core/orchestrator/standstill";
import { scratchDir } from "./helpers/scratchDirs";

async function fixture(id: string) {
  return evaluation.host(
    evaluation.cases.find((c) => c.id === `product-${id}`)!,
    scratchDir("handoff-recovery-"),
    { provider: "openai-codex", id: "fixture" },
    [],
  );
}

it("lists the failed pair, with the request it serves, two hours after what it waited for closed", async () => {
  const host = await fixture("failed-starts");
  try {
    const pair = [host.tasks.get(host.ids.FIRST!)!, host.tasks.get(host.ids.SECOND!)!];
    const thread = host.supervisor.askEnding.thread("request")!;
    expect(host.supervisor.askEnding.listedWork(thread)).toHaveLength(5);
    expect(host.supervisor.askEnding.state(thread).kind).toBe("working");
    const read = (at: number) =>
      heartbeatInventory(
        {
          ...host,
          ending: host.supervisor.askEnding,
          waits: host.supervisor.waits,
          capacity: { plans: () => [], computers: () => [] },
        },
        at,
      );
    // Both starts failed 195 minutes before the cut, and the base they waited for merged 61 before it.
    const due = CUT_CLOCK - 61 * 60_000 + FIRST_LOOK_MS;
    expect(read(due - 1).due).toBe(false);
    expect(read(due).due).toBe(true);
    const text = read(due).text();
    expect(text).toContain("rows[2]");
    for (const task of pair) expect(text).toContain(`task: ${task.key}`);
    expect(text).toContain("open_asks[1]: request");
    expect(text).toContain("The chosen computer does not hold the approved base.");
    for (const task of pair)
      host.supervisor.cards.put({
        id: `placement-${task.id}`,
        taskId: task.id,
        author: "crewmate",
        status: "ready",
        priority: 0,
        title: "Repair placement",
        body: "<p>Choose where to run the approved repair.</p>",
        meta: "",
        actions: [
          { id: "wait", label: "Wait for the approved base", default: true },
          { id: "change", label: "Choose another computer" },
        ],
        createdAt: CUT_CLOCK,
      });
    // A card up for each makes them one row, the captain's.
    expect(read(due).text()).toContain("rows[1]");
    expect(read(due).text()).toContain("waits_for:");
    for (const card of host.supervisor.cards
      .snapshot()
      .filter((c) => c.id.startsWith("placement-")))
      host.supervisor.cards.resolve(card, "change", "change");
    host.tasks.capture.markAnswered("request", null);
    expect(read(due).text()).not.toContain("open_asks[1]: request");
  } finally {
    await host.close();
  }
}, 30000);

it("reaches the automation review among thirteen standing tasks within two beats", async () => {
  const host = await fixture("review-beyond-page");
  try {
    const waiting = Array.from({ length: 12 }, (_, i) => host.ids[`DEP${i + 1}`]!);
    const all = [...waiting, host.ids.BUILD!].map((id) => host.tasks.get(id)!.key);
    const next = heartbeatInventory(
      {
        ...host,
        ending: host.supervisor.askEnding,
        waits: host.supervisor.waits,
        capacity: { plans: () => [], computers: () => [] },
      },
      CUT_CLOCK + 55 * 60_000,
    ).text();
    const named = (text: string) => all.filter((key) => new RegExp(`\\b${key}\\b`).test(text));
    expect(named(host.prompt)).toHaveLength(12);
    expect(host.prompt).toContain("more: 1");
    expect(new Set([...named(host.prompt), ...named(next)])).toEqual(new Set(all));
  } finally {
    await host.close();
  }
}, 30000);

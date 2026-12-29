import { CAPTAIN_PART_REF } from "@shared/tasks";
import { describe, expect, it, vi } from "vitest";
import {
  drained,
  fakeClockEachTest,
  notifyProse,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { seedTask } from "../tasks/seedTask";
import { STALL_WAKE_MS } from "./idleLadder";
import { carryWaitsOn } from "./startWakes";
import { renderWake, type TypedWake } from "./wakes";

fakeClockEachTest();

/** The captain outcomes recorded on a task's timeline, oldest first. */
function captainPartLines(f: { tasks: ReturnType<typeof setup>["tasks"] }, id: string) {
  return f.tasks
    .timeline(id)
    .filter((line) => line.ref === CAPTAIN_PART_REF)
    .map((line) => line.data?.captainPart);
}

/**
 * The wakes about begun work that stands list only the moves the tools take
 * for its state (INF-15889's approved plan, part wait-owner). The captain's
 * words: "the first mate needs to try to resolve such gaps by itself here,
 * not letting a meaningless decision reach the user". A wake that names a
 * move the tools refuse leaves the first mate only the card.
 *
 * Each case raises the wake through the host's own check, renders the words
 * the first mate is served for it, and runs the move those words name
 * through the first mate's real tools, reading the record.
 */
describe("the moves a wake names on standing work are ones the tools take", () => {
  async function firstmate() {
    const f = setup({ silent: true });
    // The first mate's tools exist once its session has taken a turn.
    notifyProse(f.db, f.agent, "[fm-op] the crew is quiet.", "agent");
    await drained(f.session, 1);
    const run = async (tool: string, args: Record<string, unknown>) =>
      (await toolsOf(f.specs).get(tool)?.execute(tool, args))?.content[0]?.text ?? "";
    const key = (id: string) => f.tasks.get(id)?.key || id;
    /** The words of each wake the host raised on `id`, as `renderWake` serves them. */
    const told = (id: string) =>
      (
        f.db.prepare("SELECT payload FROM inbox WHERE ref = ? ORDER BY id").all(id) as {
          payload: string;
        }[]
      ).flatMap((row) => {
        const payload = JSON.parse(row.payload) as { facts?: TypedWake["facts"] };
        return payload.facts ? [renderWake({ facts: payload.facts })] : [];
      });
    /** Runs the next-move check past its stall and settle times. */
    const stand = async () => {
      for (const step of [STALL_WAKE_MS, 60_000]) {
        vi.setSystemTime(Date.now() + step);
        f.supervisor.watch.reconcileIdle(Date.now());
        await tick();
      }
    };
    return { ...f, run, stand, key, told };
  }

  async function stopped(owner: "task" | "outside" | "captain") {
    const f = await firstmate();
    seedTask(f.tasks, {
      id: "review",
      title: "Review outside pull request #519",
      status: "idle",
      startPolicy: "on-request",
      outcome: "The review waits for the accepted label.",
    });
    seedTask(f.tasks, {
      id: "send",
      title: "Send the accepted reply on #519",
      status: "queued",
      startPolicy: "on-request",
    });
    if (owner === "task") f.tasks.graph.linkWaits("review", ["send"], "crewmate");
    const moved = f.tasks.starts.setQueued("review", "unqueue-task", {
      actor: "crewmate",
      reason: "CONTRIBUTING.md says the review waits for the accepted label",
      stop: {
        by: "crewmate",
        why: "CONTRIBUTING.md says the review waits for the accepted label",
        until: "pull request #519 carries the accepted label",
        owner,
      },
    });
    if (!moved.ok || !moved.changed) throw new Error("the stop did not move it");
    return f;
  }

  // Each move is one way out of the same stop, so each runs on a fresh one.
  async function stopWake() {
    const f = await stopped("outside");
    await f.stand();
    const [wake] = f.told("review");
    expect(wake).not.toContain("update_task drop");
    return { f, wake };
  }

  // INF-16227's finding: a stop naming the captain is the captain's wait only
  // once a card asks them; until then the first mate is woken to ask it.
  it("wakes the first mate about a stop naming the captain until a card asks them", async () => {
    const f = await stopped("captain");
    await f.stand();
    const [wake] = f.told("review");
    expect(wake).toContain("Its stop said the captain ends the wait.");
    expect(wake).toContain("record which with infinitary-task-axi update captain_part");
    f.supervisor.cards.addFirstmateCard({
      taskId: "review",
      title: "Add the accepted label to pull request #519?",
      body: "<p>Only you can label the pull request.</p>",
      actions: [
        { id: "label", label: "Label it", default: true },
        { id: "wait", label: "Not now" },
      ],
    });
    for (let step = 0; step < 6; step += 1) await f.stand();
    expect(f.told("review")).toHaveLength(1);
  });

  it("names a blocks link on a crew stop, which link_tasks records", async () => {
    const { f, wake } = await stopWake();
    expect(wake).toContain(
      `link it with infinitary-task-axi link blocks from that task to ${f.key("review")}: nothing asks about it while that task is open.`,
    );
    await f.run("link_tasks", { from: "send", to: "review", type: "blocks" });
    expect(f.tasks.graph.waitingOn("review").map((task) => task.id)).toEqual(["send"]);
  });

  it("names captain_stop on a crew stop, which update_task records", async () => {
    const { f, wake } = await stopWake();
    expect(wake).toContain("record that with infinitary-task-axi update captain_stop true");
    await f.run("update_task", { task: "review", captain_stop: true });
    const record = f.tasks.get("review");
    expect(record && f.tasks.starts.stoppedByCaptain(record)).toBe(true);
  });

  it("names a carried-on close on a crew stop, which settle_task makes", async () => {
    const { f, wake } = await stopWake();
    expect(wake).toContain(
      "close it with infinitary-task-axi settle done why carried_on and carried_by naming the task that carries its work",
    );
    await f.run("settle_task", {
      task_id: "review",
      mode: "done",
      why: "carried_on",
      carried_by: "send",
    });
    expect(f.tasks.get("review")?.status).toBe("done");
  });

  // Why no wake on started work names a drop.
  it("refuses update_task drop on started work, leaving it in the backlog", async () => {
    const f = await stopped("outside");
    const text = await f.run("update_task", { task: "review", drop: true, reason: "not needed" });
    expect(text).toContain("a crewmate holds it");
    expect(f.tasks.get("review")?.status).toBe("active");
  });

  it("frees the start of a wait on dropped work with the replaced-by link the wake names", async () => {
    const f = await stopped("task");
    seedTask(f.tasks, {
      id: "carry",
      title: "Post the reply from the new thread",
      status: "queued",
    });
    f.tasks.close("send", { status: "dropped", reason: "superseded", actor: "host" });
    await f.stand();
    const [wake] = f.told("review");
    expect(wake).toContain(
      `move the wait onto it with infinitary-task-axi link replaced-by from the closed task to that task; otherwise remove the dead edge (blocks ${f.key("send")} -> ${f.key("review")}) with infinitary-task-axi link remove`,
    );
    // A blocks link from the carrier, the move the wake named before, leaves the dead edge.
    await f.run("link_tasks", { from: "carry", to: "review", type: "blocks" });
    expect(
      await f.run("update_task", { task: "review", start_now: true, reason: "the label is on" }),
    ).toContain("Dropped work never clears a wait");
    await f.run("link_tasks", { from: "send", to: "carry", type: "replaced-by" });
    expect(f.tasks.graph.waitingOn("review").map((task) => task.id)).toEqual(["carry"]);
  });

  it("queues open work behind its wait with the one update_task call the wake names", async () => {
    const f = await firstmate();
    seedTask(f.tasks, { id: "build", title: "Build the reply template", status: "running" });
    seedTask(f.tasks, {
      id: "draft",
      title: "Draft the reply wording",
      status: "queued",
      startPolicy: "on-request",
    });
    seedTask(f.tasks, { id: "label", title: "Wait for the accepted label", status: "running" });
    f.tasks.graph.linkWaits("build", ["draft"], "crewmate");
    await f.stand();
    const [wake] = f.told("draft");
    expect(wake).toContain(
      "queue it behind that task with infinitary-task-axi update start_policy when-ready and blocked_by naming that task",
    );
    // The link-then-policy pair the wake named before is refused at its second call.
    expect(await f.run("update_task", { task: "draft", start_policy: "when-ready" })).toContain(
      "Queued work must declare blocked_by in this call",
    );
    await f.run("update_task", {
      task: "draft",
      start_policy: "when-ready",
      blocked_by: ["label"],
    });
    expect(f.tasks.get("draft")?.startPolicy).toBe("when-ready");
    expect(f.tasks.graph.waitingOn("draft").map((task) => task.id)).toEqual(["label"]);
  });

  // INF-15889's plan, part owner-first: a captain outcome names what only the
  // captain gives, and the first mate's own card carries the question.
  it("names update_task captain_part, which records only beside the first mate's own card", async () => {
    const f = await firstmate();
    seedTask(f.tasks, { id: "build", title: "Build the reply template", status: "running" });
    seedTask(f.tasks, {
      id: "draft",
      title: "Draft the reply wording",
      status: "queued",
      startPolicy: "on-request",
    });
    f.tasks.graph.linkWaits("build", ["draft"], "crewmate");
    await f.stand();
    const [wake] = f.told("draft");
    expect(wake).toContain(
      "put that question to them on your own card naming it in task_id, or on its crewmate's card when one about it is up (revise that card with infinitary-card-axi emit and its id, or steer the crewmate to ask it there), and record which with infinitary-task-axi update captain_part",
    );
    expect(await f.run("update_task", { task: "draft", captain_part: "consent" })).toContain(
      `Cannot record captain_part on ${f.key("draft")}: no decision card asks the captain about it.`,
    );
    expect(captainPartLines(f, "draft")).toEqual([]);
    const asked = f.supervisor.cards.addFirstmateCard({
      taskId: "draft",
      title: "Send the reply from your account?",
      body: "<p>Only you can allow a reply from your account.</p>",
      actions: [
        { id: "send", label: "Send it", default: true },
        { id: "wait", label: "Not now" },
      ],
    });
    expect(await f.run("update_task", { task: "draft", captain_part: "consent" })).toContain(
      `Recorded that ${f.key("draft")} waits on the captain's consent, asked on your card ${asked}`,
    );
    expect(captainPartLines(f, "draft")).toEqual([{ gives: "consent", card: asked }]);
  });

  // INF-16227's finding on INF-16204: the first mate may not put a card
  // beside a task's open crewmate card (steerNotAnswerRefusal), so the wake
  // names that card as the way to ask, and captain_part records beside it.
  it("asks on the task's open crewmate card when its own card is refused beside it", async () => {
    const f = await firstmate();
    seedTask(f.tasks, { id: "build", title: "Build the reply template", status: "running" });
    seedTask(f.tasks, {
      id: "draft",
      title: "Draft the reply wording",
      status: "queued",
      startPolicy: "on-request",
    });
    f.tasks.graph.linkWaits("build", ["draft"], "crewmate");
    const cards = f.supervisor.cards;
    const crew = cards.emitCrewmateCard(
      "draft",
      {
        title: "The reply wording is drafted",
        body: "<p>Two wordings are ready.</p>",
        actions: [],
      },
      "m",
    );
    cards.closeOut({ kind: "crewmate", taskId: "draft" }, "report");
    await f.stand();
    expect(f.told("draft")[0]).toContain("or on its crewmate's card when one about it is up");
    const question = {
      title: "Send the reply from your account?",
      body: "<p>Only you can allow a reply from your account.</p>",
      actions: [
        { id: "send", label: "Send it", default: true },
        { id: "wait", label: "Not now" },
      ],
    };
    await expect(f.run("emit_card", { ...question, task_id: "draft" })).rejects.toThrow(
      `infinitary-card-axi emit with id ${crew}`,
    );
    await f.run("emit_card", {
      ...question,
      id: crew,
      expected_revision: cards.cardRead(crew)?.revision,
    });
    expect(
      cards
        .snapshot()
        .find((card) => card.id === crew)
        ?.actions?.map((action) => action.id),
    ).toEqual(expect.arrayContaining(["send", "wait"]));
    expect(await f.run("update_task", { task: "draft", captain_part: "consent" })).toContain(
      `Recorded that ${f.key("draft")} waits on the captain's consent, asked on its crewmate's card ${crew}`,
    );
    expect(captainPartLines(f, "draft")).toEqual([{ gives: "consent", card: crew }]);
  });

  it("names no start for a tag-moment task with nothing merged, whose start is refused", async () => {
    const f = await firstmate();
    seedTask(f.tasks, { id: "repro", title: "Reproduce issue #78", status: "running" });
    seedTask(f.tasks, {
      id: "tell",
      title: "Tell issue #78 how it ended",
      status: "queued",
      startPolicy: "when-ready",
      blockedBy: ["repro"],
      shape: { kind: "implement", side_effect: true, side_effect_moment: "tag" },
    });
    f.tasks.close("repro", { status: "done", reason: "answered", actor: "host" });
    const wakes: string[] = [];
    carryWaitsOn(f.tasks.graph, {
      closeUnhandled: () => false,
      notify: (wake) => wakes.push(renderWake(wake)),
    });
    const wake = wakes.find((text) => text.includes(`${f.key("tell")} "`));
    expect(wake).toContain(
      "Its moment is a tag, which work with nothing merged never reaches, so infinitary-task-axi update start_now is refused.",
    );
    expect(wake).not.toContain("start it with update_task start_now");
    expect(
      await f.run("update_task", {
        task: "tell",
        start_now: true,
        reason: "the issue hears anyway",
      }),
    ).toContain("Work that waits on nothing merged never reaches a tag");
  });
});

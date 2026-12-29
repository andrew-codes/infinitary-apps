/**
 * Formal verification (bounded check) of outside report #2004's approved plan,
 * part keep-hold: "Rule that must hold in every case: such a turn never ends a
 * wait."
 * Rule: "A turn that reads only a quiet look or a priority notice, whatever
 * new conversation's reason or standing notice rides it and in whatever order,
 * leaves every wait of its task as it was, and its closing words are no
 * report; a turn in which the crewmate reports or reads any other row ends
 * them all."
 *
 * Every order of up to 4 of the 5 kinds of row a lane holds here, each with
 * every wait and every way its turn ends, goes through the real supervisor,
 * inbox and task record. What is owed comes from the rule alone, by the kinds
 * the case put on the lane and never by a row's own reading.
 */
import { describe, expect, it } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
} from "../../../tests/helpers/crewHarness";
import {
  failTurn,
  idleLadderHarness,
  minutes,
  settle,
  wakesThroughInbox,
} from "../../../tests/helpers/idleLadderHarness";
import type { InboxStore } from "../storage/inboxStore";
import type { CrewmateRestart } from "./crewSession";

fakeCrewTimersEachTest();

type Kind = "look" | "priority" | "restart" | "standing" | "message";
const KINDS: readonly Kind[] = ["look", "priority", "restart", "standing", "message"];
const BOUND = 4;
const ENDS = ["words", "report", "joined", "failed", "cut"] as const;
const WAITS = ["check-back", "hold", "captain", "rung"] as const;

/** Every reason a conversation is new, taken in turn by the cases that carry one. */
const RESTARTS: readonly CrewmateRestart[] = [
  { from: "/tmp/s0.jsonl", changed: ["prompt"] },
  { from: "/tmp/s0.jsonl", changed: "unopenable" },
  { from: "/tmp/s0.jsonl", changed: "context" },
  { from: "/tmp/s0.jsonl", changed: "refused" },
  { from: "/tmp/s0.jsonl", changed: "crashed" },
  { from: "/tmp/s0.jsonl", changed: "repair", level: "normal", at: 1 },
  { from: "/tmp/s0.jsonl", changed: "moved", to: "Claude" },
  { from: "/tmp/s0.jsonl", changed: "computer", to: "studio-mac-mini" },
];

function* orders(prefix: Kind[] = []): Generator<Kind[]> {
  if (prefix.length > 0) yield prefix;
  if (prefix.length === BOUND) return;
  for (const kind of KINDS) if (!prefix.includes(kind)) yield* orders([...prefix, kind]);
}

/** The kinds that start a turn; the other two only ride one. */
const startsTurn = (order: readonly Kind[]) =>
  order.some((kind) => kind === "look" || kind === "priority" || kind === "message");

describe("a quiet turn, every order of up to four rows", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  it.each(WAITS)(
    "ends no wait (%s) unless the crewmate reports or reads another row",
    async (wait) => {
      const wrong: string[] = [];
      let cases = 0;
      for (const end of ENDS) {
        const crewmate = fakeCrewmate();
        const h = wakesThroughInbox(clockedSetup(crewmate));
        const { taskId } = await h.supervisor.intake.commission({
          title: "Release",
          intent: intentOf("Publish the release once its checks pass"),
        });
        await settle();
        const record = () => {
          const task = h.tasks.get(taskId);
          if (!task) throw new Error("The task is gone.");
          return task;
        };
        const busy = () => record().activity === "running";
        const waits = () => ({
          gate: record().gate ?? undefined,
          checkBack: record().delivery?.checkBack,
          captainWait: record().delivery?.captainWait,
        });
        const episode = () => ({
          idleSince: record().idleSince,
          rung: record().recoveryRung,
          at: record().recoveryAt,
        });
        const reports = () =>
          h.tasks.timeline(taskId).filter((event) => event.kind === "report").length;
        const report = h.specs[0]?.onReport;
        if (!report) throw new Error("The crewmate has no report tool.");

        const place = async () => {
          if (wait === "check-back")
            report("The run goes on.", undefined, {
              checkBack: { minutes: 90, waitingFor: "the release run" },
            });
          else if (wait === "captain")
            report("Your turn.", undefined, { wait: { reason: "Read the release notes" } });
          else report("Nothing to do until support answers.");
          await endTurn(crewmate, taskId);
          if (wait === "hold")
            h.tasks.turns.hold(taskId, {
              until: clock.now + minutes(600),
              reason: "support answers",
              ref: "rule-support",
              update: { device: null, from: "0.8.19" },
            });
          if (wait === "rung")
            h.tasks.turns.recordRecovery(taskId, { rung: 1, count: 0, at: clock.now });
        };
        const body = (kind: Kind): Parameters<InboxStore["enqueue"]>[1] => {
          const task = { id: taskId, key: record().key, title: record().title };
          const policies = h.tasks.policiesOf(record());
          if (!policies) throw new Error("The task has no policies.");
          if (kind === "look") return { facts: { kind: "quiet-look", wait: { kind: "checks" } } };
          if (kind === "priority")
            return { facts: { kind: "task-priority-changed", from: 0, to: record().priority } };
          if (kind === "restart")
            return {
              facts: {
                kind: "conversation-restart",
                restart: RESTARTS[cases % RESTARTS.length] as CrewmateRestart,
                taskKey: task.key,
              },
            };
          if (kind === "standing")
            return { facts: { kind: "task-policies-changed", task, policies } };
          return "Go on with the release.";
        };

        for (const order of orders()) {
          if (!startsTurn(order)) continue;
          cases += 1;
          clock.now += minutes(1);
          await place();
          const before = { waits: waits(), episode: episode(), reports: reports() };
          const label = `${wait} / ${order.join(", ")} / ${end}`;
          clock.now += minutes(1);
          for (const kind of order) h.inbox.enqueue(taskId, body(kind));
          await h.supervisor.watch.sweepInbox(clock.now);
          if (!busy()) throw new Error(`${label}: no turn started`);

          if (end === "report") report("The release is out.");
          if (end === "joined") await h.supervisor.steer.steerCrewmate(taskId, "Publish now.");
          if (end === "failed") await failTurn(crewmate, taskId, "upstream 529");
          else if (end === "cut") {
            crewmate.emit({
              type: "turn_failed",
              taskId,
              error: "The other computer quit before this turn finished.",
              cut: true,
            });
            await endTurn(crewmate, taskId);
          } else await endTurn(crewmate, taskId, "Noted.");

          const quiet = !order.includes("message") && end !== "report" && end !== "joined";
          const after = { waits: waits(), episode: episode(), reports: reports() };
          const kept = JSON.stringify(after.waits) === JSON.stringify(before.waits);
          const rested = JSON.stringify(after.episode) === JSON.stringify(before.episode);
          if (quiet) {
            if (!kept) wrong.push(`${label}: its wait ended`);
            // A failed turn that is told again ends its episode by the retry's own rules.
            if (end !== "failed" && end !== "cut" && !rested)
              wrong.push(`${label}: its idle episode ended`);
            if (after.reports !== before.reports) wrong.push(`${label}: its words were a report`);
          } else {
            if (Object.values(after.waits).some((value) => value !== undefined))
              wrong.push(`${label}: its wait stands`);
            if (rested) wrong.push(`${label}: its idle episode stands`);
          }

          // The next case starts with an empty lane and a turn that places its wait again.
          while (busy()) await endTurn(crewmate, taskId);
          h.inbox.deleteFor(taskId);
          await h.supervisor.steer.steerCrewmate(taskId, "Say where it stands.");
          await settle();
        }
        await h.supervisor.disposeAll();
      }
      expect(wrong.slice(0, 8)).toEqual([]);
      // 205 orders of one to four of the five kinds, less the 4 that start no turn, for each end.
      expect(cases).toBe(201 * ENDS.length);
    },
    120_000,
  );
});

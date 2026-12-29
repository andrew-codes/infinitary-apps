import { describe, expect, it } from "vitest";
import {
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { seedTask } from "../tasks/seedTask";
import { mayWait } from "./routineWakes";

/**
 * The facts a real crew's reports carry to the first mate let them wait, or
 * not, as the approved plan of INF-18611 (outside request #1748) names: read
 * off the sort's own wakes, where `routineWakes.test.ts` hands the rule its
 * facts. A reviewer's note is read in `reviews.wakes.test.ts`.
 */

fakeCrewTimersEachTest();

type Harness = ReturnType<typeof setup>;

const WAITING_WORK = { id: "d8f35ffa", title: "Show the export", status: "idle" } as const;

async function started(crewmate: FakeCrewmate, shape: { internal_step?: true } = {}) {
  const harness = setup(crewmate);
  const { taskId } = await harness.supervisor.intake.commission({
    title: "Job",
    intent: intentOf("Start"),
    shape,
  });
  await tick();
  return { ...harness, taskId };
}

/** The newest wake the first mate got, and whether it may wait. */
function newest({ opWakes }: Harness) {
  const wake = opWakes.at(-1)?.wake;
  return wake && { kind: wake.facts.kind, waits: mayWait(wake.facts) };
}

describe("a real report's wake", () => {
  const CASES: {
    name: string;
    step?: true;
    waitedOn?: true;
    act?: (harness: Harness) => unknown;
    waits: boolean;
  }[] = [
    { name: "a stop with nothing running", waits: true },
    { name: "a stop on a task other work waits on", waitedOn: true, waits: true },
    {
      name: "a follow-up filed on a task other work waits on",
      waitedOn: true,
      act: ({ specs }) =>
        specs[0]?.onFollowup?.({ title: "Fix the flake", goal: "unflake it", why: "it is red" }),
      waits: false,
    },
    { name: "a step's result", step: true, waits: false },
    {
      name: "a step's result on a task other work waits on",
      step: true,
      waitedOn: true,
      waits: false,
    },
    {
      name: "an ask for the first mate",
      act: ({ specs }) =>
        specs[0]?.onReport?.("Stopped with the draft saved.", undefined, {
          needsFirstmate: "start the next part",
        }),
      waits: false,
    },
    {
      name: "a wait on the captain with no card up",
      waitedOn: true,
      act: ({ specs }) =>
        specs[0]?.onReport?.("Stopped with the draft saved.", undefined, {
          wait: { reason: "choose the owner" },
        }),
      waits: false,
    },
    {
      name: "a task held for the captain by its reviewer's question",
      waitedOn: true,
      act: ({ supervisor, tasks }) => {
        const [builder] = tasks.list().filter((task) => task.title === "Job");
        const review = seedTask(tasks, {
          id: "review-1",
          title: "Review",
          status: "idle",
          parentId: builder?.id ?? "",
          shape: { kind: "review", kind_source: "host:review", basis: builder?.id ?? "" },
        });
        supervisor.cards.emitCrewmateCard(
          review.id,
          {
            id: "owner",
            title: "Review: who owns the plan?",
            body: "<p>The plan names no owner yet.</p>",
            actions: [
              { id: "send", label: "Send my answer", default: true },
              { id: "not-now", label: "Not now", declines: true },
            ],
          },
          "m",
        );
      },
      waits: false,
    },
  ];

  it.each(CASES)("$name: waits $waits", async ({ step, waitedOn, act, waits }) => {
    const crewmate = fakeCrewmate();
    const harness = await started(crewmate, step ? { internal_step: true } : {});
    if (waitedOn) {
      const held = seedTask(harness.tasks, WAITING_WORK);
      harness.supervisor.intake.linkTasks(harness.taskId, held.id, "blocks");
    }
    await act?.(harness);
    await reportTurn(crewmate, harness.taskId, "Stopped with the draft saved.");
    expect(newest(harness)).toEqual({ kind: "report", waits });
  });
});

import type { RequiredAction } from "@shared/requiredActions";
import { describe, expect, it } from "vitest";
import {
  decodeContext,
  drained,
  fakeClockEachTest,
  setup,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { seedTask } from "../tasks/seedTask";

fakeClockEachTest();

async function closeFixture({ agent, supervisor, db }: ReturnType<typeof setup>): Promise<void> {
  await Promise.all([agent.dispose(), supervisor.disposeAll()]);
  db.close();
}

/** The step issue #1353's reporter met: publishing a release only they could publish. */
const PUBLISH: RequiredAction = {
  id: "publish-release",
  target: "the project's GitHub releases",
  title: "Publish the 2.4.0 release on GitHub",
  consequence: "Nobody can download 2.4.0.",
  whyOnlyYou: "Only a maintainer can publish a release.",
  instructions: ["Open the 2.4.0 draft release.", "Press Publish release."],
  criterion: "The 2.4.0 release is published.",
  prerequisites: [],
  completion: { kind: "manual", label: "I published it" },
};

function stepCard(f: ReturnType<typeof setup>) {
  seedTask(f.tasks, { id: "plan-source", title: "Ship 2.4.0", status: "completed" });
  f.tasks.delivery.declareRequiredActions(
    "plan-source",
    { cardId: "card-plan", offerId: "offer-plan", actions: [PUBLISH] },
    true,
  );
  const step = f.tasks.listOpen().find((task) => task.delivery?.captainAction);
  if (!step) throw new Error("The step filed no task");
  f.supervisor.cards.presentRequiredAction(step.id);
  const card = f.supervisor.cards.snapshot().find((entry) => entry.taskId === step.id);
  if (!card) throw new Error("The step put up no card");
  return { step, card };
}

// Issue #1353: a step's thread established that a workflow had to succeed
// first, and the card kept its first words and its confirm button, because
// nothing told the first mate to record that wait or name it on the card.
describe("a wait a step's thread reveals", () => {
  it("is what the first mate is told to record and name when the captain replies under the step", async () => {
    const f = setup();
    const { step, card } = stepCard(f);
    f.supervisor.cardActions.replyToCard(
      card.id,
      "Can I publish this yet? The release workflow has to succeed first.",
    );
    await drained(f.session, 1);
    const about = decodeContext(f.session.prompts[0] as string).about;
    expect(about).toContain(`required captain action task_id ${step.id}`);
    expect(about).toContain(
      "When its thread shows the step must wait for something first, or the captain puts it off until something happens, record that wait this turn",
    );
    // INF-14081, part step-way-back: the tag wait comes first, with the link it needs, and
    // its tag pattern comes from the person's words or the project's own tags, never a kind of release.
    expect(about).toContain(
      "For a release, infinitary-task-axi link blocks from the task whose change it needs, then infinitary-task-axi update side_effect true with moment tag and a moment_tag read from the person's words, or from the project's own tag names when they name no kind of release.",
    );
    expect(about).toContain("infinitary-card-axi close on it with none is refused");
    expect(about).toContain(
      "infinitary-task-axi link blocks from the task that does or watches it",
    );
    expect(about).toContain("infinitary-task-axi update hold with on_event");
    // A run event never hears a run already going or a re-run (lookForRuns'
    // cursor starts at its first look), so such a wait goes through a link.
    expect(about).toContain(
      "for a run not yet started; a run already going or to be re-run takes the link from a crew task watching it",
    );
    expect(about).toContain(
      "name it in the step's words with infinitary-task-axi update revise_required_action",
    );
    await closeFixture(f);
  });

  it("is named in the refusal a first mate's revision of the step's card meets", async () => {
    const f = setup();
    const { step, card } = stepCard(f);
    expect(() =>
      f.supervisor.cards.addFirstmateCard({
        id: card.id,
        taskId: step.id,
        title: "Publish once the release workflow succeeds",
        body: "<p>Waiting for the release workflow.</p>",
        actions: [{ id: "defer", label: "Not now", default: true }],
      } as never),
    ).toThrow(
      "To change the step's words, such as naming a wait its thread revealed, use infinitary-task-axi update revise_required_action; record that wait itself with infinitary-task-axi link blocks from the task that does or watches the work, or infinitary-task-axi update hold with on_event for an outside event still to come. Use infinitary-task-axi update drop with a reason to cancel.",
    );
    await closeFixture(f);
  });
});

// INF-16311: the captain asked under a step's card for new words, and the
// first mate sent the step's card a new body beside its reply. The host wrote
// the reply, kept the old body and answered "Card shown", so the reply told
// the captain the card said what it did not.
const REPLIES = [
  { name: "no reply" },
  { name: "a reply", reply: "The card now names the 2.4.1 draft." },
  { name: "a reply naming the message", reply: "The card now names the 2.4.1 draft.", names: true },
];
const CASES = REPLIES.flatMap((answer) =>
  [true, false].flatMap((withTask) =>
    [true, false].map((withActions) => ({ answer, withTask, withActions })),
  ),
);

describe("a new body a first mate sends a step's card", () => {
  it.each(CASES)(
    "is refused whole, changing neither card nor thread, with $answer.name, task_id $withTask, actions $withActions",
    async ({ answer, withTask, withActions }) => {
      const f = setup();
      const { step, card } = stepCard(f);
      f.supervisor.cardActions.replyToCard(
        card.id,
        "The draft is 2.4.1 now, put that on the card.",
      );
      await drained(f.session, 1);
      const asked = f.supervisor.cards.thread(card.id).messages.at(-1)?.id;
      const refused = toolsOf(f.specs)
        .get("emit_card")
        ?.execute("c1", {
          id: card.id,
          ...(withTask ? { task_id: step.id } : {}),
          title: "Publish the 2.4.1 release on GitHub",
          body: "<p>Open the 2.4.1 draft release and press Publish release.</p>",
          ...(withActions
            ? {
                actions: [
                  { id: "published", label: "I published it", default: true },
                  { id: "later", label: "Not now" },
                ],
              }
            : {}),
          ...(answer.reply ? { reply: answer.reply } : {}),
          ...(answer.names ? { answers_message: asked } : {}),
        });
      await expect(refused).rejects.toThrow(
        answer.reply
          ? /so a body sent to it is refused\. Nothing was written, your reply included\. To answer here, infinitary-card-axi emit with this same id and reply, leaving body out; the host writes only the thread line\. To change the step's words, .*use infinitary-task-axi update revise_required_action/
          : /so a body sent to it is refused\. To answer here, infinitary-card-axi emit with this same id and reply, leaving body out; the host writes only the thread line\. To change the step's words, .*use infinitary-task-axi update revise_required_action/,
      );
      expect(f.supervisor.cards.thread(card.id).messages.map((line) => line.who)).toEqual([
        "captain",
      ]);
      const shown = f.supervisor.cards.snapshot().find((entry) => entry.id === card.id);
      expect(shown?.title).toBe(card.title);
      expect(shown?.body).toBe(card.body);
      expect(shown?.body).toContain("2.4.0");
      expect(shown?.actions).toEqual(card.actions);
      await closeFixture(f);
    },
  );
});

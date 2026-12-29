import type { Core } from "@core/index";
import { seedTask } from "@core/tasks/seedTask";
import { ENDED_CLOSE_LABEL, endedLineOf } from "@shared/endedCard";
import { englishOf, said } from "@shared/i18n/said";
import { clearPhoneCards } from "./phoneCrewCards";

/** What a phone journey reads for on the ended card it opens. */
const readings = (id: string, title: string, line: string) => ({
  id,
  title,
  chip: englishOf(said("uiCardKindEnded")),
  close: ENDED_CLOSE_LABEL,
  line,
});

/** INF-3071: the first mate ends its own card after the captain saw it, so it stays, ended. */
export async function raiseEndedCard(core: Core) {
  await clearPhoneCards(core);
  const { supervisor } = core.services;
  const reason = "The crewmate on this task answered it under its own card.";
  const id = supervisor.addFirstmateCard({
    id: "meter-plan",
    title: "The meter reads kWh",
    body: "<p>The meter reads kilowatt-hours.</p>",
    actions: [
      { id: "build", label: "Approve and build", default: true },
      { id: "defer", label: "Save and defer" },
    ],
  });
  const shown = supervisor.cards.shown(id)!;
  supervisor.cards.seen(id, shown.offerId!);
  supervisor.closeCard(id, { kind: "firstmate" }, reason);
  return readings(id, shown.title, endedLineOf("firstmate", reason).line);
}

/** INF-18590: a task fails before the captain answers the question they saw, so it stays, ended. */
export async function raiseTaskEndedCard(core: Core) {
  await clearPhoneCards(core);
  const { supervisor, tasks } = core.services;
  const task = seedTask(tasks, {
    id: "ended-charts",
    title: "Publish the charts",
    status: "idle",
  });
  const id = "card-ended-charts";
  const title = "Make the charts repository public?";
  supervisor.cards.put({
    id,
    taskId: task.id,
    author: "crewmate",
    priority: 50,
    title,
    meta: "Crewmate",
    body: "<p>You asked me to make the charts repository public.</p><p>Everyone can then read the charts and their history.</p>",
    actions: [
      { id: "build", label: "Make it public", default: true },
      { id: "defer", label: "Keep it private" },
    ],
    status: "ready",
    createdAt: Date.now(),
  });
  supervisor.cards.seen(id, supervisor.cards.shown(id)!.offerId!);
  supervisor.settling.closing.closeRecord(
    task.id,
    "failed",
    "the model's connection ended",
    "host",
  );
  return readings(id, title, `${task.key} failed before you answered, so nothing here was done.`);
}

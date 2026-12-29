/**
 * Formal verification (bounded check). The rule, from an outside report of a
 * task that closed and lost the action its card still offered, and the
 * captain's pick on its plan ("The card stays, marked ended, until you close
 * it"):
 * "When a task closes, a card stays marked ended exactly when it asked the
 * captain something, they had seen it and had it in front of them, and the
 * close neither answered it nor was their own Drop task. A merge asks nothing
 * once the work merged, and the app's own cards never stay. The line says how
 * the task ended, one Close takes the card down, and the first mate's
 * sentence puts no second card up."
 *
 * Every reason a task closes with, under each way it closes, for each kind of
 * card, each way the captain had met it, runs on the real close
 * (`closeAndPurge`, `retireTaskCards`, `placeOutcome`), card stack and task
 * record. `STAYS` and `LINE` are typed from the rule.
 */
import type { Card, CardAction } from "@shared/cards";
import { type TaskClosedReason, taskClosedReasonSchema } from "@shared/tasks";
import { expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  SETTLE_MERGE,
  setup,
} from "../../../tests/helpers/crewHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { TaskDelivery } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { standsForClose } from "./endedWithTask";

fakeCrewTimersEachTest();

const CHOOSE: CardAction[] = [
  { id: "yes", label: "Yes", default: true },
  { id: "no", label: "No" },
];
const MERGE: CardAction[] = [{ id: "merge", label: "Merge", default: true, effect: SETTLE_MERGE }];

/** Whether each kind of card stays once its captain had seen it. */
const STAYS = {
  "a crewmate's decision": "always",
  "the first mate's decision": "always",
  "its reviewer's question": "always",
  "a merge card": "unless merged",
  "the app's approval to send": "never",
  "a note": "never",
} as const;
type Kind = keyof typeof STAYS;
const KINDS = Object.keys(STAYS) as Kind[];

/** How the captain had met the card when the task closed. */
const MET = ["never seen", "seen", "seen, then put aside", "seen, then put off"] as const;
type Met = (typeof MET)[number];

/** Who closed the task, and how. */
const CLOSERS = [
  { how: "the app", actor: "host" },
  { how: "the first mate, with a sentence", actor: "firstmate" },
  { how: "the captain's Drop task", actor: "captain", data: { via: "task-card" } },
  { how: "the captain, on something else", actor: "captain" },
] as const;

const MERGED: readonly TaskClosedReason[] = ["merged", "landed", "released"];
const DROPPED: readonly TaskClosedReason[] = ["cancelled", "discarded", "failed", "superseded"];

const LINE: Record<TaskClosedReason, string> = {
  landed: "merged",
  merged: "merged",
  released: "was released",
  answered: "finished",
  settled: "closed",
  finished: "finished",
  cancelled: "was dropped",
  discarded: "was dropped",
  failed: "failed",
  superseded: "closed",
};
const SENTENCE = "The charts moved to the new site.";

const cardOf = (kind: Kind, id: string, taskId: string, at: number): Card => ({
  id,
  taskId: kind === "its reviewer's question" ? `${taskId}r` : taskId,
  ...(kind === "its reviewer's question" ? { reviewTaskId: `${taskId}r` } : {}),
  author:
    kind === "the first mate's decision"
      ? "firstmate"
      : kind === "the app's approval to send"
        ? "host"
        : "crewmate",
  priority: 50,
  title: kind,
  meta: "",
  body: "<p>Choose one.</p>",
  actions: kind === "a note" ? [] : kind === "a merge card" ? MERGE : CHOOSE,
  status: "ready",
  createdAt: at,
});

const sendAsk = (card: Card) =>
  ({
    id: `ask-${card.id}`,
    at: card.createdAt,
    kind: "integration",
    integration: "notes",
    connection: card.id,
    place: "Notes",
    action: "publish",
    effect: "sends",
    input: {},
    card: card.id,
  }) as unknown as NonNullable<TaskDelivery["writeAsks"]>[number];

it.each(taskClosedReasonSchema.options)(
  "keeps each seen question marked ended, and no other card, for every card and closer of a task closed as %s",
  (reason) => {
    const { supervisor, tasks } = setup(fakeCrewmate());
    const { cards } = supervisor;
    let closes = 0;
    let stayed = 0;
    for (const closer of CLOSERS)
      for (const met of MET)
        for (const kind of KINDS) {
          const id = `t${closes++}`;
          const at = `${reason}, closed by ${closer.how}, holding ${kind}, ${met}`;
          const task = seedTask(tasks, { id, title: "Publish the charts", status: "idle" });
          tasks.capture.openAsk({ id: `ask-${id}`, text: "publish the charts" });
          tasks.capture.attachAsk(`ask-${id}`, id, "tool:spawn_crewmate");
          tasks.capture.closeAsk(`ask-${id}`, "closed");
          if (kind === "its reviewer's question")
            seedTask(tasks, { id: `${id}r`, title: "Review it", status: "idle", parentId: id });
          const card = cardOf(kind, `card-${id}`, id, 1_000 + closes);
          if (card.author === "host") seedDelivery(tasks, id, { writeAsks: [sendAsk(card)] });
          cards.put(card);
          meet(cards, card, met);

          supervisor.settling.closing.closeAndPurge([id], () =>
            tasks.close(id, {
              status: DROPPED.includes(reason) ? "dropped" : "done",
              reason,
              actor: closer.actor,
              data: {
                ...("data" in closer ? closer.data : {}),
                ...(closer.actor === "firstmate" ? { closingSentence: SENTENCE } : {}),
              },
            }),
          );
          cards.retireTaskCards(id, reason);

          const own = closer.how === "the captain's Drop task" && reason === "cancelled";
          const stays =
            met === "seen" &&
            !own &&
            (STAYS[kind] === "always" ||
              (STAYS[kind] === "unless merged" && !MERGED.includes(reason)));
          const said = closer.actor === "firstmate" ? ` Your first mate: “${SENTENCE}”` : "";
          expect(
            cards.ended.stack().map((up) => [up.id, up.actions.length, up.ended?.line]),
            at,
          ).toEqual(
            stays
              ? [
                  [
                    card.id,
                    0,
                    `${task.key} ${LINE[reason]} before you answered, so nothing here was done.${said}`,
                  ],
                ]
              : [],
          );
          expect(standsForClose(cards.ended, tasks, id, false), at).toBe(stays);
          if (stays) {
            const closed = tasks.get(id);
            if (!closed) throw new Error(`${id} left no record`);
            supervisor.settling.closing.placeOutcome(closed, reason, closer.actor, SENTENCE);
            expect(
              cards.ended.stack().map((up) => up.id),
              `${at}, its outcome placed`,
            ).toEqual([card.id]);
            stayed++;
            supervisor.pressNote(card.id);
            expect(cards.ended.stack(), `${at}, closed`).toEqual([]);
          }
        }
    // 4 closers, 4 ways met, 6 kinds of card; so no case was left out.
    expect(closes).toBe(96);
    const kinds = MERGED.includes(reason) ? 3 : 4;
    expect(stayed).toBe(kinds * (reason === "cancelled" ? 3 : 4));
  },
);

function meet(cards: ReturnType<typeof setup>["supervisor"]["cards"], card: Card, met: Met) {
  if (met === "never seen") return;
  const offer = cards.shown(card.id)?.offerId;
  if (!offer) throw new Error(`${card.title} is not on the stage`);
  cards.seen(card.id, offer);
  if (met === "seen, then put aside") cards.setMinimized(card.id, true);
  if (met === "seen, then put off")
    cards.resolve(card, "later", "later", undefined, "captain", undefined, () =>
      cards.putOffs.keep(card, "later", { kind: "word" }),
    );
}

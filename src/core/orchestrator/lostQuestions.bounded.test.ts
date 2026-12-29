/**
 * Formal verification (bounded check). The rule, from an outside report of a
 * task that closed and lost the action its card still offered:
 * "However a task closes, its record names each question about it that
 * nobody had answered, once, and names nothing else. A merge card is such a
 * question unless the close was a merge. A note, and an approval that only
 * reads, ask for nothing that is lost. A question the captain put off still
 * waits for its answer, so it counts the same. A send waiting its turn behind
 * a full approval card goes with that card, so that card counts."
 *
 * Every set of the eight kinds of open card a task can hold at its close, and
 * every set of the three put off, alone and beside all eight, under
 * every reason a task closes with, runs on the real close (`closeAndPurge`),
 * card stack and task record. The expected names come from `ASKS`, typed
 * from the rule.
 */
import type { Card, CardAction } from "@shared/cards";
import { type TaskClosedReason, taskClosedReasonSchema } from "@shared/tasks";
import { WRITE_ASK_CAP } from "@shared/writeAsk";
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
import { questionsLostBy } from "./lostQuestions";

fakeCrewTimersEachTest();

const CHOOSE: CardAction[] = [
  { id: "yes", label: "Yes", default: true },
  { id: "no", label: "No" },
];
const MERGE: CardAction[] = [{ id: "merge", label: "Merge", default: true, effect: SETTLE_MERGE }];

/** Whether each kind of card is a question the close loses. */
const ASKS = {
  "a crewmate's decision": "always",
  "the first mate's decision": "always",
  "its reviewer's question": "always",
  "an approval to send": "always",
  "a merge card": "unless merged",
  "an approval to read": "never",
  "an approval to read, a send waiting behind it": "always",
  "a note": "never",
  "a decision put off": "always",
  "its reviewer's question put off": "always",
  "a merge card put off": "unless merged",
} as const;
type Kind = keyof typeof ASKS;
const KINDS = Object.keys(ASKS) as Kind[];
const MERGED: readonly TaskClosedReason[] = ["merged", "landed", "released"];
const DROPPED: readonly TaskClosedReason[] = ["cancelled", "discarded", "failed", "superseded"];

const setsOf = (kinds: readonly Kind[]) =>
  Array.from({ length: 2 ** kinds.length }, (_, set) =>
    kinds.filter((_kind, at) => set & (1 << at)),
  );
const PUT_OFF = KINDS.filter((kind) => kind.endsWith("put off"));
const OPEN = KINDS.filter((kind) => !PUT_OFF.includes(kind));
/** Every set of open kinds, then every set put off, both alone and beside every open kind. */
const SETS: Kind[][] = [
  ...setsOf(OPEN),
  ...setsOf(PUT_OFF)
    .slice(1)
    .flatMap((off) => [off, [...OPEN, ...off]]),
];

const reviewers = (kind: Kind) => kind.startsWith("its reviewer's question");

const cardOf = (kind: Kind, taskId: string, at: number): Card => ({
  id: `${taskId}-${KINDS.indexOf(kind)}`,
  taskId: reviewers(kind) ? `${taskId}r` : taskId,
  ...(reviewers(kind) ? { reviewTaskId: `${taskId}r` } : {}),
  author:
    kind === "the first mate's decision"
      ? "firstmate"
      : kind.startsWith("an approval")
        ? "host"
        : "crewmate",
  priority: 50,
  title: kind,
  meta: "",
  body: "<p>Choose one.</p>",
  actions: kind === "a note" ? [] : kind.startsWith("a merge card") ? MERGE : CHOOSE,
  status: "ready",
  createdAt: at,
});

const askOn = (card: Card, reads: boolean, nth = 1) =>
  ({
    id: `ask-${card.id}-${nth}`,
    at: card.createdAt,
    kind: "integration",
    integration: "notes",
    connection: card.id,
    place: "Notes",
    action: reads ? "find" : "publish",
    effect: reads ? "reads" : "sends",
    input: {},
    card: nth > WRITE_ASK_CAP ? `${card.id}-next` : card.id,
  }) as unknown as NonNullable<TaskDelivery["writeAsks"]>[number];

/** The asks an approval card lists, and the one past its cap, whose card is not up yet. */
const asksOn = (card: Card) => {
  if (card.title !== "an approval to read, a send waiting behind it")
    return [askOn(card, card.title === "an approval to read")];
  return Array.from({ length: WRITE_ASK_CAP + 1 }, (_, at) =>
    askOn(card, at < WRITE_ASK_CAP, at + 1),
  );
};

it.each(taskClosedReasonSchema.options)(
  "names each unanswered question once, and nothing else, for every set of cards closed as %s",
  (reason) => {
    const { supervisor, tasks } = setup(fakeCrewmate());
    let closes = 0;
    for (const held of SETS) {
      const id = `t${closes++}`;
      seedTask(tasks, { id, title: "Publish the charts", status: "idle" });
      const cards = held.map((kind, at) => cardOf(kind, id, 1_000 + at));
      if (held.some(reviewers))
        seedTask(tasks, { id: `${id}r`, title: "Review it", status: "idle", parentId: id });
      const asks = cards.filter((card) => card.author === "host").flatMap(asksOn);
      if (asks.length) seedDelivery(tasks, id, { writeAsks: asks });
      for (const card of cards) {
        supervisor.cards.put(card);
        if (card.title.endsWith("put off"))
          supervisor.cards.resolve(card, "later", "later", undefined, "captain", undefined, () =>
            supervisor.cards.putOffs.keep(card, "later", { kind: "word" }),
          );
      }

      supervisor.settling.closing.closeAndPurge([id], () =>
        tasks.close(id, {
          status: DROPPED.includes(reason) ? "dropped" : "done",
          reason,
          actor: "host",
        }),
      );

      const expected = held.filter(
        (kind) =>
          ASKS[kind] === "always" || (ASKS[kind] === "unless merged" && !MERGED.includes(reason)),
      );
      expect(
        questionsLostBy(tasks, id).map((question) => question.title),
        `${reason}, holding ${held.join(", ") || "nothing"}`,
      ).toEqual(expected);
      supervisor.cards.retireTaskCards(id, reason);
    }
    expect(closes).toBe(2 ** 8 + 2 * (2 ** 3 - 1));
  },
);

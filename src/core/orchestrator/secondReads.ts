import type { Card } from "@shared/cards";
import {
  englishOf,
  type Said,
  type SaidPart,
  saidLine,
  saidPart,
  wordedLine,
} from "@shared/i18n/said";
import type { Slot } from "@shared/modelSlots";
import { SWITCH_MISS_MESSAGES } from "@shared/modelSwitch";
import type { TaskRecord } from "../storage/taskRecords";
import type { SecondReadRun } from "../storage/taskRecordTypes";
import { TaskService } from "../tasks/taskService";
import type { CardService } from "./cardService";
import type { CrewCore } from "./crewCore";
import { SUPERVISOR_STEER, type TaskRuntime } from "./crewRuntime";
import type { PickTarget } from "./reviewModelMenu";

/**
 * The life of a second read, from the press to its close: another model's
 * read of a card the captain asked for before answering it, Critique on a
 * plan card (`planCritiques.ts`) and Advise on a Review finding card
 * (`reviewAdvices.ts`). Each kind keeps its own record, eligibility, line and
 * verdict; the press, a start that ends without one, the send-away's end, the
 * redraw and the close are here once.
 */

type Tasks = Pick<TaskService, "get" | "delivery" | "graph">;
type Cards = Pick<CardService, "get" | "put">;

/** The task whose record keeps the read, and the card it was asked on. */
export type SecondReadAt = { ownerId: string; cardId: string };

export type SecondRead<Run extends SecondReadRun> = {
  run(tasks: Tasks, at: SecondReadAt): Run | undefined;
  write(tasks: Tasks, at: SecondReadAt, run: Run): void;
  /** Where each read the record keeps was asked. */
  kept(record: TaskRecord): SecondReadAt[];
  /** The card its line is on now; undefined when none offers the read any more. */
  cardOf(tasks: Tasks, at: SecondReadAt): string | undefined;
  /** The card with its button and line as `run` stands; undefined when the card is another task's. */
  drawn(tasks: Tasks, ownerId: string, card: Card, run: Run | undefined): Card | undefined;
  words: {
    started(words: string | undefined): Said;
    didNotStart: SaidPart;
    notRun(why: string | SaidPart): Said;
    closeFailed(error: string): Said;
  };
};

/** Why a read did not run, as its record keeps it. */
export type NotRun = Pick<SecondReadRun, "notRun" | "model" | "miss"> & {
  why: string | SaidPart;
};

/** What a card's button offers by its read: none while one runs or once it is done on this version, again once a finished one read an earlier. */
export function secondReadOffer(
  run: SecondReadRun | undefined,
  version: string,
): "first" | "again" | undefined {
  if (run?.state === "running") return undefined;
  if (run?.state !== "done") return "first";
  return run.version === version ? undefined : "again";
}

/** What a card's line says of a read with no verdict yet or none at all; undefined once it is done. */
export function unfinishedFact(
  run: SecondReadRun,
  words: {
    running(facts: { model: string }): Said;
    starting: Said;
    noModel: Said;
    picked(facts: { model: string; reason: SaidPart }): Said;
    stopped: Said;
    blocked(facts: { reason: string }): Said;
    failed: Said;
  },
): Said | undefined {
  if (run.state === "done") return undefined;
  if (run.state === "running")
    return run.model ? words.running({ model: run.model }) : words.starting;
  switch (run.notRun) {
    case "no-model":
      return words.noModel;
    case "picked":
      return words.picked({
        model: run.model ?? "",
        reason: saidPart(SWITCH_MISS_MESSAGES[run.miss ?? "unserved"]),
      });
    case "stopped":
      return words.stopped;
    case "blocked":
      return words.blocked({ reason: run.why ?? "" });
    default:
      return words.failed;
  }
}

/** A running read as it stands now: one whose task closed or is gone without a verdict did not run. */
function settledRun<Run extends SecondReadRun>(
  tasks: Tasks,
  run: Run | undefined,
): Run | undefined {
  if (run?.state !== "running" || !run.reviewId) return run;
  const task = tasks.get(run.reviewId);
  if (task && !TaskService.isClosed(task)) return run;
  return { ...run, state: "not-run", notRun: "stopped" };
}

/**
 * Draw a card's button and line again from the record: the one host refresh
 * after a press, a start, a verdict and a close. A card no longer up, or one
 * that offers the read no more, is left alone.
 */
export function redrawSecondRead<Run extends SecondReadRun>(
  tasks: Tasks,
  cards: Cards,
  kind: SecondRead<Run>,
  at: SecondReadAt,
): void {
  const owner = tasks.get(at.ownerId);
  const cardId = kind.cardOf(tasks, at);
  if (!owner || !cardId || TaskService.isClosed(owner)) return;
  const kept = kind.run(tasks, at);
  const run = settledRun(tasks, kept);
  if (run && run !== kept) kind.write(tasks, at, run);
  const card = cards.get(cardId);
  const drawn = card && kind.drawn(tasks, at.ownerId, card, run);
  if (!card || !drawn) return;
  if (drawn.body === card.body && JSON.stringify(drawn.actions) === JSON.stringify(card.actions))
    return;
  cards.put(drawn, { revise: true });
  if (card.taskId) carryOffer(tasks, card.taskId, cardId, cards.get(cardId)?.offerId);
}

/**
 * What was kept with the offer a card showed - a plan's parts and a marked
 * yes - stays the card's at the offer a host redraw gave it.
 */
function carryOffer(
  tasks: Tasks,
  taskId: string,
  cardId: string,
  offerId: string | undefined,
): void {
  if (!offerId) return;
  const delivery = tasks.get(taskId)?.delivery;
  const offer = delivery?.requiredActionOffer;
  if (offer?.cardId === cardId && offer.offerId !== offerId)
    tasks.delivery.recordPermissionRecords(taskId, {
      requiredActionOffer: { ...offer, offerId },
    });
  const allowance = delivery?.allowanceOffers?.find((entry) => entry.card === cardId);
  if (allowance && allowance.offer !== offerId) {
    const { card: _card, ...kept } = allowance;
    tasks.delivery.offerAllowance(taskId, cardId, { ...kept, offer: offerId });
  }
}

/**
 * End each read the last run of the app left without a task: only a started
 * read names its task, so nothing else would ever settle one a quit cut off
 * between its press and its start. Called once at launch, before any press,
 * so the card comes back at once with its button.
 */
export function endReadsCutOff(
  tasks: Tasks & Pick<TaskService, "listLive">,
  cards: Cards,
  kinds: readonly SecondRead<SecondReadRun>[],
): void {
  for (const record of tasks.listLive())
    for (const kind of kinds)
      for (const at of kind.kept(record)) {
        const run = kind.run(tasks, at);
        if (run?.state !== "running" || run.reviewId) continue;
        kind.write(tasks, at, { ...run, state: "not-run", notRun: "stopped" });
        redrawSecondRead(tasks, cards, kind, at);
      }
}

/**
 * End a press's send-away for good: the card reached the stage, so no later
 * close-out takes it off again. Its record change rechecks the held card
 * (`CardService.recheckHeld`).
 */
export function endAway<Run extends SecondReadRun>(
  tasks: Tasks,
  kind: SecondRead<Run>,
  at: SecondReadAt,
): void {
  const run = kind.run(tasks, at);
  if (run?.awayAt === undefined) return;
  kind.write(tasks, at, { ...run, awayAt: undefined });
}

/** The label of the model a conversation runs on. */
export function servedLabel(
  router: { modelLabel(ref: { provider: string; id: string }): string | undefined } | undefined,
  task: Pick<TaskRuntime, "session"> | undefined,
): string | undefined {
  const served = task?.session?.modelRef();
  return served && (router?.modelLabel(served) ?? served.id);
}

/** A read routed to no model names the one its session opened on, while it still runs. */
export function nameOpenedModel<Run extends SecondReadRun>(
  tasks: Tasks,
  cards: Cards,
  kind: SecondRead<Run>,
  at: SecondReadAt,
  taskId: string,
  model: string | undefined,
): void {
  const run = kind.run(tasks, at);
  if (!model || run?.state !== "running" || run.reviewId !== taskId || run.model) return;
  kind.write(tasks, at, { ...run, model });
  redrawSecondRead(tasks, cards, kind, at);
}

/** Record that a read did not run, say so on its owner's record and draw its card again. */
export function endNotRun<Run extends SecondReadRun>(
  host: { tasks: TaskService; cards: Cards; now: () => number },
  kind: SecondRead<Run>,
  at: SecondReadAt,
  run: Run,
  { why, ...end }: NotRun,
): void {
  const owner = host.tasks.get(at.ownerId);
  if (!owner || TaskService.isClosed(owner)) return;
  kind.write(host.tasks, at, {
    ...run,
    ...end,
    state: "not-run",
    // The English why the record keeps; the card's line words it from notRun.
    why: typeof why === "string" ? why : englishOf(why),
    at: host.now(),
  });
  host.tasks.note(at.ownerId, kind.words.notRun(why), { news: true });
  redrawSecondRead(host.tasks, host.cards, kind, at);
}

/**
 * The press: records the read as starting, draws the card again, sends it off
 * the stack, writes its started line in the card's thread and on the feed,
 * and starts the read behind it. The card comes back once (`secondReadHolds`);
 * a read that cannot start says why on the line and brings it back at once.
 * It resolves nothing: the card's choices stay the captain's.
 */
export function pressSecondRead<Run extends SecondReadRun>(
  core: CrewCore,
  kind: SecondRead<Run>,
  at: SecondReadAt,
  run: Run,
  /** Where the model picked on the button's menu leads; absent for Auto. */
  picked: Promise<PickTarget> | undefined,
  start: (model: { named?: string; level?: Slot }) => Promise<unknown>,
): void {
  const { tasks } = core.options;
  kind.write(tasks, at, run);
  redrawSecondRead(tasks, core.cards, kind, at);
  core.cards.sendAwayForCritique(at.cardId);
  const line = saidLine(kind.words.started(run.words));
  core.cards.addMessage(at.cardId, "host", wordedLine(line));
  tasks.note(at.ownerId, line.text, {
    news: false,
    feed: true,
    data: { said: line.said, feedLine: true },
  });
  // Only a started read records its task on the run, which its close settles;
  // a start that ends any other way leaves a run nothing settles.
  const unstarted = (end: NotRun) => {
    const open = kind.run(tasks, at);
    if (open?.state === "running" && !open.reviewId && open.at === run.at)
      endNotRun({ tasks, cards: core.cards, now: () => core.now() }, kind, at, open, end);
  };
  const begin = async (target: PickTarget | undefined) => {
    // A picked model that cannot take the read now starts none, and the line says why.
    if (target && "miss" in target)
      return unstarted({
        notRun: "picked",
        model: target.name,
        miss: target.miss,
        why: saidPart(SWITCH_MISS_MESSAGES[target.miss]),
      });
    await start({
      ...(target && "named" in target ? { named: target.named } : {}),
      ...(target && "level" in target ? { level: target.level } : {}),
    });
    unstarted({ notRun: "failed", why: kind.words.didNotStart });
  };
  void Promise.resolve(picked)
    .then(begin)
    .catch((caught: unknown) =>
      unstarted({
        notRun: "failed",
        why: caught instanceof Error ? caught.message : String(caught),
      }),
    );
}

/**
 * Tell the card's author the verdict, once. A verdict that never reached them
 * is no longer told, and no turn of theirs answers it, so the card comes back.
 */
export function tellAuthor<Run extends SecondReadRun>(
  core: CrewCore,
  kind: SecondRead<Run>,
  at: SecondReadAt,
  authorId: string,
  wake: Parameters<CrewCore["steer"]["steerInternal"]>[1],
): void {
  void core.steer.steerInternal(authorId, wake, SUPERVISOR_STEER).catch((caught: unknown) => {
    console.warn("[crew] a second read's verdict was not delivered:", caught);
    const run = kind.run(core.options.tasks, at);
    if (!run) return;
    kind.write(core.options.tasks, at, { ...run, awayAt: undefined, toldAt: undefined });
    redrawSecondRead(core.options.tasks, core.cards, kind, at);
  });
}

/** Close a read once it reported. */
export async function closeSecondRead<Run extends SecondReadRun>(
  core: CrewCore,
  kind: SecondRead<Run>,
  taskId: string,
  closed: Said,
): Promise<void> {
  const { tasks } = core.options;
  await core.settling.closing
    .closeTask(taskId, {
      status: "done",
      reason: "finished",
      actor: "host",
      said: closed,
      feed: false,
    })
    .catch((caught: unknown) => {
      const message = caught instanceof Error ? caught.message : String(caught);
      if (tasks.get(taskId))
        tasks.note(taskId, kind.words.closeFailed(message), {
          news: true,
          data: { closeFailed: message },
        });
    });
}

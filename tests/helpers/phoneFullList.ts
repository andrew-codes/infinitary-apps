import type { Core } from "@core/index";
import { seedTask } from "@core/tasks/seedTask";
import { revisedCardBody } from "./phoneRevisedCard";

/**
 * The body sizes, in KB, of a long card list read from a real record for sizes only (INF-17652): 46 open cards, 14 of
 * them put aside, 0.93 MB in all, bodies of 9 KB at the median and 69 KB at most. The front eleven are the ones a run
 * decides, at the size of `revisedCardBody`.
 */
const BEHIND_KB = [
  5, 5, 6, 6, 7, 7, 8, 8, 8, 9, 9, 9, 9, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 36, 44, 69, 12,
  20, 28, 34, 40, 46, 52, 60,
];
const ASIDE = 14;
const FRONT = 11;
const LINE = `<p>${"The harbour log and the tide table agree on this reading. ".repeat(16)}</p>\n`;

/** The card list of the timed run on request (docs/ios.md, "What may run on the main thread"), and what arrives on it. */
export function phoneFullList(core: Core) {
  const cards = core.services.supervisor.cards;
  let raised: { task: string; title: string; n: number; card: string }[] = [];
  // The home's own cards, put aside while the list is up: other checks share the home and read them after this one.
  let own: string[] = [];
  let count = 0;
  const write = (task: { id: string; title: string }, n: number, body: string) => {
    const card = cards.emitCrewmateCard(
      task.id,
      {
        id: `full-list-${n}`,
        title: `Harbour approach ${n}: pick how the pilots hear of a changed channel`,
        body,
        actions: [
          { id: "later", label: "File it for later" },
          { id: "not-now", label: "Not now" },
          { id: "start", label: "Start this fix", default: true },
        ],
      },
      task.title,
      "Opus 5.5",
      "on Mac mini",
    );
    cards.closeOut({ kind: "crewmate", taskId: task.id }, "idle");
    return card;
  };
  const raise = (body: string) => {
    const n = ++count;
    const task = seedTask(core.services.tasks, {
      id: `full-list-${n}`,
      title: `Chart harbour approach ${n} before the storm season`,
      status: "idle",
    });
    const card = write(task, n, body);
    cards.flushBroadcast();
    raised.push({ task: task.id, title: task.title, n, card });
    return card;
  };
  /** Leaves the home as the list found it: its cards back, and no task of the list's in its crew. */
  const clear = () => {
    // Closing a crewmate's decision only puts it aside, so its author withdraws each one. A withdrawn card the phone has
    // seen stays on the stack as ended unless it was put aside first (`EndedCards.end`).
    for (const { task, card } of raised) {
      if (cards.chosenAction(card) === undefined) {
        cards.setMinimized(card, true);
        core.services.supervisor.closeCard(card, { kind: "crewmate", taskId: task }, "Full list");
      }
      core.services.tasks.close(task, { status: "dropped", reason: "cancelled", actor: "host" });
    }
    raised = [];
    for (const card of own) cards.setMinimized(card, false);
    own = [];
  };
  /** The first card behind the ones a run decides. */
  const behind = () => {
    const card = raised[FRONT];
    if (!card) throw new Error("The full list is not raised yet");
    return card;
  };
  // Answers nothing required, so a throw toward the main choice decides it.
  const front = () => revisedCardBody("folded-marked").replaceAll(" required", "");
  return {
    async command(command: string): Promise<unknown> {
      // A thread message on the card named, or on one put aside that no phone shows.
      const thread = /^POST full-list-thread(?::(.+))?$/.exec(command);
      if (thread) {
        cards.addMessage(thread[1] ?? behind().card, "crewmate", "I read the harbour log again.");
        return { ok: true };
      }
      switch (command) {
        case "POST full-list": {
          clear();
          own = cards.snapshot().flatMap((card) => (card.minimized ? [] : [card.id]));
          for (const card of own) cards.setMinimized(card, true);
          // The oldest card leads Home's stack, so the ones a run decides come first.
          const shown = Array.from({ length: FRONT }, () => raise(front()));
          for (const [n, kb] of BEHIND_KB.entries()) {
            const card = raise(LINE.repeat(Math.ceil((kb * 1000) / LINE.length)));
            if (n < ASIDE) cards.setMinimized(card, true);
          }
          const list = await core.dispatch("inf:cards:list", []);
          return { shown, cards: list.length, bytes: Buffer.byteLength(JSON.stringify(list)) };
        }
        case "POST full-list-clear": {
          const listed = new Set(raised.map(({ card }) => card));
          clear();
          const list = await core.dispatch("inf:cards:list", []);
          return { left: list.filter(({ id }) => listed.has(id)).length };
        }
        case "POST full-list-sort": {
          // The oldest card's task is sorted as a quick answer, which its card shows with no new offer.
          const first = raised[0];
          if (!first) throw new Error("The full list is not raised yet");
          core.services.tasks.placement.recordShape(
            first.task,
            { kind: "retrieval", kind_source: "classifier:test" },
            null,
          );
          cards.scheduleBroadcast();
          return { card: first.card };
        }
        case "POST full-list-card":
          return { card: raise(front()) };
        case "POST full-list-again": {
          // The whole list once more: a card put aside is revised, which nothing on the phone's screen shows.
          const { task, title, n } = behind();
          const card = write(
            { id: task, title },
            n,
            `<p>Reading ${++count}.</p>\n${LINE.repeat(6)}`,
          );
          cards.setMinimized(card, true);
          cards.flushBroadcast();
          return { card };
        }
        case "POST full-list-line":
          core.services.tasks.turns.recordReport(behind().task, {
            text: "Read the pier's own copy of the tide table and compared it line by line.",
            summary: "Compared the pier's tide table",
          });
          return { ok: true };
        case "POST full-list-choices":
          // What each card a run decided was closed with, in the order they were raised.
          return raised.flatMap(({ card }) => {
            const action = cards.chosenAction(card);
            return action === undefined ? [] : [{ card, action }];
          });
        default:
          return undefined;
      }
    },
  };
}

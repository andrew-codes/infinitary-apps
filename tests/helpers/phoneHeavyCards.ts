import { RELOAD_READS } from "@core/connection/connection";
import { type JournalEntry, replayBytes, replayOf } from "@core/connection/journal";
import type { Core } from "@core/index";
import { phoneFullList } from "./phoneFullList";

/** What the test home lends the heavy cards: its away cards, which `away-cleanup` closes, and its wait. */
export type HeavyCardsHome = {
  awayCards: string[];
  until: (predicate: () => boolean) => Promise<void>;
};

/** The line the heavy cards repeat to their size. */
const harbourLine = "<p>The harbour log kept every tide, mooring and pilot boat of the season.</p>";

const answerBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value) ?? "null");

/**
 * The test home's heavy cards (`PhoneWeakLinkTests`): cards large enough that a list of them outlasts what a slow
 * link carries inside the phone's waits.
 */
export function phoneHeavyCards(core: Core, home: HeavyCardsHome) {
  const { awayCards, until } = home;
  /** The open `heavy-archive` card. */
  let archive: string | undefined;
  const fullList = phoneFullList(core);
  const reloadWeight = async (board: [] | [{ closed: false }]) => {
    let total = 0;
    for (const read of RELOAD_READS)
      total += answerBytes(await core.dispatch(read, read === "inf:tasks:board" ? board : []));
    return total;
  };
  return {
    async command(command: string): Promise<unknown> {
      switch (command) {
        case "POST heavy-away": {
          // INF-2669: what a phone misses while away from a long-running computer whose card list grows by about
          // 80 KB, four cards of about 20 KB each: four card lists, each pushed whole, and the task board's change pushed
          // with each (`inf:tasks:delta`; whole on `inf:tasks` only first and after rows vanish). Each list waits for its own push, as `away-traffic`'s do, so none is coalesced; `away-cleanup`
          // closes the cards. Both grow with what the journeys sharing this home left. The home sends the lighter of
          // a replay, `replayBytes` (INF-3750's option C: only the newest list and board go whole), and the phone's
          // re-read, `reloadBytes`, whose board leaves out closed rows (INF-6832): a check sizes its link by the lighter.
          const cardsPushed = new Set<string>();
          const away: JournalEntry[] = [];
          const stopWatching = core.events.subscribe((channel, payload) => {
            const seq = away.length + 1;
            away.push({
              seq,
              channel,
              frame: JSON.stringify({ t: "push", seq, channel, payload }),
            });
            if (channel === "inf:cards")
              for (const card of payload as { id: string }[]) cardsPushed.add(card.id);
          });
          const cards: string[] = [];
          try {
            for (const [n, title] of [
              "The season's harbour log",
              "The pilot boat came in",
              "The tide turned",
              "The lamps were lit",
            ].entries()) {
              const card = core.services.supervisor.addFirstmateCard({
                id: `phone-heavy-${n}`,
                title,
                body: `<p>${title}.</p>${harbourLine.repeat(Math.ceil(20_000 / harbourLine.length))}`,
                actions: [],
              });
              cards.push(card);
              awayCards.push(card);
              await until(() => cardsPushed.has(card));
            }
          } finally {
            stopWatching();
          }
          const reloadBytes = await reloadWeight([{ closed: false }]);
          return { cards, replayBytes: replayBytes(replayOf(away)), reloadBytes };
        }
        case "POST heavy-card": {
          // INF-2832: one card of about 80 KB, so the card list a reload reads whole outlasts the phone's wait for one
          // message on a slow link; `away-cleanup` closes it. The list and the other first reads grow with what the
          // checks sharing this home left, so a check sizes its link from `listBytes`, the card list read now, and
          // `reloadBytes`, every first read a reload makes.
          const card = core.services.supervisor.addFirstmateCard({
            id: "phone-heavy-card",
            title: "The whole season's harbour log",
            body: harbourLine.repeat(Math.ceil(80_000 / harbourLine.length)),
            actions: [],
          });
          awayCards.push(card);
          const listBytes = answerBytes(await core.dispatch("inf:cards:list", []));
          return { card, listBytes, reloadBytes: await reloadWeight([]) };
        }
        case "POST heavy-archive": {
          // INF-14320: one card of about a megabyte, so its card list going out on a fast link lets the home send that
          // much ahead of the phone's answers, as on fast Wi-Fi; `heavy-archive-close` closes it, and the card list
          // goes again without it. `away-cleanup` closes it too, if it is still open.
          const card = core.services.supervisor.addFirstmateCard({
            id: "phone-heavy-archive",
            title: "The harbour's whole archive",
            body: harbourLine.repeat(Math.ceil(1_000_000 / harbourLine.length)),
            actions: [],
          });
          awayCards.push(card);
          archive = card;
          return { card };
        }
        case "POST heavy-archive-close": {
          const card = archive;
          if (!card || !awayCards.includes(card))
            throw new Error("The heavy archive card is not open");
          awayCards.splice(awayCards.indexOf(card), 1);
          archive = undefined;
          // Withdrawn by its author, unseen, so it leaves the list: `inf:cards:close` only puts a card aside, and the
          // list would still carry its megabyte.
          core.services.supervisor.closeCard(card, { kind: "firstmate" }, "Weak link test");
          return { ok: true };
        }
        default:
          return fullList.command(command);
      }
    },
  };
}

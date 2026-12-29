import { CARD_PLACE_NAMES, type CardPlace, shownToCaptain } from "@shared/cardPlace";
import type { Card, CardAwaiting } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { cardPlaceOf } from "../src/core/orchestrator/cardPlace";
import { type StageHold, stagedVersion } from "../src/core/orchestrator/cardStage";
import { EndedCards } from "../src/core/orchestrator/endedCards";
import { visibleCards } from "../src/renderer/src/app/stack";

/**
 * INF-15559's approved plan, part 1: "every read gives an open card the same
 * place, and a card is on your stack, directly or inside a card on your
 * stack, exactly when the views' shared stack draws it, before a window's
 * own project focus." The captain's ask: "We need to be very clear about
 * which cards are actually visible by the user versus like it's put aside,
 * waiting."
 *
 * A bounded check on the real code: the place (`cardPlaceOf`, from the head
 * card and its `StageHold`) against what the views draw - the stage's
 * version of each card (`stagedVersion`), the stack less the rows an
 * automation card draws plus the ended cards (`EndedCards.stack`), filtered
 * as every window filters it (`visibleCards`, with no project focus).
 */

const RUN_CARD = "card-run-r-weekly-reach";

/** One open card's facts the stage reads: its saved wait and what the stage holds on it. */
type State = {
  awaiting?: CardAwaiting;
  sentBack: boolean;
  minimized: boolean;
  aside: boolean;
  forMerge: boolean;
  /** The stage still shows an older version while a newer write waits. */
  olderShown: boolean;
};
type CardCase = (State & { row: boolean }) | { ended: true };

const crewCard = (id: string, n: number): Card => ({
  id,
  taskId: `task-${n}`,
  author: "crewmate",
  priority: 30,
  title: `Weekly reach export ${n} is ready`,
  meta: "crewmate",
  body: "<p>The weekly reach export is drafted. Send it to the list?</p>",
  actions: [
    { id: "send", label: "Send it", default: true },
    { id: "hold", label: "Hold it" },
  ],
  createdAt: 1_000 + n,
  lifecycleId: `life-${id}`,
  offerId: `offer-${id}`,
  status: "ready",
});

function headOf(card: Card, state: State): Card {
  return {
    ...card,
    ...(state.awaiting ? { awaiting: state.awaiting } : {}),
    ...(state.awaiting && state.sentBack ? { sentBackAt: 5_000 } : {}),
    ...(state.minimized ? { minimized: true as const } : {}),
  };
}

function holdOf(card: Card, state: State): StageHold {
  return {
    ...(state.aside ? { aside: true as const } : {}),
    ...(state.forMerge ? { forMerge: true as const } : {}),
    // An older version keeps its own flags; the head's wait is what the stage stages.
    ...(state.olderShown
      ? { shown: { ...card, title: `${card.title} (older)`, minimized: true as const } }
      : {}),
  };
}

const AWAITING: (CardAwaiting | undefined)[] = [undefined, "answer", "close-out"];
const BOOLS = [false, true];

/** Every own state of one open card: its wait, a reply's stamp, put aside two ways, a merge hold, an older version. */
const STATES: State[] = AWAITING.flatMap((awaiting) =>
  BOOLS.flatMap((sentBack) =>
    // A reply's stamp only means something on a card that awaits.
    awaiting === undefined && sentBack
      ? []
      : BOOLS.flatMap((minimized) =>
          BOOLS.flatMap((aside) =>
            BOOLS.flatMap((forMerge) =>
              BOOLS.map((olderShown) => ({
                ...(awaiting ? { awaiting } : {}),
                sentBack,
                minimized,
                aside,
                forMerge,
                olderShown,
              })),
            ),
          ),
        ),
  ),
);

/** Every state of one card beside the automation card: open in each own state, a row or not, or ended. */
const CARD_CASES: CardCase[] = [
  ...STATES.flatMap((state) => BOOLS.map((row) => ({ ...state, row }))),
  { ended: true },
];

type Reading = { id: string; place: CardPlace | undefined; drawn: boolean; endedDrawn: boolean };

/**
 * Lay out one mix - the automation card in `holder` (absent when undefined)
 * and each card in its case - and read every card's place beside what the
 * views draw.
 */
function readMix(holder: State | undefined, cases: CardCase[]): Reading[] {
  const open = new Map<string, Card>();
  const holds = new Map<string, StageHold>();
  const rows = new Map<string, string>();
  const endedIds = new Set<string>();
  const ended = new EndedCards(
    { markEnded: () => {}, listEnded: () => [] },
    {
      snapshot: () =>
        [...open.values()].map((card) => stagedVersion(card, holds.get(card.id) ?? {})),
      scheduleBroadcast: () => {},
      // `RunCards.reconcile` lists a row only while its automation card is open.
      runCardRows: () => new Set(open.has(RUN_CARD) ? rows.keys() : []),
    },
  );
  if (holder) {
    const run: Card = { ...crewCard(RUN_CARD, 0), author: "host", taskId: undefined };
    open.set(RUN_CARD, headOf(run, holder));
    holds.set(RUN_CARD, holdOf(run, holder));
  }
  cases.forEach((one, n) => {
    const card = crewCard(`card-${n}`, n + 1);
    if ("ended" in one) {
      endedIds.add(card.id);
      ended.hold(card.id, {
        ...card,
        seen: true,
        ended: { by: "crewmate", at: 9_000, line: "Ended" },
      } as Card);
      return;
    }
    open.set(card.id, headOf(card, one));
    holds.set(card.id, holdOf(card, one));
    if (one.row && holder) rows.set(card.id, RUN_CARD);
  });
  const stack = ended.stack();
  const drawn = new Set(visibleCards(stack).map((card) => card.id));
  const endedDrawn = new Set(stack.filter((card) => card.ended).map((card) => card.id));
  const reads = {
    open: (id: string) => open.get(id),
    hold: (card: Card) => holds.get(card.id) ?? {},
    holder: (id: string) => (open.has(RUN_CARD) ? rows.get(id) : undefined),
    ended: (id: string) => ended.get(id)?.ended,
  };
  return [...open.keys(), ...endedIds].map((id) => ({
    id,
    place: cardPlaceOf(id, reads),
    drawn: drawn.has(id),
    endedDrawn: endedDrawn.has(id),
  }));
}

/** The rule, judged against what the views drew: never against the place code itself. */
function judge(readings: Reading[], label: string): void {
  const byId = new Map(readings.map((reading) => [reading.id, reading]));
  for (const { id, place, drawn, endedDrawn } of readings) {
    const where = `${label}: ${id}`;
    expect(place, where).toBeDefined();
    if (!place) continue;
    expect(CARD_PLACE_NAMES, where).toContain(place.place);
    if (endedDrawn) {
      expect(place.place, where).toBe("ended");
      continue;
    }
    expect(place.place, where).not.toBe("ended");
    if (place.place === "inside") {
      // A row is never drawn on its own; it is seen exactly when its holder is.
      expect(drawn, where).toBe(false);
      const holder = byId.get(place.holder);
      expect(holder?.place, where).toEqual(place.holderPlace);
      expect(shownToCaptain(place), where).toBe(holder?.drawn ?? false);
      continue;
    }
    expect(shownToCaptain(place), where).toBe(drawn);
  }
}

describe("a card's place against the views' stack", () => {
  it("agrees for every state of one card against every state of the automation card", () => {
    let cases = 0;
    for (const holder of [undefined, ...STATES])
      for (const one of CARD_CASES) {
        judge(readMix(holder, [one]), JSON.stringify({ holder, one }));
        cases += 1;
      }
    // No automation card or one in each of its 80 states, times 80 open states as a row or not, and ended.
    expect(cases).toBe(81 * 161);
  });

  it("agrees for every mix of up to four cards beside one automation card", () => {
    // One card in each kind of place: on the stack, put aside by hand and by
    // the stage, waiting on each wait, a row, and ended.
    const kinds: CardCase[] = [
      {
        sentBack: false,
        minimized: false,
        aside: false,
        forMerge: false,
        olderShown: false,
        row: false,
      },
      {
        sentBack: false,
        minimized: true,
        aside: false,
        forMerge: false,
        olderShown: false,
        row: false,
      },
      {
        sentBack: false,
        minimized: false,
        aside: true,
        forMerge: false,
        olderShown: true,
        row: false,
      },
      {
        awaiting: "close-out",
        sentBack: false,
        minimized: false,
        aside: false,
        forMerge: true,
        olderShown: false,
        row: false,
      },
      {
        awaiting: "answer",
        sentBack: false,
        minimized: false,
        aside: false,
        forMerge: false,
        olderShown: false,
        row: false,
      },
      {
        awaiting: "answer",
        sentBack: true,
        minimized: false,
        aside: false,
        forMerge: false,
        olderShown: false,
        row: false,
      },
      {
        awaiting: "close-out",
        sentBack: false,
        minimized: false,
        aside: false,
        forMerge: false,
        olderShown: false,
        row: true,
      },
      {
        sentBack: false,
        minimized: false,
        aside: false,
        forMerge: false,
        olderShown: false,
        row: true,
      },
      { ended: true },
    ];
    const holders: (State | undefined)[] = [
      undefined,
      { sentBack: false, minimized: false, aside: false, forMerge: false, olderShown: false },
      { sentBack: false, minimized: true, aside: false, forMerge: false, olderShown: false },
      { sentBack: false, minimized: false, aside: true, forMerge: false, olderShown: false },
      {
        awaiting: "answer",
        sentBack: false,
        minimized: false,
        aside: false,
        forMerge: false,
        olderShown: false,
      },
      {
        awaiting: "answer",
        sentBack: true,
        minimized: false,
        aside: false,
        forMerge: false,
        olderShown: false,
      },
    ];
    let mixes = 0;
    const mix = (prefix: CardCase[], size: number): void => {
      if (prefix.length === size) {
        for (const holder of holders)
          judge(readMix(holder, prefix), JSON.stringify({ holder, prefix }));
        mixes += 1;
        return;
      }
      for (const kind of kinds) mix([...prefix, kind], size);
    };
    for (const size of [1, 2, 3, 4]) mix([], size);
    expect(mixes).toBe(9 + 9 ** 2 + 9 ** 3 + 9 ** 4);
  });

  // Tonight's case (INF-15559): the captain put aside the automation card
  // whose one row was INF-13418's export card, and the first mate read the
  // row with no mark and called it on the stack.
  it("reads a row inside a put-aside automation card as inside it, put aside, and not shown", () => {
    const row = {
      sentBack: false,
      minimized: false,
      aside: false,
      forMerge: false,
      olderShown: false,
    };
    const [run, export_] = readMix({ ...row, minimized: true }, [{ ...row, row: true }]);
    expect(run?.place).toEqual({ place: "aside" });
    expect(export_?.place).toEqual({
      place: "inside",
      holder: RUN_CARD,
      holderPlace: { place: "aside" },
    });
    expect(export_?.drawn).toBe(false);
    expect(shownToCaptain(export_?.place)).toBe(false);
  });
});

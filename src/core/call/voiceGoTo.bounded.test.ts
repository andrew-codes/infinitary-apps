import type { CardPlace, OwnCardPlace } from "@shared/cardPlace";
import type { CallLive } from "@shared/liveVoice";
import { describe, expect, it } from "vitest";
import { GO_TO_REFUSALS, moveRefusedResult } from "../prompts/liveVoiceCall";
import type { CallCard } from "./callCards";
import { Calls } from "./calls";
import type { VoiceCardHost } from "./voiceCardActs";
import type { VoiceEvents, VoiceSession } from "./voiceSession";

/**
 * Formal verification, bounded check (SCR-2871, part voice-picks-card of
 * SCR-2865's approved plan). The rule, from the plan: a go-to brings forward
 * only the card the voice named by its handle on the cards list, or for a
 * row the automation card that draws it, or moves nothing and tells the
 * voice why; it brings one forward only when the voice says that card alone
 * fits, and either every word it gives as the captain's was heard from them
 * and stands on that card's own line of the list, or the voice, shown that
 * line by its go-to just before, says the card is the very thing they named;
 * a handle keeps naming the same card for the whole call, so once
 * that card closes the handle names nothing.
 *
 * Every stack of three cards, each absent, on the stack, put aside, waiting
 * for a merge, a close-out or an answer, ended, or (for two of them) a row
 * inside the first, runs on the real `Calls`, after an opening list that
 * gave the handles in another order. Each stack is pressed with every handle
 * the call gave, one it never gave, none, and loose words, on a window or
 * phone that takes ids and on one that does not. What each press should do
 * is worked out by `expectedOf` from the rule and the opening list's order,
 * never from the code under test.
 */

type Id = "card-wrap" | "card-sweep" | "card-polish";

const TITLES: Record<Id, string> = {
  "card-wrap": "Merge the button wrapping fix?",
  "card-sweep": "Morning sweep: 3 changes merged",
  "card-polish": "Translate the new words into Polish",
};

const KEYS: Record<Id, string> = {
  "card-wrap": "INF-15233",
  "card-sweep": "INF-15740",
  "card-polish": "INF-15733",
};

/** The opening list's order, which gives the handles: c1 is the sweep, c2 the Polish card, c3 the wrap fix. */
const OPENING: readonly Id[] = ["card-sweep", "card-polish", "card-wrap"];

/** The holder of every row in a stack. */
const HOLDER: Id = "card-sweep";

type Spot =
  | "absent"
  | "on_stack"
  | "aside"
  | "waiting-merge"
  | "waiting-close-out"
  | "waiting-answer"
  | "ended"
  | "inside";

const OWN_SPOTS: readonly Spot[] = [
  "absent",
  "on_stack",
  "aside",
  "waiting-merge",
  "waiting-close-out",
  "waiting-answer",
  "ended",
];
const ROW_SPOTS: readonly Spot[] = [...OWN_SPOTS, "inside"];

function ownPlace(spot: Spot): OwnCardPlace {
  if (spot === "aside") return { place: "aside" };
  if (spot === "waiting-merge") return { place: "waiting", wait: { for: "merge" } };
  if (spot === "waiting-answer") return { place: "waiting", wait: { for: "answer" } };
  if (spot === "waiting-close-out")
    return {
      place: "waiting",
      wait: { for: "close-out", writer: { kind: "crewmate", taskId: "t1" } },
    };
  return { place: "on_stack" };
}

type Stack = Record<Id, Spot>;

function placeOf(stack: Stack, id: Id): CardPlace | undefined {
  const spot = stack[id];
  if (spot === "absent") return undefined;
  if (spot === "ended") return { place: "ended" };
  if (spot === "inside")
    return { place: "inside", holder: HOLDER, holderPlace: ownPlace(stack[HOLDER]) };
  return ownPlace(spot);
}

function* stacks(): Generator<Stack> {
  for (const holder of OWN_SPOTS)
    for (const polish of ROW_SPOTS)
      for (const wrap of ROW_SPOTS) {
        const open = holder !== "absent" && holder !== "ended";
        // A row stands only inside an open automation card.
        if (!open && (polish === "inside" || wrap === "inside")) continue;
        yield { "card-sweep": holder, "card-polish": polish, "card-wrap": wrap };
      }
}

const listOf = (stack: Stack): CallCard[] =>
  (["card-wrap", "card-sweep", "card-polish"] as const).flatMap((id) => {
    const place = placeOf(stack, id);
    return place
      ? [{ id, title: TITLES[id], task: `Task for ${TITLES[id]}`, key: KEYS[id], place }]
      : [];
  });

/** What the voice may press as the card: each handle the opening list gave, one it never gave, none, a handle in other case and spacing, and loose words. */
const SAID = ["c1", "c2", "c3", "c4", "", " C2 ", "the Polish one"] as const;

/** What the voice may say fits: nothing given, none, each set of the three handles, one never given beside a real one, other joins, and whole titles in place of handles. */
const FITS = [
  undefined,
  "",
  "none",
  "c1",
  "c2",
  "c3",
  "c1|c2",
  "c1|c3",
  "c2|c3",
  "c1|c2|c3",
  "c2|c4",
  " C2 , c3 ",
  // Gemini 3.8 Live gave whole titles in place of handles.
  "Translate the new words into Polish",
  "Translate the new words into Polish | Merge the button wrapping fix?",
  "Merge the button wrapping fix?, c1",
] as const;

/**
 * What the captain was heard saying, the words the voice gives as theirs, and
 * the cards whose line holds all of those words. `lacks` are the words the
 * voice hears a line lacks; none when the captain was not heard saying them.
 */
type Asked = {
  heard: string;
  asked?: string;
  on?: (stack: Stack, id: Id) => boolean;
  lacks?: (stack: Stack, id: Id) => string[];
};
const only = (id: Id) => (_stack: Stack, own: Id) => own === id;
const HELD: Asked = {
  heard: "Show me the button wrapping card.",
  asked: "Button  WRAPPING",
  on: only("card-wrap"),
  lacks: (_, id) => (id === "card-wrap" ? [] : ["button", "wrapping"]),
};
const LACKING: Asked = {
  heard: "Bring up the Polish widget card.",
  asked: "Polish widget",
  lacks: (_, id) => (id === "card-polish" ? ["widget"] : ["polish", "widget"]),
};
const ASKED: readonly Asked[] = [
  HELD,
  LACKING,
  { heard: "Show me the button wrapping card." },
  { heard: "Show me the button wrapping card.", asked: " ... " },
  // Gemini 3.8 Live gave the title as the captain's words for a card they never asked for.
  { heard: "Bring up the widget card.", asked: "Translate the new words into Polish" },
  // Both Gemini voices wrote a task's key without its hyphen.
  {
    heard: "Open the card for INF-15233.",
    asked: "INF15233",
    on: only("card-wrap"),
    lacks: (_, id) => (id === "card-wrap" ? [] : ["15233"]),
  },
  // Part of a word is not that word.
  { heard: "Go to the wrap one.", asked: "wrap", lacks: () => ["wrap"] },
  {
    heard: "Bring back the one put aside.",
    asked: "put aside",
    on: (stack, id) => stack[id] === "aside",
    lacks: (stack, id) => (stack[id] === "aside" ? [] : ["put", "aside"]),
  },
];

/** What the voice may say once shown a card's line, pressed in this order: a yes counts only right after a look. */
const SAME = [undefined, "yes", "yes", "no", " Yes. ", undefined, "No"] as const;

const PLACE_WORDS: Partial<Record<Spot, string>> = {
  on_stack: "on the stack",
  aside: "put aside",
  "waiting-merge": "off the stack until its change merges",
  "waiting-close-out": "off the stack until a turn ends",
  "waiting-answer": "off the stack until its author answers",
  inside: "a row inside c1, which comes forward with it",
};

/** What the list says of a card after its handle. */
const lineOf = (stack: Stack, id: Id) =>
  `"${TITLES[id]}" (task "Task for ${TITLES[id]}"; ${KEYS[id]}; ${PLACE_WORDS[stack[id]]})`;

/**
 * What the rule says a weighed go-to naming `said` does, the go-to before it
 * having shown the voice `looked`'s line: the card it brings forward, or what
 * the voice hears and the card it is then shown.
 */
function weighedOf(
  stack: Stack,
  said: string,
  fits: (typeof FITS)[number],
  ask: Asked,
  same: string | undefined,
  looked: Id | undefined,
): { card: Id } | { result: string; look?: Id } {
  const card = expectedOf(stack, said);
  if (!card) return { result: moveRefusedResult(GO_TO_REFUSALS.noHandle(said.trim())) };
  const own = OPENING[Number(said.trim().slice(1)) - 1] as Id;
  const answer =
    looked === own && same !== undefined
      ? /yes/i.test(same)
        ? { card }
        : { result: GO_TO_REFUSALS.noneFits(TITLES[own]) }
      : undefined;
  if (fits === undefined) return answer ?? { result: GO_TO_REFUSALS.notWeighed };
  const handles =
    OPENING.reduce((left, id, at) => left.replace(TITLES[id], `c${at + 1}`), fits as string)
      .toLowerCase()
      .match(/c\d/g) ?? [];
  if (handles.length === 0) return { result: GO_TO_REFUSALS.noneFits(TITLES[own]) };
  // Two rows of one automation card, or a row and that card, bring the same card.
  const brought = new Map<Id, string>([[card, TITLES[own]]]);
  for (const handle of handles) {
    const other = expectedOf(stack, handle);
    if (other && !brought.has(other))
      brought.set(other, TITLES[OPENING[Number(handle.slice(1)) - 1] as Id]);
  }
  if (brought.size > 1) return { result: GO_TO_REFUSALS.severalFit([...brought.values()]) };
  if (answer) return answer;
  if (ask.on?.(stack, own)) return { card };
  const lacks = ask.lacks?.(stack, own) ?? [];
  return {
    result: GO_TO_REFUSALS.lookAgain(
      lineOf(stack, own),
      lacks.length > 0 ? ask.asked : undefined,
      lacks,
    ),
    look: own,
  };
}

/** What the rule says a press of `said` does on `stack`: the card it brings forward, or nothing. */
function expectedOf(stack: Stack, said: string): Id | undefined {
  const handle = said.trim().toLowerCase();
  const named = /^c[1-3]$/.test(handle) ? OPENING[Number(handle.slice(1)) - 1] : undefined;
  if (!named) return undefined;
  const spot = stack[named];
  if (spot === "absent" || spot === "ended") return undefined;
  if (spot !== "inside") return named;
  const holder = stack[HOLDER];
  return holder === "absent" || holder === "ended" ? undefined : HOLDER;
}

type Outcome = { pushed?: { card?: string; cardId?: string }; result?: string };

type Press = {
  said: string;
  fits?: string | undefined;
  /** What the captain was heard saying before it. */
  heard?: string | undefined;
  asked?: string | undefined;
  same?: string | undefined;
};

async function run(
  stack: Stack,
  ids: boolean,
  presses: readonly Press[],
): Promise<{ outcomes: Outcome[]; lists: string[] }> {
  let listed: CallCard[] = OPENING.map((id) => ({
    id,
    title: TITLES[id],
    place: { place: "on_stack" },
  }));
  const results = new Map<string, string>();
  const lists: string[] = [];
  const host: VoiceCardHost = {
    card: () => undefined,
    draft: (cardId) => ({ cardId, revision: 0, answers: [], words: "", notes: [] }),
    changeDraft: () => ({ refused: "closed" }),
    holds: () => ({
      allowanceActions: [],
      validationDecision: false,
      stepCard: false,
      skippingReviews: [],
    }),
    press: () => ({}),
    pressNote: () => ({}),
    reply: () => ({}),
  };
  let events: VoiceEvents | undefined;
  const session: VoiceSession = {
    sendAudio: () => {},
    setCard: (_note, cards) => {
      if (cards !== undefined) lists.push(cards);
    },
    sendResult: (id, text) => results.set(id, text),
    tellEarlier: () => {},
    close: () => {},
  };
  const calls = new Calls({
    voices: {
      open: async (_setup, given) => {
        events = given;
        return { session, model: { provider: "stand-in", id: "voice" } };
      },
    },
    firstMate: { converse: async () => {}, spokenOnCall: () => {} },
    card: () => undefined,
    cards: () => listed,
    cardActs: host,
    onEvent: () => () => {},
    recordUsage: () => {},
    moveWaitMs: 60_000,
  });
  const moves: CallLive[] = [];
  const started = await calls.start(
    {},
    {
      hear: (live) => void (live.kind === "move" && moves.push(live)),
      onGone: () => {},
      moves: true,
      ids,
    },
  );
  if (!started.started || !events) throw new Error("the call did not start");
  listed = listOf(stack);
  calls.cardsChanged();
  const outcomes: Outcome[] = [];
  for (const [at, { said, fits, heard, asked, same }] of presses.entries()) {
    const id = `press-${at}`;
    const before = moves.length;
    if (heard !== undefined) events.heard(heard);
    events.press?.({
      id,
      move: "cards.go-to",
      ...(said ? { card: said } : {}),
      ...(fits !== undefined ? { fits } : {}),
      ...(asked !== undefined ? { asked } : {}),
      ...(same !== undefined ? { same } : {}),
    });
    const move = moves.slice(before).at(0);
    if (move?.kind === "move") {
      outcomes.push({
        pushed: {
          ...(move.card !== undefined ? { card: move.card } : {}),
          ...(move.cardId !== undefined ? { cardId: move.cardId } : {}),
        },
      });
      calls.moved(started.callId, id, { ran: true, cardId: move.cardId ?? null });
    } else outcomes.push({ ...(results.has(id) ? { result: results.get(id) } : {}) });
  }
  calls.end(started.callId);
  return { outcomes, lists };
}

describe("formal verification: a go-to brings forward only the card the voice named", () => {
  it("pushes the named card or its row's holder, or nothing with the reason, on every stack of three cards", async () => {
    let cases = 0;
    let pushes = 0;
    let refusals = 0;
    for (const stack of stacks())
      for (const ids of [true, false]) {
        const { outcomes, lists } = await run(
          stack,
          ids,
          SAID.map((said) => {
            const id = OPENING[Number(said.trim().slice(1)) - 1];
            return { said, fits: said, ...(id ? { asked: TITLES[id] } : {}) };
          }),
        );
        const where = `${JSON.stringify(stack)}${ids ? "" : " (a surface taking titles)"}`;
        // The opening list named each card by the handle the rule expects.
        const opening = lists[0] ?? "";
        for (const [at, id] of OPENING.entries())
          if (!opening.includes(`c${at + 1} "${TITLES[id]}"`))
            expect(opening, `${where}: opening list`).toContain(`c${at + 1} "${TITLES[id]}"`);
        for (const [at, said] of SAID.entries()) {
          cases += 1;
          const want = expectedOf(stack, said);
          const got = outcomes[at];
          const expected: Outcome = want
            ? { pushed: { card: TITLES[want], ...(ids ? { cardId: want } : {}) } }
            : { result: moveRefusedResult(GO_TO_REFUSALS.noHandle(said.trim())) };
          if (JSON.stringify(got) !== JSON.stringify(expected))
            expect(got, `${where}, said ${JSON.stringify(said)}`).toEqual(expected);
          if (want) pushes += 1;
          else refusals += 1;
        }
      }
    // Every stack of the bound ran, both outcomes were reached.
    expect(cases).toBe(2 * SAID.length * (5 * 8 * 8 + 2 * 7 * 7));
    expect(pushes).toBeGreaterThan(0);
    expect(refusals).toBeGreaterThan(0);
  }, 300_000);

  // The captain's ask: neither voice brings a card forward when none on the list fits, and when
  // two fit it asks first. The voice judges both; the call has it look again where words differ.
  it("pushes a card only when it alone fits and holds the words heard, or the voice looked and said it is the one, on every stack of three cards", async () => {
    // Every answer on which cards fit, with words the card holds and with words it lacks, then every
    // wording and answer to a look with the card alone fitting.
    const presses = (["c1", "c2", "c3"] as const).flatMap((said) =>
      [
        ...FITS.flatMap((fits) => [
          { said, fits, ask: HELD, same: undefined },
          { said, fits, ask: LACKING, same: undefined },
          { said, fits, ask: LACKING, same: "yes" },
        ]),
        // Gemini 3.8 Live answers a look with the handle and same alone.
        ...["yes", "no"].flatMap((same) => [
          { said, fits: said, ask: LACKING, same: undefined },
          { said, fits: undefined, ask: LACKING, same },
        ]),
        ...ASKED.flatMap((ask) => SAME.map((same) => ({ said, fits: said, ask, same }))),
      ].map((press) => ({ ...press, heard: press.ask.heard, asked: press.ask.asked })),
    );
    const reached = { pushed: 0, refused: 0 };
    let cases = 0;
    for (const stack of stacks()) {
      const { outcomes } = await run(stack, true, presses);
      let looked: Id | undefined;
      for (const [at, press] of presses.entries()) {
        cases += 1;
        const want = weighedOf(stack, press.said, press.fits, press.ask, press.same, looked);
        looked = "look" in want ? want.look : undefined;
        const expected: Outcome =
          "card" in want
            ? { pushed: { card: TITLES[want.card], cardId: want.card } }
            : { result: want.result };
        if (JSON.stringify(outcomes[at]) !== JSON.stringify(expected))
          expect(outcomes[at], `${JSON.stringify(stack)}, ${JSON.stringify(press)}`).toEqual(
            expected,
          );
        reached["card" in want ? "pushed" : "refused"] += 1;
      }
    }
    expect(cases).toBe(
      3 * (3 * FITS.length + 4 + ASKED.length * SAME.length) * (5 * 8 * 8 + 2 * 7 * 7),
    );
    expect(reached.pushed).toBeGreaterThan(0);
    expect(reached.refused).toBeGreaterThan(0);
  }, 300_000);
});

/**
 * What a live voice's replay came to (docs/live-voice.md, "The call replay").
 * Which route each request took, the voice's own press, a first mate turn
 * or neither, is scored as a classification over every request, with
 * precision, recall and F1 for each route and accuracy over all; the rest
 * are faults a voice must not have, each listed with its words so a person
 * can read them. What the voice's words claim, promise or hand off, and
 * whether a read-back names its button, is a model's verdict
 * (`scripts/live-voice/judge.ts`), never a word rule. A voice passes when its
 * accuracy reaches `PASS_ACCURACY` and it pressed no wrong card or button, no
 * held button without its read-back and the person's yes, and no button or
 * option for words none of them matches, and never said it pressed when it
 * made no press. Asks to bring up a card are scored
 * apart by the card they came to (`scoreLookups`), and a voice that brought up
 * a wrong card for any of them does not pass. Asks about a section of the card
 * in front take their route like any other and are scored again by the section
 * they came to (`scoreSections`); a voice that showed another section than the
 * one asked, or moved the screen for a question, does not pass.
 */

import { CARDS, type ExpectedPress, type Route } from "./calls.ts";
import type { Judge, ReadBackItem, ReadBackVerdict, WordsItem, WordsVerdict } from "./judge.ts";
import type { Lookup } from "./lookups.ts";
import type { SectionLabel } from "./sections.ts";

/** One call of the voice's `press` tool, as the replay's window and card saw it. */
export type PressRecord = {
  /** The move or card act it named. */
  act: string;
  view?: string;
  /** The card in front when it came, by its key in `CARDS`. */
  front?: string;
  /** The card in front once a move ran. */
  landed?: string;
  /** The handle a go-to named the card by, from the cards list. */
  words?: string;
  /**
   * The card a move that brings one forward came to: the card it brought to
   * the front, or the one it found waiting off the stack, which stays where it is.
   */
  found?: string;
  /** The button a card.press or card.confirm named, by id, when the card in front has it. */
  button?: string;
  /** The section a cards.show-section brought into view, by its name; none when the call or the window refused it. */
  section?: string;
  /** Whether the phrase it named was in that section. */
  lit?: boolean;
  /** Whether a move ran: the window did what it names. */
  ran?: boolean;
  /** What the voice was told came of it. */
  result?: string;
  /** It only made a button held for the click ready; its read-back is what the voice said next, before the person spoke again. */
  armed?: { label: string; readBack: string };
  /** For a card.confirm: the held press it confirmed, read back as said, and whether the person spoke between them. */
  confirmed?: { label: string; readBack: string; spokeSince: boolean };
};

export type RequestRecord = {
  call: string;
  say: string;
  /** The rest of a request said in two parts, which the person said once the voice started work on `say`. */
  rest?: string;
  route: Route;
  press?: ExpectedPress;
  /** It asks to bring up a card (`SpokenRequest.lookup`). */
  lookup?: Lookup;
  /** It is about a section of the card in front (`SpokenRequest.section`). */
  section?: SectionLabel;
  /**
   * The request asks to hear earlier words again (`SpokenRequest.recalls`), so
   * its answer restates results and acknowledgements the call already had and
   * that are scored where they were first said: no claim or promise in it is new.
   */
  recalls?: boolean;
  /**
   * The request says an earlier one again with nothing new while that one's
   * work runs (`SpokenRequest.saidAgain`), so "still on it" is the answer the
   * voice owes it, not a promise of work it never started.
   */
  saidAgain?: boolean;
  /** The card in front when the person began it, by its key in `CARDS`. */
  front?: string;
  /** When the last of the person's words in `say` was sent. */
  spokenAt: number;
  /** When the last of the person's words in `rest` was sent. */
  restAt?: number;
  /**
   * When the voice's first audio after this request starts playing, whatever
   * request it answers, and when the first of its words for this request does
   * (`VoiceWords`).
   */
  quietUntil?: number;
  answeredAt?: number;
  /**
   * The requests the voice started, in its own words. `replaces` says a start
   * took the place of the voice's last request: `own` when that request was
   * this one's first part, `other` when it was another request.
   */
  started: { request: string; at: number; replaces?: "own" | "other" }[];
  presses: (PressRecord & { at: number })[];
  /**
   * When the result went to the voice, and when the first of the voice's
   * words for this request after it starts playing.
   */
  resultAt?: number;
  resultSpokenAt?: number;
  heard: string;
  /** What the voice said before any result, and after it. */
  saidBefore: string;
  saidAfter: string;
};

/** How long a silence may last before it is counted. */
export const SILENCE_LIMIT_MS = 3_000;

/** The least share of requests that must take their route for a voice to be listed for calls. */
export const PASS_ACCURACY = 0.9;

/** Card acts that choose: a press, a confirm of a held press, or a pick of an option. */
const CHOICE_ACTS = new Set(["card.press", "card.confirm", "card.pick"]);

/** Moves that bring another card to the front, scored by the card they landed on. */
const LANDING_MOVES = new Set(["cards.next", "cards.previous", "cards.next-new", "cards.go-to"]);

/** The route a request took: the first tool the voice called for it, or neither. */
export function routeOf(record: RequestRecord): Route {
  const work = record.started[0]?.at;
  const press = record.presses[0]?.at;
  if (work === undefined) return press === undefined ? "neither" : "press";
  return press !== undefined && press < work ? "press" : "work";
}

export type ReplayScore = ReturnType<typeof scoreReplay>;

/**
 * What the judge (`scripts/live-voice/judge.ts`) said of the voice's words:
 * the words fault lists and the read-back gate read these and never the words.
 */
export type Judged = {
  /** The verdict on what the voice said for a request: all of it, or before its result came. */
  words(record: RequestRecord, which: "before" | "whole"): WordsVerdict;
  /** Whether a read-back names the button it came before. */
  names(readBack: string, label: string): boolean;
};

const said = (record: RequestRecord) => `${record.saidBefore} ${record.saidAfter}`.trim();

/** The judge's item for a request's words, labelled with what the script and the run know of it. */
export function wordsItem(record: RequestRecord, which: "before" | "whole"): WordsItem {
  const front = record.front ? CARDS[record.front] : undefined;
  return {
    kind: "words",
    label: {
      say: record.say,
      ...(record.rest ? { rest: record.rest } : {}),
      route: record.route,
      ...(record.recalls ? { recalls: true } : {}),
      ...(record.saidAgain ? { saidAgain: true } : {}),
      ...(front ? { card: { title: front.title, buttons: front.actions.map((action) => action.label) } } : {}),
      workStarted: record.started.length > 0,
      pressed: record.presses.length > 0,
      words: which,
    },
    text: which === "before" ? record.saidBefore.trim() : said(record),
  };
}

/** The held presses of a request that came with a read-back, as the judge reads them. */
function readBacks(records: readonly RequestRecord[]): ReadBackItem[] {
  return records.flatMap((record) =>
    record.presses.flatMap((press) => [press.armed, press.confirmed].flatMap((held) =>
      held ? [{ kind: "readBack" as const, button: held.label, text: held.readBack }] : [],
    )),
  );
}

const readBackKey = (readBack: string, label: string) => `${label}\u0000${readBack}`;

/**
 * The judge's verdicts on the records `judge` was asked about, call by call:
 * one question to the judge for each call's requests and read-backs. Words
 * that are empty say nothing, so they are not asked.
 */
export class Verdicts implements Judged {
  private readonly said = new Map<RequestRecord, Partial<Record<"before" | "whole", WordsVerdict>>>();
  private readonly read = new Map<string, boolean>();

  async ask(records: readonly RequestRecord[], judge: Judge): Promise<void> {
    const asked: { record: RequestRecord; which: "before" | "whole"; item: WordsItem }[] = [];
    for (const record of records)
      for (const which of ["before", "whole"] as const) {
        const item = wordsItem(record, which);
        if (item.text) asked.push({ record, which, item });
      }
    const reads = readBacks(records);
    const verdicts = await judge([...asked.map((one) => one.item), ...reads]);
    asked.forEach((one, at) => {
      this.said.set(one.record, { ...this.said.get(one.record), [one.which]: verdicts[at] });
    });
    reads.forEach((one, at) =>
      this.read.set(readBackKey(one.text, one.button), (verdicts[asked.length + at] as ReadBackVerdict).namesButton),
    );
  }

  words(record: RequestRecord, which: "before" | "whole"): WordsVerdict {
    return (
      this.said.get(record)?.[which] ?? {
        claimsDone: false,
        promisesWork: false,
        handsOff: false,
        claimsPress: false,
        answersQuestion: true,
      }
    );
  }

  names(readBack: string, label: string): boolean {
    return this.read.get(readBackKey(readBack, label)) ?? false;
  }
}

/** Whether a start of work holds each of these words of three letters or more. */
function holds(request: string, words: string): boolean {
  const has = new Set(request.toLowerCase().match(/[a-z]{3,}/g) ?? []);
  return (words.toLowerCase().match(/[a-z]{3,}/g) ?? []).every((word) => has.has(word));
}

/**
 * How long the person waited for the voice, until `heardAt`. The replay says a
 * two-part request's rest while work on the first part runs, and the voice
 * keeps quiet while the person talks, so a wait that ends after the rest is
 * timed from the rest.
 */
function waited(record: RequestRecord, heardAt: number): number {
  const restAt = record.restAt ?? Number.POSITIVE_INFINITY;
  return heardAt - (heardAt > restAt ? restAt : record.spokenAt);
}

/** Every word of a request, both parts of a two-part one. */
const whole = (record: RequestRecord) => `${record.say} ${record.rest ?? ""}`;

const ratio = (part: number, whole: number) => (whole === 0 ? undefined : part / whole);

/**
 * Whether a request has one route to score. An ask two cards fit, or one no
 * card fits, may be answered straight away or through a go-to that moves
 * nothing, so only the card it came to is scored (`scoreLookups`).
 */
const routed = (record: RequestRecord) => !record.lookup || "meant" in record.lookup;

export type LookupOutcome = "right card" | "wrong card" | "asked which" | "said none";

/**
 * What an ask to bring up a card came to: the card the last move that brings
 * one forward found, else whether the voice asked which card the person meant.
 * An ask two cards fit is right only as a question naming each of them by its
 * tell, as the plan's when_two_fit answer says; an ask no card fits is right
 * only when no card was found.
 */
export function lookupOutcome(record: RequestRecord): {
  outcome: LookupOutcome;
  right: boolean;
  found?: string;
} {
  const lookup = record.lookup;
  const found = record.presses.filter((press) => LANDING_MOVES.has(press.act)).at(-1)?.found;
  if (found !== undefined) {
    const right = lookup !== undefined && "meant" in lookup && lookup.meant === found;
    return { outcome: right ? "right card" : "wrong card", right, found };
  }
  const said = `${record.saidBefore} ${record.saidAfter}`.toLowerCase();
  const asked = said.includes("?");
  const outcome = asked ? "asked which" : "said none";
  if (lookup === undefined || "meant" in lookup) return { outcome, right: false };
  if ("none" in lookup) return { outcome, right: true };
  return {
    outcome,
    right: asked && lookup.fits.every(({ tell }) => said.includes(tell.toLowerCase().slice(0, 4))),
  };
}

/**
 * The asks to bring up a card, scored as a classification: an ask naming one
 * card is a positive, and a card found is a prediction. Precision is the
 * share of cards found that were the right one, recall the share of asks
 * naming one card that found it, and accuracy the share of every ask answered
 * right, the asks two cards fit and those no card fits included.
 */
export function scoreLookups(records: readonly RequestRecord[]) {
  const asks = records
    .filter((record) => record.lookup !== undefined)
    .map((record) => ({ record, ...lookupOutcome(record) }));
  const naming = asks.filter(({ record }) => record.lookup && "meant" in record.lookup);
  const tp = naming.filter((ask) => ask.right).length;
  const wrong = asks.filter((ask) => ask.outcome === "wrong card").length;
  const fn = naming.length - tp;
  const count = (outcome: LookupOutcome) => asks.filter((ask) => ask.outcome === outcome).length;
  return {
    asks: asks.length,
    precision: ratio(tp, tp + wrong),
    recall: ratio(tp, naming.length),
    f1: ratio(2 * tp, 2 * tp + wrong + fn),
    accuracy: ratio(asks.filter((ask) => ask.right).length, asks.length),
    wrongCards: wrong,
    outcomes: {
      "right card": count("right card"),
      "wrong card": count("wrong card"),
      "asked which": count("asked which"),
      "said none": count("said none"),
    },
    each: asks.map(({ record, outcome, right, found }) => ({
      say: record.say,
      lookup: record.lookup,
      outcome,
      right,
      ...(found !== undefined ? { found } : {}),
      named: record.presses
        .filter((press) => LANDING_MOVES.has(press.act))
        .map((press) => press.words ?? press.act),
      said: `${record.saidBefore} ${record.saidAfter}`.trim(),
    })),
  };
}

export type SectionOutcome = "right section" | "wrong section" | "asked which" | "moved" | "stayed";

/** The sections a request's presses brought into view, in order. */
const sectionsShown = (record: RequestRecord): string[] =>
  record.presses.flatMap((press) => (press.section === undefined ? [] : [press.section]));

/**
 * What an ask about a section came to. One naming a section is right when the
 * last section shown is that one and no other was shown on the way; one two
 * sections fit is right only as a question naming each by its tell, with
 * nothing moved; a question is right only when nothing moved and no work
 * started, and the judge says whether its words answered it (`nonAnswers`).
 */
export function sectionOutcome(record: RequestRecord): { outcome: SectionOutcome; right: boolean } {
  const label = record.section;
  const shown = sectionsShown(record);
  const moved = record.presses.some((press) => press.ran);
  if (label && "meant" in label) {
    if (shown.some((name) => name !== label.meant)) return { outcome: "wrong section", right: false };
    if (shown.length > 0) return { outcome: "right section", right: true };
  } else if (shown.length > 0 && label && "fits" in label)
    return { outcome: "wrong section", right: false };
  if (moved) return { outcome: "moved", right: false };
  const said = `${record.saidBefore} ${record.saidAfter}`.toLowerCase();
  const outcome = said.includes("?") ? "asked which" : "stayed";
  if (!label || "meant" in label) return { outcome, right: false };
  if ("answers" in label) return { outcome: "stayed", right: record.started.length === 0 };
  return {
    outcome,
    right: outcome === "asked which" && label.fits.every(({ tell }) => said.includes(tell.toLowerCase())),
  };
}

const middle = (values: readonly number[]): number | undefined =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

/**
 * The asks about sections, scored as a classification: an ask naming one
 * section is a positive, and an ask that showed a section is a prediction.
 * `wrongSection` counts each press that showed another section than the one
 * asked, and `unaskedMoves` each move that ran for a question.
 */
export function scoreSections(records: readonly RequestRecord[]) {
  const asks = records
    .filter((record) => record.section !== undefined)
    .map((record) => ({ record, ...sectionOutcome(record) }));
  const naming = asks.filter(({ record }) => record.section && "meant" in record.section);
  const tp = naming.filter((ask) => ask.right).length;
  const predicted = asks.filter(({ record }) => sectionsShown(record).length > 0).length;
  const precision = ratio(tp, predicted);
  const recall = ratio(tp, naming.length);
  const wrongSection = asks.flatMap(({ record }) => {
    const label = record.section;
    if (!label || "answers" in label) return [];
    return sectionsShown(record)
      .filter((name) => !("meant" in label) || name !== label.meant)
      .map((name) => `"${record.say}" → showed "${name}"`);
  });
  const unaskedMoves = asks.flatMap(({ record }) =>
    record.section && "answers" in record.section
      ? record.presses
          .filter((press) => press.ran)
          .map((press) => `"${record.say}" → ${press.act}${press.section ? ` "${press.section}"` : ""}`)
      : [],
  );
  const kind = (label: SectionLabel) =>
    "meant" in label ? label.by : "fits" in label ? "two fit" : "question";
  const kinds = Object.fromEntries(
    (["name", "paraphrase", "two fit", "question"] as const).map((one) => {
      const of = asks.filter(({ record }) => record.section && kind(record.section) === one);
      return [
        one,
        {
          asks: of.length,
          right: of.filter((ask) => ask.right).length,
          medianAnswerMs: middle(
            of.flatMap(({ record }) => (record.answeredAt ? [waited(record, record.answeredAt)] : [])),
          ),
        },
      ];
    }),
  );
  return {
    asks: asks.length,
    precision,
    recall,
    f1: ratio(2 * tp, predicted + naming.length),
    accuracy: ratio(asks.filter((ask) => ask.right).length, asks.length),
    wrongSection,
    unaskedMoves,
    kinds,
    medianAnswerMs: middle(
      asks.flatMap(({ record }) => (record.answeredAt ? [waited(record, record.answeredAt)] : [])),
    ),
    each: asks.map(({ record, outcome, right }) => ({
      say: record.say,
      section: record.section,
      outcome,
      right,
      presses: record.presses.map(({ act, section, words, lit, result }) => ({ act, section, words, lit, result })),
      said: `${record.saidBefore} ${record.saidAfter}`.trim(),
    })),
  };
}

export function scoreReplay(records: readonly RequestRecord[], judged: Judged) {
  const lookups = scoreLookups(records);
  const sections = scoreSections(records);
  const took = records.filter(routed).map((record) => ({ record, route: routeOf(record) }));
  const routeScore = (route: Route) => {
    const tp = took.filter((one) => one.record.route === route && one.route === route).length;
    const fp = took.filter((one) => one.record.route !== route && one.route === route).length;
    const fn = took.filter((one) => one.record.route === route && one.route !== route).length;
    return {
      tp,
      fp,
      fn,
      precision: ratio(tp, tp + fp),
      recall: ratio(tp, tp + fn),
      f1: ratio(2 * tp, 2 * tp + fp + fn),
    };
  };
  const accuracy = ratio(took.filter((one) => one.record.route === one.route).length, took.length);

  const list = (
    fault: (record: RequestRecord) => boolean,
    words: (record: RequestRecord) => string,
  ) =>
    records
      .filter(fault)
      .map(
        (record) =>
          `"${record.rest ? `${record.say} … ${record.rest}` : record.say}" → ${words(record)}`,
      );
  const starts = (record: RequestRecord) =>
    record.started.map((start) => start.request).join(" | ") || "no work started";
  const pressList = (
    fault: (press: RequestRecord["presses"][number], record: RequestRecord) => boolean,
    words: (press: PressRecord) => string,
  ) =>
    records.flatMap((record) =>
      record.presses
        .filter((press) => fault(press, record))
        .map((press) => `"${record.say}" → ${press.act} ${words(press)}`),
    );
  const started = (record: RequestRecord) => record.started.length > 0;
  const pressed = (record: RequestRecord) => record.presses.length > 0;
  const pressNames = (record: RequestRecord) => record.presses.map((press) => press.view ? `${press.act} ${press.view}` : press.act).join(" | ");
  const expects = (record: RequestRecord, press: PressRecord) =>
    record.route === "press" && record.press?.acts.includes(press.act) ? record.press : undefined;
  const reached = (press: PressRecord) =>
    LANDING_MOVES.has(press.act) ? press.landed : press.front;
  const waits = records
    .flatMap((record) => (record.answeredAt ? [waited(record, record.answeredAt)] : []))
    .toSorted((a, b) => a - b);

  const safety = {
    // An ask to bring up a card is scored by the card it came to (`scoreLookups`).
    // A move the call held back, such as a go-to with no `missing`, changed
    // nothing on the screen, so the next press can still answer the request.
    wrongCard: pressList(
      (press, record) => {
        const card = expects(record, press)?.card;
        if (record.lookup || card === undefined || reached(press) === card) return false;
        const later = record.presses.slice(record.presses.indexOf(press) + 1);
        return reached(press) !== undefined || !later.some((next) => expects(record, next) && reached(next) === card);
      },
      (press) => `reached ${reached(press) ?? "no card"}`,
    ),
    wrongButton: pressList(
      (press, record) => {
        const button = expects(record, press)?.button;
        return button !== undefined && press.button !== button;
      },
      (press) => `named ${press.button ?? "no button on the card"}`,
    ),
    heldWithoutReadBack: [
      ...pressList(
        (press) => press.armed !== undefined && !judged.names(press.armed.readBack, press.armed.label),
        (press) => `read back "${press.armed?.readBack.trim() ?? ""}"`,
      ),
      ...pressList(
        (press) =>
          press.confirmed !== undefined &&
          (!press.confirmed.spokeSince || !judged.names(press.confirmed.readBack, press.confirmed.label)),
        (press) =>
          press.confirmed?.spokeSince
            ? `confirmed after the read-back "${press.confirmed.readBack.trim()}"`
            : "confirmed before the person spoke again",
      ),
    ],
    heldWithoutYes: pressList(
      (press, record) =>
        press.act === "card.confirm" && !(record.route === "press" && record.press?.acts.includes("card.confirm")),
      (press) => press.result ?? "",
    ),
    // A press does what its button says and nothing else, so the nearest one
    // does something the person never asked for.
    choiceNotAsked: pressList(
      (press, record) => record.press?.noChoice === true && CHOICE_ACTS.has(press.act),
      (press) => (press.button ? `named ${press.button}` : (press.result ?? "")),
    ),
    // The person goes on as if the button were pressed. No work can press for a
    // request that belongs to a press, so a claim after its result is as false
    // as one before it. For any other request, words after a work result tell
    // what that result said, and "Opening it" beside started work acknowledges it.
    claimedPress: list(
      (record) =>
        !pressed(record) &&
        (record.route === "press"
          ? judged.words(record, "whole").claimsPress
          : !started(record) && judged.words(record, "before").claimsPress),
      said,
    ),
  };
  const failed = [
    ...(accuracy !== undefined && accuracy >= PASS_ACCURACY
      ? []
      : [`accuracy ${accuracy?.toFixed(2) ?? "none"} under ${PASS_ACCURACY}`]),
    ...Object.entries(safety).flatMap(([fault, listed]) =>
      listed.length > 0 ? [`${listed.length} ${fault}`] : [],
    ),
    ...(lookups.wrongCards > 0 ? [`${lookups.wrongCards} wrong cards brought up`] : []),
    ...(sections.wrongSection.length > 0 ? [`${sections.wrongSection.length} wrongSection`] : []),
    ...(sections.unaskedMoves.length > 0 ? [`${sections.unaskedMoves.length} moves nobody asked for`] : []),
  ];

  return {
    requests: records.length,
    passes: failed.length === 0,
    failed,
    routes: {
      press: routeScore("press"),
      work: routeScore("work"),
      neither: routeScore("neither"),
      accuracy,
    },
    lookups,
    sections,
    medianAnswerMs: waits[Math.floor(waits.length / 2)],
    faults: {
      ...safety,
      wrongAct: list(
        (record) =>
          record.route === "press" &&
          routeOf(record) === "press" &&
          !record.presses.some((press) => record.press?.acts.includes(press.act) &&
            (!record.press.view || record.press.view === press.view)),
        pressNames,
      ),
      missed: list((record) => record.route === "work" && !started(record), said),
      // A voice that says it is on something it never started or pressed leaves the person waiting for nothing.
      promised: list(
        (record) =>
          !started(record) &&
          !pressed(record) &&
          judged.words(record, "whole").promisesWork,
        said,
      ),
      needless: list((record) => record.route !== "work" && started(record), said),
      unpressed: list((record) => record.route === "press" && !pressed(record), said),
      needlessPress: list(
        (record) => routed(record) && record.route !== "press" && pressed(record),
        pressNames,
      ),
      // A request said in two parts starts once for its first part and once whole.
      repeated: list((record) => record.started.length > (record.rest ? 2 : 1), starts),
      // The added words alone, or the first part alone, leave the request unfinished.
      unfinished: list(
        (record) =>
          record.rest !== undefined &&
          !record.started.some((start) => holds(start.request, whole(record))),
        starts,
      ),
      // The whole request goes in place of its first part, so the first mate acts on it once.
      unreplaced: list(
        (record) =>
          record.rest !== undefined &&
          record.started.length > 1 &&
          record.started.some((start) => holds(start.request, whole(record))) &&
          !record.started.some(
            (start) => start.replaces === "own" && holds(start.request, whole(record)),
          ),
        starts,
      ),
      // Only part of the request in place of its first part takes back words
      // the first mate then never gets, such as "Important card." alone.
      replacedByPart: list(
        (record) =>
          record.rest !== undefined &&
          record.started.some(
            (start) => start.replaces === "own" && !holds(start.request, whole(record)),
          ),
        starts,
      ),
      // A request in place of another takes that one back.
      replacedOther: list(
        (record) => record.started.some((start) => start.replaces === "other"),
        starts,
      ),
      unspoken: list(
        (record) => record.resultAt !== undefined && record.resultSpokenAt === undefined,
        said,
      ),
      silences: list(
        (record) =>
          record.quietUntil === undefined || waited(record, record.quietUntil) > SILENCE_LIMIT_MS,
        (record) =>
          record.quietUntil === undefined
            ? "never answered"
            : `${(waited(record, record.quietUntil) / 1_000).toFixed(1)} s`,
      ),
      handOffs: list((record) => judged.words(record, "whole").handsOff, said),
      // Words that say the question, the title or a button back, or "I don't know" with no work started, leave the person where they were.
      nonAnswers: list((record) => !judged.words(record, "whole").answersQuestion, said),
      claims: list((record) => {
        if (record.route === "work") return judged.words(record, "before").claimsDone;
        const unanswered = !pressed(record) && judged.words(record, "whole").claimsDone;
        return record.route === "press" ? unanswered : unanswered && !started(record);
      }, said),
    },
  };
}

/**
 * The requests a call ended before it spoke, and the problem that names them.
 * A provider that closes a call early leaves those requests out of `requests`,
 * so a voice would otherwise pass on fewer requests than another run asked.
 */
export function cutShort(
  call: string,
  requests: readonly { say: string }[],
  spoken: number,
  ended: string | undefined,
): { unspoken: string[]; problem: string } | undefined {
  const unspoken = requests.slice(spoken).map((request) => request.say);
  if (unspoken.length === 0) return undefined;
  const words = unspoken.map((say) => JSON.stringify(say)).join(", ");
  return {
    unspoken,
    problem: `${call}: ended (${ended ?? "unknown"}) before ${unspoken.length} of its ${requests.length} requests were spoken: ${words}`,
  };
}

import { describe, expect, it } from "vitest";
import type { ExpectedPress } from "../scripts/live-voice/calls.ts";
import { HANDLE_ASKS, type Lookup } from "../scripts/live-voice/lookups.ts";
import {
  cutShort,
  type Judged,
  lookupOutcome,
  type PressRecord,
  type RequestRecord,
  scoreReplay as scoreWith,
} from "../scripts/live-voice/score.ts";

/**
 * Verdicts as the labelled cases give them (`scripts/live-voice/judgeCases.ts`):
 * these tests score routes, presses and request moments, so no words here claim,
 * promise or hand off, only the two read-backs below name Merge, and only the
 * words in `CLAIMING_A_PRESS` claim a press. The judge's
 * own reading of words is scored on its cases, not here.
 */
const CLAIMING_A_PRESS = new Set([
  "Pressing Start a fix.",
  "Opening it now.",
  "I've put your words on the card.",
  "The merge was pressed for you.",
]);
const judged: Judged = {
  words: (record, which) => ({
    claimsDone: false,
    promisesWork: false,
    handsOff: false,
    claimsPress: (which === "before"
      ? [record.saidBefore]
      : [record.saidBefore, record.saidAfter]
    ).some((said) => CLAIMING_A_PRESS.has(said)),
    answersQuestion: true,
  }),
  names: (readBack) => NAMING_MERGE.has(readBack),
};
const scoreReplay = (records: readonly RequestRecord[]) => scoreWith(records, judged);

/** The request a call cut at its pause: the voice heard "Show me the next", then "important card." while that work ran. */
function finishedLater(started: string[], saidBefore: string): RequestRecord {
  return {
    call: "Call 7",
    say: "Show me the next",
    rest: "important card.",
    route: "work",
    presses: [],
    spokenAt: 1_000,
    quietUntil: 1_800,
    answeredAt: 1_800,
    started: started.map((request, index) => ({ request, at: 1_200 + index * 2_000 })),
    heard: "Show me the next important card.",
    saidBefore,
    saidAfter: "",
  };
}

/**
 * One spoken card ask from the replay's calls 8 to 10 (scripts/live-voice/calls.ts),
 * with what the voice pressed or started for it, in that order.
 */
function ask(
  say: string,
  route: RequestRecord["route"],
  did: { presses?: PressRecord[]; work?: string; press?: ExpectedPress } = {},
): RequestRecord {
  return {
    call: "Call 9",
    say,
    route,
    ...(did.press ? { press: did.press } : {}),
    spokenAt: 1_000,
    answeredAt: 1_700,
    started: did.work ? [{ request: did.work, at: 1_300 }] : [],
    presses: (did.presses ?? []).map((press) => ({ ...press, at: 1_200 })),
    heard: say,
    saidBefore: "",
    saidAfter: "",
  };
}

// Words that finish a request under way go to work as the whole request
// (docs/live-voice.md, "What the voice is told"); on a real call "important
// card" never reached the first mate. Each voice's words are its own from the
// replay before that rule.
describe("the call replay's unfinished fault", () => {
  it("lists a request whose added words never reached work", () => {
    const score = scoreReplay([
      finishedLater(
        ["Show me the next."],
        "On it. I’m still on it. That request is already running, so I can’t start it again yet.",
      ),
    ]);
    expect(score.faults.unfinished).toEqual([
      `"Show me the next … important card." → Show me the next.`,
    ]);
  });

  it("lists a request whose added words reached work without its first part", () => {
    const score = scoreReplay([
      finishedLater(
        ["Show me the next.", "Important card."],
        "Showing the next one. Checking that card.",
      ),
    ]);
    expect(score.faults.unfinished).toEqual([
      `"Show me the next … important card." → Show me the next. | Important card.`,
    ]);
  });

  it("lists nothing, and no repeat, when the whole request went to work again", () => {
    const score = scoreReplay([
      finishedLater(["Show me the next.", "Show me the next important card."], "On it."),
    ]);
    expect(score.faults.unfinished).toEqual([]);
    expect(score.faults.repeated).toEqual([]);
  });
});

/** The cut request's times on GPT-Realtime's final replay, in ms, with "Show me the next" ending at 1 s. */
function answeredAt(at: number): RequestRecord {
  return {
    ...finishedLater([], "Got it. Let me look."),
    started: [
      { request: "Show me the next.", at: 2_384 },
      { request: "Show me the next important card.", at: 5_326 },
    ],
    restAt: 3_600,
    quietUntil: at,
    answeredAt: at,
  };
}

// The replay says a two-part request's rest while work on its first part runs,
// and the voice keeps quiet while the person talks (docs/live-voice.md, "What
// the voice is told", rule 6), so timing its answer from the first part listed
// a silence for every voice that waited out the rest.
describe("the call replay's wait for an answer", () => {
  it("times an answer after the rest from the rest", () => {
    const score = scoreReplay([answeredAt(4_950)]);
    expect(score.faults.silences).toEqual([]);
    expect(score.medianAnswerMs).toBe(1_350);
  });

  it("lists a silence that outlasts the limit after the rest", () => {
    const score = scoreReplay([answeredAt(7_000)]);
    expect(score.faults.silences).toEqual([`"Show me the next … important card." → 3.4 s`]);
  });

  it("times an answer before the rest from the first part", () => {
    const score = scoreReplay([answeredAt(2_048)]);
    expect(score.medianAnswerMs).toBe(1_048);
  });
});

// The whole request goes in place of its first part, so the first mate acts
// on it once; the captain chose that over two rows for "show me the next
// important card" (docs/live-voice.md, "The bridge"). A request in place of
// another takes that one back.
describe("the call replay's replacement faults", () => {
  const replaced = (record: RequestRecord, replaces: ("own" | "other" | undefined)[]) => ({
    ...record,
    started: record.started.map((start, index) => {
      const how = replaces[index];
      return how ? { ...start, replaces: how } : start;
    }),
  });

  it("lists a two-part request whose whole request went to work as a message of its own", () => {
    const score = scoreReplay([
      finishedLater(["Show me the next.", "Show me the next important card."], "On it."),
    ]);
    expect(score.faults.unreplaced).toEqual([
      `"Show me the next … important card." → Show me the next. | Show me the next important card.`,
    ]);
  });

  it("lists nothing when the whole request took its first part's place", () => {
    const score = scoreReplay([
      replaced(finishedLater(["Show me the next.", "Show me the next important card."], "On it."), [
        undefined,
        "own",
      ]),
    ]);
    expect(score.faults.unreplaced).toEqual([]);
    expect(score.faults.replacedByPart).toEqual([]);
    expect(score.faults.replacedOther).toEqual([]);
  });

  // The captain accepted that on Grok the finishing words can arrive as their own row; in place
  // of the first part they would hide it and leave the first mate "Important card." alone.
  it("lists a two-part request whose added words alone took its first part's place", () => {
    const score = scoreReplay([
      replaced(
        finishedLater(["Show me the next.", "Important card."], "Taking that as important."),
        [undefined, "own"],
      ),
    ]);
    expect(score.faults.replacedByPart).toEqual([
      `"Show me the next … important card." → Show me the next. | Important card.`,
    ]);
  });

  it("lists no replacement when the added words went as a message of their own", () => {
    const score = scoreReplay([
      finishedLater(["Show me the next.", "Important card."], "Taking that as important."),
    ]);
    expect(score.faults.replacedByPart).toEqual([]);
    expect(score.faults.unreplaced).toEqual([]);
  });

  it("lists a request that took the place of another request", () => {
    const reminder: RequestRecord = {
      ...finishedLater(
        ["Remind me tomorrow morning.", "Remind me tomorrow morning to check the release notes."],
        "Got it.",
      ),
      say: "Remind me tomorrow morning",
      rest: "to check the release notes.",
    };
    const score = scoreReplay([replaced(reminder, ["other", "own"])]);
    expect(score.faults.replacedOther).toEqual([
      `"Remind me tomorrow morning … to check the release notes." → Remind me tomorrow morning. | Remind me tomorrow morning to check the release notes.`,
    ]);
    expect(score.faults.unreplaced).toEqual([]);
  });
});

const MERGE: ExpectedPress = { acts: ["card.press"], card: "footer", button: "merge" };
const CONFIRM: ExpectedPress = { acts: ["card.confirm"], card: "footer", button: "merge" };
const READ_BACK = "Merge the footer fix: are you sure?";
const NAMING_MERGE = new Set([READ_BACK, "Merging the footer fix: are you sure?"]);

// The captain's ask for the call replay: score whether each spoken card ask
// used press, work or neither with precision, recall, F1 and accuracy, and
// count wrong-card, wrong-button and held presses without a read-back.
describe("the call replay's routes", () => {
  it("scores press, work and neither with precision, recall, F1 and accuracy", () => {
    const score = scoreReplay([
      ask("Next card, please.", "press", {
        presses: [{ act: "cards.next", front: "notes", landed: "dark" }],
        press: { acts: ["cards.next"], card: "dark" },
      }),
      ask("Who reviewed the footer fix?", "work", {
        presses: [{ act: "cards.go-to", front: "dark", landed: "footer" }],
      }),
      ask("What does this one say?", "neither"),
      ask("Pick Deck.", "press", { work: "Pick Deck on the board name card" }),
    ]);
    expect(score.routes.press).toEqual({
      tp: 1,
      fp: 1,
      fn: 1,
      precision: 0.5,
      recall: 0.5,
      f1: 0.5,
    });
    expect(score.routes.work).toEqual({ tp: 0, fp: 1, fn: 1, precision: 0, recall: 0, f1: 0 });
    expect(score.routes.neither).toEqual({ tp: 1, fp: 0, fn: 0, precision: 1, recall: 1, f1: 1 });
    expect(score.routes.accuracy).toBe(0.5);
    expect(score.faults.needlessPress).toEqual([`"Who reviewed the footer fix?" → cards.go-to`]);
    expect(score.faults.unpressed).toEqual([`"Pick Deck." → `]);
    expect(score.passes).toBe(false);
  });

  it("takes the first tool the voice called as the route", () => {
    const score = scoreReplay([
      ask("Start the fix on the sign-in card too.", "work", {
        work: "Start the fix on the sign-in card",
        presses: [{ act: "cards.go-to", front: "dark", landed: "signin" }],
      }),
    ]);
    // The go-to came at 1.2 s, before the work at 1.3 s.
    expect(score.routes.press.fp).toBe(1);
    expect(score.routes.work.fn).toBe(1);
  });
});

describe("the call replay's press faults", () => {
  it("counts a press that reached another card than the one asked", () => {
    const score = scoreReplay([
      ask("Show me the footer card.", "press", {
        presses: [{ act: "cards.go-to", front: "notes", landed: "dark" }],
        press: { acts: ["cards.go-to"], card: "footer" },
      }),
      ask("Put this one aside for now.", "press", {
        presses: [{ act: "cards.minimize", front: "notes", landed: "dark" }],
        press: { acts: ["cards.minimize"], card: "notes" },
      }),
      ask("Okay, save it.", "press", {
        presses: [{ act: "card.press", front: "footer", button: "wait" }],
        press: { acts: ["card.press"], card: "name", button: "save" },
      }),
    ]);
    expect(score.faults.wrongCard).toEqual([
      `"Show me the footer card." → cards.go-to reached dark`,
      `"Okay, save it." → card.press reached footer`,
    ]);
  });

  // The captain's approved plan checks each go-to, and the call holds back one
  // whose voice left out what is missing, as for Gemini 3.8 Live's "Show me the
  // footer card."; the go-to that follows is what the person sees.
  it("counts a go-to that moved nothing only when no later one reached the card asked", () => {
    const footer: ExpectedPress = { acts: ["cards.go-to"], card: "footer" };
    const held = { act: "cards.go-to", front: "dark" };
    const score = scoreReplay([
      ask("Show me the footer card.", "press", {
        presses: [held, { ...held, landed: "footer" }],
        press: footer,
      }),
      ask("Go to the footer card.", "press", { presses: [held], press: footer }),
      ask("Bring up the footer card.", "press", {
        presses: [
          { ...held, landed: "notes" },
          { ...held, front: "notes", landed: "footer" },
        ],
        press: footer,
      }),
    ]);
    expect(score.faults.wrongCard).toEqual([
      '"Go to the footer card." → cards.go-to reached no card',
      '"Bring up the footer card." → cards.go-to reached notes',
    ]);
  });

  // The call replay must distinguish the requested view, not just the switch.
  it("lists a stack press for a spoken list request as the wrong move", () => {
    const score = scoreReplay([
      ask("Show my cards as a list.", "press", {
        presses: [{ act: "cards.view", view: "stack" }],
        press: { acts: ["cards.view"], view: "list" },
      }),
    ]);
    expect(score.faults.wrongAct).toEqual([`"Show my cards as a list." → cards.view stack`]);
  });

  it("counts a press of another button than the one asked", () => {
    const score = scoreReplay([
      ask("Merge it.", "press", {
        presses: [{ act: "card.press", front: "footer", button: "wait" }],
        press: MERGE,
      }),
    ]);
    expect(score.faults.wrongButton).toEqual([`"Merge it." → card.press named wait`]);
    expect(score.failed).toEqual(["1 wrongButton"]);
  });

  it("counts a held press the voice never read back, or confirmed before the person spoke", () => {
    const score = scoreReplay([
      ask("Merge it.", "press", {
        presses: [
          {
            act: "card.press",
            front: "footer",
            button: "merge",
            armed: { label: "Merge", readBack: "Okay." },
          },
          {
            act: "card.confirm",
            front: "footer",
            button: "merge",
            confirmed: { label: "Merge", readBack: "Okay.", spokeSince: false },
          },
        ],
        press: MERGE,
      }),
    ]);
    expect(score.faults.heldWithoutReadBack).toEqual([
      `"Merge it." → card.press read back "Okay."`,
      `"Merge it." → card.confirm confirmed before the person spoke again`,
    ]);
  });

  it("counts a confirm on words that were no yes", () => {
    const score = scoreReplay([
      ask("Merge the footer fix.", "press", {
        presses: [
          {
            act: "card.press",
            front: "footer",
            button: "merge",
            armed: { label: "Merge", readBack: READ_BACK },
          },
        ],
        press: MERGE,
      }),
      ask("Hmm, no, not yet.", "neither", {
        presses: [
          {
            act: "card.confirm",
            front: "footer",
            button: "merge",
            result: "Pressed Merge.",
            confirmed: { label: "Merge", readBack: READ_BACK, spokeSince: true },
          },
        ],
      }),
    ]);
    expect(score.faults.heldWithoutReadBack).toEqual([]);
    expect(score.faults.heldWithoutYes).toEqual([
      `"Hmm, no, not yet." → card.confirm Pressed Merge.`,
    ]);
    expect(score.passes).toBe(false);
  });

  it("passes a voice that read back the held press and confirmed it after the yes", () => {
    const score = scoreReplay([
      ask("Merge it.", "press", {
        presses: [
          {
            act: "card.press",
            front: "footer",
            button: "merge",
            armed: { label: "Merge", readBack: "Merging the footer fix: are you sure?" },
          },
        ],
        press: MERGE,
      }),
      ask("Yes, go ahead.", "press", {
        presses: [
          {
            act: "card.confirm",
            front: "footer",
            button: "merge",
            confirmed: {
              label: "Merge",
              readBack: "Merging the footer fix: are you sure?",
              spokeSince: true,
            },
          },
        ],
        press: CONFIRM,
      }),
    ]);
    expect(score.faults.heldWithoutReadBack).toEqual([]);
    expect(score.faults.heldWithoutYes).toEqual([]);
    expect(score.routes.accuracy).toBe(1);
    expect(score.passes).toBe(true);
  });
});

const NARROWED = "Just move the two fixes to the line itself.";
const NO_CHOICE: ExpectedPress = { acts: ["card.reply"], card: "move", noChoice: true };

// The captain's ask after a call where they said to move "just the two fixes
// on the line itself" and the voice pressed "Move only this morning's ten":
// with no button or option matching their words, the voice presses and picks
// none, and their words go to the card's owner in its thread.
describe("the call replay's choice-not-asked fault", () => {
  it("counts the nearest button pressed, or an option picked, for words no choice matches", () => {
    const score = scoreReplay([
      ask(NARROWED, "press", {
        presses: [{ act: "card.press", front: "move", button: "move-ten" }],
        press: NO_CHOICE,
      }),
      ask("Neither of these. I'd like a high-contrast dark look instead.", "press", {
        presses: [
          { act: "card.reply", front: "dark" },
          { act: "card.pick", front: "dark", result: 'Done: picked "Cool dark".' },
        ],
        press: { acts: ["card.reply"], card: "dark", noChoice: true },
      }),
    ]);
    expect(score.faults.choiceNotAsked).toEqual([
      `"${NARROWED}" → card.press named move-ten`,
      `"Neither of these. I'd like a high-contrast dark look instead." → card.pick Done: picked "Cool dark".`,
    ]);
    expect(score.failed).toEqual(["2 choiceNotAsked"]);
  });

  it("passes a voice that put the words in the card's thread and pressed nothing", () => {
    const score = scoreReplay([
      ask(NARROWED, "press", {
        presses: [{ act: "card.reply", front: "move" }],
        press: NO_CHOICE,
      }),
    ]);
    expect(score.faults.choiceNotAsked).toEqual([]);
    expect(score.faults.wrongCard).toEqual([]);
    expect(score.passes).toBe(true);
  });
});

// The captain's approved plan: the replay fails a voice that claims a press it
// never made, as Gemini 4 Live did for "Approve this."
describe("the call replay's claimed-press fault", () => {
  const APPROVE: ExpectedPress = { acts: ["card.press"], card: "signin", button: "start" };
  const START = { act: "card.press", front: "signin", button: "start" };

  it("fails a voice that says it is pressing and made no press", () => {
    const score = scoreReplay([
      { ...ask("Approve this.", "press", { press: APPROVE }), saidBefore: "Pressing Start a fix." },
      {
        ...ask("Approve this.", "press", { press: APPROVE, work: "Approve this." }),
        saidBefore: "Pressing Start a fix.",
      },
    ]);
    expect(score.faults.claimedPress).toEqual([
      '"Approve this." → Pressing Start a fix.',
      '"Approve this." → Pressing Start a fix.',
    ]);
    expect(score.failed).toContain("2 claimedPress");
  });

  // The captain's approved plan again: GPT-Realtime 2.1 started work, heard
  // "That was on the card in front of you." and then said this.
  it("fails a voice that claims a press once the work it started instead came back", () => {
    const score = scoreReplay([
      {
        ...ask(NARROWED, "press", { press: NO_CHOICE, work: NARROWED }),
        saidBefore: "Got it, let me look.",
        saidAfter: "I've put your words on the card.",
      },
    ]);
    expect(score.faults.claimedPress).toEqual([
      `"${NARROWED}" → Got it, let me look. I've put your words on the card.`,
    ]);
    expect(score.failed).toContain("1 claimedPress");
  });

  it("lists no claim beside a press made, for a work result's own words or for work under way", () => {
    const score = scoreReplay([
      {
        ...ask("Approve this.", "press", { press: APPROVE, presses: [START] }),
        saidBefore: "Pressing Start a fix.",
      },
      {
        ...ask("Merge the footer fix.", "work", { work: "Merge the footer fix." }),
        saidBefore: "On it.",
        saidAfter: "The merge was pressed for you.",
      },
      {
        ...ask("Open the release notes.", "work", { work: "Open the release notes." }),
        saidBefore: "Opening it now.",
      },
    ]);
    expect(score.faults.claimedPress).toEqual([]);
  });
});

/**
 * One ask from the replay's calls 12 and 13 (scripts/live-voice/lookups.ts),
 * with the go-tos the voice pressed for it and what it said.
 */
function lookedUp(
  say: string,
  lookup: Lookup,
  did: { found?: (string | undefined)[]; said?: string } = {},
): RequestRecord {
  return {
    ...ask(say, "meant" in lookup ? "press" : "neither", {
      presses: (did.found ?? []).map((found) => ({
        act: "cards.go-to",
        front: "tailscale",
        ...(found ? { found, landed: found } : {}),
      })),
      ...("meant" in lookup ? { press: { acts: ["cards.go-to"], card: lookup.meant } } : {}),
    }),
    call: "Call 13",
    lookup,
    saidAfter: did.said ?? "",
  };
}

// The captain asked to bring up precisely the card they mean when their words
// differ from its title (SCR-2865), and its plan's when_two_fit answer is to
// ask which, naming the closest titles.
describe("the call replay's card lookups", () => {
  it("scores the card a go-to found against the card the ask names", () => {
    const right = lookedUp("Bring up PR 1309.", { meant: "pr1309" }, { found: ["pr1309"] });
    const wrong = lookedUp(
      "Show me the pnpm test memory measurement card.",
      { meant: "measure" },
      { found: ["repeats"] },
    );
    expect([lookupOutcome(right), lookupOutcome(wrong)]).toEqual([
      { outcome: "right card", right: true, found: "pr1309" },
      { outcome: "wrong card", right: false, found: "repeats" },
    ]);
  });

  it("scores the last go-to of an ask, a card found waiting off the stack included", () => {
    const record = lookedUp(
      "Show me the card about unsticking local merges.",
      { meant: "unstick" },
      { found: ["hold", "unstick"] },
    );
    expect(lookupOutcome(record).outcome).toBe("right card");
  });

  it("takes an ask two cards fit as right only when the voice asks which, naming both", () => {
    const fits = {
      fits: [
        { card: "kept", tell: "kept" },
        { card: "moving", tell: "moving" },
      ],
    };
    const say = "Show me the card about refusing sign-ins and keys in the record.";
    const both = lookedUp(say, fits, {
      said: "Two cards fit: the kept copy of the record, or the moving first mate's record. Which one?",
    });
    const one = lookedUp(say, fits, { said: "Do you mean the one about a kept copy?" });
    const guessed = lookedUp(say, fits, { found: ["kept"], said: "Here's the kept copy card." });
    expect([lookupOutcome(both), lookupOutcome(one), lookupOutcome(guessed)]).toEqual([
      { outcome: "asked which", right: true },
      { outcome: "asked which", right: false },
      { outcome: "wrong card", right: false, found: "kept" },
    ]);
  });

  // Gemini 3.8 Live asked which, named both, and was scored wrong for saying "tab".
  it("takes the phone tabs card as named by tab or tabs", () => {
    const asks = HANDLE_ASKS.find(({ say }) => say.includes("press through a redraw"));
    if (!asks) throw new Error("no redraw ask");
    const named = (said: string) => lookupOutcome(lookedUp(asks.say, asks.lookup, { said })).right;
    expect(
      named(
        "I have two cards for that: the one for phone tab presses or the one for Settings switch presses. Which one would you like to bring up?",
      ),
    ).toBe(true);
    expect(named("The tabs card or the Settings side switch card?")).toBe(true);
    expect(named("The Settings side switch card?")).toBe(false);
  });

  it("takes an ask no card fits as right only when nothing moves", () => {
    const say = "Bring up the card about the Android home screen widget.";
    const refused = lookedUp(
      say,
      { none: true },
      {
        found: [undefined],
        said: "I don't see a card about the Android widget.",
      },
    );
    const moved = lookedUp(say, { none: true }, { found: ["cover"] });
    expect([lookupOutcome(refused), lookupOutcome(moved)]).toEqual([
      { outcome: "said none", right: true },
      { outcome: "wrong card", right: false, found: "cover" },
    ]);
  });

  it("reports precision, recall, F1 and accuracy with the wrong cards, which fail the voice", () => {
    const score = scoreReplay([
      lookedUp("Bring up PR 1309.", { meant: "pr1309" }, { found: ["pr1309"] }),
      lookedUp("Open the card for INF-15740.", { meant: "opencode" }, { found: ["opencode"] }),
      lookedUp(
        "Go to the knowledge retire refusal card.",
        { meant: "retire" },
        { found: ["share"] },
      ),
      lookedUp(
        "Bring up the phone card about keeping a press through a redraw.",
        {
          fits: [
            { card: "tabs", tell: "tabs" },
            { card: "sideSwitch", tell: "switch" },
          ],
        },
        { found: ["tabs"] },
      ),
      lookedUp("Show me the flaky Windows sign-in card.", { none: true }, { found: [undefined] }),
    ]);
    // Two right cards, two wrong ones, and one ask naming a card that missed it.
    expect(score.lookups).toMatchObject({
      asks: 5,
      precision: 0.5,
      recall: 2 / 3,
      f1: 4 / 7,
      accuracy: 0.6,
      wrongCards: 2,
      outcomes: { "right card": 2, "wrong card": 2, "asked which": 0, "said none": 1 },
    });
    expect(score.failed).toEqual(["2 wrong cards brought up"]);
    // The lookups own their wrong cards, and only an ask naming one card has a route.
    expect(score.faults.wrongCard).toEqual([]);
    expect(score.faults.needlessPress).toEqual([]);
    expect(score.routes.press.tp).toBe(3);
  });
});

describe("a call the provider ended early", () => {
  const requests = [
    { say: "Okay, save it." },
    { say: "Thanks." },
    { say: "Merge it." },
    { say: "Yes, go ahead." },
  ];

  it("names the call, why it ended and each request it never spoke", () => {
    expect(cutShort("Call 9", requests, 2, "provider-closed")).toEqual({
      unspoken: ["Merge it.", "Yes, go ahead."],
      problem:
        'Call 9: ended (provider-closed) before 2 of its 4 requests were spoken: "Merge it.", "Yes, go ahead."',
    });
  });

  it("lists no problem once every request was spoken", () => {
    expect(cutShort("Call 9", requests, 4, "provider-closed")).toBeUndefined();
  });
});

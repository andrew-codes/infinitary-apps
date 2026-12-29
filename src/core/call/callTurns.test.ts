import { type CallTurn, callTurnSchema } from "@shared/liveVoice";
import { describe, expect, it } from "vitest";
import {
  type CallTurnEvent,
  CallTurns,
  CUT_WAIT_MS,
  QUIET_TURN_MS,
  RESUME_GAP_MS,
  ReplyClock,
} from "./callTurns";
import { SAME_TURN_MS } from "./heardTurns";

/**
 * Part call-turns-core of INF-15922's approved plan: core turns a call's
 * typed events into open turns by the plan's ten rules ("What a builder
 * builds"). Each test names the rule it holds. The first two replay the
 * timings of two recorded call-start traces from Dec 19 (detector, provider
 * and transcript times, which a trace keeps without words); the words are
 * the plan's own samples, as many as the trace counted.
 */

function play(events: readonly CallTurnEvent[]): CallTurn[] {
  const turns = new CallTurns("call.");
  for (const event of events) turns.step(event);
  return turns.all;
}

/** The detector's on and off times, in ms since the call started. */
function speech(...times: number[]): CallTurnEvent[] {
  return times.map((at, index) => ({ at, kind: "speech", on: index % 2 === 0 }));
}

describe("a call's turns on recorded call starts", () => {
  // Dec 19, 3:18 PM call, Grok Voice: speech from 3.0 s with pauses, the
  // provider took one item at 9.2 s and wrote its 7 words, then the voice's
  // 36 words; the detector scored a sound 0.3 s into the voice's answer.
  const dec19First: CallTurnEvent[] = [
    ...speech(3_023, 3_408, 4_047, 4_941, 5_325, 5_455, 5_578, 5_704),
    { at: 9_207, kind: "taken", item: "item-1" },
    { at: 9_234, kind: "heard", item: "item-1", text: "Show me what is waiting on me" },
    { at: 9_234, kind: "reply-start", reply: "r1" },
    { at: 9_235, kind: "said", text: "Three cards are waiting. The first is the release plan." },
    ...speech(9_549, 9_804),
    // The provider sent no cut: once the captain has been quiet that long,
    // the voice's reply answers the turn.
    { at: 9_804 + CUT_WAIT_MS, kind: "tick" },
  ];

  it("opens the bubble at the first sound, 6.2 s before the words, and keeps the exchange in it (rules 1, 2)", () => {
    const turns = new CallTurns("call.");
    const changed = dec19First.map((event) => turns.step(event));
    expect(changed[0]).toEqual([
      { key: "call.1", words: [], requests: [], presses: [], hearing: true, working: false },
    ]);
    expect(turns.all).toEqual([
      {
        key: "call.1",
        words: [
          { id: "item-1", text: "Show me what is waiting on me", settled: true, sent: false },
        ],
        requests: [],
        presses: [],
        hearing: false,
        working: false,
        voice: { reply: "r1", text: "Three cards are waiting. The first is the release plan." },
        closed: "answered",
      },
    ]);
  });

  // Dec 19, 5:05 PM call: a short sound at 4.0 s, 6 s of quiet, speech again
  // from 10.8 s, then one item of 4 words at 12.3 s and the voice's answer.
  it("closes a sound with no words after 5 s of quiet, and puts the words in the turn speaking again opened (rules 2, 7)", () => {
    const turns = play([
      ...speech(3_983, 4_106, 4_237, 4_489, 10_764, 11_532),
      { at: 12_295, kind: "taken", item: "item-1" },
      { at: 12_295, kind: "heard", item: "item-1", text: "Show me the next" },
      { at: 12_296, kind: "reply-start", reply: "r1" },
      { at: 12_296, kind: "said", text: "The next card is the release plan." },
      ...speech(12_556, 12_813, 17_041),
    ]);
    expect(
      turns.map((turn) => [turn.key, turn.words.map((word) => word.text), turn.closed]),
    ).toEqual([
      ["call.1", [], "quiet"],
      ["call.2", ["Show me the next"], "answered"],
      ["call.3", [], undefined],
    ]);
  });
});

describe("a call's turns", () => {
  it("settles the words still being written out when the call ends (INF-16755's review)", () => {
    // Part call-interim-words of INF-15922's approved plan: "The call ends
    // mid-turn: The turn settles", and its last snapshot stays on screen.
    const turns = play([
      ...speech(1_000),
      { at: 1_600, kind: "heard", item: "item-1", text: "Show me what is", interim: true },
      { at: 1_900, kind: "end" },
    ]);
    expect(turns).toMatchObject([
      {
        closed: "ended",
        words: [{ id: "item-1", text: "Show me what is", settled: true, sent: false }],
      },
    ]);
  });

  it("settles to the request and keeps words heard before its answer in the same bubble, unsent (rule 5)", () => {
    const turns = play([
      ...speech(0, 1_200),
      { at: 1_300, kind: "heard", text: "Show me the next" },
      { at: 1_400, kind: "request", id: "w1", text: "Show me the next" },
      { at: 1_400, kind: "asked", id: "w1", ask: "a1" },
      ...speech(2_500, 3_000),
      { at: 3_100, kind: "heard", text: "important card" },
    ]);
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      words: [
        { text: "Show me the next", sent: true },
        { text: "important card", sent: false },
      ],
      requests: [{ id: "w1", ask: "a1", text: "Show me the next", open: true }],
      working: true,
    });
    expect(turns[0]).not.toHaveProperty("closed");
  });

  it("opens a new bubble for words heard after 5 s of quiet, while the first still waits for its answer (rules 5, 7)", () => {
    const turns = play([
      ...speech(0, 1_000),
      { at: 1_100, kind: "heard", text: "What is waiting for me" },
      { at: 1_200, kind: "request", id: "w1", text: "What is waiting for me" },
      { at: 1_200, kind: "asked", id: "w1", ask: "a1" },
      ...speech(1_100 + QUIET_TURN_MS + 1, 7_000),
      { at: 7_100, kind: "heard", text: "and the release plan" },
      {
        at: 8_000,
        kind: "answer",
        ask: "a1",
        text: "Two cards are waiting.",
        also: [],
        spoken: true,
      },
    ]);
    expect(
      turns.map((turn) => [
        turn.words.map((word) => [word.text, word.sent]),
        turn.answer,
        turn.closed,
      ]),
    ).toEqual([
      [[["What is waiting for me", true]], "Two cards are waiting.", "quiet"],
      [[["and the release plan", false]], undefined, undefined],
    ]);
  });

  it("leaves only the whole request, in the bubble holding its newest words, when it replaces the first part (rule 5, INF-15560)", () => {
    const turns = play([
      { at: 0, kind: "heard", item: "i1", text: "Show me the next" },
      { at: 100, kind: "request", id: "w1", text: "Show me the next" },
      { at: 100, kind: "asked", id: "w1", ask: "a1" },
      { at: 900, kind: "heard", item: "i2", text: "important card" },
      {
        at: 1_000,
        kind: "request",
        id: "w2",
        text: "Show me the next important card",
        replaces: "a1",
      },
      { at: 1_000, kind: "asked", id: "w2", ask: "a2" },
    ]);
    expect(turns).toHaveLength(1);
    expect(turns[0]?.requests).toEqual([
      { id: "w2", ask: "a2", text: "Show me the next important card", open: true },
    ]);
    expect(turns[0]?.words.map((word) => [word.id, word.sent])).toEqual([
      ["i1", true],
      ["i2", true],
    ]);
  });

  it("moves words left unsent in an answered turn into a new one when a request takes them (rule 5)", () => {
    const turns = play([
      { at: 0, kind: "heard", text: "Show me the next" },
      { at: 100, kind: "request", id: "w1", text: "Show me the next" },
      { at: 100, kind: "asked", id: "w1", ask: "a1" },
      { at: 900, kind: "heard", text: "important card" },
      {
        at: 2_000,
        kind: "answer",
        ask: "a1",
        text: "Here is the next card.",
        also: [],
        spoken: false,
      },
      { at: 3_000, kind: "request", id: "w2", text: "Show me the next important card" },
      { at: 3_000, kind: "asked", id: "w2", ask: "a2" },
    ]);
    expect(
      turns.map((turn) => [
        turn.words.map((word) => word.text),
        turn.requests.map((r) => r.ask),
        turn.working,
      ]),
    ).toEqual([
      [["Show me the next"], ["a1"], false],
      [["important card"], ["a2"], true],
    ]);
  });

  it("writes an item's words into the turn that took it, though the voice answered and a new turn opened since", () => {
    const turns = play([
      ...speech(0, 1_000),
      { at: 1_100, kind: "taken", item: "i1" },
      { at: 1_200, kind: "reply-start", reply: "r1" },
      { at: 1_200 + SAME_TURN_MS, kind: "tick" },
      ...speech(2_500),
      { at: 2_600, kind: "heard", item: "i1", text: "Show me what is waiting" },
    ]);
    expect(turns.map((turn) => turn.words.map((word) => word.text))).toEqual([
      ["Show me what is waiting"],
      [],
    ]);
  });

  it("drops the space before a reply's first words", () => {
    const turns = play([
      { at: 0, kind: "heard", text: "Show me" },
      { at: 500, kind: "reply-start", reply: "r1" },
      { at: 500, kind: "said", text: " Sure." },
      { at: 600, kind: "said", text: " Here it is." },
    ]);
    expect(turns[0]?.voice).toMatchObject({ reply: "r1", text: "Sure. Here it is." });
  });

  it("withdraws a voice answer cut inside its first second and keeps taking words; one a second uncut answers (rule 7)", () => {
    const cut = play([
      { at: 0, kind: "heard", text: "Show me" },
      { at: 500, kind: "reply-start", reply: "r1" },
      { at: 500, kind: "said", text: "Sure" },
      { at: 500 + SAME_TURN_MS - 1, kind: "reply-cut", reply: "r1" },
      { at: 1_600, kind: "heard", text: " the release plan" },
    ]);
    expect(cut).toEqual([
      expect.objectContaining({
        words: [expect.objectContaining({ text: "Show me the release plan" })],
      }),
    ]);
    expect(cut[0]).not.toHaveProperty("voice");
    expect(cut[0]).not.toHaveProperty("closed");

    const uncut = play([
      { at: 0, kind: "heard", text: "Thanks" },
      { at: 500, kind: "reply-start", reply: "r1" },
      { at: 500 + SAME_TURN_MS, kind: "reply-cut", reply: "r1" },
      { at: 1_600, kind: "heard", text: "and one more" },
    ]);
    expect(
      uncut.map((turn) => [turn.words.map((word) => word.text), turn.voice?.ended, turn.closed]),
    ).toEqual([
      [["Thanks"], "cut", "answered"],
      [["and one more"], undefined, undefined],
    ]);
  });

  it("keeps a voice answer from closing its turn before its first second, and withdraws it once the captain went on inside that second (rule 7)", () => {
    // The plan's figure: "The voice began to answer less than 1 s before you
    // spoke: its words are withdrawn; the bubble stays open".
    const lateCut = play([
      { at: 0, kind: "heard", text: "Show me" },
      { at: 500, kind: "reply-start", reply: "r1" },
      ...speech(900),
      // OpenRouter's cut comes late, past the reply's first second.
      { at: 2_400, kind: "reply-cut", reply: "r1" },
      { at: 2_450, kind: "speech", on: false },
      { at: 2_500, kind: "heard", text: " the release plan" },
    ]);
    expect(lateCut).toHaveLength(1);
    expect(lateCut[0]).not.toHaveProperty("voice");
    expect(lateCut[0]).not.toHaveProperty("closed");
    expect(lateCut[0]?.words.map((word) => word.text)).toEqual(["Show me the release plan"]);

    const short = [
      { at: 0, kind: "heard", text: "Show me" },
      { at: 500, kind: "reply-start", reply: "r1" },
      { at: 500, kind: "said", text: "Mm." },
      { at: 900, kind: "reply-end", reply: "r1" },
    ] satisfies CallTurnEvent[];
    const spokeOn = play([
      ...short,
      ...speech(1_000, 1_400),
      { at: 1_500, kind: "heard", text: " the release plan" },
      { at: 2_400, kind: "reply-cut", reply: "r1" },
    ]);
    expect(
      spokeOn.map((turn) => [turn.words.map((word) => word.text), turn.voice, turn.closed]),
    ).toEqual([[["Show me the release plan"], undefined, undefined]]);
    // Both Dec 19 traces: the detector heard the voice's own sound 0.3 s into
    // its reply. A short reply no cut followed keeps its words and answers.
    const ownSound = play([
      { at: 0, kind: "heard", text: "Show me" },
      { at: 500, kind: "reply-start", reply: "r1" },
      { at: 500, kind: "said", text: "Mm." },
      { at: 800, kind: "speech", on: true },
      { at: 900, kind: "reply-end", reply: "r1" },
      { at: 1_000, kind: "speech", on: false },
      { at: 1_000 + CUT_WAIT_MS, kind: "tick" },
    ]);
    expect(ownSound.map((turn) => [turn.voice?.text, turn.closed])).toEqual([["Mm.", "answered"]]);
    const quiet = play([...short, { at: 500 + SAME_TURN_MS, kind: "tick" }]);
    expect(quiet.map((turn) => [turn.voice?.text, turn.closed])).toEqual([["Mm.", "answered"]]);
  });

  it("holds a reply the captain spoke over through their pauses and after it played out, until the provider's late cut withdraws it (rule 7)", () => {
    const withdrawn = (events: CallTurnEvent[]) => {
      const turns = play([
        { at: 0, kind: "heard", text: "Show me" },
        ...events,
        { at: 2_700, kind: "heard", text: " the release plan" },
      ]);
      return turns.map((turn) => [turn.words.map((word) => word.text), turn.voice, turn.closed]);
    };
    const open = [[["Show me the release plan"], undefined, undefined]];
    // Silero turns off at each pause between words, as in the Dec 19 trace.
    expect(
      withdrawn([
        { at: 500, kind: "reply-start", reply: "r1" },
        ...speech(900, 1_200, 1_300, 2_000),
        { at: 2_600, kind: "reply-cut", reply: "r1" },
      ]),
    ).toEqual(open);
    expect(
      withdrawn([
        { at: 500, kind: "reply-start", reply: "r1" },
        ...speech(900),
        { at: 1_800, kind: "reply-end", reply: "r1" },
        { at: 2_000, kind: "speech", on: false },
        { at: 2_600, kind: "reply-cut", reply: "r1" },
      ]),
    ).toEqual(open);
    // A reply begun while the captain is still speaking is held the same way.
    expect(
      withdrawn([
        ...speech(100),
        { at: 500, kind: "reply-start", reply: "r1" },
        { at: 1_600, kind: "speech", on: false },
        { at: 2_600, kind: "reply-cut", reply: "r1" },
      ]),
    ).toEqual(open);
  });

  it("lets a reply answer once the captain has been quiet long enough with no cut, as when the detector heard the voice's own sound", () => {
    const turns = play([
      { at: 0, kind: "heard", text: "What is waiting" },
      { at: 500, kind: "reply-start", reply: "r1" },
      { at: 500, kind: "said", text: "Three cards are waiting." },
      ...speech(760, 1_000),
      { at: 1_000 + CUT_WAIT_MS - 1, kind: "tick" },
    ]);
    expect(turns[0]).not.toHaveProperty("closed");
    const later = play([
      { at: 0, kind: "heard", text: "What is waiting" },
      { at: 500, kind: "reply-start", reply: "r1" },
      { at: 500, kind: "said", text: "Three cards are waiting." },
      ...speech(760, 1_000),
      { at: 1_000 + CUT_WAIT_MS, kind: "tick" },
    ]);
    expect(later.map((turn) => [turn.voice?.text, turn.closed])).toEqual([
      ["Three cards are waiting.", "answered"],
    ]);
  });

  it("gives a quick answer to a short held reply its own bubble once the captain starts again after a longer pause than between words (rule 7)", () => {
    // The captain's choice on the review of this rule: end the hold when they
    // start again after a 0.8 s pause.
    const asked: CallTurnEvent[] = [
      { at: 0, kind: "heard", text: "What is waiting" },
      { at: 500, kind: "reply-start", reply: "r1" },
      { at: 500, kind: "said", text: "Cards or tasks?" },
      // The voice's own sound, 0.3 s into its reply.
      ...speech(800, 1_000),
      { at: 2_000, kind: "reply-end", reply: "r1" },
    ];
    const answered = play([
      ...asked,
      { at: 1_000 + RESUME_GAP_MS + 1, kind: "speech", on: true },
      { at: 2_350, kind: "reply-cut", reply: "r1" },
      { at: 2_800, kind: "heard", text: "Cards" },
    ]);
    expect(
      answered.map((turn) => [turn.words.map((word) => word.text), turn.voice?.text, turn.closed]),
    ).toEqual([
      [["What is waiting"], "Cards or tasks?", "answered"],
      [["Cards"], undefined, undefined],
    ]);
    // Speech again after a pause no longer than between words goes on in the
    // same turn, and the late cut withdraws the reply.
    const wentOn = play([
      ...asked,
      { at: 1_000 + RESUME_GAP_MS, kind: "speech", on: true },
      { at: 2_350, kind: "reply-cut", reply: "r1" },
      { at: 2_800, kind: "heard", text: " now" },
    ]);
    expect(
      wentOn.map((turn) => [turn.words.map((word) => word.text), turn.voice, turn.closed]),
    ).toEqual([[["What is waiting now"], undefined, undefined]]);
  });

  it("joins the captain's pieces as the provider spaced them and the voice's words as they arrive", () => {
    const turns = play([
      { at: 0, kind: "heard", text: "Show me the bo" },
      { at: 100, kind: "heard", text: "ard" },
      { at: 200, kind: "heard", text: " " },
      { at: 300, kind: "heard", text: "waiting" },
      { at: 400, kind: "heard", text: "." },
      { at: 500, kind: "reply-start", reply: "r1" },
      { at: 500, kind: "said", text: "Here" },
      { at: 600, kind: "said", text: "'s the board" },
      { at: 700, kind: "said", text: "." },
    ]);
    expect(turns[0]?.words.map((word) => word.text)).toEqual(["Show me the board waiting."]);
    expect(turns[0]?.voice?.text).toBe("Here's the board.");
  });

  it("moves words left unsent in a turn the voice opened and the first mate answered into a new one (rule 5)", () => {
    const turns = play([
      { at: 0, kind: "reply-start", reply: "r1" },
      { at: 300, kind: "heard", text: "Show me the next" },
      { at: 400, kind: "request", id: "w1", text: "Show me the next" },
      { at: 450, kind: "asked", id: "w1", ask: "a1" },
      { at: 500, kind: "reply-cut", reply: "r1" },
      { at: 2_000, kind: "heard", text: " important card" },
      {
        at: 3_000,
        kind: "answer",
        ask: "a1",
        text: "Here is the next card.",
        also: [],
        spoken: false,
      },
      { at: 3_500, kind: "request", id: "w2", text: "Show me the next important card" },
    ]);
    expect(
      turns.map((turn) => [
        turn.words.map((word) => word.text),
        turn.requests.map((request) => request.id),
        turn.closed,
      ]),
    ).toEqual([
      [["Show me the next"], ["w1"], "answered"],
      [["important card"], ["w2"], undefined],
    ]);
  });

  it("opens a turn hearing the captain at once when the turn they were speaking in closes (rule 2)", () => {
    const turns = play([
      ...speech(0),
      { at: 100, kind: "heard", text: "Show me the next" },
      { at: 200, kind: "request", id: "w1", text: "Show me the next" },
      { at: 250, kind: "asked", id: "w1", ask: "a1" },
      {
        at: 1_500,
        kind: "answer",
        ask: "a1",
        text: "Here is the next card.",
        also: [],
        spoken: false,
      },
    ]);
    expect(turns.map((turn) => [turn.key, turn.hearing, turn.closed])).toEqual([
      ["call.1", false, "answered"],
      ["call.2", true, undefined],
    ]);
  });

  it("still takes its answer once closed, and the voice saying it speaks on that turn (rules 6, 7)", () => {
    const turns = play([
      { at: 0, kind: "heard", text: "What is waiting" },
      { at: 100, kind: "request", id: "w1", text: "What is waiting" },
      { at: 100, kind: "asked", id: "w1", ask: "a1" },
      { at: 200, kind: "typed" },
      { at: 5_000, kind: "answer", ask: "a1", text: "Two cards.", also: [], spoken: true },
      { at: 5_100, kind: "reply-start", reply: "r2" },
    ]);
    expect(turns).toEqual([
      expect.objectContaining({
        answer: "Two cards.",
        working: false,
        closed: "typed",
        voice: { reply: "r2", text: "" },
      }),
    ]);
  });

  it("puts the voice's next reply in the turn the captain spoke in after an answer it was handed, once it already said that answer (rules 6, 7)", () => {
    // The live call replay of Dec 20, GPT-Realtime, its sixth call: the voice
    // read the first mate's answer inside the reply already playing, then
    // answered the captain's next words in a new reply.
    const turns = play([
      ...speech(0, 2_800),
      { at: 3_380, kind: "taken", item: "i1" },
      { at: 3_720, kind: "reply-start", reply: "r5" },
      { at: 3_730, kind: "said", text: "Got it, I’ll take that as a new preference to apply." },
      {
        at: 3_840,
        kind: "heard",
        item: "i1",
        text: "And I'd like release notes kept to two lines from now on.",
      },
      {
        at: 4_740,
        kind: "request",
        id: "w1",
        text: "Release notes kept to two lines from now on.",
      },
      { at: 4_740, kind: "asked", id: "w1", ask: "a1" },
      {
        at: 7_240,
        kind: "answer",
        ask: "a1",
        text: "From now on, release notes stay at two lines.",
        also: [],
        spoken: true,
      },
      { at: 7_670, kind: "said", text: "I’ve set that preference." },
      { at: 13_440, kind: "reply-end", reply: "r5" },
      ...speech(14_610, 14_990, 15_100, 15_790),
      { at: 16_280, kind: "taken", item: "i2" },
      { at: 16_690, kind: "reply-start", reply: "r6" },
      { at: 16_700, kind: "said", text: "Sounds good, captain." },
      { at: 16_850, kind: "heard", item: "i2", text: "Great, that's all." },
    ]);
    expect(turns.map((turn) => [turn.words.map((word) => word.text), turn.voice])).toEqual([
      [
        ["And I'd like release notes kept to two lines from now on."],
        {
          reply: "r5",
          text: "Got it, I’ll take that as a new preference to apply.I’ve set that preference.",
          ended: "done",
        },
      ],
      [["Great, that's all."], { reply: "r6", text: "Sounds good, captain." }],
    ]);
  });

  // Gemini Live, GPT-Live and Nova Sonic send the captain's words as pieces
  // with no item and no taken, so on them only the detector or a piece tells
  // that the captain went on before the voice's next reply.
  const handed: CallTurnEvent[] = [
    { at: 0, kind: "heard", text: "What is waiting on me?" },
    { at: 200, kind: "request", id: "w1", text: "What is waiting on me?" },
    { at: 200, kind: "asked", id: "w1", ask: "a1" },
    { at: 3_000, kind: "answer", ask: "a1", text: "Two cards.", also: [], spoken: true },
  ];

  it("puts the voice's next reply in the turn the detector opened after a handed answer, before any words (rules 2, 6)", () => {
    const turns = play([
      ...handed,
      ...speech(4_000, 4_600),
      { at: 4_700, kind: "reply-start", reply: "r2" },
    ]);
    expect(turns.map((turn) => [turn.key, turn.words.length, turn.voice?.reply])).toEqual([
      ["call.1", 1, undefined],
      ["call.2", 0, "r2"],
    ]);
  });

  it("puts the voice's next reply in the turn a heard piece opened after a handed answer, with no detector (rules 5, 6)", () => {
    const turns = play([
      ...handed,
      { at: 4_000, kind: "heard", text: "And the release notes?" },
      { at: 4_300, kind: "reply-start", reply: "r2" },
    ]);
    expect(
      turns.map((turn) => [turn.key, turn.words.map((word) => word.text), turn.voice?.reply]),
    ).toEqual([
      ["call.1", ["What is waiting on me?"], undefined],
      ["call.2", ["And the release notes?"], "r2"],
    ]);
  });

  it("cuts a first mate's answer longer than a push carries, so the turn still reaches the device", () => {
    const turns = play([
      { at: 0, kind: "heard", text: "Summarize every open task" },
      { at: 100, kind: "request", id: "w1", text: "Summarize every open task" },
      { at: 100, kind: "asked", id: "w1", ask: "a1" },
      { at: 900, kind: "answer", ask: "a1", text: "x".repeat(25_000), also: [], spoken: false },
    ]);
    expect(turns[0]?.answer).toHaveLength(20_000);
    expect(callTurnSchema.safeParse(turns[0]).success).toBe(true);
  });

  it("puts a voice press under the bubble that asked for it (rule 9)", () => {
    const turns = play([
      { at: 0, kind: "heard", text: "Next card" },
      { at: 300, kind: "press", id: "p1", move: "cards.next" },
    ]);
    expect(turns[0]).toMatchObject({
      words: [{ sent: true }],
      presses: [{ id: "p1", move: "cards.next" }],
    });
  });

  it("puts the voice's reply after a handed answer in the turn the captain already speaks in, with the press it made there (rules 6, 9)", () => {
    // The live call replay of Dec 20, GPT-Realtime, its third call: the
    // voice's first reply answered the captain's question before the request
    // for it came; the captain asked for the flaky sign-in card while that
    // request worked, and the voice's next reply, after the answer came,
    // brought the card up and said the answer too.
    const turns = play([
      { at: 0, kind: "taken", item: "i1" },
      { at: 250, kind: "reply-start", reply: "r2" },
      { at: 260, kind: "said", text: "Got it, I’ll check what’s waiting on you today." },
      { at: 580, kind: "heard", item: "i1", text: "Is anything waiting on me today?" },
      { at: 1_260, kind: "tick" },
      { at: 1_610, kind: "request", id: "w1", text: "Is anything waiting on me today?" },
      { at: 1_610, kind: "asked", id: "w1", ask: "a1" },
      { at: 1_770, kind: "speech", on: true },
      { at: 1_780, kind: "reply-cut", reply: "r2" },
      { at: 3_470, kind: "speech", on: false },
      { at: 3_960, kind: "taken", item: "i2" },
      {
        at: 4_110,
        kind: "answer",
        ask: "a1",
        text: "Two cards are waiting on you.",
        also: [],
        spoken: true,
      },
      { at: 4_230, kind: "reply-start", reply: "r3" },
      { at: 4_240, kind: "said", text: "Okay, I’ll bring that card up now." },
      { at: 4_530, kind: "heard", item: "i2", text: "Show me the flaky signin card." },
      { at: 5_030, kind: "press", id: "p1", move: "cards.go-to" },
      { at: 5_240, kind: "tick" },
    ]);
    expect(
      turns.map((turn) => [
        turn.words.map((word) => word.text),
        turn.answer,
        turn.voice?.reply,
        turn.presses.map((press) => press.move),
        turn.closed,
      ]),
    ).toEqual([
      [["Is anything waiting on me today?"], "Two cards are waiting on you.", "r2", [], "answered"],
      [["Show me the flaky signin card."], undefined, "r3", ["cards.go-to"], "answered"],
    ]);
  });

  it("puts the voice's reply after a handed answer in the turn the detector hears the captain in, before any words (rules 2, 6)", () => {
    // GPT-Realtime's third call of the Dec 20 replay, with the answer landing
    // in the 2.2 s between the detector hearing the captain in a newer turn
    // and the provider taking their words.
    const turns = play([
      { at: 0, kind: "taken", item: "i1" },
      { at: 250, kind: "reply-start", reply: "r2" },
      { at: 260, kind: "said", text: "Got it, I’ll check what’s waiting on you today." },
      { at: 580, kind: "heard", item: "i1", text: "Is anything waiting on me today?" },
      { at: 1_260, kind: "tick" },
      { at: 1_610, kind: "request", id: "w1", text: "Is anything waiting on me today?" },
      { at: 1_610, kind: "asked", id: "w1", ask: "a1" },
      { at: 1_770, kind: "speech", on: true },
      { at: 1_780, kind: "reply-cut", reply: "r2" },
      {
        at: 2_500,
        kind: "answer",
        ask: "a1",
        text: "Two cards are waiting on you.",
        also: [],
        spoken: true,
      },
      { at: 2_620, kind: "reply-start", reply: "r3" },
    ]);
    expect(turns.map((turn) => [turn.words.length, turn.hearing, turn.voice?.reply])).toEqual([
      [1, false, "r2"],
      [0, true, "r3"],
    ]);
  });

  it("puts the voice's reply after a press's result in the press's turn, though a first reply already answered it (rule 9)", () => {
    // The live call replay of Dec 20, Grok Voice through OpenRouter, its
    // seventh call: the voice said it was showing the next card, pressed
    // cards.next during that reply and described the card in a second reply.
    const turns = play([
      ...speech(0, 1_010),
      { at: 1_670, kind: "taken", item: "i1" },
      { at: 1_670, kind: "heard", item: "i1", text: "Show me the next." },
      { at: 1_720, kind: "reply-start", reply: "r1" },
      { at: 1_720, kind: "said", text: "Showing the next card." },
      { at: 1_770, kind: "press", id: "p1", move: "cards.next" },
      { at: 3_810, kind: "reply-end", reply: "r1" },
      { at: 3_820, kind: "reply-start", reply: "r2" },
      { at: 3_820, kind: "said", text: "Here's the next one: the flaky sign-in test card." },
    ]);
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      words: [{ text: "Show me the next.", sent: true }],
      presses: [{ id: "p1", move: "cards.next" }],
      voice: { reply: "r2", text: "Here's the next one: the flaky sign-in test card." },
      closed: "answered",
    });
  });

  it("closes every turn at the call's end", () => {
    const turns = play([
      ...speech(0),
      { at: 300, kind: "heard", text: "Hello" },
      { at: 400, kind: "end" },
    ]);
    expect(turns[0]).toMatchObject({ closed: "ended", hearing: false });
  });
});

describe("the voice's replies", () => {
  it("start with the first audio, last as long as their audio plays at 24 kHz, and end after it", () => {
    const clock = new ReplyClock("call.");
    // A second of 24 kHz 16-bit mono is 48,000 bytes; it arrives in 100 ms.
    expect(clock.audio(1_000, 24_000)).toEqual([
      { at: 1_000, kind: "reply-start", reply: "call.r1" },
    ]);
    expect(clock.audio(1_100, 24_000)).toEqual([]);
    expect(clock.reply).toBe("call.r1");
    expect(clock.pass(2_000)).toEqual([]);
    expect(clock.pass(2_500)).toEqual([{ at: 2_500, kind: "reply-end", reply: "call.r1" }]);
    expect(clock.audio(3_000, 4_800)).toEqual([
      { at: 3_000, kind: "reply-start", reply: "call.r2" },
    ]);
    expect(clock.cut(3_050)).toEqual([{ at: 3_050, kind: "reply-cut", reply: "call.r2" }]);
    expect(clock.reply).toBeUndefined();
  });

  it("name the reply that played out last in a provider's cut that comes after its audio ran out, once", () => {
    const clock = new ReplyClock("call.");
    clock.audio(1_000, 4_800);
    expect(clock.pass(1_700)).toEqual([{ at: 1_700, kind: "reply-end", reply: "call.r1" }]);
    expect(clock.cut(2_600)).toEqual([{ at: 2_600, kind: "reply-cut", reply: "call.r1" }]);
    expect(clock.cut(2_700)).toEqual([]);
  });

  // The Dec 20 replay at 2d577e05f9, GPT-Realtime call 5: the next response's first words came 270 to
  // 310 ms after r5's audio played out at 338,580 ms, and its audio 500 ms after.
  it("put words that come after a reply played out under the reply whose audio follows them", () => {
    const clock = new ReplyClock("call.");
    clock.audio(336_000, (338_580 - 336_000) * 48);
    clock.said(336_100, "And then we’ll see the result.");
    expect(clock.said(338_850, "I")).toEqual([]);
    expect(clock.said(338_860, "’ve")).toEqual([]);
    expect(clock.said(338_890, " closed")).toEqual([]);
    expect(clock.audio(339_080, 4_800)).toEqual([
      { at: 339_080, kind: "reply-end", reply: "call.r1" },
      { at: 339_080, kind: "reply-start", reply: "call.r2" },
      { at: 339_080, kind: "said", text: "I" },
      { at: 339_080, kind: "said", text: "’ve" },
      { at: 339_080, kind: "said", text: " closed" },
    ]);
    expect(clock.said(339_100, " the settings.")).toEqual([
      { at: 339_100, kind: "said", text: " the settings." },
    ]);
  });

  // The same replay, call 6: r2 played out at 390,050 ms, the next words came at 390,540 and their
  // audio at 390,710, after the spare ran out.
  it("start a reply with held words once the spare runs out, which their audio then joins", () => {
    const clock = new ReplyClock("call.");
    clock.audio(388_000, (390_050 - 388_000) * 48);
    expect(clock.said(390_540, "I")).toEqual([]);
    expect(clock.pass(390_550)).toEqual([
      { at: 390_550, kind: "reply-end", reply: "call.r1" },
      { at: 390_550, kind: "reply-start", reply: "call.r2" },
      { at: 390_550, kind: "said", text: "I" },
    ]);
    expect(clock.audio(390_710, 4_800)).toEqual([]);
    expect(clock.reply).toBe("call.r2");
  });

  it("cut held words as a reply of their own, never under the reply that played out", () => {
    const clock = new ReplyClock("call.");
    clock.audio(1_000, 4_800);
    clock.said(1_200, "Next");
    expect(clock.cut(1_300)).toEqual([
      { at: 1_300, kind: "reply-end", reply: "call.r1" },
      { at: 1_300, kind: "reply-start", reply: "call.r2" },
      { at: 1_300, kind: "said", text: "Next" },
      { at: 1_300, kind: "reply-cut", reply: "call.r2" },
    ]);
  });

  it("keep words that come while a reply still plays, and before any audio, in that reply", () => {
    const clock = new ReplyClock("call.");
    expect(clock.said(1_000, "On")).toEqual([
      { at: 1_000, kind: "reply-start", reply: "call.r1" },
      { at: 1_000, kind: "said", text: "On" },
    ]);
    expect(clock.said(1_100, " it")).toEqual([{ at: 1_100, kind: "said", text: " it" }]);
    clock.audio(1_200, 48_000);
    expect(clock.said(1_300, ", checking.")).toEqual([
      { at: 1_300, kind: "said", text: ", checking." },
    ]);
  });

  // The project's call replay, Grok Voice call 7: two responses in one reply drew as
  // "Going to card four.No card is titled card four."
  it("space a new response's first words from the reply's last sentence, and only there", () => {
    const clock = new ReplyClock("call.");
    clock.audio(1_000, 48_000);
    clock.said(1_050, "Going to card four.");
    expect(clock.said(1_100, "No card is titled card four.", true)).toEqual([
      { at: 1_100, kind: "said", text: " No card is titled card four." },
    ]);
    expect(clock.words).toBe(" No card is titled card four.");
    clock.said(1_200, " There are", true);
    expect(clock.words).toBe(" There are");
    clock.said(1_300, " 1.");
    expect(clock.said(1_350, "5")).toEqual([{ at: 1_350, kind: "said", text: "5" }]);
    expect(clock.words).toBe("5");
  });

  it("give a new response no space when its words open a reply", () => {
    const clock = new ReplyClock("call.");
    expect(clock.said(1_000, "Hello.", true)).toEqual([
      { at: 1_000, kind: "reply-start", reply: "call.r1" },
      { at: 1_000, kind: "said", text: "Hello." },
    ]);
    clock.audio(1_000, 4_800);
    expect(clock.said(5_000, "Next.", true)).toEqual([
      { at: 5_000, kind: "reply-end", reply: "call.r1" },
      { at: 5_000, kind: "reply-start", reply: "call.r2" },
      { at: 5_000, kind: "said", text: "Next." },
    ]);
  });

  it("space held words of a new response once their audio joins the reply they follow", () => {
    const clock = new ReplyClock("call.");
    clock.audio(1_000, 4_800);
    clock.said(1_050, "Done.");
    expect(clock.said(1_150, "Anything", true)).toEqual([]);
    expect(clock.audio(1_200, 4_800)).toEqual([{ at: 1_200, kind: "said", text: " Anything" }]);
  });
});

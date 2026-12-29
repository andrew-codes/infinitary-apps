import type { DrawnTurn } from "@shared/callShare";
import type { CallTurn } from "@shared/liveVoice";
import { describe, expect, it } from "vitest";
import {
  placeTurns,
  turnDrawn,
  turnLine,
  turnsAfterRecord,
  turnsEnded,
  turnsFromWords,
  turnTaken,
  turnWords,
  wordsPlayed,
} from "./callTurns";

/**
 * Intent: the captain's Approve and build on INF-15922's plan, "Open turns:
 * one bubble and one line per exchange", its ten rules (docs/live-voice.md,
 * "The words"). Fixture: turns as the first mate's computer sends them for
 * the plan's own scenes. Failure, for each: the line shows other words, in
 * another ink, or a turn stands in another place.
 */

const NOW = { recorded: 0, at: 1_000 };
const turn = (over: Partial<CallTurn> = {}): CallTurn => ({
  key: "c.1",
  words: [],
  requests: [],
  presses: [],
  hearing: false,
  working: false,
  ...over,
});
const word = (id: string, text: string, over: Partial<CallTurn["words"][number]> = {}) => ({
  id,
  text,
  settled: true,
  sent: false,
  ...over,
});
const drawn = (one: CallTurn, said = ""): DrawnTurn => ({
  turn: one,
  after: 0,
  openedAt: 1_000,
  heard: true,
  said,
});

describe("the captain's words in a turn (rules 3, 4 and 5)", () => {
  it("are dim and arriving until a request takes them, then the request as recorded", () => {
    const words = [word("i1", "show me what is waiting on me", { settled: false })];
    expect(turnWords(turn({ words }))).toEqual({
      parts: [{ text: "show me what is waiting on me", dim: true }],
      text: "show me what is waiting on me",
      arriving: true,
    });
    const requests = [{ id: "r1", ask: "a1", text: "Show me what is waiting on me.", open: true }];
    expect(
      turnWords(
        turn({ words: words.map((one) => ({ ...one, settled: true, sent: true })), requests }),
      ),
    ).toEqual({
      parts: [{ text: "Show me what is waiting on me.", dim: false }],
      text: "Show me what is waiting on me.",
      arriving: false,
    });
  });

  it("join the same bubble, dim, when they come after its request, and stay dim once it closes", () => {
    const added = turn({
      words: [word("i1", "Show me the next.", { sent: true }), word("i2", "important card")],
      requests: [{ id: "r1", text: "Show me the next.", open: true }],
      working: true,
    });
    const parts = [
      { text: "Show me the next.", dim: false },
      { text: " important card", dim: true },
    ];
    expect(turnWords(added)).toMatchObject({ parts, arriving: true });
    expect(turnWords({ ...added, closed: "quiet" })).toMatchObject({ parts, arriving: false });
  });

  it("still arrive after their turn closed, until the provider wrote them all", () => {
    const closed = (settled: boolean) =>
      turnWords(turn({ closed: "typed", words: [word("i1", "And put the rel", { settled })] }));
    expect(closed(false).arriving).toBe(true);
    expect(closed(true).arriving).toBe(false);
  });

  it("are the words as heard where a press took them, which opens no request", () => {
    expect(
      turnWords(
        turn({
          words: [word("i1", "Ship it, please.", { sent: true })],
          presses: [{ id: "p1", move: "card.press" }],
        }),
      ).parts,
    ).toEqual([{ text: "Ship it, please.", dim: false }]);
  });

  it("are joined with a space only where their script has one", () => {
    const both = (a: string, b: string) =>
      turnWords(turn({ words: [word("i1", a), word("i2", b)] })).text;
    expect(both("Wait", "show me the board")).toBe("Wait show me the board");
    expect(both("次のカード", "を見せて")).toBe("次のカードを見せて");
  });
});

describe("the first mate's line in a turn (rule 6)", () => {
  const voice = { reply: "v1", text: "On it, one moment." };
  it("is its answer, else Working while a request is open, else the voice's heard words", () => {
    expect(turnLine(drawn(turn({ voice }), "On it,"))).toEqual({
      kind: "said",
      text: "On it,",
      arriving: true,
    });
    expect(turnLine(drawn(turn({ voice, working: true }), "On it,"))).toEqual({ kind: "working" });
    expect(turnLine(drawn(turn({ voice, answer: "Two cards\nwait." }), "On it,"))).toEqual({
      kind: "answer",
      text: "Two cards wait.",
    });
    expect(turnLine(drawn(turn({ voice })))).toBeNull();
  });

  it("settles where the captain cut in", () => {
    expect(turnLine(drawn(turn({ voice: { ...voice, ended: "cut" } }), "On it,"))).toEqual({
      kind: "said",
      text: "On it,",
      arriving: false,
    });
  });
});

describe("the voice's words in step with its sound (rule 6)", () => {
  // 116 letters and spaces: 6.8 s at the brisk pace, 13 s in the voice of the Dec 19 call.
  const text =
    "All calm here. Three tasks are running, two are done since breakfast, and nothing waits on you but the release card.";
  const voice = { reply: "v1", text };

  it("shows nothing before a sound, then whole words as far as the sound got", () => {
    expect(wordsPlayed(voice, undefined, "")).toBe("");
    expect(wordsPlayed(voice, { seconds: 0, queued: 13 }, "")).toBe("");
    // Half of thirteen seconds: 58 of 116 letters, inside "done".
    expect(wordsPlayed(voice, { seconds: 6.5, queued: 13 }, "")).toBe(
      "All calm here. Three tasks are running, two are done since",
    );
  });

  it("does not run to the end of words whose sound is still on its way", () => {
    // Two seconds came and played: 34 letters at the brisk pace, never all 116.
    expect(wordsPlayed(voice, { seconds: 2, queued: 2 }, "")).toBe(
      "All calm here. Three tasks are",
    );
  });

  it("shows every word once the reply played out, or ended with no sound to follow", () => {
    expect(wordsPlayed({ ...voice, ended: "done" }, { seconds: 13, queued: 13 }, "")).toBe(text);
    expect(wordsPlayed({ ...voice, ended: "done" }, undefined, "")).toBe(text);
  });

  it("never takes back a word already shown when more sound comes", () => {
    const shown = wordsPlayed(voice, { seconds: 2, queued: 2 }, "");
    expect(wordsPlayed(voice, { seconds: 2, queued: 20 }, shown)).toBe(shown);
  });
});

describe("a turn's place among the recorded rounds", () => {
  type Round = { id: string; at: number; turn?: string; ask?: string };
  const place = (rounds: Round[], live: DrawnTurn[]) =>
    placeTurns(rounds, live, (round) => round).map((entry) =>
      "round" in entry ? entry.round.id : `${entry.turn}(${entry.parts.map((p) => p.id)})`,
    );
  const asking = drawn(turn({ requests: [{ id: "r1", ask: "a1", text: "Next.", open: true }] }));

  it("is one round for its messages, by its own key or a request's message", () => {
    expect(place([{ id: "typed", at: 1 }], [{ ...asking, after: 1 }])).toEqual(["typed", "c.1()"]);
    expect(
      place(
        [
          { id: "typed", at: 1 },
          { id: "first", at: 2, ask: "a1" },
          { id: "second", at: 3, turn: "c.1" },
        ],
        [{ ...asking, after: 1 }],
      ),
    ).toEqual(["typed", "c.1(first,second)"]);
  });

  it("keeps a turn's messages one round once no live turn is left", () => {
    expect(
      place(
        [
          { id: "first", at: 2, turn: "c.1" },
          { id: "press", at: 3 },
          { id: "second", at: 4, turn: "c.1" },
        ],
        [],
      ),
    ).toEqual(["c.1(first,second)", "press"]);
  });

  it("stands above what was recorded after it opened, and a turn still empty below it", () => {
    expect(place([{ id: "typed", at: 5 }], [{ ...asking, after: 1 }])).toEqual(["c.1()", "typed"]);
    // The next turn opened as the typed message closed the last, before the page heard of it.
    const opened = turnTaken([], turn({ hearing: true }), { recorded: 1, at: 1 });
    const spoke = turnTaken(
      turnsAfterRecord(opened, 5),
      turn({ hearing: true, words: [word("i1", "And")] }),
      { recorded: 5, at: 2 },
    );
    expect(place([{ id: "typed", at: 5 }], spoke)).toEqual(["typed", "c.1()"]);
  });

  it("holds after a sound no words came of, which is let go", () => {
    const now = { recorded: 0, at: 1 };
    const steps = [
      turn({ key: "c.1", hearing: true }),
      turn({ key: "c.1", closed: "quiet" }),
      turn({ key: "c.2", closed: "quiet", words: [word("i1", "How are you?")] }),
      turn({ key: "c.3", requests: [{ id: "r1", text: "Show me the next.", open: true }] }),
    ];
    const live = steps.reduce<DrawnTurn[]>((held, one) => turnTaken(held, one, now), []);
    expect(live.map((one) => one.turn.key)).toEqual(["c.2", "c.3"]);
    expect(place([{ id: "asked", at: 5, turn: "c.3" }], [...turnsAfterRecord(live, 5)])).toEqual([
      "c.2()",
      "c.3(asked)",
    ]);
  });

  it("holds above its own press as its words are written after it", () => {
    const pressing = turn({ presses: [{ id: "p1", move: "card.press" }] });
    const pressed = turnTaken([], pressing, { recorded: 1, at: 1 });
    const written = turnTaken(
      turnsAfterRecord(pressed, 5),
      { ...pressing, words: [word("i1", "Ship it.", { sent: true })] },
      { recorded: 5, at: 2 },
    );
    expect(place([{ id: "press", at: 5 }], written)).toEqual(["c.1()", "press"]);
  });

  it("leaves no row for a sound no words came of, and waits for words the provider still writes", () => {
    expect(turnDrawn(drawn(turn({ closed: "quiet" })))).toBe(false);
    expect(turnDrawn(drawn(turn({ hearing: true })))).toBe(true);
    expect(
      turnDrawn(drawn(turn({ closed: "quiet", words: [word("i1", "", { settled: false })] }))),
    ).toBe(true);
  });
});

it("settles every turn as its call ends, its voice's line at the last word heard", () => {
  const [ended] = turnsEnded([
    drawn(
      turn({
        hearing: true,
        words: [word("i1", "And then", { settled: false })],
        voice: { reply: "v1", text: "Three tasks are running." },
      }),
      "Three tasks",
    ),
  ]);
  expect(ended?.turn).toMatchObject({ hearing: false, closed: "ended", voice: { ended: "cut" } });
  expect(ended?.turn.words).toEqual([word("i1", "And then")]);
  expect(ended && turnWords(ended.turn).arriving).toBe(false);
  expect(ended && turnLine(ended)).toEqual({ kind: "said", text: "Three tasks", arriving: false });
  // The provider took a sound and never wrote it: nothing of it is left to draw.
  const [silent] = turnsEnded([drawn(turn({ words: [word("i1", "", { settled: false })] }))]);
  expect(silent && turnDrawn(silent)).toBe(false);
});

// `call-turns.md`: "An older home sends no turn ..., and a newer window keeps
// drawing the call's words from its `words` pushes."
it("draws one exchange at a time from the words of a computer that sends no turns", () => {
  const steps = [
    ["captain", " Show me the bo"],
    ["captain", "ard."],
    ["first-mate", "It is "],
    ["first-mate", "up."],
    ["captain", "Thanks."],
  ] as const;
  const turns = steps.reduce<DrawnTurn[]>(
    (now, [who, text]) => turnsFromWords(now, who, text, NOW),
    [],
  );
  expect(turns.map((one) => [turnWords(one.turn).text, one.said])).toEqual([
    ["Show me the board.", "It is up."],
    ["Thanks.", ""],
  ]);
});

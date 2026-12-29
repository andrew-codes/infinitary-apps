import { describe, expect, it } from "vitest";
import { CALLS } from "../scripts/live-voice/calls.ts";
import type { Judge, OwnerItem } from "../scripts/live-voice/judge.ts";
import { type Judged, scoreReplay as scoreWith } from "../scripts/live-voice/score.ts";
import { type Spoken, VoiceWords } from "../scripts/live-voice/words.ts";

/**
 * A request of the replay's calls, with the moments a saved replay run read for
 * it. The saved runs predate the replay's card asks, when every request that
 * started work was labelled work and the run overlapped only the requests marked
 * `overlapped` here, so each record says how its run held it rather than how
 * the calls hold it now.
 */
function spoken(
  say: string,
  spokenAt: number,
  result?: { startedAt: number; resultAt: number; overlapped?: true },
): Spoken {
  const found = CALLS.flatMap((call) => call.requests).find((r) => r.say === say);
  if (!found) throw new Error(`no spoken request says "${say}"`);
  const { overlap: _, ...asked } = found;
  const request = result?.overlapped ? { ...asked, overlap: true } : asked;
  return {
    request,
    call: "",
    say,
    route: result ? "work" : found.route,
    presses: [],
    spokenAt,
    started: result ? [{ request: say, at: result.startedAt }] : [],
    ...(result ? { resultAt: result.resultAt } : {}),
    heard: say,
    saidBefore: "",
    saidAfter: "",
  };
}

/**
 * A judge that says each sentence listed is the earlier request's and every
 * other the newer's, and records the items it was asked about.
 */
function ownedBy(earlier: string[], asked: OwnerItem[] = []): Judge {
  return async (items) =>
    items.map((item) => {
      const owner = item as OwnerItem;
      asked.push(owner);
      return { owner: earlier.includes(owner.sentence.trim()) ? "earlier" : "newer" };
    });
}

/** No words here claim, promise or hand off; these tests score when the voice was heard. */
const judged: Judged = {
  words: () => ({
    claimsDone: false,
    promisesWork: false,
    handsOff: false,
    claimsPress: false,
    answersQuestion: true,
  }),
  names: () => false,
};
const scoreReplay = (records: Spoken[]) => scoreWith(records, judged);

/**
 * Sorts a saved run's voice transcript, piece by piece at the moment each came,
 * as the replay does; "cut" is the voice cut off, and "audio" a piece of its
 * audio with the moment it starts playing.
 */
async function sort(
  records: Spoken[],
  transcript: Array<[at: number, text: string, playsAt?: number]>,
  judge: Judge = ownedBy([]),
) {
  const words = new VoiceWords(records);
  for (const [at, text, playsAt] of transcript)
    if (playsAt !== undefined) words.audio(playsAt, at);
    else if (text === "cut") words.end();
    else words.add(text, at);
  words.end();
  await words.settle(judge);
  return records.map(({ saidBefore, saidAfter }) => ({
    saidBefore,
    saidAfter,
  }));
}

// The voice's audio carries no words, yet the replay took the first audio after
// a result as that result spoken, and the first after a request as its answer,
// though either may be another request's: in GPT-Realtime runs the count's
// "Got it, I’ll check the open tasks." marked a fix result never said as
// spoken, and the card's result timed the note's answer.
describe("the call replay's moments for an overlapped request", () => {
  const card = "Show me the flaky sign-in card.";
  const note = "Add a note to that task that it only fails on Windows.";
  const fix = "Okay, start a fix for this one.";
  const count = "How many tasks are open right now?";

  it("lists an earlier result the voice never said, though the next acknowledgement followed it", async () => {
    // That run's words, with the first piece of audio of each answer, whose
    // start the saved run kept; the pieces after it time nothing here.
    const records = [
      spoken(fix, 30_193, { startedAt: 31_901, resultAt: 34_400 }),
      spoken(count, 33_883, { startedAt: 35_940, resultAt: 38_440 }),
    ];
    await sort(records, [
      [31_230, "On"],
      [31_240, " it—"],
      [31_250, "I'm"],
      [31_407, "audio", 31_407],
      [31_410, " starting the fix"],
      [31_580, " now."],
      [32_100, "cut"],
      [35_190, "Got"],
      [35_200, " it"],
      [35_210, ","],
      [35_370, " I"],
      [35_397, "audio", 35_397],
      [35_400, "’ll check the open"],
      [35_550, " tasks."],
      [38_820, "I"],
      [38_830, "’ve"],
      [38_840, " checked"],
      [38_850, ":"],
      [38_997, "audio", 38_997],
      [39_000, " there are three tasks"],
      [39_160, " open right now,"],
      [39_300, " and"],
      [39_330, " one"],
      [39_360, " of them is currently running"],
      [39_370, "."],
    ]);
    expect(scoreReplay(records).faults.unspoken).toEqual([
      `"${fix}" → On it—I'm starting the fix now.`,
    ]);
    expect(
      records.map(({ answeredAt, resultSpokenAt }) => ({
        answeredAt,
        resultSpokenAt,
      })),
    ).toEqual([
      { answeredAt: 31_407, resultSpokenAt: undefined },
      { answeredAt: 35_397, resultSpokenAt: 38_997 },
    ]);
  });

  it("times the next request's answer from its own acknowledgement after the earlier result", async () => {
    // GPT-Realtime's words and audio in the replay the first test above reads,
    // whose "Got it" came 0.29 s after the card result's last piece of audio.
    // The saved run kept when the card's result started playing and when the
    // note's result did, straight after the note's acknowledgement, which
    // starts after the card result's 53 of their 107 audio tokens; it kept no
    // piece's length, so each answer's pieces play at even steps through it.
    const records = [
      spoken(card, 25_489, {
        startedAt: 27_025,
        resultAt: 29_525,
        overlapped: true,
      }),
      spoken(note, 29_682, { startedAt: 31_422, resultAt: 33_921 }),
    ];
    await sort(
      records,
      [
        [29_805, "I’ve"],
        [29_815, " opened"],
        [29_961, "audio", 29_961],
        [29_975, " it"],
        [29_985, ". The"],
        [30_055, "audio", 30_427],
        [30_105, "audio", 30_892],
        [30_105, " flaky"],
        [30_115, " sign"],
        [30_215, "audio", 31_358],
        [30_245, "-in"],
        [30_255, " card"],
        [30_265, " is"],
        [30_275, " on your"],
        [30_285, " screen"],
        [30_305, " now."],
        [30_335, "audio", 31_823],
        [30_625, "Got it"],
        [30_635, ","],
        [30_785, "audio", 32_289],
        [30_795, " adding that"],
        [30_805, " note"],
        [30_975, "audio", 32_628],
        [31_025, "audio", 32_967],
        [31_035, " to the task."],
        [31_075, "audio", 33_306],
        [31_095, "audio", 33_644],
        [31_155, "audio", 33_983],
        [31_155, "audio", 34_322],
      ],
      ownedBy(["I’ve opened it.", "The flaky sign-in card is on your screen now."]),
    );
    // The card's result played first, which ended the note's silence.
    expect(records[0]?.resultSpokenAt).toBe(29_961);
    expect(records[1]).toMatchObject({
      quietUntil: 29_961,
      answeredAt: 32_289,
    });
  });
});

// A request spoken over another's work is two requests' words, and the judge
// says which of them each sentence answers.
describe("the call replay's words settled by the judge", () => {
  const card = "Show me the flaky sign-in card.";
  const note = "Add a note to that task that it only fails on Windows.";

  /** GPT-Realtime's words in a replay of the call, joined as its transcript joins them. */
  const transcript: Array<[number, string]> = [
    [29_800, "I’ve opened it. The flaky sign-in card is on your screen now."],
    [30_600, "Got it, adding that note to the task."],
    [34_200, "I’ve added the note, and the task now says it only fails on Windows."],
  ];
  const requests = () => [
    spoken(card, 25_489, {
      startedAt: 27_025,
      resultAt: 29_525,
      overlapped: true,
    }),
    spoken(note, 29_682, { startedAt: 31_422, resultAt: 33_921 }),
  ];

  it("puts each sentence on the request the judge names and asks about both requests", async () => {
    const asked: OwnerItem[] = [];
    const records = requests();
    const said = await sort(
      records,
      transcript,
      ownedBy(["I’ve opened it.", "The flaky sign-in card is on your screen now."], asked),
    );
    expect(said).toEqual([
      {
        saidBefore: "",
        saidAfter: "I’ve opened it. The flaky sign-in card is on your screen now.",
      },
      {
        saidBefore: "Got it, adding that note to the task.",
        saidAfter: "I’ve added the note, and the task now says it only fails on Windows.",
      },
    ]);
    expect(asked[0]).toMatchObject({
      kind: "owner",
      earlier: { say: card, resultCame: true },
      newer: { say: note },
      sentence: "I’ve opened it.",
    });
  });

  it("asks nothing when only the newest request was spoken", async () => {
    const asked: OwnerItem[] = [];
    const only = [spoken(card, 25_489)];
    await sort(only, [[26_000, "Here it is."]], ownedBy([], asked));
    expect(asked).toEqual([]);
    expect(only[0]?.saidBefore).toBe("Here it is.");
  });
});

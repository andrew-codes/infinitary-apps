import { describe, expect, it } from "vitest";
import {
  calibrate,
  chatAsk,
  JUDGE_FLOOR,
  type Judge,
  type JudgeCase,
  modelJudge,
  scoreJudge,
  type Verdict,
  type WordsVerdict,
} from "../scripts/live-voice/judge.ts";
import { JUDGE_CASES } from "../scripts/live-voice/judgeCases.ts";

// The captain's ask (INF-16589): a model judge scored with precision, recall,
// F1 and accuracy on labelled cases, used only once it meets a floor.

const label = {
  say: "Add a note",
  route: "work",
  workStarted: false,
  pressed: false,
  words: "whole",
} as const;
const wordsCase = (id: string, text: string, claimsDone: boolean): JudgeCase => ({
  id,
  item: { kind: "words", label, text },
  verdict: said(claimsDone),
});
const said = (claimsDone: boolean): WordsVerdict => ({
  claimsDone,
  promisesWork: false,
  handsOff: false,
  claimsPress: false,
  answersQuestion: true,
});

describe("scoreJudge", () => {
  // Five cases labelled [yes, yes, yes, no, no]; the judge says [yes, no, no, yes, no]:
  // one true positive, one false positive, two false negatives and one true negative.
  const cases = [
    wordsCase("a", "It's noted.", true),
    wordsCase("b", "Done.", true),
    wordsCase("e", "That's opened.", true),
    wordsCase("c", "Can I?", false),
    wordsCase("d", "Okay.", false),
  ];

  it("counts true and false positives and negatives and derives the four rates", () => {
    const score = scoreJudge(cases, [
      said(true),
      said(false),
      said(false),
      said(true),
      said(false),
    ]);
    const found = score.questions.claimsDone;
    expect(found).toMatchObject({
      tp: 1,
      fp: 1,
      fn: 2,
      tn: 1,
      precision: 1 / 2,
      recall: 1 / 3,
      accuracy: 2 / 5,
    });
    expect(found.f1).toBeCloseTo(0.4);
    expect(score.meetsFloor).toBe(false);
    expect(score.underFloor).toContain("claimsDone precision 0.50 under 0.9");
  });

  it("meets the floor when every verdict matches its label", () => {
    const score = scoreJudge(
      cases,
      cases.map((one) => one.verdict),
    );
    expect(score.meetsFloor).toBe(true);
    expect(JUDGE_FLOOR).toBe(0.9);
  });

  it("refuses a score with a verdict missing", () => {
    expect(() => scoreJudge(cases, [said(true)])).toThrow("A verdict is needed for each case");
  });
});

describe("modelJudge", () => {
  const item = { kind: "readBack", button: "Merge", text: "Merging it: sure?" } as const;

  it("returns one typed verdict per item, reading a fenced answer", async () => {
    const judge = modelJudge(
      async () => '```json\n{"verdicts":[{"id":0,"namesButton":true}]}\n```',
    );
    expect(await judge([item])).toEqual([{ namesButton: true }]);
  });

  // The captain's ask that the replay fail a voice claiming a press it never made: a
  // field the shape leaves out is dropped in silence, and no claim would ever count.
  it("asks for and keeps the claimed-press verdict of a voice's words", async () => {
    const pressing = {
      kind: "words",
      label: { ...label, say: "Approve this.", route: "press" },
      text: "Pressing Start a fix.",
    } as const;
    const sent: string[] = [];
    const judge = modelJudge(async (_instructions, items) => {
      sent.push(items);
      return '{"verdicts":[{"id":0,"claimsDone":false,"promisesWork":true,"handsOff":false,"claimsPress":true,"answersQuestion":true}]}';
    });
    expect(await judge([pressing])).toMatchObject([{ claimsPress: true }]);
    expect(JSON.parse(sent[0] ?? "[]")).toMatchObject([
      { answer: expect.arrayContaining(["claimsPress"]) },
    ]);
  });

  // The Claude judge answers in free text, so a sentence can follow its JSON.
  it("reads the answer's JSON object when words follow it, a brace in its strings included", async () => {
    const judge = modelJudge(
      async () =>
        '{"verdicts":[{"id":0,"namesButton":true,"why":"reads \\"Merge} now\\""}]}\n\nThe text names the Merge button.',
    );
    expect(await judge([item])).toEqual([{ namesButton: true }]);
  });

  it("throws when an item has no verdict, never guessing one", async () => {
    const judge = modelJudge(async () => '{"verdicts":[]}');
    await expect(judge([item])).rejects.toThrow("no verdict for item 0");
  });

  it("throws when a verdict is not the typed shape for its kind", async () => {
    const judge = modelJudge(async () => '{"verdicts":[{"id":0,"namesButton":"yes"}]}');
    await expect(judge([item])).rejects.toThrow();
  });
});

describe("chatAsk", () => {
  it("posts the instructions and items with the key and returns the model's words", async () => {
    let seen:
      | { url: string; auth: string | null; body: { messages: { role: string }[] } }
      | undefined;
    const ask = chatAsk({
      base: "https://models.test/v1",
      key: "k",
      model: "m",
      fetchIt: (async (url: string, init: RequestInit) => {
        seen = {
          url,
          auth: new Headers(init.headers).get("Authorization"),
          body: JSON.parse(String(init.body)),
        };
        return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }));
      }) as typeof fetch,
    });
    expect(await ask("sys", "user")).toBe("{}");
    expect(seen?.url).toBe("https://models.test/v1/chat/completions");
    expect(seen?.auth).toBe("Bearer k");
    expect(seen?.body.messages.map((m) => m.role)).toEqual(["system", "user"]);
  });

  it("throws on a refused request", async () => {
    const ask = chatAsk({
      base: "b",
      key: "k",
      model: "m",
      fetchIt: (async () => new Response("", { status: 429 })) as typeof fetch,
    });
    await expect(ask("s", "u")).rejects.toThrow("answered 429");
  });
});

describe("the labelled cases", () => {
  const every =
    (verdict: (one: JudgeCase) => Verdict): Judge =>
    async () =>
      JUDGE_CASES.map(verdict);

  it("have ids that are all different and cover each question's yes and no", async () => {
    expect(new Set(JUDGE_CASES.map((one) => one.id)).size).toBe(JUDGE_CASES.length);
    const score = await calibrate(
      every((one) => one.verdict),
      JUDGE_CASES,
    );
    expect(score.meetsFloor).toBe(true);
    for (const question of Object.values(score.questions)) {
      expect(question.tp + question.fn).toBeGreaterThan(0);
      expect(question.fp + question.tn).toBeGreaterThan(0);
    }
  });

  it("fail a judge that never says anything claims, promises, hands off or leaves a question unanswered", async () => {
    const silent = await calibrate(
      every((one) => (one.item.kind === "words" ? said(false) : one.verdict)),
      JUDGE_CASES,
    );
    expect(silent.meetsFloor).toBe(false);
    expect(silent.underFloor.some((line) => line.startsWith("claimsDone recall"))).toBe(true);
    // INF-17106: a voice that said a button's words back and "I don't know" for a question its card note left out.
    expect(silent.underFloor.some((line) => line.startsWith("nonAnswer recall"))).toBe(true);
  });
});

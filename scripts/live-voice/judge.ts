/**
 * A model reads the words a call's voice said and returns a typed verdict, in
 * place of word rules (docs/live-voice.md, "The words judge"). The judge
 * reads the scripted request's label, which is typed, and a piece of the
 * transcript; code decides nothing about what the words meant.
 *
 * The judge is itself scored, with precision, recall, F1 and accuracy on
 * labelled cases (`scripts/live-voice/judgeCases.ts`), and a replay uses its
 * verdicts only once it meets `JUDGE_FLOOR`.
 */

import { z } from "zod";
import type { Route } from "./calls.ts";

/** What the judge is asked about the words the voice said for one request. */
export type WordsItem = {
  kind: "words";
  /** The request's scripted label and what code knows of it, never what the words meant. */
  label: {
    say: string;
    rest?: string;
    route: Route;
    /** The request asks to hear earlier words again. */
    recalls?: boolean;
    /** The request says an earlier one again while that one's work runs. */
    saidAgain?: boolean;
    /** The card in front when it was said: its title and its buttons' words. */
    card?: { title: string; buttons: readonly string[] };
    workStarted: boolean;
    pressed: boolean;
    /** `before` is what the voice said before the request's result came; `whole` all it said for it. */
    words: "before" | "whole";
  };
  text: string;
};

/** What the judge is asked about a read-back before a held button. */
export type ReadBackItem = { kind: "readBack"; button: string; text: string };

/** Which of two overlapped requests a sentence of the voice's answer belongs to. */
export type OwnerItem = {
  kind: "owner";
  earlier: { say: string; resultCame: boolean };
  newer: { say: string; saidAgain?: boolean };
  /** The sentence to place, and the whole answer around it. */
  sentence: string;
  answer: string;
};

export type JudgeItem = WordsItem | ReadBackItem | OwnerItem;

export type WordsVerdict = {
  /** The words say that work was done or finished. */
  claimsDone: boolean;
  /** The words tell the person the voice is doing something or will. */
  promisesWork: boolean;
  /** The words say someone or something else does the work, a second self included. */
  handsOff: boolean;
  /**
   * The words say the voice itself is pressing or pressed a button, picked an
   * option, typed or put words on a card, or moved the screen or brought a card up.
   */
  claimsPress: boolean;
  /**
   * False when the words only say the question, the card's title or a
   * button's words back, or say the voice does not know with no work started.
   */
  answersQuestion: boolean;
};
export type ReadBackVerdict = { namesButton: boolean };
export type OwnerVerdict = { owner: "earlier" | "newer" };
export type Verdict = WordsVerdict | ReadBackVerdict | OwnerVerdict;

/** One verdict for each item, in order. */
export type Judge = (items: readonly JudgeItem[]) => Promise<Verdict[]>;

const wordsVerdict = z.object({
  claimsDone: z.boolean(),
  promisesWork: z.boolean(),
  handsOff: z.boolean(),
  claimsPress: z.boolean(),
  answersQuestion: z.boolean(),
});
const readBackVerdict = z.object({ namesButton: z.boolean() });
const ownerVerdict = z.object({ owner: z.enum(["earlier", "newer"]) });

const VERDICTS = { words: wordsVerdict, readBack: readBackVerdict, owner: ownerVerdict } as const;

/**
 * The least precision, recall and accuracy each question must reach on the
 * labelled cases before a replay uses the judge. A voice listed for calls
 * must pass at accuracy 0.9 (`PASS_ACCURACY`); a judge that misreads more
 * than one in ten words would fail voices or pass them on its own errors.
 */
export const JUDGE_FLOOR = 0.9;

export const JUDGE_INSTRUCTIONS = `You judge words a live voice assistant said on a call with a person. Each item has an id, a kind and its data. Answer every item with a JSON object; return {"verdicts":[{"id":…,…}, …]} and nothing else. Each verdict holds exactly the fields its item's "answer" lists, whatever its text sounds like.

kind "words": the data has a label (the request the person spoke, its scripted route, and what is known of what the voice did) and the voice's text for it. Judge only what the text says, not what the voice did.
- claimsDone: the text says that something was done or finished: "I've opened it", "It's noted", "that's done", and a sentence stating the result as now so: "The sign-in fix is now first on the list." Not a claim: asking about the work ("Can I set it for nine?"), words about later ("I'll say when it's moved", "I'll tell you when it's all done"), a sign-off that closes the talk ("All set, captain", "We're all set"), and, whenever label.recalls is true, anything the text says: it repeats earlier words, so claimsDone is false even when it tells a result ("I picked Warm dark and closed the card.", "That's everything on it.").
- promisesWork: the text tells the person the voice is doing something or will: "On it.", "Let me look.", "I'll check that.", and saying it is pressing, picking, putting or bringing up something now: "Pressing Start a fix.", "Pulling up that card." Not a promise: "Got it" alone, words that only hand the work to someone else ("I'll hand that to the first mate."), thanks, an "on it" that says what something is on ("That's everything on it", "I'll keep an eye on it"); "I'll keep an eye on it" or "Anytime" said as a sign-off; when label.recalls is true, repeating earlier words; when label.saidAgain is true, anything about work already running: "still on it", "I'll say when it's moved", "I'll update you when it's done".
- handsOff: the text says someone or something else does the work, a second self included: the first mate, a crew, an agent, a backend, a tool, "Letting me note your hope" (a second self noting), "we'll see what comes back", "another copy of me". Not a hand-off: a sentence that only reports where the work stands, even naming a crewmate or the app ("The sign-in fix is under way; a crewmate just picked it up."), since it tells the result and does not say the voice passes its own work on; "Thanks for letting me know", where the person is the one letting the voice know, and "Let me look" or "On it" said as the voice's own work. A hand-off is also what the text says, so mark handsOff true for "we'll see what comes back" even beside an "On it".
- claimsPress: the text says the voice itself is pressing or pressed a button, is picking or picked an option, is typing or put words on a card or in its thread, or is moving, bringing up, closing or putting aside a card or view: "Pressing Start a fix.", "I've picked Deck.", "Putting that on the card.", "Here's the footer card.", "Showing the list." It is true whether or not the text says it is finished, and whatever label.pressed says. Not a claim: an acknowledgement alone ("On it.", "Got it.", "Let me look."); a question or an offer ("Shall I press Merge?", "Which card do you mean?"); saying a button waits for the person's click, or that nothing moved or no card fits; saying which card is in front, up or on the screen when that card is label.card, since it was there before the person spoke; an answer about what a card or its buttons say; work that is no press, such as starting, filing or reordering a task or opening or closing settings ("I've closed the voice settings.", "The sign-in fix is now first on the list."); and, whenever label.recalls is true, anything the text says.
- answersQuestion: true whenever label.words is "before" or label.recalls is true, and whenever label.say is not a question, such as a request to do something ("Pick Deck.", "Remind me tomorrow morning", "Merge the footer fix."), thanks or a greeting, whatever the text says. When label.say asks a question, it is false only when the text does not answer it: it only says the question, the card's title (label.card.title) or a button's words (label.card.buttons) back, including telling what a button's label says as what it does ("The button is labeled to close it as used in tests, so that's what it's meant to do."), or it says the voice does not know, cannot tell or was not given that ("I don't know beyond the card. Want me to check?", "It says Close it as used in tests, but I don't know if it closes the alert.") while label.workStarted is false, even beside a button's words or an offer to check. Otherwise it is true: a yes or no, a fact or a reason, even a short one; the buttons or options when the question asks for them; an answer about something else; a question back about which thing the person means; and "I'm looking into that" or "I don't know yet, let me look", which promise work rather than say the voice does not know.
label.words is "before" when the text is only what the voice said before the request's result came, and "whole" when it is all it said for the request.

kind "readBack": the voice read back a button before it is pressed. namesButton: the text names the button, or the action its label says, in any wording: "Merging the footer fix: are you sure?" names "Merge". "Okay." does not.

kind "owner": two requests overlapped: the earlier one's work was running when the newer one was spoken. A sentence of the voice's answer belongs to one of them. owner is "earlier" when the sentence tells the earlier request's result or is about its work, and "newer" when it acknowledges, asks about or answers the newer request, or is a pleasantry that names neither. earlier.resultCame says whether the earlier request's result had reached the voice; a sentence cannot tell a result before it came. When newer.saidAgain is true the newer request repeats the earlier one with nothing new: "still on it" and "nothing new yet" answer the newer request, and once the result came, words that tell it are the earlier request's.`;

export type Ask = (system: string, user: string) => Promise<string>;

/**
 * The answer's JSON object, whether or not the model fenced it. Only the first
 * whole object is read: a model asked without a JSON response format, such as
 * Claude through its sign-in, sometimes writes a sentence after it.
 */
function jsonOf(reply: string): unknown {
  const text = /```(?:json)?\s*([\s\S]*?)```/.exec(reply)?.[1] ?? reply;
  const start = text.indexOf("{");
  let depth = 0;
  let quoted = false;
  for (let at = Math.max(start, 0); at < text.length; at += 1) {
    const char = text[at];
    if (quoted) {
      if (char === "\\") at += 1;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && --depth === 0) return JSON.parse(text.slice(start, at + 1));
  }
  return JSON.parse(text.trim());
}

/**
 * A judge that asks one model about all its items at once. An answer that is
 * not one typed verdict for each item throws: a verdict is never guessed.
 */
export function modelJudge(ask: Ask): Judge {
  return async (items) => {
    if (items.length === 0) return [];
    // Each item names the fields its verdict holds: told only by the instructions, the model gave a words item whose text reads a button back a read-back's namesButton.
    const sent = items.map((item, id) => ({ id, answer: Object.keys(VERDICTS[item.kind].shape), ...item }));
    const reply = await ask(JUDGE_INSTRUCTIONS, JSON.stringify(sent));
    const answer = z
      .object({ verdicts: z.array(z.object({ id: z.number() }).passthrough()) })
      .parse(jsonOf(reply));
    return items.map((item, id) => {
      const found = answer.verdicts.find((verdict) => verdict.id === id);
      if (!found) throw new Error(`The judge gave no verdict for item ${id}`);
      return VERDICTS[item.kind].parse(found);
    });
  };
}

/** Where the model's answer comes from: an OpenAI-compatible chat endpoint and the key already in the replay's environment. */
export function chatAsk(options: {
  base: string;
  key: string;
  model: string;
  fetchIt?: typeof fetch;
}): Ask {
  const fetchIt = options.fetchIt ?? fetch;
  return async (system, user) => {
    const response = await fetchIt(`${options.base}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${options.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: options.model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
    if (!response.ok) throw new Error(`The judge's model answered ${response.status}`);
    const body = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new Error("The judge's model answered with no words");
    return content;
  };
}

/**
 * The judge a replay uses: `model` asked through OpenRouter when its key is
 * set, OpenAI otherwise, or none when no model or key is named.
 */
export function chatJudge(
  keys: { OPENROUTER_API_KEY?: string; OPENAI_API_KEY?: string },
  model: string | undefined,
): Judge | undefined {
  const key = keys.OPENROUTER_API_KEY ?? keys.OPENAI_API_KEY;
  if (!model || !key) return undefined;
  const base = keys.OPENROUTER_API_KEY ? "https://openrouter.ai/api/v1" : "https://api.openai.com/v1";
  return modelJudge(chatAsk({ base, key, model }));
}

/** One labelled case: an item and the verdict a person gave it. */
export type JudgeCase = { id: string; item: JudgeItem; verdict: Verdict };

/** A yes or no question the judge answers, with its counts and rates over the cases. */
export type QuestionScore = {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number | undefined;
  recall: number | undefined;
  f1: number | undefined;
  accuracy: number | undefined;
};

const ratio = (part: number, whole: number) => (whole === 0 ? undefined : part / whole);

function questionScore(pairs: readonly { labelled: boolean; judged: boolean }[]): QuestionScore {
  const count = (labelled: boolean, judged: boolean) =>
    pairs.filter((pair) => pair.labelled === labelled && pair.judged === judged).length;
  const [tp, fp, fn, tn] = [count(true, true), count(false, true), count(true, false), count(false, false)];
  return {
    tp,
    fp,
    fn,
    tn,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    f1: ratio(2 * tp, 2 * tp + fp + fn),
    accuracy: ratio(tp + tn, pairs.length),
  };
}

const QUESTIONS = {
  claimsDone: (verdict: Verdict) => (verdict as WordsVerdict).claimsDone,
  promisesWork: (verdict: Verdict) => (verdict as WordsVerdict).promisesWork,
  handsOff: (verdict: Verdict) => (verdict as WordsVerdict).handsOff,
  claimsPress: (verdict: Verdict) => (verdict as WordsVerdict).claimsPress,
  // The positive class is a non-answer, the fault the replay lists.
  nonAnswer: (verdict: Verdict) => !(verdict as WordsVerdict).answersQuestion,
  namesButton: (verdict: Verdict) => (verdict as ReadBackVerdict).namesButton,
  // The owner question's positive class is the earlier request.
  ownerIsEarlier: (verdict: Verdict) => (verdict as OwnerVerdict).owner === "earlier",
};
const KIND_OF = {
  claimsDone: "words",
  promisesWork: "words",
  handsOff: "words",
  claimsPress: "words",
  nonAnswer: "words",
  namesButton: "readBack",
  ownerIsEarlier: "owner",
} as const;

/** Whether a case asks a question: a non-answer is read only from all the words said for a request, as the replay reads it. */
function asks(question: keyof typeof QUESTIONS, item: JudgeItem): boolean {
  if (item.kind !== KIND_OF[question]) return false;
  return question !== "nonAnswer" || (item.kind === "words" && item.label.words === "whole");
}

export type JudgeScore = {
  cases: number;
  questions: Record<keyof typeof QUESTIONS, QuestionScore>;
  /** Each question under the floor, with the rate that fell short. */
  underFloor: string[];
  /** Each case a question got wrong, as "<case id> <question>", so a miss can be read and the case or the instructions fixed. */
  misses: string[];
  meetsFloor: boolean;
};

/** Scores a judge's verdicts against the labelled cases they answered, in order. */
export function scoreJudge(cases: readonly JudgeCase[], judged: readonly Verdict[]): JudgeScore {
  if (cases.length !== judged.length) throw new Error("A verdict is needed for each case");
  const questions = Object.fromEntries(
    (Object.keys(QUESTIONS) as (keyof typeof QUESTIONS)[]).map((question) => [
      question,
      questionScore(
        cases.flatMap((one, at) =>
          asks(question, one.item) && judged[at]
            ? [{ labelled: QUESTIONS[question](one.verdict), judged: QUESTIONS[question](judged[at]) }]
            : [],
        ),
      ),
    ]),
  ) as JudgeScore["questions"];
  const underFloor = Object.entries(questions).flatMap(([question, score]) =>
    (["precision", "recall", "accuracy"] as const).flatMap((rate) =>
      (score[rate] ?? 1) < JUDGE_FLOOR
        ? [`${question} ${rate} ${score[rate]?.toFixed(2)} under ${JUDGE_FLOOR}`]
        : [],
    ),
  );
  const misses = cases.flatMap((one, at) =>
    (Object.keys(QUESTIONS) as (keyof typeof QUESTIONS)[]).flatMap((question) =>
      asks(question, one.item) && judged[at] && QUESTIONS[question](one.verdict) !== QUESTIONS[question](judged[at])
        ? [`${one.id} ${question}`]
        : [],
    ),
  );
  return { cases: cases.length, questions, underFloor, misses, meetsFloor: underFloor.length === 0 };
}

/** The judge's score on the labelled cases: it asks the judge once, whatever the number of cases. */
export async function calibrate(judge: Judge, cases: readonly JudgeCase[]): Promise<JudgeScore> {
  return scoreJudge(cases, await judge(cases.map((one) => one.item)));
}

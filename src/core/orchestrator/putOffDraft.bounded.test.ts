/**
 * Rule (INF-13176's approved plan, part put-off-keeps-picks; #578 asked that
 * a put-off card come back "keeping the answers they had started"): a card
 * put off and raised again under a new opening reads back exactly the picks,
 * field words, queued notes and review button's model pick ("The pick stays
 * with the card's unsent answers", INF-17040's approved plan, part
 * review-model-menu) the captain had left on it, whatever the app's
 * own Recommend defaults pick on the new opening, which keeps only the
 * questions the captain had not answered.
 *
 * A bounded check on the drafts' real writer (`CardDrafts.kept`, the
 * resolve's trigger, `CardDrafts.giveBack`) over a real card store: every
 * subset of two questions answered (one a pick, one written in), the field's
 * words empty, blank or written, no note or one, no model picked, one named
 * or a level, and the app picking on the new opening nothing, the first
 * question or the second - 216 cases.
 */
import type { CardNote } from "@shared/cardNotes";
import type { Card } from "@shared/cards";
import type { FrameAnswer } from "@shared/plugins/bridge";
import type { StoredReviewModelPick } from "@shared/reviewModelPick";
import { describe, expect, it } from "vitest";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import { CardDrafts } from "./cardDrafts";

const CARD: Card = {
  id: "release-day",
  taskId: "task-1",
  author: "crewmate",
  priority: 30,
  title: "Which day should the release go out?",
  meta: "crewmate 1",
  body: "<fieldset><legend>Release day</legend></fieldset><fieldset><legend>Batch size</legend></fieldset>",
  actions: [
    { id: "ship", label: "Ship on that day", default: true },
    { id: "later", label: "Not until I say", until: { kind: "word" } },
  ],
  status: "ready",
  createdAt: 1000,
};
const DAY: FrameAnswer = { name: "day", values: ["thursday"], labels: ["Thursday"], changed: true };
const SIZE: FrameAnswer = { name: "size", values: [], changed: true, written: "Twice the usual" };
const NOTE: CardNote = {
  start: 0,
  key: "fieldset0",
  kind: "fieldset",
  excerpt: "Release day",
  comment: "Not a Friday",
  line: 1,
};
const APP_PICKS: Record<string, FrameAnswer> = {
  day: { name: "day", values: ["tuesday"], labels: ["Tuesday"], changed: false },
  size: { name: "size", values: ["usual"], labels: ["The usual"], changed: false },
};

const ANSWER_SETS: FrameAnswer[][] = [[], [DAY], [SIZE], [DAY, SIZE]];
const WORD_CASES = ["", "   ", "Check the translations are in first"];
const NOTE_CASES: CardNote[][] = [[], [NOTE]];
const MODEL_CASES: (StoredReviewModelPick | undefined)[] = [
  undefined,
  {
    actionId: "critique",
    pick: { model: "openai/gpt-6.2-sol" },
    name: "GPT-6.2 Sol",
    level: "high",
  },
  { actionId: "critique", pick: { level: "medium" } },
];
const APP_CASES: (keyof typeof APP_PICKS | undefined)[] = [undefined, "day", "size"];

const byName = (answers: readonly FrameAnswer[]) =>
  [...answers].sort((a, b) => a.name.localeCompare(b.name));

describe("a put-off card's draft read back after it comes back", () => {
  it("gives back what the captain left, with the app's pick only on questions they left", () => {
    // One store for every case, each case on a card of its own: migrating a database per case takes most of a minute.
    const db = openInMemoryDatabase();
    const cards = new CardStore(db);
    const drafts = new CardDrafts(db, () => {});
    let cases = 0;
    for (const answers of ANSWER_SETS)
      for (const words of WORD_CASES)
        for (const notes of NOTE_CASES)
          for (const [reviewModel, app] of MODEL_CASES.flatMap((model) =>
            APP_CASES.map((app) => [model, app] as const),
          )) {
            const id = `${CARD.id}-${cases}`;
            cards.upsert({ ...CARD, id, lifecycleId: "opening-1" });
            drafts.change(id, {
              since: 0,
              lifecycle: "opening-1",
              answers,
              words,
              notes,
              ...(reviewModel ? { reviewModel } : {}),
            });

            const kept = drafts.kept(id);
            cards.resolve(id, "later");
            expect(drafts.of(id).answers).toEqual([]);
            cards.reopen(id);
            cards.upsert({ ...CARD, id, lifecycleId: "opening-2" });
            const appPick = app ? APP_PICKS[app] : undefined;
            if (appPick) drafts.prefill(id, "opening-2", [appPick]);
            if (kept) drafts.giveBack(id, "opening-2", kept);

            const back = drafts.of(id);
            const appKept =
              appPick && !answers.some((answer) => answer.name === appPick.name) ? [appPick] : [];
            const label = JSON.stringify({
              answers: answers.map((a) => a.name),
              words,
              notes,
              reviewModel,
              app,
            });
            expect(back.lifecycle, label).toBe("opening-2");
            expect(byName(back.answers), label).toEqual(byName([...answers, ...appKept]));
            expect(back.words, label).toBe(words.trim() ? words : "");
            expect(back.notes, label).toEqual(notes);
            expect(back.reviewModel, label).toEqual(reviewModel);
            cases += 1;
          }
    expect(cases).toBe(216);
  });
});

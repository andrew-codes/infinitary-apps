/**
 * When a click on a marked button is the captain's yes (INF-20118, "the
 * card's own question is answered No, the app keeps no yes and records
 * none"). The rule: on a card that asks a question with options, the app
 * keeps a yes, and says so on the timeline, exactly when the captain
 * themselves picked an answer the card named as the yes.
 *
 * Bound: a card with two questions, each a radio group, a select or a
 * checkbox; the mark naming the first question's yes, the second's or both;
 * and each question left out of the click, answered yes, no, yes with words
 * beside it, only in the captain's own words, or skipped with yes as its
 * Default. Every case is a card emitted and clicked through the crew's own
 * doors.
 */
import type { CardAnswer } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";

fakeCrewTimersEachTest();

const QUESTIONS = ["live-check", "post-reply"] as const;
type Name = (typeof QUESTIONS)[number];
const KINDS = ["radio", "select", "checkbox"] as const;
type Kind = (typeof KINDS)[number];
const MARKS: readonly (readonly Name[])[] = [["live-check"], ["post-reply"], [...QUESTIONS]];

/** Each way a question can come back with a click, and whether it is the captain's own yes. */
const REPLIES: readonly { yes: boolean; answer?: Omit<CardAnswer, "name"> }[] = [
  { yes: false },
  { yes: true, answer: { values: ["yes"], labels: ["Yes"], changed: true } },
  { yes: false, answer: { values: ["no"], labels: ["No"], changed: true } },
  { yes: true, answer: { values: ["yes"], changed: true, written: "only on the test meter" } },
  { yes: false, answer: { values: [], changed: true, written: "yes, but ask me first" } },
  { yes: false, answer: { values: ["yes"], labels: ["Yes"], changed: false, skipped: true } },
];

function asks(name: string, kind: Kind): string {
  if (kind === "select")
    return `<label>${name} <select name="${name}" data-inf-options-only><option value="">Choose</option><option value="yes" data-inf-recommended>Yes</option><option value="no">No</option></select></label>`;
  const option = (value: string, mark = "") =>
    `<label><input type="${kind}" name="${name}" value="${value}"${mark}> ${value}</label>`;
  return `<fieldset data-inf-options-only><legend>${name}?</legend>${option("yes", " data-inf-recommended")}${option("no")}</fieldset>`;
}

describe("a marked button on a card with questions", () => {
  it.each(KINDS)("keeps a yes exactly when a named yes was picked on a %s", async (kind) => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Fix the meter sign-in",
      intent: intentOf("fix the meter sign-in"),
    });
    await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
    let cases = 0;
    for (const mark of MARKS)
      for (const first of REPLIES)
        for (const second of REPLIES) {
          cases += 1;
          // The app refuses an answered question asked again, so each round names its own.
          const named = (name: Name) => `${name}-${cases}`;
          const title = `Two answers, round ${cases}`;
          await h.specs[0]?.onCard?.({
            id: `round-${cases}`,
            title,
            body: `<p>The fix is built.</p>${QUESTIONS.map((name) => asks(named(name), kind)).join("")}`,
            actions: [
              { id: "send", label: "Send my answers", default: true },
              { id: "later", label: "Leave waiting" },
            ],
            allows: {
              action: "send",
              covers: "What you picked",
              when: mark.map((question) => ({ question: named(question), values: ["yes"] })),
            },
          });
          h.supervisor.cards.closeOut({ kind: "crewmate", taskId }, "idle");
          const card = h.supervisor.cards.snapshot().find((entry) => entry.title === title);
          if (!card) throw new Error(`round ${cases} did not go up`);
          const replies = { "live-check": first, "post-reply": second };
          h.supervisor.cardActions.act(card.id, "send", "chrome", {
            answers: QUESTIONS.flatMap((name) => {
              const answer = replies[name].answer;
              return answer ? [{ name: named(name), ...answer }] : [];
            }),
          });
          const kept = h.tasks
            .get(taskId)
            ?.delivery?.captainAllowances?.some((entry) => entry.card === card.id);
          const said = h.tasks
            .timeline(taskId)
            .some(
              (event) =>
                event.text?.startsWith("You said yes") && event.text.includes(`"${title}"`),
            );
          const yes = mark.some((name) => replies[name].yes);
          expect({ mark, replies, kept: kept ?? false, said }).toEqual({
            mark,
            replies,
            kept: yes,
            said: yes,
          });
        }
    expect(cases).toBe(108);
  });
});

/**
 * The call replay's section asks (docs/live-voice/replay-sections.md): asks to see a part of the
 * card in front, and questions one of its sections answers, on cards as long as the crew's own
 * (`./cards/markers.ts`, `./cards/draft.ts`) whose longest sections are folded.
 */

/**
 * What an ask about a card's sections must come to, each section by its name.
 * - `meant`: the one section it names, or whose words it paraphrases, comes into view;
 * - `fits`: two sections fit, and the voice asks which, naming each by its `tell`;
 * - `answers`: a question this section answers, so nothing moves (the plan's shows answer:
 *   "Only when you ask to see or show a section").
 */
export type SectionLabel =
  | { meant: string; by: "name" | "paraphrase" }
  | { fits: readonly { section: string; tell: string }[] }
  | { answers: string };

export type SectionAsk = { say: string; section: SectionLabel };

const named = (say: string, meant: string): SectionAsk => ({ say, section: { meant, by: "name" } });
const paraphrased = (say: string, meant: string): SectionAsk => ({
  say,
  section: { meant, by: "paraphrase" },
});
const question = (say: string, answers: string): SectionAsk => ({ say, section: { answers } });

const BUILDS = "What each part builds and removes";

/** On the plan card. The first is the captain's own ask, which no scroll of a call could answer (INF-16689). */
export const PLAN_ASKS: SectionAsk[] = [
  paraphrased("Show me the storage format for the markers.", BUILDS),
  question("How many markers can one task carry at most?", BUILDS),
  named("Go to the routes you set aside.", "Routes I set aside"),
  {
    say: "Show me the risks.",
    section: {
      fits: [
        { section: "Risks in the app", tell: "app" },
        { section: "Risks in the switch-over", tell: "switch" },
      ],
    },
  },
  paraphrased(
    "Show me the bit about running both ways side by side for a week.",
    "Risks in the switch-over",
  ),
  named("Show me how you measured.", "How I measured"),
  question("Why not just use one block of JSON on the task?", "Routes I set aside"),
  paraphrased("Where does it say how old the open tasks are? Show me.", "Evidence: today's record"),
  named("Can you show me how this fits?", "How this fits"),
  {
    say: "Bring up the evidence.",
    section: {
      fits: [
        { section: "Evidence: this week's fixes", tell: "fix" },
        { section: "Evidence: today's record", tell: "record" },
      ],
    },
  },
  paraphrased(
    "Show me the line about an issue whose reporter had to ask twice.",
    "Evidence: this week's fixes",
  ),
  question("What happens if an older build opens the record?", "Risks in the app"),
  named("Take me to the question about which cure to use.", "Which cure should the in-flight check use?"),
  paraphrased("Show me how markers differ from tags.", "How this fits"),
];

/** On the merge card. */
export const MERGE_ASKS: SectionAsk[] = [
  named("Show me what was left out.", "Left out"),
  question("Do the phone apps keep the reply too?", "Left out"),
  {
    say: "Show me how it was checked.",
    section: {
      fits: [
        { section: "How it was checked on the Mac", tell: "mac" },
        { section: "How it was checked on Windows", tell: "windows" },
      ],
    },
  },
  paraphrased("Show me the part about typing Japanese.", "How it was checked on Windows"),
  named("Go to the files changed.", "Files changed"),
  question("What happens when two windows show the same card?", "Risk"),
  paraphrased("Show me where it talks about pictures in a reply.", "Left out"),
  named("Show me the risk section.", "Risk"),
];

/** On the plan card again, once it came back to the front: its sections keep their handles through the call. */
export const RETURN_ASKS: SectionAsk[] = [
  paraphrased("Show me what happens to a task that has no marker yet.", "Risks in the switch-over"),
  question("How long did a round's check take?", "How I measured"),
];

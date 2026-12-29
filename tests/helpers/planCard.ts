import type { Card } from "../../src/shared/cards";

/** The names of its sections, in reading order. */
export const PLAN_SECTIONS = {
  changes: "What changes",
  builder: "For the builder",
  storage: "Storage format",
  day: "Which day ships it?",
  life: "A marker's life",
  later: "Left for later",
} as const;

const lines = (count: number, words: string): string =>
  Array.from({ length: count }, (_, i) => `<p>${words}, point ${i + 1}.</p>`).join("");

/** The words the storage section and the plan's first line both hold. */
export const MARKER_ROWS = "One row per marker";
/** The words only the revised plan holds. */
export const REVISED_WORDS = "Each marker keeps its color as well.";

/**
 * A long plan card with a section of each kind. The storage format sits in a
 * fold inside a fold, and its words also stand in the plan's first line,
 * outside every section.
 */
export const planBody = ({ revised = false } = {}): string => `
<p id="first">${MARKER_ROWS}, moved as the reader moves on.</p>
${revised ? `<p>${REVISED_WORDS}</p>` : ""}
${lines(6, "The marker shows where reading stopped")}
<h2 id="changes">${PLAN_SECTIONS.changes}</h2>${lines(8, "Each marker keeps its place in the chapter")}
<details id="builder"><summary>${PLAN_SECTIONS.builder}</summary>
  <p>Read the store before the window.</p>
  <details id="storage"><summary>${PLAN_SECTIONS.storage}</summary>
    <table><tr><th>Column</th><th>Holds</th></tr><tr><td>chapter</td><td>which chapter</td></tr><tr><td>place</td><td>how far down it</td></tr></table>
    <p id="rows">${MARKER_ROWS}, kept beside the chapter it stands in.</p>${lines(6, "An older row stays readable")}
  </details>
</details>
<fieldset id="day" data-inf-options-only><legend>${PLAN_SECTIONS.day}</legend>
  <label><input type="radio" name="day" value="tue" required> Tuesday</label>
  <label><input type="radio" name="day" value="thu" required> Thursday</label>
</fieldset>
<figure id="life" aria-label="${PLAN_SECTIONS.life}"><svg viewBox="0 0 750 200" width="100%"><text x="20" y="100">set, moved, cleared</text></svg></figure>
<h2 id="later">${PLAN_SECTIONS.later}</h2>${lines(20, "Sharing a marker waits for its own plan")}
`;

export const PLAN_CARD: Card = {
  id: "markers-plan",
  author: "firstmate",
  meta: "firstmate",
  priority: 30,
  title: "Reading markers for every chapter",
  body: planBody(),
  status: "ready",
  createdAt: Date.parse("2026-08-01T00:00:00Z"),
  offerId: "plan-1",
  actions: [
    { id: "go", label: "Approve", variant: "primary", default: true },
    { id: "drop", label: "Abandon" },
  ],
};

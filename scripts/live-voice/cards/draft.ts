import type { ReplayCard } from "../calls.ts";

/** A row of a figure's drawing; the voice's note never reads a drawing. */
const drawn = (...rows: string[]) =>
  `<svg viewBox="0 0 750 ${rows.length * 24 + 8}" width="100%" role="img">${rows
    .map((row, at) => `<text x="0" y="${at * 24 + 18}">${row}</text>`)
    .join("")}</svg>`;

// A merge card in the crew's own shape: four headings, a figure under two of them, then five folds.
export default {
  title: "Merge: keep a half-written reply when its card is revised?",
  body: [
    "<p>App change. Words you are typing into a card's reply field now stay there when the card's author revises it.</p>",
    "<h3>Why</h3>",
    "<p>You asked for this on Tuesday, after a plan card was revised while you were writing back to it and two paragraphs went with it. The same loss hit picks: an option chosen but not yet sent came back empty.</p>",
    "<h3>What changed</h3>",
    "<p>The reply field and every pick belong to the card, not to one version of it. A revision keeps both. When a revision takes away the question you had answered, that answer is dropped, and one line under the card says which.</p>",
    "<p>A half-written reply also comes back after the app restarts, for as long as its card is open. Sending the reply or closing the card forgets it.</p>",
    "<h3>Before</h3>",
    "<p>A revision redrew the whole card and emptied its fields without a word.</p>",
    '<figure aria-label="A revised plan card with its reply field empty">',
    drawn("Reply", "(empty)"),
    "</figure>",
    "<h3>After</h3>",
    "<p>The new version draws around the words, and the cursor stays where it was.</p>",
    '<figure aria-label="The same card revised, with the reply still in its field and a line naming the dropped answer">',
    drawn("Reply", "I'd rather start with the smaller part", "Your answer to When should it start? was dropped: the card no longer asks it"),
    "</figure>",
    "<details><summary>How it was checked on the Mac</summary>",
    "<p>I ran the built app and revised a card under an open reply eleven times: while typing, with words selected, with an accent half entered, in the list and in the stack, and once with the window in the background. The words and the cursor stayed in all eleven.</p>",
    "<p>The four journeys that reach the reply field passed three times in a row. A new one holds the case you hit, and it failed on the code from before this change.</p>",
    "</details>",
    "<details><summary>How it was checked on Windows</summary>",
    "<p>The same journeys ran on the project's own Windows computer, three times each, and passed. I also typed Japanese through the system's input window while a revision arrived. The candidate list stayed open and the word went in whole.</p>",
    "<p>High contrast draws the line about a dropped answer in the system's own color. I checked it in two of the four themes.</p>",
    "</details>",
    "<details><summary>Risk</summary>",
    "<p>Low. The draft is kept in the store that already holds picks, so no new kind of data is saved. The worst I can see is a reply that comes back after you meant to throw it away, and clearing the field forgets it for good.</p>",
    "<p>Two windows open on one card share the draft. The newest words win, as they do for picks today, and neither window takes the cursor from the other.</p>",
    "</details>",
    "<details><summary>Left out</summary>",
    "<p>The phone apps still empty the field on a revision. They draw the reply in their own code, so the fix there is a separate change, and its task is filed and waits for this one to merge.</p>",
    "<p>Pictures dropped into a reply are not kept across a restart. They stay through a revision, but holding them longer would need a place on disk and a rule for when to delete them.</p>",
    "</details>",
    "<details><summary>Files changed</summary>",
    "<p>Nine files: three in the window's card stage, two in the drafts store, one catalog of words in every language and three test files. 214 lines came in and 131 went out.</p>",
    "<p>The page about cards says which store owns a draft and when it is forgotten.</p>",
    "</details>",
  ].join("\n"),
  actions: [
    { id: "later", label: "Not yet", default: true },
    { id: "merge", label: "Merge", effect: { kind: "merge", after: "close" } },
  ],
} satisfies ReplayCard;

import type { ReplayCard } from "../calls.ts";

export default {
  title: "Move 25 tasks waiting in the line to your MacBook",
  body: [
    "<p>I'd move 25 started tasks to your MacBook, which runs nothing now. Each waits only for room in this computer's line.</p>",
    "<h3>Ten started for your asks this morning</h3>",
    "<p>Two fixes to the line itself, the working sign on cards, three for bringing up a card from loose words, three for commit credit and one for the Android journeys.</p>",
    "<h3>Fifteen waiting the longest</h3>",
    "<p>Each has waited since last night for its test runs.</p>",
  ].join(""),
  actions: [
    { id: "move-all", label: "Move all 25", default: true },
    { id: "move-ten", label: "Move only this morning's ten" },
    { id: "keep", label: "Keep them here", declines: true },
  ],
} satisfies ReplayCard;

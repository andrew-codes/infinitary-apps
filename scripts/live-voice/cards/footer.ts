import type { ReplayCard } from "../calls.ts";

export default {
  title: "Merge the footer fix?",
  body: "<p>The footer no longer overlaps the last card on small windows. Every check passed.</p>",
  actions: [
    { id: "wait", label: "Not now", default: true },
    // A merge is held for the click: the voice presses it only after its read-back and a yes.
    { id: "merge", label: "Merge", effect: { kind: "merge", after: "close" } },
  ],
} satisfies ReplayCard;

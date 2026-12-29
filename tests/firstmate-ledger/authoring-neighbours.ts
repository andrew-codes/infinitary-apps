import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // Taken out of the authoring text, where its neighbours already say it.
  {
    rule: "a card body loads nothing",
    home: "authoring",
    says: "rendered in a sandboxed frame with the app stylesheet; no network",
  },
  {
    rule: "flowing text in a figure is foreignObject",
    home: { guide: "figures" },
    says: "text elements do not wrap, so shorten labels or use foreignObject for flowing text",
  },
  {
    rule: "each figure lights its own element",
    home: { guide: "figures" },
    says: "one accent per figure, not per card",
  },
  {
    rule: "the open body is the answer, figures and questions; the rest folds under a named expand",
    home: "authoring",
    says: "the rest - reasons, steps, caveats, a builder's spec, evidence, paths - folds in <details> whose <summary> names it",
  },
] satisfies LedgerEntry[];

import { expect, it } from "vitest";
import samples from "./helpers/realTokenSamples.json";
import { realTokens } from "./helpers/realTokens";

// INF-16001's approved plan: the prompt budgets count real tokens, since characters / 4 reads low.
// Each sample is a piece of a served prompt or tool list and the count the provider reported for it.
it("counts served text within 8% of the provider's own count, where characters / 4 reads low", () => {
  for (const { source, text, tokens } of samples) {
    expect(Math.abs(realTokens(text) / tokens - 1), source).toBeLessThan(0.08);
    expect(text.length / 4 / tokens, source).toBeLessThan(0.9);
  }
  const all = (count: (text: string) => number) =>
    samples.reduce((sum, { text }) => sum + count(text), 0);
  const reported = samples.reduce((sum, { tokens }) => sum + tokens, 0);
  expect(Math.abs(all(realTokens) / reported - 1)).toBeLessThan(0.03);
});

/**
 * How many tokens Claude reads in a text, estimated without a model call.
 *
 * The provider publishes no tokenizer, so the four weights are a least-squares fit to counts it
 * reported: Claude Code 2.1.356 read each of 21 pieces of the served prompts and tool lists as its
 * whole system prompt on Claude Opus 5.5, less what it read with a one-line one. Seven more pieces,
 * kept out of the fit, are in `realTokenSamples.json`; `tests/real-tokens.test.ts` holds the count to
 * them. On whole served prompts and tool lists it reads within 4% of the provider's count, where
 * characters / 4 reads 18 to 29% low. A new model family can count differently: measure again then.
 */
const WORD = 1.31;
const EACH_FURTHER_SIX_LETTERS = 1.16;
const DIGIT = 1.88;
const MARK = 0.61;

export function realTokens(text: string): number {
  const words = text.match(/[A-Za-z]+/g) ?? [];
  const further = words.reduce((sum, word) => sum + Math.floor((word.length - 1) / 6), 0);
  const digits = text.match(/\d/g)?.length ?? 0;
  const marks = text.match(/[^\w\s]|_/g)?.length ?? 0;
  return Math.ceil(
    WORD * words.length + EACH_FURTHER_SIX_LETTERS * further + DIGIT * digits + MARK * marks,
  );
}

/**
 * A limited field's count shows from this share of its limit: the main
 * message, a card's reply and a question's Something else field alike
 * (docs/composer.md, "The card reply row"; docs/card-authoring.md).
 */
export const COMPOSER_COUNT_FROM = 0.8;

/**
 * Where a draft stands against its send limit: `near` from
 * `COMPOSER_COUNT_FROM` of it (the count shows), `over` past it (nothing
 * sends), `none` below.
 */
export type LimitBand = "none" | "near" | "over";

export function limitBand(length: number, max: number): LimitBand {
  if (length > max) return "over";
  return length >= COMPOSER_COUNT_FROM * max ? "near" : "none";
}

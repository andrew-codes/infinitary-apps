/**
 * The phone's card catalog file (`CardCatalog.generated.js`, scripts/generate-phone-cards.ts): the whole catalog, every
 * language in each message, since a saved fact can name any message, and the language the page speaks. Every page
 * that runs the card or panel host loads it first, and both hosts read these two modules from it instead of bundling
 * their own, so they word in the one language the host sets here and a changed word rewrites this file alone.
 */
export * as catalog from "../../../src/shared/i18n/messages.generated";
export * as current from "../../../src/shared/i18n/current";

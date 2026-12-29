import type { Scenario } from "../mockProvider";
import { answering } from "../providerRequest";

/**
 * Marker prompts for `tests/e2e/browser-door-notifications.spec.ts`: the
 * first mate shows a card named by the prompt's own last words, so a spec can
 * have as many cards as it needs come while a browser is open, closed or
 * removed, and answers the captain's question under any of them.
 */
const PUSHED_CARD_PROMPT = "show me the harbour card called ";

export const pushedCardPrompt = (title: string) => `${PUSHED_CARD_PROMPT}${title}.`;

const idOf = (title: string) => title.toLowerCase().replaceAll(" ", "-");
const titleOf = (id: string) => `${id.charAt(0).toUpperCase()}${id.slice(1).replaceAll("-", " ")}`;

/** The card's first line, which a notification shows under its title. */
export const PUSHED_CARD_LINE = "The east harbour has room on Friday.";

export const PUSHED_QUESTION = "Does the crane work on Friday?";
export const PUSHED_ANSWER = "It does, from eight in the morning.";

export function pushedCards(): Scenario {
  return () =>
    ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
      if (!isFirstmate || !wantsStream || hasToolResults) return undefined;
      const about = latestUserTail.match(/about: card card-fm-([\w-]+)/)?.[1];
      if (about && latestUserTail.includes(PUSHED_QUESTION))
        return {
          calls: [
            {
              name: "emit_card",
              args: {
                id: about,
                title: titleOf(about),
                reply: PUSHED_ANSWER,
                ...answering(latestUserTail),
              },
            },
          ],
        };
      const at = latestUserTail.lastIndexOf(PUSHED_CARD_PROMPT);
      if (at < 0) return undefined;
      const title = latestUserTail.slice(at + PUSHED_CARD_PROMPT.length).split(".")[0] ?? "";
      return {
        calls: [
          {
            name: "emit_card",
            args: {
              id: idOf(title),
              title,
              body: `<p>${PUSHED_CARD_LINE}</p><p>The west one is full until Sunday.</p>`,
              actions: [],
            },
          },
        ],
      };
    };
}

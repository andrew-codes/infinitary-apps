import * as m from "@shared/i18n/messages.generated";
import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { find, follow, shared, text, turnOf, words } from "./callTurnLine";
import { seededHome, subscribed } from "./freshHome";
import { answerStack, stageAtRest } from "./stack";

/**
 * Intent: docs/composer.md, "The conversation": the lines above the message
 * box are not drawn while the conversation is shown, "but for a call's live
 * turn beside the Cards view, which holds no words". Fixture: a window wide
 * enough for three columns, where the conversation always stands, and a call
 * under way. Failure: with Cards showing, the call's words are nowhere.
 */

/** Past the widest column band, as on a large display (`columnBand`). */
const WIDE = { width: 2400, height: 1000 };

test("in three columns a call's words stand in the conversation, and above the message box beside its Cards view", async () => {
  const seeded = await seededHome({ titles: ["Merge the login fix"] });
  const prefs = seeded["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const home = subscribed({
    ...seeded,
    "inf:shell:preferences": {
      ...prefs,
      appearance: { ...prefs.appearance, sideBySideViews: true },
    },
  });
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  bridge.answer("inf:conversation:thread", { rounds: [], more: false });
  await page.viewport(WIDE.width, WIDE.height);
  await follow(bridge);
  const view = (name: string) => page.getByRole("radio", { name, exact: true });
  await expect.element(view(m.shellConversationCards())).toBeInTheDocument();
  await stageAtRest();

  const said = "How is the board?";
  bridge.push("inf:call:shared", shared(turnOf({ words: [words(said)] })));
  await expect.poll(() => find("[data-conversation-you]")?.textContent).toBe(said);
  expect(find("[data-last-turn]"), "never drawn twice").toBeNull();

  await userEvent.click(page.getByText(m.shellConversationCards(), { exact: true }));
  await expect.poll(() => text("you")).toBe(said);
  expect(find("[data-conversation-you]")).toBeNull();

  await userEvent.click(page.getByText(m.shellConversationEverything(), { exact: true }));
  await expect.poll(() => find("[data-conversation-you]")?.textContent).toBe(said);
  expect(find("[data-last-turn]"), "never drawn twice").toBeNull();
});

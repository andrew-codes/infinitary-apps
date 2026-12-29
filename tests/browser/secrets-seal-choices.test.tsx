import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  SECRET_ASK_CARD_WORDS,
  SECRETS_RECOVERY_WORDS,
  type SecretsView,
} from "../../src/shared/secrets";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

// The approved Linux recovery choices distinguish starting over with the
// computer's confirmation from opening a locked copy to retry a write.
test("Settings separates confirmed Start over from Unlock and password recovery", async () => {
  await openSize();
  const home = freshHome();
  const view = home["inf:secrets:view"] as SecretsView;
  const broken = { ...view, availability: "unavailable", seal: "recover", allows: "here" } as const;
  const bridge = fakeBridge({
    ...home,
    "inf:secrets:shown": { shown: true },
    "inf:secrets:view": broken,
    "inf:secrets:action": broken,
  });
  await openWindow(bridge);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await userEvent.click(button(m.shellTopBarSettings()));
  await userEvent.click(page.getByRole("tab", { name: m.panelSettingsSecrets(), exact: true }));
  const fresh = button(SECRETS_RECOVERY_WORDS.startOverButton);
  await expect.element(button(m.secretsSealAction())).toBeVisible();
  await expect.element(fresh).toBeVisible();
  await expect.element(page.getByText(SECRETS_RECOVERY_WORDS.startOverNote)).toBeVisible();
  await userEvent.click(fresh);
  await expect
    .poll(() => bridge.requests("inf:secrets:action"))
    .toEqual([[{ kind: "start-over" }]]);
  bridge.answer("inf:secrets:view", { ...broken, seal: "no-copy" });
  bridge.push("inf:secrets:changed", {});
  await expect.element(button(m.secretsSealAction())).not.toBeInTheDocument();
  await expect.element(button(SECRETS_RECOVERY_WORDS.options)).toBeVisible();
  await expect.element(fresh).toBeVisible();
  bridge.answer("inf:secrets:view", {
    ...view,
    availability: "available",
    seal: "user",
    copyLocked: true,
  });
  bridge.push("inf:secrets:changed", {});
  await expect.element(page.getByText(m.secretsSealCopyLocked())).toBeVisible();
  await userEvent.click(button(SECRET_ASK_CARD_WORDS.unlock));
  await expect
    .poll(() => bridge.requests("inf:secrets:action"))
    .toEqual([[{ kind: "start-over" }], [{ kind: "unlock" }]]);
});

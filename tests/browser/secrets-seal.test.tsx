import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import * as m from "../../src/shared/i18n/messages.generated";
import { SECRETS_KEYRING_WORDS, type SecretsView } from "../../src/shared/secrets";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

// Linux TPM recovery requires an explicit choice after explaining what restarts.
// A plain Unlock must never be sent from either recovery form.
test("the restart card and Settings warn about lost approvals before confirming recovery", async () => {
  await openSize();
  const home = freshHome();
  const computer = "Build server";
  const locked = {
    ...(home["inf:secrets:view"] as SecretsView),
    availability: "unavailable",
    seal: "recover",
  } as const;
  const bridge = fakeBridge({
    ...home,
    "inf:secrets:shown": {
      shown: true,
      restartLock: { id: crypto.randomUUID(), computer, takesPassword: true, seal: "recover" },
    },
    "inf:secrets:view": locked,
    "inf:secrets:action": { ...locked, message: SECRETS_KEYRING_WORDS.wrong(computer) },
  });
  await openWindow(bridge);
  const card = page.getByRole("region", { name: m.secretsRestartTitle({ computer }), exact: true });
  await expect.element(card).toHaveTextContent(m.secretsSealRecover());
  await stageAtRest();
  const attempt = "incorrect-keyring-password";
  const send = async () => {
    const form = page.getByRole("form", { name: m.secretsSealAction(), exact: true });
    await expect.element(form).toHaveTextContent(m.secretsSealRecover());
    const field = form.getByLabelText(SECRETS_KEYRING_WORDS.password, { exact: true });
    await expect.element(field).toHaveAttribute("type", "password");
    await userEvent.click(field);
    await userEvent.keyboard(attempt);
    await userEvent.keyboard("{Enter}");
    await expect.element(field).toHaveValue("");
  };
  await send();
  await expect.element(card).toHaveTextContent(SECRETS_KEYRING_WORDS.wrong(computer));
  bridge.answer("inf:secrets:shown", { shown: true });
  bridge.push("inf:secrets:changed", {});
  await expect.element(card).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: m.shellTopBarSettings(), exact: true }));
  await userEvent.click(page.getByRole("tab", { name: m.panelSettingsSecrets(), exact: true }));
  await send();
  const recovery = [{ kind: "unlock", password: { value: attempt, create: false, recover: true } }];
  await expect.poll(() => bridge.requests("inf:secrets:action")).toEqual([recovery, recovery]);
});

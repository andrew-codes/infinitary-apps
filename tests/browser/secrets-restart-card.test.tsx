import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import * as m from "../../src/shared/i18n/messages.generated";
import { SECRETS_KEYRING_WORDS, type SecretsView } from "../../src/shared/secrets";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

// Approved Linux restart card: a window retries through the existing Unlock
// request, not a card reply, and follows the store even when another window
// opens it. A store without password support gets instructions, not a field.
test("a locked restart offers one masked Unlock until Secrets opens", async () => {
  await openSize();
  const home = freshHome();
  const computer = "Build server";
  const restartLock = { id: crypto.randomUUID(), computer, takesPassword: true };
  const wrong = SECRETS_KEYRING_WORDS.wrong(computer);
  const bridge = fakeBridge({
    ...home,
    "inf:secrets:shown": { shown: true, restartLock },
    "inf:secrets:action": {
      ...(home["inf:secrets:view"] as SecretsView),
      availability: "locked",
      keyringPassword: true,
      message: wrong,
    },
  });
  await openWindow(bridge);
  const card = page.getByRole("region", { name: m.secretsRestartTitle({ computer }), exact: true });
  const field = card.getByLabelText(SECRETS_KEYRING_WORDS.password, { exact: true });
  await expect.element(card).toHaveTextContent(m.secretsRestartWaiting());
  await expect.element(field).toHaveAttribute("type", "password");
  await stageAtRest();
  await userEvent.click(field);
  const attempt = "invented-wrong-password";
  await userEvent.keyboard(attempt);
  bridge.push("inf:secrets:changed", {});
  await stageAtRest();
  await userEvent.keyboard("{Enter}");
  await expect.element(card).toHaveTextContent(wrong);
  expect(bridge.requests("inf:secrets:action")).toEqual([
    [{ kind: "unlock", password: { value: attempt, create: false } }],
  ]);
  await expect.element(field).toHaveValue("");
  await expect.element(field).toBeEnabled();

  bridge.answer("inf:secrets:shown", { shown: true });
  bridge.push("inf:secrets:changed", {});
  await expect.element(card).not.toBeInTheDocument();
  bridge.answer("inf:secrets:shown", {
    shown: true,
    restartLock: { ...restartLock, id: crypto.randomUUID(), takesPassword: false },
  });
  bridge.push("inf:secrets:changed", {});
  await expect.element(card).toHaveTextContent(m.secretsRestartThere({ computer }));
  await expect.element(field).not.toBeInTheDocument();
});

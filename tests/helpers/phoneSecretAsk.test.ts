import { ProtectedSecrets } from "@core/secrets/protected";
import { SecretsSettings } from "@core/secrets/settings";
import type { Card } from "@shared/cards";
import { expect, it } from "vitest";
import { disposableCustody } from "./disposableCustody";
import { secretAskShown } from "./phoneSecretAsk";
import { scratchDir } from "./scratchDirs";

// Intent: the bug behind the Android check's CardsSecretJourney failure "Never
// showed: Don't save on the back": the phone sent the replacing Keep and the
// journey asked for the next secret while the computer was still keeping the
// first, and the home answered with the first ask's title and buttons.
it("names the ask just raised while an earlier ask's card is still listed", async () => {
  const cards: Card[] = [];
  let clock = 1_766_567_998_000;
  const dir = scratchDir("phone-secret-ask-");
  const custody = disposableCustody();
  const settings = new SecretsSettings({
    open: (initialize) =>
      ProtectedSecrets.open({
        dir,
        custody,
        initialize,
        environment: () => ({}),
        now: () => clock,
        authentication: { available: async () => true, confirm: async () => true },
      }),
    raise: (card) => {
      clock += 1000;
      cards.push({ ...card, author: "host", priority: 0, status: "ready", createdAt: clock });
    },
    withdraw: () => {},
    changed: () => {},
    now: () => clock,
  });
  await settings.put({
    ref: "calendar",
    label: "Planning calendar",
    value: "ya29.invented_calendar_token",
    expectedVersion: 0,
    expectedRevision: null,
    environment: "Personal",
  });
  await settings.askToKeep("task-a", {
    id: "phone-replace",
    reason: "Renew the calendar sign-in",
    secrets: [{ replace: "calendar" }],
  });
  await settings.askToKeep("task-a", {
    id: "phone-ask",
    reason: "Charge the test card in the checkout tests",
    secrets: [{ name: "Stripe test key", place: "Test" }],
  });

  const [replaced, asked] = cards;
  expect(cards).toHaveLength(2);
  const shown = secretAskShown(cards);
  expect(shown.title).toBe("Add Stripe test key to Secrets?");
  expect(asked?.actions.map((action) => action.id)).toEqual([shown.dontSave, shown.save]);
  expect(replaced?.actions.map((action) => action.id)).not.toContain(shown.dontSave);
});

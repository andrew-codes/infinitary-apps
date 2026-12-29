import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import * as m from "../../src/shared/i18n/messages.generated";
import { INTEGRATION_RULE_WORDS } from "../../src/shared/integrations";
import type { SecretsView } from "../../src/shared/secrets";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

// Intent: INF-17770's review, on the captain's pick "the warning appears only
// for Always allowed": while the administrator's disableSecretsWithoutAsking
// holds, every use asks (docs/secrets.md, "Always allowed"), so a secret saved
// at Always allowed earlier must not warn that programs use it with no card.
// Data: the view the controller sends for one such secret under that policy.
// The warning with no policy is tests/e2e/secrets-settings.spec.ts's.
const ADDED_AT = Date.UTC(2026, 11, 14, 12);

test("a secret saved at Always allowed shows no warning while the policy turns that off", async () => {
  await openSize();
  const home = freshHome();
  const view: SecretsView = {
    ...(home["inf:secrets:view"] as SecretsView),
    availability: "available",
    entries: [
      {
        ref: "map-tiles",
        label: "Map tiles",
        version: 1,
        revision: "a".repeat(64),
        updatedAt: ADDED_AT,
        environment: "MAPS_API_KEY",
        lastRequest: null,
      },
    ],
    alwaysAllowed: ["map-tiles"],
    alwaysOff: true,
  };
  await openWindow(
    fakeBridge({ ...home, "inf:secrets:shown": { shown: true }, "inf:secrets:view": view }),
  );
  await userEvent.click(page.getByRole("button", { name: m.shellTopBarSettings(), exact: true }));
  await userEvent.click(page.getByRole("tab", { name: m.panelSettingsSecrets(), exact: true }));
  await userEvent.click(page.getByText("Map tiles", { exact: true }));

  const saved = page.getByRole("radio", { name: INTEGRATION_RULE_WORDS.allow, exact: true });
  await expect.element(saved).toBeVisible();
  await expect.element(saved).toBeChecked();
  expect(page.getByText(m.settingsSecretsAlwaysNote(), { exact: true }).elements()).toHaveLength(0);
  await expect
    .element(saved)
    .toHaveAttribute("aria-description", m.settingsSecretsAlwaysPolicyOff());
});

import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import { WebSignIns } from "../../src/core/browser/webSignIns";
import type { CustodySlot } from "../../src/core/secrets/custody";
import { newReference } from "../../src/core/secrets/settings";
import * as m from "../../src/shared/i18n/messages.generated";
import { secretName } from "../../src/shared/secretNames";
import {
  SECRET_QUESTION_WORDS,
  SECRETS_RECOVERY_WORDS,
  SECRETS_WORDS,
  secretRefSchema,
} from "../../src/shared/secrets";
import { ASK_EACH_TIME_LABEL, USE_WITHOUT_ASKING_LABEL } from "../../src/shared/taskBrowser";
import { cardBody } from "./frames";
import { launchApp } from "./launch";
import { minimumWindowSize, overflows, resizeWindow } from "./layout";
import { regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { LABEL, programTitle, TOKEN, TRUE } from "./secretsFixtures";
import { crewUse, launchSecrets, type SecretsJourneyGlobal, secretsArea } from "./secretsHarness";
import { settingsSection } from "./settings";
import { shownCard } from "./stack";
import { setThemeViaSettings } from "./theme";
import {
  commandSearch,
  focusOn,
  pressKey,
  pressWindowKey,
  runFromSearch,
  typeInto,
} from "./windowKeys";

// Intent: the captain's ask (INF-4090): "clicking "Forget" for a secret in the
// settings page would take me back to the main screen and pop up a card just to
// confirm the forget.. let's plan for the confirmation flow to happen in the
// settings page right where the forget flow already is". Data: two disposable
// secrets in launchSecrets' home. Completion: Forget turns the row's buttons into
// the question with Keep secret focused, the window stays on Settings with no
// card, Keep secret changes nothing and returns focus to Forget, and Forget
// secret removes the secret, says so and focuses the next secret. Prerequisites:
// Electron and the built renderer; custody stands in. No native store, account
// or network.
test("Forget asks on the secret's own row and the window stays on Settings", async () => {
  const launched = await launchSecrets();
  const { app, page } = launched;
  const section = settingsSection(page, "secrets");
  const kept = { ref: "calendar", label: "Planning calendar", environment: "" };
  const forgotten = { ref: "website-staging", label: "Website deployment", environment: "Staging" };
  const entries = () =>
    app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) =>
        (await core.services.secrets.view()).entries.map((entry) => entry.ref).sort(),
      ),
    );
  const secretCards = () =>
    app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(
        async (core) =>
          (await core.dispatch("inf:cards:list", [])).filter((card) =>
            card.id.startsWith("card-secrets-"),
          ).length,
      ),
    );
  try {
    await app.evaluate(
      (_electron, saved) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
          for (const entry of saved)
            await core.services.secrets.put({
              ...entry,
              value: `invented-${entry.ref}-proof-token`,
              expectedVersion: 0,
              expectedRevision: null,
            });
        }),
      [kept, forgotten],
    );
    // Reproduce the batch failure order: deliver the controller's real change
    // notification and allow its view read, but hold the initiating IPC reply.
    await app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn((core) => {
        const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
        const settings = core.services.secrets;
        const action = settings.action.bind(settings);
        const pending = new Promise<void>((resolve) => {
          fixture.finishForgetReply = () => {
            settings.action = action;
            resolve();
          };
        });
        settings.action = async (input) => {
          const view = await action(input);
          if (input.kind === "forget") await pending;
          return view;
        };
      }),
    );
    await runFromSearch(app, page, "settings.secrets");
    const row = section.getByRole("listitem").filter({ hasText: forgotten.label });
    await pressKey(row.locator("summary"), "Enter");
    const forget = row.getByRole("button", { name: SECRETS_WORDS.forget, exact: true });
    const title = SECRET_QUESTION_WORDS.forgetTitle(secretName([kept, forgotten], forgotten.ref));
    const keep = row.getByRole("button", { name: SECRET_QUESTION_WORDS.keepSecret, exact: true });
    const confirm = row.getByRole("button", { name: SECRET_QUESTION_WORDS.forget, exact: true });

    await focusOn(forget);
    await pressKey(forget, "Enter");
    await expect(row).toContainText(title);
    for (const line of SECRET_QUESTION_WORDS.forgetLines()) await expect(row).toContainText(line);
    await expect(keep).toBeDisabled();
    await expect(row.locator('button[aria-busy="true"]')).toBeDisabled();
    await app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.finishForgetReply?.(),
    );
    await expect(keep).toBeEnabled();
    await expect(keep).toBeFocused();
    await expect(row.getByRole("button", { name: SECRETS_WORDS.replace, exact: true })).toHaveCount(
      0,
    );
    await expect(section).toBeVisible();
    await expect(shownCard(page, title)).toHaveCount(0);
    expect(await secretCards()).toBe(0);
    await regionShot(row, test.info().outputPath("forget-question.png"));

    await page.keyboard.press("Enter");
    await expect(forget).toBeFocused();
    await expect(row).not.toContainText(title);
    expect(await entries()).toEqual([kept.ref, forgotten.ref].sort());

    await pressKey(forget, "Enter");
    await expect(keep).toBeFocused();
    await pressKey(keep, "Tab");
    await expect(confirm).toBeFocused();
    await pressKey(confirm, "Enter");
    await expect(section.getByRole("status")).toHaveText(SECRET_QUESTION_WORDS.forgotten);
    await expect(row).toHaveCount(0);
    await expect(
      section.getByRole("listitem").filter({ hasText: kept.label }).locator("summary"),
    ).toBeFocused();
    expect(await entries()).toEqual([kept.ref]);
    await expect(section).toBeVisible();
    expect(await secretCards()).toBe(0);
  } finally {
    try {
      await app.evaluate(() =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.finishForgetReply?.(),
      );
    } finally {
      await launched.close();
    }
  }
});

// Captain's INF-1109 UX request: everyday entry needs only a name and value;
// references remain stable through replacement, and Cancel never saves a value.
// INF-1690 piece 1: the form asks for a name, the masked value and an optional
// place, and never for a reference.
// The actual renderer, IPC and sealed owner run in launchSecrets' disposable
// home; custody/confirmation stand in. No native store, account or network.
test("simple entry generates a stable reference and returns keyboard focus", async () => {
  const launched = await launchSecrets();
  const { app, page } = launched;
  const section = settingsSection(page, "secrets");
  try {
    await runFromSearch(app, page, "settings.secrets");
    const add = section.getByRole("button", { name: SECRETS_WORDS.add, exact: true });
    await pressKey(add, "Enter");
    const name = section.getByLabel(SECRETS_WORDS.name, { exact: true });
    const value = section.getByLabel(SECRETS_WORDS.value, { exact: true });
    const place = section.getByLabel(SECRETS_WORDS.place, { exact: true });
    const form = section.getByRole("form", { name: SECRETS_WORDS.add, exact: true });
    await expect(name).toBeFocused();
    await expect(place).toBeVisible();
    // Name, value and place are all there is to type: there is no reference to invent.
    await expect(form.locator('input:not([type="radio"])')).toHaveCount(3);
    await name.fill("   ");
    await pressKey(name, "Tab");
    await expect(value).toBeFocused();
    await value.fill(TOKEN);
    const save = section.getByRole("button", { name: SECRETS_WORDS.save, exact: true });
    await pressKey(save, "Enter");
    await expect(section.getByText(SECRETS_WORDS.nameRequired, { exact: true })).toBeVisible();
    await expect(name).toBeFocused();
    await name.fill(LABEL);
    await pressKey(save, "Enter");
    await expect(add).toBeFocused();
    await expect(section.getByRole("status")).toHaveText(SECRETS_WORDS.saved);
    const saved = await app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) =>
        core.services.secrets.view().then((view) => view.entries),
      ),
    );
    expect(saved).toHaveLength(1);
    const entry = saved[0];
    if (!entry) throw new Error("The saved secret is missing.");
    expect(secretRefSchema.safeParse(entry.ref).success).toBe(true);
    // The controller owns readable reference allocation; the form must not send a random one.
    expect(entry.ref).toBe(newReference(LABEL, []));
    expect(entry.label).toBe(LABEL);

    // Editing a row hidden by the search after saving still returns focus to Add.
    const search = section.getByLabel(SECRETS_WORDS.search, { exact: true });
    await search.fill(LABEL);
    const row = section.getByRole("listitem").filter({ hasText: LABEL });
    await pressKey(row.locator("summary"), "Enter");
    await pressKey(row.getByRole("button", { name: SECRETS_WORDS.replace, exact: true }), "Enter");
    const renamed = "Website preview deployment";
    await name.fill(renamed);
    await value.fill("invented-replacement-proof-token");
    await pressKey(save, "Enter");
    await expect(add).toBeFocused();
    const replaced = await app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) =>
        core.services.secrets.view().then((view) => view.entries),
      ),
    );
    expect(replaced).toMatchObject([
      { ref: entry.ref, label: renamed, version: entry.version + 1 },
    ]);
    await search.fill("");
    await pressKey(add, "Enter");
    await name.fill("Discarded credential");
    await value.fill("invented-cancelled-proof-token");
    // e2e-typed-words: Cancel is the native entry form's cancellation control.
    await pressKey(section.getByRole("button", { name: "Cancel", exact: true }), "Enter");
    await expect(add).toBeFocused();
    const afterCancel = await app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) =>
        core.services.secrets.view().then((view) => view.entries),
      ),
    );
    expect(afterCancel).toEqual(replaced);
  } finally {
    await launched.close();
  }
});

// Intent: INF-17677's candidate 21, which the captain took: "Both choices show, and the
// warning appears only for Always allowed", on a secret's row and in Add secret alike, with
// its cost named there, "You read the risk of Always allowed after pressing it, in the
// confirmation". Data: one disposable secret at Asks you, and one added at Always allowed.
// Completion: the saved list after each answer, and what the row and the form show.
// Prerequisites: Electron and the built renderer; custody and confirmation stand in.
test("Crew use shows both choices and warns only for Always allowed, on a row and in Add secret", async () => {
  const launched = await launchSecrets();
  const { app, page } = launched;
  const section = settingsSection(page, "secrets");
  const warning = m.settingsSecretsAlwaysNote();
  const kept = () =>
    app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
        const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
        const { alwaysAllowed } = await core.services.secrets.view();
        return { always: alwaysAllowed ?? [], confirmations: fixture.confirmations };
      }),
    );
  const bothShown = async (where: Locator, chosen: "ask" | "allow") => {
    await expect(crewUse(where, "ask")).toBeVisible();
    await expect(crewUse(where, "allow")).toBeVisible();
    await expect(crewUse(where, chosen)).toBeChecked();
    await expect(where.getByText(warning, { exact: true })).toHaveCount(chosen === "allow" ? 1 : 0);
  };
  try {
    await app.evaluate(
      (_electron, entry) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn((core) => {
          const { secrets } = core.services;
          return secrets.put(entry).then(() => undefined);
        }),
      {
        ref: "map-tiles",
        label: "Map tiles",
        environment: "MAPS_API_KEY",
        value: "invented-map-proof-token",
        expectedVersion: 0,
        expectedRevision: null,
      },
    );
    await runFromSearch(app, page, "settings.secrets");
    const row = section.locator('[data-secret-row="map-tiles"]');
    await pressKey(row.locator("summary"), "Enter");
    await bothShown(row, "ask");
    const before = await kept();

    // An arrow chooses, as in any such pair; the row then states the risk with nothing saved.
    const question = row.locator("[data-secret-question]");
    const notNow = question.getByRole("button", { name: SECRETS_WORDS.deny, exact: true });
    await pressKey(crewUse(row, "ask"), "ArrowRight");
    await expect(question).toContainText(warning);
    await expect(notNow).toBeFocused();
    expect(await kept()).toEqual(before);
    await page.keyboard.press("Enter");
    await expect(crewUse(row, "ask")).toBeFocused();
    await bothShown(row, "ask");
    expect(await kept()).toEqual(before);

    await pressKey(crewUse(row, "allow"), "Space");
    await pressKey(
      question.getByRole("button", { name: SECRETS_WORDS.always, exact: true }),
      "Enter",
    );
    await expect(crewUse(row, "allow")).toBeFocused();
    await bothShown(row, "allow");
    expect(await kept()).toEqual({
      always: ["map-tiles"],
      confirmations: before.confirmations + 1,
    });

    await pressKey(crewUse(row, "allow"), "ArrowLeft");
    await pressKey(
      question.getByRole("button", { name: m.settingsSecretsAlwaysOffAnswer(), exact: true }),
      "Enter",
    );
    await bothShown(row, "ask");
    expect(await kept()).toEqual({ always: [], confirmations: before.confirmations + 2 });

    await pressKey(section.getByRole("button", { name: SECRETS_WORDS.add, exact: true }), "Enter");
    const form = section.getByRole("form", { name: SECRETS_WORDS.add, exact: true });
    await form.getByLabel(SECRETS_WORDS.name, { exact: true }).fill("Weather reports");
    await form.getByLabel(SECRETS_WORDS.value, { exact: true }).fill("invented-weather-proof");
    await bothShown(form, "ask");
    await pressKey(crewUse(form, "ask"), "ArrowRight");
    await bothShown(form, "allow");
    await page.keyboard.press("ArrowLeft");
    await bothShown(form, "ask");
    await page.keyboard.press("ArrowRight");
    await bothShown(form, "allow");
    await pressKey(form.getByRole("button", { name: SECRETS_WORDS.save, exact: true }), "Enter");
    await expect(form).toHaveCount(0);
    expect(await kept()).toEqual({
      always: [newReference("Weather reports", [])],
      confirmations: before.confirmations + 3,
    });
  } finally {
    await launched.close();
  }
});

// Intent: INF-4718's approved plan, piece 2 - a row in Settings → Secrets and a command
// search entry start the ask to move secrets from another tool, and the captain names the tool.
// Data: a fresh profile. Completion: home, the message box holds the ask with the caret after it,
// and words already typed are kept. Prerequisites: Electron and the built renderer; no network.
test("Move from another tool starts the ask in the message box, from Secrets and from command search", async () => {
  const launched = await launchSecrets();
  const { app, page } = launched;
  const section = settingsSection(page, "secrets");
  const input = promptInput(page);
  const draft = m.settingsSecretsMoveDraft();
  const caret = () => input.evaluate((field: HTMLTextAreaElement) => field.selectionStart);
  try {
    await runFromSearch(app, page, "settings.secrets");
    const add = section.getByRole("button", { name: SECRETS_WORDS.add, exact: true });
    await pressKey(add, "Tab");
    const move = section.getByRole("button", { name: m.settingsSecretsMove(), exact: true });
    await expect(move).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(draft);
    await expect.poll(caret).toBe(draft.length);
    await typeInto(input, "Automic Vault");
    await expect(input).toHaveValue(`${draft}Automic Vault`);
    await runFromSearch(app, page, "secrets.move");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(`${draft}Automic Vault`);
    await expect.poll(caret).toBe(draft.length);
  } finally {
    await launched.close();
  }
});

// Captain's INF-1109 UX request: every actual requested identity is readable,
// including duplicate and long names at the desktop's minimum width; INF-1690's
// plan names each by name and place, and by reference only where two read alike.
// The genuine sealed owner prepares a real executable; Always allow runs it once
// and sets each secret to Always allowed, which its row says and turns off.
// Custody/confirmation stand in; there is no account, network or native store.
for (const theme of ["dark", "light"] as const) {
  test(`named secret requests fit the narrow approval in ${theme}`, async () => {
    const launched = await launchSecrets();
    const { app, page } = launched;
    const entries = [
      { ref: "website-production", label: "Website deployment", environment: "Production" },
      { ref: "website-production-mirror", label: "Website deployment", environment: "Production" },
      { ref: "website-staging", label: "Website deployment", environment: "Staging" },
      {
        ref: "billing-read",
        label:
          "Customer billing and subscription reporting access for the production support and financial reconciliation dashboards",
        environment: "Production",
      },
    ];
    try {
      await resizeWindow(app, page, { width: 960, height: 900 });
      await setThemeViaSettings(page, theme);
      const receipt = await app.evaluate(
        (_electron, entries) =>
          (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
            const s = core.services.secrets;
            for (const entry of entries)
              await s.put({
                ...entry,
                value: "invented-layout-proof-token",
                expectedVersion: 0,
                expectedRevision: null,
              });
            return s.commandFor({ task: "" }).inject({
              id: "named-layout-proof",
              reason: "Compare the website deployment credentials and billing access",
              env: {
                PRODUCTION_TOKEN: "website-production",
                MIRROR_TOKEN: "website-production-mirror",
                STAGING_TOKEN: "website-staging",
                BILLING_TOKEN: "billing-read",
              },
              argv: ["/usr/bin/true"],
              cwd: "/",
            });
          }),
        entries,
      );
      expect(receipt.state).toBe("waiting");
      await runFromSearch(app, page, "settings.secrets");
      const section = settingsSection(page, "secrets");
      // Equal names and environments also show their stable reference in the catalog.
      for (const ref of ["website-production", "website-production-mirror"])
        await expect(section.locator("summary").getByText(ref, { exact: true })).toBeVisible();
      await pressKey(
        section.getByRole("button", { name: SECRETS_WORDS.waiting, exact: true }),
        "Enter",
      );
      const title = programTitle(entries, TRUE);
      const body = cardBody(page, title);
      // e2e-typed-words: this list names the exact identities the captain is approving.
      const requested = body.getByRole("list", { name: "Secrets requested", exact: true });
      await expect(requested).toBeVisible();
      for (const entry of entries) {
        const row = requested.locator(`[data-secret-ref=${JSON.stringify(entry.ref)}]`);
        // Named as Settings names it: place when a name repeats, reference only when both do.
        await expect(row.locator("[data-secret-name]")).toHaveText(secretName(entries, entry.ref));
        await expect(row).toBeInViewport();
      }
      expect(await overflows(requested)).toBe(0);
      expect(await overflows(body.locator("body"))).toBe(0);
      const card = shownCard(page, title);
      await regionShot(card, test.info().outputPath(`named-approval-${theme}.png`));
      await runFromSearch(app, page, "focus.card-actions");
      // Always allow runs the shown use and sets every secret it names to
      // Always allowed after the computer's one confirmation (INF-15946's
      // plan, part 1), saving no exact-run decision.
      await pressKey(
        card.getByRole("button", { name: SECRETS_WORDS.always, exact: true }),
        "Enter",
      );
      await expect
        .poll(() =>
          app.evaluate(
            (_electron, request) =>
              (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
                const f = (globalThis as SecretsJourneyGlobal).secretsJourney;
                return {
                  receipt: await core.services.secrets.commandFor({ task: "" }).status(request),
                  confirmations: f.confirmations,
                };
              }),
            receipt.request,
          ),
        )
        .toMatchObject({ receipt: { state: "completed" }, confirmations: 1 });
      await expect(card).toHaveCount(0);
      const kept = () =>
        app.evaluate(() =>
          (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) =>
            core.services.secrets.view().then((view) => ({
              always: [...(view.alwaysAllowed ?? [])].sort(),
              rules: view.rules,
            })),
          ),
        );
      await expect
        .poll(async () => (await kept()).always)
        .toEqual(entries.map((entry) => entry.ref).sort());
      expect((await kept()).rules).toEqual([]);
      // Each row names exactly its secret and says it is Always allowed; its
      // switch turns it off after asking on the row itself (INF-4090's place).
      await runFromSearch(app, page, "settings.secrets");
      const list = section.locator("[data-secrets-keys]");
      for (const entry of entries)
        await expect(
          section.locator(`[data-secret-row=${JSON.stringify(entry.ref)}] [data-secret-status]`),
        ).toContainText(m.settingsSecretsAlwaysStatus({ status: "" }).trim());
      expect(await overflows(list)).toBe(0);
      await regionShot(list, test.info().outputPath(`always-allowed-rows-${theme}.png`));
      const mirror = section.locator('[data-secret-row="website-production-mirror"]');
      await focusOn(mirror.locator("summary"));
      await pressKey(mirror.locator("summary"), "Enter");
      await expect(crewUse(mirror, "allow")).toBeChecked();
      await focusOn(crewUse(mirror, "ask"));
      await pressKey(crewUse(mirror, "ask"), "Space");
      await expect(mirror).toContainText(
        m.settingsSecretsAlwaysOffTitle({ name: secretName(entries, "website-production-mirror") }),
      );
      await expect(
        shownCard(
          page,
          m.settingsSecretsAlwaysOffTitle({
            name: secretName(entries, "website-production-mirror"),
          }),
        ),
      ).toHaveCount(0);
      const askEachTime = mirror.getByRole("button", {
        name: m.settingsSecretsAlwaysOffAnswer(),
        exact: true,
      });
      await focusOn(askEachTime);
      await pressKey(askEachTime, "Enter");
      // The confirmation comes before the save, so read until it lands.
      await expect
        .poll(async () => (await kept()).always)
        .toEqual(
          entries
            .map((entry) => entry.ref)
            .filter((ref) => ref !== "website-production-mirror")
            .sort(),
        );
      await expect(crewUse(mirror, "ask")).toBeChecked();
    } finally {
      await launched.close();
    }
  });
}

// INF-1690 kept the Secrets tab hidden until storage was enabled; INF-15602's
// accepted answer for a computer without protected storage ("sites-tab") gives
// it a Secrets tab holding only Signed-in sites, under one line saying it keeps
// no protected secrets, and Open Secrets follows the tab. The shipped
// composition, through the real Settings tabs and command search. Completion:
// the tab shows that line and list with no protected-secrets controls, and
// Open Secrets is listed. Prerequisites: Electron and the built renderer.
test("a build without protected storage offers Secrets for signed-in sites alone", async () => {
  const launched = await launchApp({ withMockProvider: true });
  const { app, page } = launched;
  try {
    expect(await page.evaluate(() => window.infinitary.secrets.shown())).toEqual({ shown: false });
    await runFromSearch(app, page, "settings.open");
    const tabs = page.getByRole("tablist", { name: "Settings sections" });
    await tabs.getByRole("tab", { name: SECRETS_WORDS.title, exact: true }).click();
    const section = settingsSection(page, "secrets");
    await expect(section.locator("[data-secrets-sites-only]")).toBeVisible();
    await expect(section.locator("[data-website-sign-ins]")).toBeVisible();
    await expect(section.getByRole("button", { name: SECRETS_WORDS.add, exact: true })).toHaveCount(
      0,
    );
    const search = commandSearch(page);
    await pressWindowKey(app, "k", ["meta"]);
    await search.field.fill("open");
    await expect(search.row("settings.secrets")).toBeVisible();
  } finally {
    await launched.close();
  }
});

// INF-3042: enabled actions carry no disabled reason; actual refused actions
// retain their explanation. Disposable custody; no confirmation or recipient action.
test("Secrets controls explain only their current refusal", async () => {
  const launched = await launchSecrets();
  const { app, page } = launched;
  const section = settingsSection(page, "secrets");
  const ready = async (button: import("@playwright/test").Locator) => {
    await expect(button).not.toHaveAttribute("aria-disabled", "true");
    await expect(button).not.toHaveAttribute("aria-description", /.+/);
  };
  try {
    // Hold an actual home answer so command focus is checked while the view
    // is loading, then release the same answer into the empty section.
    await app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn((core) => {
        const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
        const settings = core.services.secrets;
        const read = settings.view.bind(settings);
        const pending = new Promise<void>((resolve) => {
          fixture.finishViewRead = () => {
            settings.view = read;
            resolve();
          };
        });
        settings.view = async () => {
          await pending;
          return read();
        };
      }),
    );
    await runFromSearch(app, page, "settings.secrets");
    await expect(
      section.getByRole("heading", { name: SECRETS_WORDS.title, exact: true }),
    ).toBeFocused();
    // e2e-typed-words: this is the pending-view copy rendered by SecretsTab.
    await expect(section.getByRole("status")).toHaveText("Reading Secrets…");
    await app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.finishViewRead?.(),
    );
    await expect(
      section.getByRole("button", { name: SECRETS_WORDS.add, exact: true }),
    ).toBeVisible();
    await expect(
      section.getByRole("heading", { name: SECRETS_WORDS.title, exact: true }),
    ).toBeFocused();
    const add = section.getByRole("button", { name: SECRETS_WORDS.add, exact: true });
    await pressKey(add, "Enter");
    await ready(section.getByRole("button", { name: "Cancel", exact: true }));
    // While the form is open, Add is refused and says why.
    await expect(add).toHaveAttribute("aria-disabled", "true");
    await expect(add).toHaveAttribute("aria-description", /.+/);
    await section.getByLabel(SECRETS_WORDS.name, { exact: true }).fill(LABEL);
    await section.getByLabel(SECRETS_WORDS.value, { exact: true }).fill(TOKEN);
    await pressKey(section.getByRole("button", { name: SECRETS_WORDS.save, exact: true }), "Enter");
    await expect(section.getByRole("status")).toHaveText(SECRETS_WORDS.saved);
    await runFromSearch(app, page, "settings.secrets");
    await expect(
      section.getByRole("heading", { name: SECRETS_WORDS.title, exact: true }),
    ).toBeFocused();
    await ready(add);
    await pressKey(section.locator("summary").filter({ hasText: LABEL }), "Enter");
    await ready(section.getByRole("button", { name: SECRETS_WORDS.replace, exact: true }));
    await ready(section.getByRole("button", { name: SECRETS_WORDS.forget, exact: true }));
    await secretsArea(page, "copy");
    await ready(
      section.getByRole("button", { name: SECRETS_RECOVERY_WORDS.saveButton, exact: true }),
    );
    await ready(
      section.getByRole("button", { name: SECRETS_RECOVERY_WORDS.restoreButton, exact: true }),
    );
    expect(
      await app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations),
    ).toBe(0);
  } finally {
    try {
      await app.evaluate(() =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.finishViewRead?.(),
      );
    } finally {
      await launched.close();
    }
  }
});

// INF-4867, approved layout A: search belongs to secrets, and Back gives it back unchanged.
// Real controller, browser metadata and IPC in an isolated home; no site or Keychain access.
test("Secrets keeps site rules visible and returns keyboard focus from recovery", async () => {
  const launched = await launchSecrets();
  const { app, page, userDataDir } = launched;
  const section = settingsSection(page, "secrets");
  const site = "docs.example";
  try {
    new WebSignIns(join(userDataDir, "web-sign-ins")).record(site, { automatic: false });
    await resizeWindow(app, page, await minimumWindowSize(app));
    await runFromSearch(app, page, "settings.secrets");
    const search = section.getByRole("textbox", { name: SECRETS_WORDS.search, exact: true });
    const add = section.getByRole("button", { name: SECRETS_WORDS.add, exact: true });
    await expect(add).toBeVisible();
    await expect(search).toHaveCount(0);
    await pressKey(add, "Enter");
    await section.getByLabel(SECRETS_WORDS.name, { exact: true }).fill(LABEL);
    await section.getByLabel(SECRETS_WORDS.value, { exact: true }).fill(TOKEN);
    await pressKey(section.getByRole("button", { name: SECRETS_WORDS.save, exact: true }), "Enter");
    await expect(search).toBeVisible();
    await search.fill("Nonmatching name");
    await expect(section.getByText(SECRETS_WORDS.noMatch, { exact: true })).toBeVisible();
    const row = section.locator(`[data-website-sign-in="${site}"]`);
    const summary = row.locator("summary");
    await expect(summary).toContainText(ASK_EACH_TIME_LABEL);
    await expect(row.getByRole("combobox")).toBeHidden();
    const footer = section.getByRole("button", { name: SECRETS_WORDS.management, exact: true });
    const back = section.locator("[data-secrets-management-back]");
    await pressKey(footer, "Enter");
    await expect(back).toBeFocused();
    await secretsArea(page, "copy");
    await expect(
      section.getByRole("region", { name: SECRETS_RECOVERY_WORDS.region }),
    ).toBeVisible();
    await pressKey(back, "Enter");
    await expect(footer).toBeFocused();
    await expect(search).toHaveValue("Nonmatching name");
    await pressKey(footer, "Tab");
    await expect(summary).toBeFocused();
    await pressKey(summary, "Enter");
    const rule = row.getByRole("combobox");
    await expect(rule).toBeVisible();
    await rule.selectOption({ label: USE_WITHOUT_ASKING_LABEL });
    await expect(summary).toContainText(USE_WITHOUT_ASKING_LABEL);
    await pressKey(summary, "Enter");
    await expect(rule).toBeHidden();
    await expect(summary).toContainText(USE_WITHOUT_ASKING_LABEL);
    expect(await overflows(section)).toBe(0);
  } finally {
    await launched.close();
  }
});

// Intent: outside request #1637 - after a restart with automatic login left the
// store locked, Settings -> Secrets said so until the window was reopened, even
// once the store was unlocked elsewhere. Data: one invented secret saved in a first
// launch, its custody carried to a second launch on the same data folder that starts
// locked. Completion: Secrets reads Locked, the stand-in store opens with no notice
// to the app, as an unlock in another program sends none, and returning to the
// window shows the secret again with no Unlock and no reopening. Prerequisites:
// Electron and the built renderer; custody stands in. No native store or network.
test("Secrets that opened on a locked store shows its secrets once the store is unlocked elsewhere", async () => {
  test.setTimeout(120_000);
  const first = await launchSecrets();
  let slots: [CustodySlot, string][];
  try {
    slots = await first.app.evaluate(
      (_electron, input) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
          const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
          await core.services.secrets.put(input);
          return [...fixture.custody.slots].map(
            ([slot, bytes]) => [slot, bytes.toString("base64")] as [CustodySlot, string],
          );
        }),
      { label: LABEL, value: TOKEN, expectedVersion: 0, expectedRevision: null, environment: "" },
    );
  } finally {
    await first.close();
  }
  const launched = await launchSecrets({
    userDataDir: first.userDataDir,
    homeDir: first.homeDir,
    leftCustody: new Map(slots.map(([slot, bytes]) => [slot, Buffer.from(bytes, "base64")])),
    lockedCustody: true,
  });
  const { app, page } = launched;
  const section = settingsSection(page, "secrets");
  const row = section.locator("li[data-secret-row]", { hasText: LABEL });
  try {
    await runFromSearch(app, page, "settings.secrets");
    await expect(
      section.getByText(m.settingsSecretsStorageLocked(), { exact: true }),
    ).toBeVisible();
    await expect(row).toHaveCount(0);
    await regionShot(section, test.info().outputPath("locked-at-start.png"));
    await app.evaluate(() => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.custody.state = "open";
    });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(row).toBeVisible();
    await expect(section.getByText(m.settingsSecretsStorageLocked(), { exact: true })).toHaveCount(
      0,
    );
    await regionShot(section, test.info().outputPath("unlocked-elsewhere.png"));
  } finally {
    await launched.close();
  }
});

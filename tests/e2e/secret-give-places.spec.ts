import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { SECRET_GIVE_COMMAND_WORDS } from "../../src/core/secrets/commandWords";
import type { SecretGiveRequest } from "../../src/core/secrets/give";
import * as m from "../../src/shared/i18n/messages.generated";
import { mcpOwnAppReturn, NOTICE_ACCEPTED } from "../../src/shared/integrations";
import { SECRET_GIVE_WORDS } from "../../src/shared/secretGive";
import { SECRET_QUESTION_WORDS, SECRETS_WORDS } from "../../src/shared/secrets";
import { serveDiscord } from "../helpers/discordStandIn";
import { OWN_CLIENT_ID, startGoogleStandIn } from "../helpers/googleStandIn";
import { keyedService } from "../helpers/keyedServices";
import { serveSignInNotes } from "../helpers/mcpSignInStandIn";
import { waitForFirstmateIdle } from "./crew";
import { startCustomApiFixture } from "./customApiFixture";
import { cardBody } from "./frames";
import { leaveSettings } from "./handoverCards";
import type { LaunchedApp } from "./launch";
import { ANSWER_PROMPT_MARKER } from "./mockProvider";
import { regionShot, themed } from "./pictures";
import { promptInput } from "./prompt";
import { readSavedData } from "./savedData";
import { savedText } from "./savedText";
import { giveElsewhere } from "./scenarios/giveElsewhere";
import { asker, homeWithAsker } from "./secretGiveHome";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { settingsSection } from "./settings";
import { showCard, shownCard } from "./stack";
import { focusOn, pressKey, pressWindowKey, runFromSearch, typeInto } from "./windowKeys";
import {
  ask,
  homeAndComputer,
  projectWithOrigin,
  stopHomesAndComputers,
} from "./workComputerSecrets";

// Intent: INF-17634, from the captain's words "the app should NEVER rely on
// the user to do manual steps like this ... the user should only need to grant
// permissions, never doing manual mechanical steps themselves": a crewmate
// asks by command and one Allow by keys hands a kept secret to each of the
// nine other places that took a key only from typing; the card says where the
// key is sent and that its use asks nothing more; typing a key stays possible.
// Data: the real app, renderer, IPC, task command, services and sealed files
// over the disposable custody and confirmation of `launchSecrets`; each
// service is a local stand-in that takes one key and refuses any other.
// Completion: the stand-in took the key in the service's next request, and
// the command's status reads how the give ended. Prerequisites: Electron and
// the built renderer; no account, native store or network. Shared resources:
// the MCP sign-in's fixed return port, for that sign-in's few seconds.
const TASK = { id: "secret-give-places-task", title: "Connect the services" };
const SECRET = { label: "Service key", value: "invented_give_17634_first_value" };
const RENEWED = "invented_give_17634_renewed_value";
const TYPED = "invented_give_17634_typed_value";
const REASON = "The crew works with this service";
const GITLAB_HOST = "gitlab.example.com";
const GATEWAY = "Team gateway";
const NOTES_NAME = "Notes";
const BRAVE = {
  to: { place: "web-search", name: "brave" },
  name: "Brave Search",
  field: "API key",
};

const launched: LaunchedApp[] = [];
const stops: (() => Promise<void>)[] = [];
test.afterEach(async () => {
  for (const app of launched.splice(0).reverse()) await app.close();
  await stopHomesAndComputers();
  while (stops.length) await stops.pop()?.();
});

const stopping = <T extends { close: () => Promise<void> }>(stand: T): T => {
  stops.push(stand.close);
  return stand;
};

async function home(env: Record<string, string>) {
  const app = await launchSecrets({ userDataDir: homeWithAsker(TASK), env });
  launched.push(app);
  return { ...app, ...(await asker(app, TASK, SECRET)) };
}
type Home = Awaited<ReturnType<typeof home>>;

const title = (name: string) => SECRET_GIVE_WORDS.title(SECRET.label, name);

const press = (page: Page, name: string, label: string) =>
  pressKey(shownCard(page, title(name)).getByRole("button", { name: label, exact: true }), "Enter");

/** The crewmate asks, and its card is in front. */
async function asks(h: Home, to: SecretGiveRequest["to"], name: string, id: string) {
  expect(await h.give(to, REASON, id)).toEqual({
    give: { give: id, state: "waiting" },
    help: SECRET_GIVE_COMMAND_WORDS.waiting,
  });
  await expect(shownCard(h.page, title(name))).toBeVisible();
  return cardBody(h.page, title(name)).locator("body");
}

/** Replace typed by keys in Settings, and the line it answers with. */
async function replaceByKeys(h: Home, value: string) {
  await runFromSearch(h.app, h.page, "settings.secrets");
  const section = settingsSection(h.page, "secrets");
  const row = section.getByRole("listitem").filter({ hasText: SECRET.label });
  await pressKey(row.locator("summary"), "Enter");
  await pressKey(row.getByRole("button", { name: SECRETS_WORDS.replace, exact: true }), "Enter");
  await section.getByLabel(SECRETS_WORDS.value, { exact: true }).fill(value);
  await pressKey(section.getByRole("button", { name: SECRETS_WORDS.save, exact: true }), "Enter");
  return { section, row };
}

test("one Allow by keys hands a kept secret to each of the nine places, whose next request carries it", async () => {
  test.setTimeout(6 * 60_000);
  const brave = stopping(await keyedService("brave", SECRET.value));
  const jev = stopping(await keyedService("jev", SECRET.value));
  const voice = stopping(await keyedService("geminiLive", SECRET.value));
  const collector = stopping(await keyedService("collector", SECRET.value));
  const gitlab = stopping(await keyedService("gitlab", SECRET.value));
  const discord = stopping(await serveDiscord({ token: SECRET.value }));
  const google = stopping(await startGoogleStandIn());
  const googleTakes = (secret: string) => google.knobs.clients.set(OWN_CLIENT_ID, secret);
  googleTakes(SECRET.value);
  const mcpApp = { id: "1234567890.0987654321", redirect: mcpOwnAppReturn(), secret: SECRET.value };
  const notes = stopping(
    await serveSignInNotes("modern", {
      register: false,
      clientAuth: "client_secret_basic",
      ownApp: mcpApp,
    }),
  );
  const gateway = stopping(await startCustomApiFixture(0));

  const h = await home({
    INFINITARY_BRAVE_SEARCH_URL: `${brave.url}/search`,
    INFINITARY_JEV_URL: jev.url,
    INFINITARY_LIVE_VOICE_GEMINI_URL: voice.url,
    INFINITARY_GITLAB_API_URL: gitlab.url,
    INFINITARY_DISCORD_URL: discord.url,
    INFINITARY_GOOGLE_URL: google.base,
  });
  // The browser a sign-in opens, answered by the test as the person would.
  await h.app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as { __fmOpened?: string[] }).__fmOpened = opened;
    shell.openExternal = async (url: string) => {
      opened.push(url);
    };
  });
  const browser = async (nth: number) => {
    const at = () =>
      h.app.evaluate(
        (_electron, nth) => (globalThis as { __fmOpened?: string[] }).__fmOpened?.[nth],
        nth,
      );
    await expect.poll(at, { timeout: 30_000 }).toBeTruthy();
    return (await at()) as string;
  };
  const rowOf = async (kind: string) =>
    (await h.page.evaluate(() => window.infinitary.integrations.list())).integrations.find(
      (row) => row.kind === kind,
    );
  const checkRow = async (kind: string) => {
    const row = await rowOf(kind);
    if (!row) throw new Error(`No ${kind} row.`);
    await h.app.evaluate(
      (_electron, id) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(({ services }) =>
          services.integrations.check(id),
        ),
      row.id,
    );
    expect((await rowOf(kind))?.health).toBe("ok");
  };
  const lastKey = (stand: { asked: { key: string | undefined; status: number }[] }) =>
    stand.asked.at(-1);

  /** One ordinary use, whose own request carries the key: the give's try and earlier uses do not count. */
  const spends = async (
    stand: { asked: { key: string | undefined; status: number }[] },
    key: string,
    use: () => Promise<unknown>,
  ) => {
    const before = stand.asked.length;
    await use();
    const asked = stand.asked.slice(before);
    expect(asked.length).toBeGreaterThan(0);
    for (const one of asked) expect(one).toMatchObject({ key, status: 200 });
  };
  const search = (key: string) =>
    spends(brave, key, () =>
      h.app.evaluate(() =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(({ services }) =>
          services.webSearchKeys.search("brave", "otters"),
        ),
      ),
    );
  const decides = (key: string) =>
    spends(jev, key, () =>
      h.app.evaluate(() =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(({ services }) =>
          services.decisions.decide(
            { purpose: "journey", use: "kind" },
            { facts: { place: "hall" } },
            {
              door: {
                type: "choice",
                instructions: "Which way?",
                criteria: { left: "to the door", right: "away" },
                abstain: "unclear",
                version: "door1",
              },
            },
            new AbortController().signal,
          ),
        ),
      ),
    );
  const checksHost = (key: string) =>
    spends(gitlab, key, () =>
      h.app.evaluate(
        (_electron, host) =>
          (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(({ services }) =>
            services.forges.checkNow(host),
          ),
        GITLAB_HOST,
      ),
    );
  // Fetch from server on the saved connection: the form sends blank values, so the kept ones go out.
  const asksGateway = async (key: string, org?: string) => {
    const before = gateway.requests.length;
    await h.page.evaluate(async () => {
      const { custom } = window.infinitary.accounts;
      const [saved] = await custom.list();
      if (!saved?.accountId) throw new Error("No custom API connection.");
      const { view } = await custom.connect({
        label: saved.label,
        baseUrl: saved.baseUrl,
        approvedDestination: saved.baseUrl,
        protocol: saved.protocol,
        key: "",
        noKey: saved.noKey,
        headers: saved.headers.map(({ name, secret, value }) => ({
          name,
          secret,
          value: value ?? "",
        })),
        unencryptedLocalApproved: true,
        allowStorageDefault: false,
        storageApproved: false,
        models: saved.models.map(({ id, context, output }) => ({ id, context, output })),
        replaceAccountId: saved.accountId,
      });
      if (view?.draftId) await custom.cancel(view.draftId);
    });
    const asked = gateway.requests.slice(before);
    expect(asked.length).toBeGreaterThan(0);
    for (const one of asked) expect(one).toMatchObject({ key, ...(org ? { org } : {}) });
  };

  const places: {
    id: string;
    to: SecretGiveRequest["to"];
    name: string;
    field: string;
    host: string;
    next?: () => Promise<void>;
  }[] = [
    { id: "search", ...BRAVE, host: brave.url, next: () => search(SECRET.value) },
    {
      id: "decisions",
      to: { place: "decision-model", name: "jev" },
      name: "Jev",
      field: "API key",
      host: jev.url,
      next: () => decides(SECRET.value),
    },
    {
      id: "voice",
      to: { place: "live-voice" },
      name: "Live voice",
      field: "Gemini key for live voice",
      host: voice.url,
      // The give's own try asked once; the voice then reads its models with the key it keeps.
      next: async () => {
        await expect.poll(() => voice.asked.length).toBeGreaterThan(1);
        expect(lastKey(voice)).toMatchObject({ key: SECRET.value, status: 200 });
      },
    },
    {
      // Its next request is the crew's usage, sent when the app quits, below.
      id: "usage",
      to: { place: "usage-report", field: "x-api-key", with: { address: collector.url } },
      name: "Usage reporting",
      field: "x-api-key",
      host: collector.url,
    },
    {
      id: "discord",
      to: { place: "discord" },
      name: "Discord",
      field: "Bot token",
      host: discord.url,
      next: () => checkRow("discord"),
    },
    {
      id: "google",
      to: { place: "google-client", with: { client: OWN_CLIENT_ID } },
      name: "Google",
      field: "Client Secret",
      host: google.base,
      next: async () => {
        const signedIn = h.app.evaluate(async (_electron, consent) => {
          await (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(({ services }) =>
            services.integrations.signIn("google", consent),
          );
        }, NOTICE_ACCEPTED);
        await fetch(await browser(0));
        await signedIn;
        expect((await rowOf("google"))?.health).toBe("ok");
        expect(google.tokens.at(-1)).toMatchObject({
          client_id: OWN_CLIENT_ID,
          client_secret: SECRET.value,
        });
      },
    },
    {
      id: "mcp",
      to: { place: "mcp-app", with: { client: mcpApp.id, address: notes.url } },
      name: new URL(notes.url).host,
      field: "Client Secret",
      host: new URL(notes.tokenAddress).origin,
      next: async () => {
        const added = h.app.evaluate(
          async (_electron, input) => {
            await (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(({ services }) =>
              services.integrations.add("mcp", input, true),
            );
          },
          { name: NOTES_NAME, runs: notes.url },
        );
        await notes.browse(await browser(1));
        await added;
        // The sign-in trades its code only with the app's own secret.
        await expect.poll(async () => (await rowOf("mcp"))?.health).toBe("ok");
      },
    },
    {
      id: "gitlab",
      to: { place: "code-host", with: { address: GITLAB_HOST, kind: "gitlab" } },
      name: GITLAB_HOST,
      field: "Key",
      host: gitlab.url,
      next: () => checksHost(SECRET.value),
    },
    {
      id: "gateway",
      to: {
        place: "custom-api",
        with: {
          address: gateway.baseUrl,
          protocol: "openai-completions",
          models: "operator-model",
          label: GATEWAY,
          // The stand-in serves no model list, so the give states the sizes.
          context: "65536",
          output: "1024",
        },
      },
      name: GATEWAY,
      field: "API key",
      host: new URL(gateway.baseUrl).origin,
      next: () => asksGateway(SECRET.value),
    },
    {
      id: "gateway-header",
      to: { place: "custom-api", name: GATEWAY, field: "x-org-id" },
      name: GATEWAY,
      field: "x-org-id",
      host: new URL(gateway.baseUrl).origin,
      next: () => asksGateway(SECRET.value, SECRET.value),
    },
  ];
  for (const place of places)
    await test.step(`${place.name}, ${place.field}`, async () => {
      const body = await asks(h, place.to, place.name, place.id);
      for (const fact of [
        SECRET.label,
        place.name,
        place.field,
        place.host,
        REASON,
        SECRET_GIVE_WORDS.placeUsedValue,
      ])
        await expect(body).toContainText(fact);
      await expect(body).not.toContainText(SECRET.value);
      await press(h.page, place.name, SECRET_GIVE_WORDS.allow);
      await expect(shownCard(h.page, title(place.name))).toHaveCount(0);
      await h.ended(place.id, "given");
      await expect.poll(() => h.heard(place.id)).toBe(1);
      const confirmed = () =>
        h.app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations);
      const before = await confirmed();
      await place.next?.();
      // Its use asked nothing: no card and no confirmation.
      expect(await confirmed()).toBe(before);
      expect(
        (await h.page.evaluate(() => window.infinitary.cards.list())).map((card) => card.title),
      ).not.toContain(title(place.name));
    });
  h.leaksNothing([SECRET.value]);

  await test.step("Replace reaches every place, and Forget names every place that keeps a copy", async () => {
    for (const stand of [brave, jev, voice, collector, gitlab]) stand.takes(RENEWED);
    discord.resetToken(RENEWED);
    googleTakes(RENEWED);
    // The server given to by its address has its own name since it was added.
    const names = [
      ...new Set(places.map(({ name }) => (name === new URL(notes.url).host ? NOTES_NAME : name))),
    ];
    const { section, row } = await replaceByKeys(h, RENEWED);
    for (const name of names) await expect(section.getByRole("status")).toContainText(name);
    await search(RENEWED);
    await decides(RENEWED);
    await checksHost(RENEWED);
    await checkRow("discord");
    await asksGateway(RENEWED, RENEWED);
    await expect(row.locator("summary")).toBeVisible();
    const forget = row.getByRole("button", { name: SECRETS_WORDS.forget, exact: true });
    if (!(await forget.isVisible())) await pressKey(row.locator("summary"), "Enter");
    await pressKey(forget, "Enter");
    for (const name of names) await expect(row).toContainText(name);
    await pressKey(
      row.getByRole("button", { name: SECRET_QUESTION_WORDS.forget, exact: true }),
      "Enter",
    );
    await expect(section.getByRole("status")).toHaveText(SECRET_QUESTION_WORDS.forgotten);
    // Each keeps its own copy, as the question said.
    await search(RENEWED);
  });

  await test.step("quitting sends the crew's usage with the header given from Secrets", async () => {
    await leaveSettings(h.page);
    const input = promptInput(h.page);
    await input.fill(`please ${ANSWER_PROMPT_MARKER}: tally the idle meter`);
    await input.press("Enter");
    await waitForFirstmateIdle(h.page);
    const before = collector.asked.length;
    for (const app of launched.splice(0)) await app.close();
    const sent = collector.asked.slice(before);
    expect(sent.length).toBeGreaterThan(0);
    for (const one of sent) expect(one).toMatchObject({ key: RENEWED, status: 200 });
  });
  h.leaksNothing([SECRET.value, RENEWED]);
});

test("the card shows where the key goes in both themes, a refused key changes nothing, and typing one still works", async () => {
  const pictures = process.env.INFINITARY_STORY_PICTURES;
  const brave = stopping(await keyedService("brave", "another-services-key"));
  const h = await home({ INFINITARY_BRAVE_SEARCH_URL: `${brave.url}/search` });
  const saved = () =>
    readSavedData(h.userDataDir, (db) =>
      db.prepare("SELECT value FROM settings WHERE key = 'web-search-services'").all(),
    );
  const before = saved();

  const body = await asks(h, BRAVE.to, BRAVE.name, "refused");
  for (const theme of ["dark", "light"] as const) {
    await themed(h.app, h.page, theme);
    for (const fact of [
      BRAVE.name,
      BRAVE.field,
      brave.url,
      REASON,
      SECRET_GIVE_WORDS.placeUsedValue,
    ])
      await expect(body.getByText(fact, { exact: false }).first()).toBeInViewport({ ratio: 1 });
    if (pictures)
      await regionShot(
        shownCard(h.page, title(BRAVE.name)),
        join(pictures, `give-place-${theme}.png`),
      );
  }
  await themed(h.app, h.page);
  await press(h.page, BRAVE.name, SECRET_GIVE_WORDS.allow);
  await h.ended("refused", "failed");
  await expect.poll(() => h.heard("refused")).toBe(1);
  expect(saved()).toEqual(before);
  await expect.poll(h.copies).toBe(1);

  // Typed in Settings as before, by keys.
  brave.takes(TYPED);
  await pressWindowKey(h.app, ",", ["meta"]);
  const intelligence = h.page.locator('[role="tab"][id$="-tab-subscriptions"]');
  await focusOn(intelligence);
  await pressKey(intelligence, "Enter");
  const list = h.page.locator("[data-intelligence-block='web-search']");
  const add = list.locator('[data-web-search-add="brave"]');
  await focusOn(add);
  await pressKey(add, "Enter");
  const field = list.getByLabel(m.settingsWebSearchKeyField({ service: BRAVE.name }));
  await expect(field).toBeFocused();
  await typeInto(field, TYPED);
  await pressKey(field, "Enter");
  await expect(list.locator("[data-web-search-form]")).toHaveCount(0);
  await h.app.evaluate(() =>
    (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(({ services }) =>
      services.webSearchKeys.search("brave", "otters"),
    ),
  );
  expect(brave.asked.at(-1)).toMatchObject({ key: TYPED, status: 200 });
  await leaveSettings(h.page);

  // A given key takes the typed one's place, and the card says so.
  brave.takes(SECRET.value);
  const replacing = await asks(h, BRAVE.to, BRAVE.name, "replacing");
  await expect(replacing).toContainText(SECRET_GIVE_WORDS.placeReplacesValue(BRAVE.field));
  await press(h.page, BRAVE.name, SECRET_GIVE_WORDS.allow);
  await h.ended("replacing", "given");
  await h.app.evaluate(() =>
    (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(({ services }) =>
      services.webSearchKeys.search("brave", "otters"),
    ),
  );
  expect(brave.asked.at(-1)).toMatchObject({ key: SECRET.value, status: 200 });
  h.leaksNothing([SECRET.value, TYPED]);
});

test("a crewmate on a computer that runs work hands the home's reporting connection its key", async () => {
  test.setTimeout(240_000);
  const words = {
    goal: "Give the usage collector the key Secrets keeps, from the Mac mini.",
    report: "The usage collector has its key.",
  };
  const collector = stopping(await keyedService("collector", SECRET.value));
  let secret = "";
  const { app, deviceId, dataDir } = await homeAndComputer([
    giveElsewhere(
      () => ({
        id: "usage-there",
        reason: REASON,
        secret,
        to: { place: "usage-report", field: "x-api-key", with: { address: collector.url } },
      }),
      words,
    ),
  ]);
  const h = { ...app, ...(await asker(app, TASK, SECRET)) };
  secret = h.ref;
  const repo = await h.page.evaluate(
    async ({ path, device }) => {
      const result = await window.infinitary.repos.setup({ kind: "adopt", path, name: "website" });
      await window.infinitary.devices.runsOn(result.repo.id, device);
      return result.repo.id;
    },
    { path: projectWithOrigin(), device: deviceId },
  );
  const taskTitle = "Give the usage collector its key";
  // e2e-typed-words: the captain asks for a task in the project that runs on the Mac mini
  await ask(app, "Give the usage collector its key for website.", [
    {
      name: "spawn_crewmate",
      args: {
        title: taskTitle,
        goal: words.goal,
        user_words: "Give the usage collector its key for website.",
        repo_id: repo,
        shape: { skipped_plan_because: "One give of a kept key" },
      },
    },
  ]);
  const card = title("Usage reporting");
  // The computer's own setup card may be shown first; the give waits beside it.
  await expect
    .poll(
      async () =>
        (await h.page.evaluate(() => window.infinitary.cards.list())).map((one) => one.title),
      { timeout: 90_000 },
    )
    .toContain(card);
  await showCard(h.page, card);
  await expect(cardBody(h.page, card).locator("body")).toContainText(collector.url);
  await press(h.page, "Usage reporting", SECRET_GIVE_WORDS.allow);
  await expect
    .poll(
      () =>
        readSavedData(
          h.userDataDir,
          (db) =>
            (
              db.prepare("SELECT outcome FROM tasks WHERE title = ?").get(taskTitle) as
                | { outcome: string | null }
                | undefined
            )?.outcome,
        ),
      { timeout: 90_000 },
    )
    .toBe(words.report);
  expect(collector.asked.at(-1)).toMatchObject({ key: SECRET.value, status: 200 });
  h.leaksNothing([SECRET.value]);
  expect((app.mockProvider?.requestBodies() ?? []).join("\n")).not.toContain(SECRET.value);
  for (const { file, text } of savedText(dataDir)) expect(text, file).not.toContain(SECRET.value);
});

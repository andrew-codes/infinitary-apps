import { join } from "node:path";
import { mcpOwnAppReturn, NOTICE_ACCEPTED } from "@shared/integrations";
import { SECRET_GIVE_WORDS } from "@shared/secretGive";
import { expect, it, vi } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { freshDatabase } from "../../../tests/helpers/database";
import { serveDiscord } from "../../../tests/helpers/discordStandIn";
import { OWN_CLIENT_ID, startGoogleStandIn } from "../../../tests/helpers/googleStandIn";
import { keyedService } from "../../../tests/helpers/keyedServices";
import { serveSignInNotes } from "../../../tests/helpers/mcpSignInStandIn";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { liveVoiceKeys } from "../call/liveVoiceKeys";
import { decisionPlace } from "../decisions/decisionPlaceTestKit";
import { forgeSignInServers } from "../forge";
import { ForgeSignInStore, ForgeSignIns } from "../forge/signIns";
import { startHomeSignIns } from "../forge/signInValues";
import { hostEnv } from "../hostEnv";
import {
  googleIntegration,
  googleSetup,
  IntegrationSettingsStore,
  IntegrationsService,
  mcpIntegration,
} from "../integrations";
import type { IntegrationBinding } from "../integrations/binding";
import { discordIntegration } from "../integrations/providers/discord/discordIntegration";
import { searchKeys } from "../search/searchKeys";
import { SettingsStore } from "../storage/settingsStore";
import { USAGE_CONNECTION_FILE, usageConnection } from "../usageReport/usageConnection";
import type { GiveConnections, SecretGiveEnded, SecretGiveRequest } from "./give";
import { cardOfUse, fixture } from "./settingsTestKit";

/**
 * What the tests of the other places a key goes share (docs/secrets.md, "The
 * other places a key goes"): a home with real Secrets, and each place joined
 * to it through its service's own code. Custody and the person's confirmation
 * are stand-ins, and each service is a local server that takes one key.
 * Tests only; no app code imports it.
 */
export const SECRET = "service-key";
/** What `fixture`'s put keeps under that reference. */
export const VALUE = `invented-${SECRET}`;
/** A second kept secret, beside the first; its value is long enough to be a code host's key. */
export const OTHER = "another-service-key";
/** A replaced secret's value. */
const RENEWED = "a-newer-key-2";
export const TASK = "task-1";

const stops: (() => Promise<void> | void)[] = [];
/** Each test file runs this after every test: hooks set here would run for one file of a shared worker. */
export async function stopPlaces(): Promise<void> {
  while (stops.length) await stops.pop()?.();
}

export function home() {
  const heard: SecretGiveEnded[] = [];
  const failures: string[] = [];
  const f = fixture({
    joined: {
      connections: () =>
        ({ holding: () => [], restart: async () => {} }) as never as GiveConnections,
      gave: (_task, ended) => heard.push(ended),
      notGiven: (secret, connection, place) =>
        failures.push(`${secret} to ${connection} (${place})`),
    },
  });
  const db = freshDatabase();
  const settings = new SettingsStore(db);
  return {
    f,
    heard,
    failures,
    settings,
    root: scratchDir("give-places-"),
    /** Every byte of the home's database. */
    saved: () => db.serialize().toString("latin1"),
    give: (to: SecretGiveRequest["to"], id = "give", secret = SECRET) =>
      f.settings
        .commandFor({ task: TASK })
        // i18n-exempt: a test give's stand-in reason, never shown to a person
        .give?.({ id, reason: "The service needs its key", secret, to }),
    card: () => f.up().find((one) => one.id === cardOfUse(f)),
    ended: (count = 1) => vi.waitFor(() => expect(heard).toHaveLength(count), { timeout: 10_000 }),
    copies: async () => (await f.entries()).filter((entry) => !entry.discoverable),
  };
}
export type GiveHome = ReturnType<typeof home>;

/** What a place's own service and code add to a home: how to name it, and one ordinary use with its key. */
export type Joined = {
  to: SecretGiveRequest["to"];
  /** How to name it once it holds a key, where that differs. */
  saved?: SecretGiveRequest["to"];
  /** The names the card and the asker read. */
  shown: { name: string; field: string };
  /** One ordinary use of the key, through the service's own code; whether the service took it. */
  use: () => Promise<boolean>;
  /** The service takes this key alone from now on, starting with `VALUE`. */
  takes: (key: string) => void;
  /** Everything the service was asked. */
  asked: { length: number };
  /** The address the key is sent to. */
  url: string;
  /** Fills the field by typing `VALUE`, as its own form does. */
  typed?: () => Promise<unknown>;
};

async function keyed(kind: Parameters<typeof keyedService>[0]) {
  const stand = await keyedService(kind, VALUE);
  stops.push(stand.close);
  return {
    ...stand,
    /** Whether this use's own request arrived and was taken: the give's try is a request too. */
    took: async (use: () => Promise<unknown>) => {
      const before = stand.asked.length;
      await use();
      return stand.asked.length > before && stand.asked.at(-1)?.status === 200;
    },
  };
}

/** An integration's binding in a service of its own, its key field registered as the home registers it. */
function integrated(h: GiveHome, make: (changed: () => void) => IntegrationBinding) {
  let service: IntegrationsService | undefined;
  service = new IntegrationsService({
    bindings: [make(() => service?.changed())],
    store: new IntegrationSettingsStore(h.root),
  });
  const integrations = service;
  stops.push(() => integrations.dispose());
  for (const place of integrations.keyHandOver.places()) h.f.settings.registerPlace(place);
  return {
    integrations,
    healthy: () => integrations.view().integrations[0]?.health === "ok",
  };
}

export const PLACES: Record<string, (h: GiveHome) => Promise<Joined>> = {
  "web-search": async (h) => {
    const stand = await keyed("brave");
    const keys = searchKeys({
      keys: h.f.settings,
      settings: h.settings,
      urls: { brave: `${stand.url}/search`, "exa-key": "http://127.0.0.1:9/search" },
    });
    return {
      ...stand,
      to: { place: "web-search", name: "brave" },
      // i18n-exempt: the words the card must show, never shown from here
      shown: { name: "Brave Search", field: "API key" },
      use: () => stand.took(() => keys.search("brave", "otters")),
    };
  },
  "live-voice": async (h) => {
    const stand = await keyed("geminiLive");
    const keys = liveVoiceKeys({ secrets: h.f.settings, settings: h.settings, url: stand.url });
    return {
      ...stand,
      to: { place: "live-voice" },
      // i18n-exempt: the words the card must show, never shown from here
      shown: { name: "Live voice", field: "Gemini key for live voice" },
      use: () => stand.took(() => keys.token()),
    };
  },
  "decision-model": async (h) => {
    const stand = await keyed("jev");
    const { ask } = decisionPlace({
      secrets: h.f.settings,
      settings: h.settings,
      root: h.root,
      url: stand.url,
    });
    return {
      ...stand,
      to: { place: "decision-model", name: "jev" },
      // i18n-exempt: the words the card must show, never shown from here
      shown: { name: "Jev", field: "API key" },
      use: () => stand.took(ask),
    };
  },
  "usage-report": async (h) => {
    const stand = await keyed("collector");
    const connection = usageConnection({
      file: join(h.root, USAGE_CONNECTION_FILE),
      keys: h.f.settings,
    });
    stops.push(() => connection.stop());
    return {
      ...stand,
      to: { place: "usage-report", field: "x-api-key", with: { address: stand.url } },
      saved: { place: "usage-report", field: "x-api-key" },
      // i18n-exempt: the words the card must show, never shown from here
      shown: { name: "Usage reporting", field: "x-api-key" },
      use: () =>
        stand.took(async () => {
          // A post waits for the next ten-minute send, which the app's quit makes at once.
          await connection.destinations()[0]?.post?.("metrics", { resourceMetrics: [{}] });
          await connection.stop();
        }),
    };
  },
  discord: async (h) => {
    const discord = await serveDiscord({ token: VALUE });
    stops.push(() => discord.close());
    const { integrations, healthy } = integrated(h, (changed) =>
      discordIntegration({
        root: h.root,
        keys: h.f.settings,
        changed,
        version: "0.0.0-test",
        reach: discord.url,
        now: Date.now,
      }),
    );
    return {
      to: { place: "discord" },
      // i18n-exempt: a test connection's own name, never shown to a person
      saved: { place: "discord", name: "Discord" },
      // i18n-exempt: the words the card must show, never shown from here
      shown: { name: "Discord", field: "Bot token" },
      url: discord.url,
      asked: discord.requests,
      takes: discord.resetToken,
      use: async () => {
        const [bot] = integrations.view().integrations;
        if (bot) await integrations.check(bot.id);
        return healthy();
      },
    };
  },
  "google-client": async (h) => {
    const google = await startGoogleStandIn();
    stops.push(() => google.close());
    const takes = (secret: string) => void google.knobs.clients.set(OWN_CLIENT_ID, secret);
    takes(VALUE);
    const setup = googleSetup({
      packaged: false,
      env: { INFINITARY_GOOGLE_URL: google.base },
    });
    if (!setup) throw new Error("A run that names Google's address has a setup.");
    const { integrations, healthy } = integrated(h, (changed) =>
      googleIntegration({
        root: h.root,
        keys: h.f.settings,
        endpoints: setup.endpoints,
        open: async (url) => void (await fetch(url)),
        changed,
        now: Date.now,
      }),
    );
    return {
      to: { place: "google-client", with: { client: OWN_CLIENT_ID } },
      // i18n-exempt: a test connection's own name, never shown to a person
      saved: { place: "google-client", name: "Google", with: { client: OWN_CLIENT_ID } },
      // i18n-exempt: the words the card must show, never shown from here
      shown: { name: "Google", field: "Client Secret" },
      url: google.base,
      asked: google.tokens,
      takes,
      use: async () => {
        const [account] = integrations.view().integrations;
        await integrations.signIn(
          "google",
          NOTICE_ACCEPTED,
          account ? { connection: account.id } : undefined,
        );
        return healthy();
      },
    };
  },
  "mcp-app": async (h) => {
    const port = await claimedPort();
    const app = { id: "1234567890.0987654321", redirect: mcpOwnAppReturn(port), secret: VALUE };
    const notes = await serveSignInNotes("modern", {
      register: false,
      clientAuth: "client_secret_basic",
      ownApp: app,
    });
    stops.push(() => notes.close());
    const { integrations, healthy } = integrated(h, (changed) =>
      mcpIntegration({
        root: h.root,
        env: () => hostEnv(),
        belowUi: (file, args) => ({ file, args: [...args] }),
        cwd: () => h.root,
        version: "0.0.0-test",
        changed,
        keys: h.f.settings,
        open: async (page) => void notes.browse(page),
        ownAppPort: port,
      }),
    );
    return {
      to: { place: "mcp-app", with: { client: app.id, address: notes.url } },
      // i18n-exempt: a test connection's own name, never shown to a person
      saved: { place: "mcp-app", name: "Notes", with: { client: app.id } },
      // i18n-exempt: the words the card must show, never shown from here
      shown: { name: new URL(notes.url).host, field: "Client Secret" },
      url: notes.tokenAddress,
      asked: notes.tokenHosts,
      takes: (secret) => {
        const client = notes.clients.get(app.id);
        if (client) client.secret = secret;
      },
      typed: () =>
        integrations.add(
          "mcp",
          // i18n-exempt: a stand-in server's name, never shown to a person
          { name: "Notes", runs: notes.url },
          true,
          undefined,
          { clientId: app.id, clientSecret: VALUE },
        ),
      use: async () => {
        const [server] = integrations.view().integrations;
        // i18n-exempt: a stand-in server's name, never shown to a person
        if (!server) await integrations.add("mcp", { name: "Notes", runs: notes.url }, true);
        else {
          // Its next call renews the sign-in, which sends the app's secret.
          notes.expireAccess();
          await integrations.check(server.id);
        }
        return healthy();
      },
    };
  },
  "code-host": async (h) => {
    const stand = await keyed("gitlab");
    const host = "gitlab.example.com";
    const signIns = new ForgeSignIns({
      store: new ForgeSignInStore(join(h.root, "forges")),
      providers: [],
      servers: forgeSignInServers({
        packaged: false,
        env: { INFINITARY_GITLAB_API_URL: stand.url },
      }),
      projectsOn: () => 0,
      push: () => {},
    });
    startHomeSignIns(signIns, h.f.settings, undefined, false);
    return {
      ...stand,
      to: { place: "code-host", with: { address: host, kind: "gitlab" } },
      saved: { place: "code-host", name: "octo", with: { address: host, kind: "gitlab" } },
      // i18n-exempt: the words the card must show, never shown from here
      shown: { name: host, field: "Key" },
      use: async () => {
        await signIns.checkNow(host);
        return signIns.signInOn(host)?.state === "ok";
      },
    };
  },
};

/** Replace on a kept secret, as the Secrets page saves it. */
async function renews(h: GiveHome, ref: string): Promise<void> {
  const kept = (await h.f.entries()).find((entry) => entry.ref === ref);
  await h.f.settings.put({
    ref,
    label: ref,
    value: RENEWED,
    expectedVersion: kept?.version ?? 0,
    expectedRevision: kept?.revision ?? null,
    environment: "",
  });
}

/** What the captain asked of every place, INF-17634, run against one. */
export function placeCases(place: string, join: (h: GiveHome) => Promise<Joined>): void {
  it("tries it, keeps it with one Allow, and uses it with no further question", async () => {
    const h = home();
    await h.f.put(SECRET);
    const joined = await join(h);
    const before = joined.asked.length;
    expect(await h.give(joined.to)).toEqual({ give: "give", state: "waiting" });
    // The key waits for the press.
    expect(joined.asked.length).toBe(before);
    const card = h.card();
    expect(card?.title).toBe(SECRET_GIVE_WORDS.title(SECRET, joined.shown.name));
    for (const fact of [
      joined.shown.field,
      new URL(joined.url).origin,
      SECRET_GIVE_WORDS.placeUsedValue,
    ])
      expect(card?.body).toContain(fact);

    await h.f.click(SECRET_GIVE_WORDS.allow, card);
    await h.ended();
    expect(h.heard).toEqual([
      {
        give: "give",
        state: "given",
        secret: SECRET,
        place,
        connection: joined.shown.name,
        variable: joined.shown.field,
      },
    ]);
    expect(await h.copies()).toEqual([
      expect.objectContaining({ source: { ref: SECRET, version: 1 } }),
    ]);

    const cards = h.f.cards.length;
    expect(await joined.use()).toBe(true);
    expect(h.f.cards).toHaveLength(cards);
    expect(h.f.confirms()).toBe(1);
    const said = JSON.stringify([h.f.cards, h.heard, h.failures, await h.f.settings.view()]);
    expect(said + h.saved()).not.toContain(VALUE);
  });

  it("keeps nothing when the service refuses it, and says so by name", async () => {
    const h = home();
    await h.f.put(SECRET);
    const joined = await join(h);
    joined.takes("another-key");
    const before = h.saved();
    const asked = joined.asked.length;
    await h.give(joined.to);
    await h.f.click(SECRET_GIVE_WORDS.allow, h.card());
    await h.ended();
    expect(h.heard[0]?.state).toBe("failed");
    expect(joined.asked.length).toBeGreaterThan(asked);
    await vi.waitFor(() =>
      expect(h.failures).toEqual([`${SECRET} to ${joined.shown.name} (${place})`]),
    );
    expect(await h.copies()).toEqual([]);
    expect(h.saved()).toBe(before);
  });

  it("takes another kept secret in place of the one it has, and lets the first go", async () => {
    const h = home();
    await h.f.put(SECRET);
    await h.f.put(OTHER);
    const joined = await join(h);
    await h.give(joined.to);
    await h.f.click(SECRET_GIVE_WORDS.allow, h.card());
    await h.ended();
    expect(await joined.use()).toBe(true);

    joined.takes(`invented-${OTHER}`);
    await h.give(joined.saved ?? joined.to, "another", OTHER);
    const card = h.card();
    expect(card?.body).toContain(SECRET_GIVE_WORDS.placeReplacesValue(joined.shown.field));
    await h.f.click(SECRET_GIVE_WORDS.allow, card);
    await h.ended(2);
    expect(h.heard[1]).toMatchObject({ give: "another", state: "given", secret: OTHER });
    const from = (await h.copies()).flatMap((copy) => (copy.source ? [copy.source.ref] : []));
    expect(from).toEqual([OTHER]);
    expect(await joined.use()).toBe(true);

    joined.takes(RENEWED);
    await renews(h, OTHER);
    expect(await joined.use()).toBe(true);
  });

  it("uses the replaced value once the kept secret is replaced", async () => {
    const h = home();
    await h.f.put(SECRET);
    const joined = await join(h);
    await h.give(joined.to);
    await h.f.click(SECRET_GIVE_WORDS.allow, h.card());
    await h.ended();
    expect(h.heard[0]?.state).toBe("given");
    joined.takes(RENEWED);
    await renews(h, SECRET);
    expect(await joined.use()).toBe(true);
  });
}

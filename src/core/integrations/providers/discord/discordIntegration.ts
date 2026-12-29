import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DISCORD_API,
  DISCORD_CDN,
  DISCORD_DATA_FENCE,
  DISCORD_ID,
  DISCORD_NAME,
  messageContentOn,
} from "@shared/discord";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { IntegrationDiscordView } from "@shared/integrations";
import { z } from "zod";
import type { CustomNetworkMode } from "../../../pi/customApiPolicy";
import { httpSecretBroker } from "../../../secrets/httpBroker";
import type { IntegrationBinding, IntegrationConnection, IntegrationKeyField } from "../../binding";
import type { IntegrationKeys } from "../../secrets";
import { heldApiFetch } from "../mcp/guardedFetch";
import {
  ATTACHMENT_MAX,
  DISCORD_ABOUT,
  DISCORD_ACTIONS,
  type DiscordActionContext,
  sendScopeWords,
} from "./discordActions";
import { DISCORD_EVENTS, discordEventLooks } from "./discordEvents";
import {
  type DiscordCall,
  DiscordHolds,
  DiscordNotSent,
  type DiscordReach,
  type DiscordSend,
  discordRequest,
} from "./discordRest";

/**
 * Discord through a bot of the person's own (docs/integrations.md,
 * "Discord"): one row per bot, covering every server it is in. The bot's
 * token is kept in Secrets and spent only through the `discord-bot` broker,
 * which adds it to one checked request to Discord's API at a time; the
 * binding never reads it back. `integrations/discord.json` keeps each bot's
 * facts and its token's reference, never the token.
 */

/** The broker every request with a bot's token goes through (docs/secrets.md, "App sign-ins"). */
export const DISCORD_BROKER = "discord-bot";

const DISCORD_FILE = "discord.json";

const named = z.strictObject({ id: z.string().regex(DISCORD_ID), name: z.string().max(100) });
const botSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),
  application: z.string().regex(DISCORD_ID),
  bot: named,
  /** The token's hidden entry in Secrets. */
  token: z.string().min(1).max(256),
  /** The application's owner, when a person owns it, who is the person in Discord. */
  owner: named.optional(),
  /** The Discord team that owns it, its members, and which member the person said is them. */
  team: z
    .strictObject({
      members: z.array(named).max(100),
      you: z.string().regex(DISCORD_ID).optional(),
    })
    .optional(),
  messageContent: z.boolean(),
  servers: z.array(named).max(200),
  /** Discord refused the token: nothing is sent with it until a new one is pasted. */
  signedOut: z.literal(true).optional(),
});
type SavedBot = z.infer<typeof botSchema>;
const fileSchema = z.strictObject({ bots: z.array(botSchema) });

export type DiscordIntegrationOptions = {
  root: string;
  keys: IntegrationKeys;
  now: () => number;
  changed: () => void;
  version: string;
  /** A development run's stand-in Discord, reached in Discord's place (`INFINITARY_DISCORD_URL`). */
  reach?: string;
  /** The network a stand-in is on; Discord's own address is on the public internet. */
  network?: CustomNetworkMode;
};

export type DiscordBinding = IntegrationBinding & {
  /** Check a pasted token with Discord and keep its bot's row; a Discord row is only ever added this way. */
  add: NonNullable<IntegrationBinding["add"]>;
  /** Keep a new token for a row whose token Discord refused; it must be the same bot's. */
  replaceToken: (id: string, token: string) => Promise<void>;
  /** Which member of the Discord team that owns the bot is the person. */
  chooseYou: (id: string, member: string) => Promise<void>;
};

export function discordIntegration(options: DiscordIntegrationOptions): DiscordBinding {
  const api = options.reach ? `${options.reach.replace(/\/+$/, "")}/api/v10/` : DISCORD_API;
  const cdn = options.reach ? `${options.reach.replace(/\/+$/, "")}/attachments/` : DISCORD_CDN;
  const network = options.reach ? (options.network ?? "local") : "public";
  const apiFetch = heldApiFetch(api, network, DISCORD_NAME);
  const cdnFetch = heldApiFetch(cdn, network, DISCORD_NAME);
  const file = join(options.root, DISCORD_FILE);
  // i18n-exempt: Discord's form for a bot's User-Agent, which it asks every bot to send
  const userAgent = `DiscordBot (https://getinfinitary.com, ${options.version})`;
  /** Rows Discord could not be reached for at their last check, in memory. */
  const unreachable = new Set<string>();
  const holds = new DiscordHolds(options.now);
  const looks = discordEventLooks(options.now);
  /** The server each channel a row reached is in, @me for a direct message; a channel never moves. */
  const serverOfChannel = new Map<string, string>();

  /**
   * The bots file as this binding last read or wrote it. The binding is the
   * file's only writer, so memory follows the file after the first read.
   * `whole` is false when the file is there but cannot be read whole -
   * damaged, or written by a build that saves what this one does not know -
   * so it is never written over and no other bot's row or token is lost
   * (docs/saved-data-compatibility.md, "Discord bots").
   */
  let kept: { bots: SavedBot[]; whole: boolean; present: boolean } = {
    bots: [],
    whole: true,
    present: false,
  };
  const loaded = (async () => {
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        kept = { bots: [], whole: false, present: true };
      return;
    }
    try {
      kept = { bots: fileSchema.parse(JSON.parse(raw)).bots, whole: true, present: true };
    } catch {
      console.warn("[integrations] the Discord bots file could not be read; showing none");
      kept = { bots: [], whole: false, present: true };
    }
  })();
  // Apart from the first read, so a view push that throws leaves every later call able to run.
  loaded
    .then(() => {
      if (kept.whole && kept.present) options.changed();
    })
    .catch((error: unknown) =>
      console.warn("[integrations] could not show the saved Discord bots", error),
    );
  /** Writes in the order they were made, so a later one never lands under an earlier one. */
  let saving: Promise<void> = Promise.resolve();
  const read = (): SavedBot[] => kept.bots;
  /**
   * Change the bots as they stand when the write's turn comes. Memory moves
   * only once the file is written, so a failed write leaves both as they were.
   */
  const write = (change: (bots: SavedBot[]) => SavedBot[]): Promise<void> => {
    const written = saving.then(async () => {
      if (!kept.whole) throw new Error(m.integrationsDiscordFileUnreadable());
      const bots = change(kept.bots);
      await mkdir(options.root, { recursive: true, mode: 0o700 });
      if (bots.length === 0) await rm(file, { force: true });
      else {
        const temp = `${file}.${process.pid}.tmp`;
        await writeFile(temp, `${JSON.stringify({ bots })}\n`, { mode: 0o600 });
        await rename(temp, file);
      }
      kept = { bots, whole: true, present: bots.length > 0 };
    });
    // The caller's promise carries a failed write; the queue only keeps the order.
    saving = written.catch(() => undefined);
    return written;
  };
  const changeOne = (id: string, change: (bot: SavedBot) => SavedBot) => (bots: SavedBot[]) =>
    bots.map((bot) => (bot.id === id ? change(bot) : bot));
  const update = async (id: string, change: (bot: SavedBot) => SavedBot): Promise<void> => {
    await write(changeOne(id, change));
    options.changed();
  };
  const byId = (id: string): SavedBot => {
    const bot = read().find((each) => each.id === id);
    // i18n-exempt: never reaches a person; the service names an unknown row first
    if (!bot) throw new Error(`No Discord bot ${id}.`);
    return bot;
  };

  /** The request a use names, bound to the row's own token and Discord's address alone. */
  const resolve = (input: unknown) => {
    const given = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
    const bot =
      typeof given.connection === "string"
        ? read().find((each) => each.id === given.connection)
        : undefined;
    if (!bot || bot.signedOut) return undefined;
    const method = given.method;
    const path = given.path;
    if (typeof method !== "string" || !["GET", "POST", "PATCH", "PUT", "DELETE"].includes(method))
      return undefined;
    if (typeof path !== "string" || !safePath(path)) return undefined;
    const url = new URL(path, api);
    const query = given.query && typeof given.query === "object" ? given.query : {};
    for (const [key, value] of Object.entries(query as Record<string, unknown>))
      if (typeof value === "string") url.searchParams.set(key, value);
      else if (Array.isArray(value))
        for (const one of value) if (typeof one === "string") url.searchParams.append(key, one);
    if (!url.href.startsWith(api)) return undefined;
    const body = typeof given.body === "string" ? given.body : undefined;
    return {
      url: url.href,
      method,
      headers: {
        accept: "application/json",
        "user-agent": userAgent,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body } : {}),
      credentials: {
        token: {
          ref: bot.token,
          // i18n-exempt: the HTTP authorization scheme Discord names for a bot
          delivery: { kind: "header" as const, name: "authorization", prefix: "Bot " },
        },
      },
      operation: m.integrationsDiscordUseOperation({ name: bot.bot.name }),
      read: method === "GET",
      result: m.integrationsDiscordUseResult(),
    };
  };
  options.keys.registerBroker(
    httpSecretBroker({
      id: DISCORD_BROKER,
      label: m.integrationsDiscordUseLabel(),
      signIn: true,
      resolve,
      send: (url, init) => apiFetch(url, { ...init, signal: AbortSignal.timeout(30_000) }),
    }),
  );

  const send: DiscordSend = async (connection, call) => {
    const bot = byId(connection);
    const used = await options.keys.use({
      id: crypto.randomUUID(),
      reason: m.integrationsDiscordUseReason({ name: bot.bot.name }),
      broker: DISCORD_BROKER,
      input: {
        connection,
        method: call.method,
        path: call.path,
        query: Object.fromEntries(
          Object.entries(call.query ?? {}).flatMap(([key, value]) =>
            value === undefined ? [] : [[key, typeof value === "string" ? value : [...value]]],
          ),
        ),
        ...(call.body !== undefined ? { body: JSON.stringify(call.body) } : {}),
      },
    });
    const response = used.state === "completed" ? used.result : undefined;
    // i18n-exempt: words served to the crew, which stay English
    // A use that ran and failed may have reached Discord; any other did not start.
    if (used.state === "unknown") throw new Error("the request to Discord failed on its way");
    if (!(response instanceof Response))
      // i18n-exempt: words served to the crew, which stay English
      throw new DiscordNotSent("Secrets could not lend the bot's token, so nothing was sent");
    return response;
  };
  const reach: DiscordReach = {
    send,
    holds,
    signedOut: (connection) => read().find((bot) => bot.id === connection)?.signedOut === true,
    refused: (connection) => {
      holds.forget(connection);
      // Marked in memory at once, so nothing more is sent with the token even if the file write fails.
      const signOut = changeOne(connection, (bot) => ({ ...bot, signedOut: true }));
      kept = { ...kept, bots: signOut(kept.bots) };
      options.changed();
      write(signOut).catch((error: unknown) =>
        console.warn("[integrations] could not save a Discord bot's refused token", error),
      );
    },
  };

  /** Ask Discord with a token the person just pasted, before it is kept. */
  const askWith = async (token: string, path: string): Promise<unknown> => {
    let response: Response;
    try {
      response = await apiFetch(new URL(path, api).href, {
        headers: {
          // i18n-exempt: the HTTP authorization scheme Discord names for a bot
          authorization: `Bot ${token}`,
          accept: "application/json",
          "user-agent": userAgent,
        },
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new Error(m.integrationsDiscordUnreachable());
    }
    if (response.status === 401) throw new Error(m.integrationsDiscordTokenRefused());
    if (!response.ok)
      throw new Error(
        m.integrationsDiscordAnswered({
          status: formatNumber(response.status, { useGrouping: false }),
        }),
      );
    return response.json();
  };

  /** What Discord says of a bot: who it is, its application, its owner and its servers. */
  const facts = async (
    get: (path: string) => Promise<unknown>,
  ): Promise<Omit<SavedBot, "id" | "token">> => {
    const me = record(await get("users/@me"));
    const app = record(await get("applications/@me"));
    const servers = await get("users/@me/guilds");
    const owner = record(app.owner);
    const team = app.team ? record(app.team) : undefined;
    return {
      application: String(app.id ?? ""),
      bot: { id: String(me.id ?? ""), name: String(me.username ?? "").slice(0, 100) },
      ...(team
        ? {
            team: {
              members: (Array.isArray(team.members) ? team.members : [])
                .map((member) => record(record(member).user))
                .filter((user) => typeof user.id === "string")
                .slice(0, 100)
                .map((user) => ({ id: String(user.id), name: userName(user) })),
            },
          }
        : typeof owner.id === "string"
          ? { owner: { id: owner.id, name: userName(owner) } }
          : {}),
      messageContent: messageContentOn(Number(app.flags ?? 0)),
      servers: (Array.isArray(servers) ? servers : [])
        .map(record)
        .filter((server) => typeof server.id === "string")
        .slice(0, 200)
        .map((server) => ({
          id: String(server.id),
          name: String(server.name ?? "").slice(0, 100),
        })),
    };
  };

  const connectionOf = (bot: SavedBot): IntegrationConnection => {
    const discord: IntegrationDiscordView = {
      application: bot.application,
      messageContent: bot.messageContent,
      servers: bot.servers,
      ...(bot.team ? { team: bot.team } : {}),
    };
    return {
      id: bot.id,
      account: bot.bot.name,
      health: bot.signedOut ? "needs_reauth" : unreachable.has(bot.id) ? "unavailable" : "ok",
      actions: DISCORD_ACTIONS.map(({ run: _run, ...spec }) => spec),
      events: DISCORD_EVENTS,
      about: DISCORD_ABOUT,
      discord,
    };
  };

  const context = (bot: SavedBot): DiscordActionContext => ({
    bot: bot.bot.id,
    you: bot.team ? bot.team.you : bot.owner?.id,
    request: (call: DiscordCall, needs) => discordRequest(reach, bot.id, call, needs),
    serverOf: async (channel) => {
      const key = JSON.stringify([bot.id, channel]);
      const known = serverOfChannel.get(key);
      if (known) return known;
      // The lookup runs after a send or an edit already went, so any failure here
      // answers no link: throwing would report a posted message as not sent.
      const found = await discordRequest(reach, bot.id, {
        method: "GET",
        path: `channels/${channel}`,
      }).catch(() => undefined);
      if (!found?.ok) return undefined;
      const raw = (found.data && typeof found.data === "object" ? found.data : {}) as {
        guild_id?: unknown;
        type?: unknown;
      };
      const server =
        typeof raw.guild_id === "string"
          ? raw.guild_id
          : raw.type === 1 || raw.type === 3
            ? "@me"
            : undefined;
      if (server) serverOfChannel.set(key, server);
      return server;
    },
    attachment: async (url) => {
      // i18n-exempt: words served to the crew, which stay English
      if (!url.startsWith(cdn)) throw new Error(`Infinitary saves attachments only from ${cdn}.`);
      const response = await cdnFetch(url, {
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
      });
      // i18n-exempt: words served to the crew, which stay English
      if (!response.ok)
        throw new Error(`Discord's attachment address answered ${response.status}.`);
      const bytes = Buffer.from(await response.arrayBuffer());
      // A size the message did not give is checked here, once the file is read.
      // i18n-exempt: words served to the crew, which stay English
      if (bytes.length > ATTACHMENT_MAX) throw new Error("That attachment is over 50 MB.");
      const type = response.headers.get("content-type") ?? undefined;
      return { bytes, ...(type ? { type } : {}) };
    },
  });

  /** Keep a token under a fresh reference; throws words when Secrets cannot. */
  type KeepToken = (label: string, token: string) => Promise<string>;
  const keepTyped: KeepToken = async (label, token) => {
    const ref = await options.keys.keepHidden({ label, value: Buffer.from(token, "utf8") });
    if (!ref) throw new Error(m.integrationsDiscordNoSecrets());
    return ref;
  };

  const addBot = async (
    token: string,
    keep: KeepToken,
    claim?: (candidate: string) => boolean,
  ): Promise<string> => {
    if (!token) throw new Error(m.integrationsDiscordTokenRefused());
    if (!options.keys.shown()) throw new Error(m.integrationsDiscordNoSecrets());
    await loaded;
    if (!kept.whole) throw new Error(m.integrationsDiscordFileUnreadable());
    const found = await facts((path) => askWith(token, path));
    const same = read().find((bot) => bot.application === found.application);
    if (same) throw new Error(m.integrationsDiscordAlreadyConnected({ name: same.bot.name }));
    let id: string | undefined;
    for (let n = 1; n < 100 && id === undefined; n++) {
      const candidate = n === 1 ? "discord" : `discord-${n}`;
      if (!read().some((bot) => bot.id === candidate) && (claim?.(candidate) ?? true))
        id = candidate;
    }
    // i18n-exempt: never reached with fewer than 99 bots
    if (id === undefined) throw new Error("Too many Discord bots.");
    const ref = await keep(tokenLabel(found.bot.name), token);
    try {
      await write((bots) => [...bots, { id, token: ref, ...found }]);
    } catch (error) {
      // A forget refused now leaves the entry for Forget on the Secrets page.
      await options.keys.forgetHidden(ref).catch(() => false);
      throw error;
    }
    options.changed();
    return id;
  };

  const putToken = async (id: string, value: string, keep: KeepToken): Promise<void> => {
    await loaded;
    const bot = byId(id);
    const found = await facts((path) => askWith(value, path));
    if (found.application !== bot.application)
      throw new Error(m.integrationsDiscordOtherBot({ name: bot.bot.name }));
    const ref = await keep(tokenLabel(found.bot.name), value);
    holds.forget(id);
    unreachable.delete(id);
    await update(id, (saved) => {
      const { signedOut: _out, ...rest } = saved;
      return {
        ...rest,
        ...found,
        token: ref,
        ...(found.team && saved.team?.you ? { team: { ...found.team, you: saved.team.you } } : {}),
      };
    });
    await options.keys.forgetHidden(bot.token).catch(() => false);
  };

  const check = async (id: string): Promise<void> => {
    await loaded;
    const bot = byId(id);
    if (bot.signedOut) return;
    const get = async (path: string) => {
      const result = await discordRequest(reach, id, { method: "GET", path });
      if (!result.ok) throw new Error(result.answer.text);
      return result.data;
    };
    try {
      const found = await facts(get);
      unreachable.delete(id);
      await update(id, (saved) => ({
        ...saved,
        ...found,
        // The person's pick of a team member stays while that member does.
        ...(found.team &&
        saved.team?.you &&
        found.team.members.some((each) => each.id === saved.team?.you)
          ? { team: { ...found.team, you: saved.team.you } }
          : {}),
      }));
    } catch {
      if (!byId(id).signedOut) unreachable.add(id);
      options.changed();
    }
  };

  /** The bot's token as a place a kept secret can go (docs/secrets.md, "The other places a key goes"). */
  const keyField: IntegrationKeyField = {
    id: "discord",
    // i18n-exempt: served to the asking agent, which reads English
    takes:
      "a bot's token; name: a saved Discord connection to change its token, or none to add a bot",
    target: async (id) => {
      await loaded;
      // i18n-exempt: served to the asking agent, which reads English
      if (!kept.whole) return { refused: "the saved Discord bots cannot be read" };
      return {
        name: DISCORD_NAME,
        field: m.integrationsDiscordTokenField(),
        sentTo: [new URL(api).origin],
        adds: id === undefined,
        replaces: id !== undefined,
        at: () => ({
          application: read().find((bot) => bot.id === id)?.application ?? null,
          token: read().find((bot) => bot.id === id)?.token ?? null,
        }),
        give: async (key, claim) => {
          const token = key.value.toString("utf8");
          const keep: KeepToken = (label) => key.keep(label);
          if (id === undefined) await addBot(token, keep, claim);
          else await putToken(id, token, keep);
        },
      };
    },
    holding: (refs) =>
      read()
        .filter((bot) => refs.includes(bot.token))
        .map(({ id }) => id),
    replaced: (refs) => {
      for (const { id, token } of read()) {
        if (!refs.includes(token)) continue;
        holds.forget(id);
        update(id, ({ signedOut: _out, ...bot }) => bot)
          .then(() => check(id))
          .catch((error: unknown) =>
            console.warn("[integrations] could not check a Discord bot's replaced token", error),
          );
      }
    },
  };

  return {
    kind: "discord",
    fence: DISCORD_DATA_FENCE,
    keyField,
    connections: () => read().map(connectionOf),
    saved: () => kept.present,
    add: (input, claim) =>
      addBot(String((input as { token?: unknown }).token ?? "").trim(), keepTyped, claim),
    check,
    remove: async (id) => {
      await loaded;
      const bot = read().find((each) => each.id === id);
      if (!bot) return;
      await write((bots) => bots.filter((each) => each.id !== id));
      holds.forget(id);
      unreachable.delete(id);
      // A forget refused now leaves the entry for Forget on the Secrets page.
      await options.keys.forgetHidden(bot.token).catch(() => false);
      options.changed();
    },
    call: async (id, action, input) => {
      await loaded;
      const bot = byId(id);
      const spec = DISCORD_ACTIONS.find((each) => each.name === action);
      // i18n-exempt: words served to the crew, which stay English
      if (!spec) return { text: `Discord has no action ${action}.`, refused: "invalid" };
      return spec.run(context(bot), input as never);
    },
    scopeWords: async (id, action, input) => {
      if (action !== "send_message") return undefined;
      await loaded;
      return sendScopeWords(context(byId(id)), input);
    },
    look: async (id, event, cursor, filter) => {
      await loaded;
      return looks(id, context(byId(id)), event, cursor, filter);
    },
    replaceToken: (id, token) => putToken(id, token.trim(), keepTyped),
    chooseYou: async (id, member) => {
      await loaded;
      const bot = byId(id);
      if (!bot.team?.members.some((each) => each.id === member))
        throw new Error(m.integrationsDiscordNoSuchMember());
      await update(id, (saved) =>
        saved.team ? { ...saved, team: { ...saved.team, you: member } } : saved,
      );
    },
  };
}

/** A path under the API with no step that could leave it. */
function safePath(path: string): boolean {
  return (
    /^[A-Za-z0-9@%_.\-/]+$/.test(path) &&
    !path.startsWith("/") &&
    path
      .split("/")
      .every((part) => part !== "" && part !== "." && part !== ".." && !/%2e|%2f|%5c/i.test(part))
  );
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function userName(user: Record<string, unknown>): string {
  const name = user.global_name ?? user.username;
  return (typeof name === "string" ? name : "").slice(0, 100);
}

/**
 * The token's name in Secrets. Many bots' names already end in "bot"
 * ("Release Bot"), which the label's own word for it would repeat.
 */
function tokenLabel(name: string): string {
  return m.integrationsDiscordTokenLabel({ name: name.replace(/\s+bot$/i, "") || name });
}

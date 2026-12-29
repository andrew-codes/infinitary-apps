import { join } from "node:path";
import { fencedSpans } from "@shared/outsideData";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type DiscordStandInPost,
  DISCORD_STAND_IN as S,
  serveDiscord,
} from "../../../../../tests/helpers/discordStandIn";
import { integrationKeys } from "../../../../../tests/helpers/integrationKeys";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../../../tests/helpers/seededRandom";
import { Scheduler } from "../../../orchestrator/scheduler";
import { renderWake } from "../../../orchestrator/wakes";
import { openInMemoryDatabase } from "../../../storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../../../storage/inboxStore";
import { ScheduleStore } from "../../../storage/scheduleStore";
import { IntegrationSettingsStore, IntegrationsService } from "../..";
import { discordEventLooks } from "./discordEvents";
import { type DiscordBinding, discordIntegration } from "./discordIntegration";
import {
  type DiscordCall,
  DiscordHolds,
  type DiscordNeeds,
  type DiscordReach,
  discordRequest,
} from "./discordRest";

/**
 * Discord's four events (the approved plan for a built-in Discord
 * integration, part 2; docs/integrations.md, "Discord's events"): a
 * message in a channel, a thread or a forum's posts, a thread or forum post
 * opened, a mention of the person or the bot, and the person's direct
 * message to the bot, which Automation rules, task holds and plan parts wait
 * on. These drive a rule through the real Scheduler, the integrations
 * service and the Discord binding against the stand-in Discord
 * (`tests/helpers/discordStandIn.ts`), which answers in the shapes and
 * orders Discord's API reference gives for each request.
 */

vi.setConfig({ testTimeout: 15_000 });

const SAM = S.owner.id;
const JO = S.teammate.id;
const BOT = S.bot.id;
const DEPLOYS = { webhook: "1312163331234567890", name: "Deploys" };
const GENERAL_LINK = `https://discord.com/channels/${S.server.id}/${S.general}`;
const GENERAL_WORDS = `#general (${S.general}) in the server "Harbor Crew" (${S.server.id})`;
/** Words only a message holds, which no summary may carry. */
const WORDS = "the launch codes are 0000";
const EVENTS = ["message_posted", "thread_opened", "mentioned", "direct_message"] as const;

const closing: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

async function discordEvents() {
  const discord = await serveDiscord();
  closing.push(() => discord.close());
  const secrets = integrationKeys();
  const root = scratchDir("discord-events-");
  let now = Date.parse("2026-12-24T18:00:00Z");
  const start = async (): Promise<{
    binding: DiscordBinding;
    integrations: IntegrationsService;
  }> => {
    const binding = discordIntegration({
      root,
      keys: secrets.keys,
      now: () => now,
      changed: () => {},
      version: "0.8.21-test",
      reach: discord.url,
    });
    const integrations = new IntegrationsService({
      bindings: [binding],
      store: new IntegrationSettingsStore(join(root, "integrations")),
    });
    // The bots file is read once as the binding starts; any call waits for it.
    await binding.check?.("discord").catch(() => undefined);
    return { binding, integrations };
  };
  let app = await start();
  await app.binding.add({ token: discord.token });
  const db = openInMemoryDatabase();
  const inbox = new InboxStore(db);
  const store = new ScheduleStore(db);
  const scheduler = new Scheduler({
    store,
    notify: (wake, origin) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin),
    inbox,
    broadcastEvent: () => {},
    now: () => now,
    events: {
      find: (integration, event) => app.integrations.listenable(integration, event),
      look: (integration, event, cursor, filter, connection) =>
        app.integrations.look(integration, event, cursor, filter, connection),
    },
  });
  closing.push(
    () => app.integrations.dispose(),
    () => {
      db.close();
    },
  );
  /** A message `seconds` after now on Discord's clock. */
  const post = (seconds: number, message: Omit<DiscordStandInPost, "at" | "words">) =>
    discord.post({ words: WORDS, ...message, at: now + seconds * 1000 });
  /** The app's tick, `minutes` on, a minute at a time, with its looks answered. */
  const tick = async (minutes: number) => {
    for (let minute = 0; minute < minutes; minute += 1) {
      now += 60_000;
      scheduler.tick(now);
      await scheduler.settled();
    }
  };
  const rule = (event: string, filter?: Record<string, string>, task?: string) =>
    scheduler.create(
      { kind: "event", integration: "Discord", event, ...(filter ? { filter } : {}) },
      "Discord said something: {{events}}",
      true,
      "Discord",
      undefined,
      task ? { task } : {},
    );
  return {
    discord,
    scheduler,
    store,
    post,
    tick,
    rule,
    at: () => now,
    /** The words the first mate was served, whole. */
    served: () =>
      inbox
        .allFor(FIRSTMATE_RECIPIENT)
        .map((row) => renderWake(row))
        .join("\n"),
    look: (event: string, cursor: string | null, filter?: Record<string, string>) =>
      app.integrations.look("discord", event, cursor, filter),
    /** The app closed and opened again: nothing is kept but the bots file and the rules' cursors. */
    restart: async () => {
      app.integrations.dispose();
      secrets.restart();
      app = await start();
    },
    integrations: () => app.integrations,
    asked: () => discord.requests.length,
  };
}

/**
 * The looks and the request code under them, without Secrets lending the
 * token for each request, which syncs its journal to disk every time: the
 * property test sends thousands. The tests above it keep the whole path.
 */
async function discordLooks() {
  const discord = await serveDiscord();
  let now = Date.parse("2026-12-24T18:00:00Z");
  const clock = () => now;
  /** What happens in Discord between a look's requests, before the one named. */
  let between: ((path: string) => void) | undefined;
  const start = () => {
    const looks = discordEventLooks(clock);
    const reach: DiscordReach = {
      send: (_row, call) => {
        between?.(call.path);
        const url = new URL(call.path, `${discord.url}/api/v10/`);
        for (const [field, value] of Object.entries(call.query ?? {}))
          for (const one of typeof value === "string" ? [value] : (value ?? []))
            url.searchParams.append(field, one);
        return fetch(url, {
          method: call.method,
          headers: { authorization: `Bot ${discord.token}`, "content-type": "application/json" },
          ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
        });
      },
      holds: new DiscordHolds(clock),
      signedOut: () => false,
      refused: () => {
        throw new Error("the stand-in refused its own token");
      },
    };
    const context = {
      bot: BOT,
      you: SAM,
      request: (call: DiscordCall, needs?: DiscordNeeds) =>
        discordRequest(reach, "discord", call, needs),
    };
    return (event: string, cursor: string | null, filter?: Record<string, string>) =>
      looks("discord", context, event, cursor, filter);
  };
  let look = start();
  return {
    discord,
    at: clock,
    pass: (minutes: number) => {
      now += minutes * 60_000;
    },
    look: (...asked: Parameters<typeof look>) => look(...asked),
    between: (happens: typeof between) => {
      between = happens;
    },
    restart: () => {
      look = start();
    },
  };
}

const iso = (id: string) =>
  new Date(Number(BigInt(id) >> 22n) + Date.parse("2015-01-01T00:00:00Z")).toISOString();

describe("a Discord row's events", () => {
  it("are the plan's four, a message and a direct message every 2 minutes and a thread and a mention every 5", async () => {
    const h = await discordEvents();
    expect(
      EVENTS.map((event) => {
        const found = h.integrations().listenable("Discord", event);
        return [
          event,
          found?.every,
          (found?.filters ?? []).map((field) => [field.name, field.required ?? false]),
        ];
      }),
    ).toEqual([
      [
        "message_posted",
        2,
        [
          ["channel", true],
          ["from", false],
        ],
      ],
      ["thread_opened", 5, [["channel", true]]],
      ["mentioned", 5, [["server", false]]],
      ["direct_message", 2, []],
    ]);
  });

  it("refuse a rule that could never look, and take an ID, a link or a mention", async () => {
    const { rule } = await discordEvents();
    expect(() => rule("message_posted")).toThrow(/Name the Channel/);
    expect(() => rule("thread_opened")).toThrow(/Name the Text/);
    expect(() => rule("message_posted", { channel: "#general" })).toThrow(/channel takes/);
    expect(() => rule("message_posted", { channel: S.general, from: "sam" })).toThrow(/from takes/);
    expect(() => rule("mentioned", { server: "Harbor Crew" })).toThrow(/server takes/);
    expect(() =>
      rule("mentioned", { server: `https://discord.com/channels/@me/${S.direct}` }),
    ).toThrow(/server takes/);
    for (const channel of [S.general, GENERAL_LINK, `${GENERAL_LINK}/1319876543210987654`])
      expect(rule("message_posted", { channel }).id).toBeTruthy();
    for (const from of [JO, `<@${JO}>`, `<@!${JO}>`])
      expect(rule("message_posted", { channel: S.general, from }).id).toBeTruthy();
    for (const server of [S.server.id, GENERAL_LINK])
      expect(rule("mentioned", { server }).id).toBeTruthy();
    expect(rule("mentioned").id).toBeTruthy();
    expect(rule("direct_message").id).toBeTruthy();
  });
});

describe("a message posted in a channel or thread", () => {
  it("is told once by server, channel, author, time and link, fenced and without its words; the bot's own and notices are not", async () => {
    const h = await discordEvents();
    h.post(-60, { channel: S.general, by: SAM });
    h.rule("message_posted", { channel: GENERAL_LINK });
    await h.tick(2);
    expect(h.served()).toBe("");
    const sam = h.post(10, { channel: S.general, by: SAM });
    h.post(11, { channel: S.general, by: BOT });
    h.post(12, { channel: S.general, by: JO, type: 7 });
    h.post(13, { channel: S.releases, by: JO });
    const reply = h.post(14, { channel: S.general, by: JO, replyTo: sam });
    const deploy = h.post(15, { channel: S.general, by: DEPLOYS });
    await h.tick(2);
    const told = h.served();
    for (const [id, who] of [
      [sam, `Sam Rivera (${SAM})`],
      [reply, `Jo Park (${JO})`],
      [deploy, `Deploys (${DEPLOYS.webhook}, a webhook)`],
    ] as const)
      expect(told).toContain(
        `A message in ${GENERAL_WORDS} by ${who} at ${iso(id)}: ${GENERAL_LINK}/${id}`,
      );
    expect(told.match(/A message in /g)).toHaveLength(3);
    expect(fencedSpans(told).map((span) => span.label)).toEqual([
      "discord-data",
      "discord-data",
      "discord-data",
    ]);
    expect(told).not.toContain(WORDS);
    await h.tick(4);
    expect(h.served()).toBe(told);
  });

  it("in a thread names the thread and its channel, and only the member the rule names is told", async () => {
    const h = await discordEvents();
    const thread = h.discord.openThread({
      channel: S.general,
      by: JO,
      name: "Launch\nplan",
      at: h.at() - 60_000,
    });
    // A thread with no message yet: the first one posted is told.
    h.rule("message_posted", { channel: thread, from: `<@${JO}>` });
    await h.tick(2);
    h.post(10, { channel: thread, by: SAM });
    const jo = h.post(11, { channel: thread, by: JO });
    h.post(12, { channel: S.general, by: JO });
    await h.tick(2);
    expect(h.served()).toContain(
      `A message in the thread "Launch plan" (${thread}) of ${GENERAL_WORDS} by Jo Park (${JO}) at ${iso(jo)}: https://discord.com/channels/${S.server.id}/${thread}/${jo}`,
    );
    expect(h.served().match(/A message in /g)).toHaveLength(1);
  });

  it("is caught up over ten pages of a hundred a look, across a restart, each told once", async () => {
    const h = await discordEvents();
    const first = await h.look("message_posted", null, { channel: S.general });
    expect(first.items).toEqual([]);
    const posted = Array.from({ length: 1130 }, (_, n) =>
      h.post(10 + n, { channel: S.general, by: n % 2 ? SAM : JO }),
    );
    await h.restart();
    const next = await h.look("message_posted", first.cursor, { channel: S.general });
    expect(next.items.map((item) => item.id)).toEqual(posted.slice(0, 1000));
    await h.restart();
    const last = await h.look("message_posted", next.cursor, { channel: S.general });
    expect(last.items.map((item) => item.id)).toEqual(posted.slice(1000));
  });

  it("starts again from now, saying so, from a place it cannot read", async () => {
    const h = await discordEvents();
    const newest = h.post(-10, { channel: S.general, by: SAM });
    expect(await h.look("message_posted", "not a place", { channel: S.general })).toEqual({
      cursor: newest,
      items: [],
      resynced: true,
    });
    for (const event of ["thread_opened", "mentioned"]) {
      const looked = await h.look(event, "{", event === "mentioned" ? {} : { channel: S.general });
      expect([looked.items, looked.resynced]).toEqual([[], true]);
    }
  });
});

/**
 * The ask: one rule hears a whole forum, every message in its posts, a new
 * post's first message included, once each, and catches up after the app was
 * off (docs/integrations.md, "Discord's events").
 */
describe("a message posted in a forum's posts", () => {
  const IDEAS_WORDS = `#ideas (${S.ideas}) in the server "Harbor Crew" (${S.server.id})`;
  const IDEAS = { channel: S.ideas };
  const items = (looked: { items: { id: string }[] }) => looked.items.map((item) => item.id);

  it("is told once by post, forum, author, time and link, a new post's first message included, without its words", async () => {
    const h = await discordEvents();
    const open = (seconds: number, channel: string, by: string, name: string) =>
      h.discord.openThread({ channel, by, name, words: WORDS, at: h.at() + seconds * 1000 });
    const old = open(-3600, S.ideas, JO, "Dark theme");
    h.rule("message_posted", { channel: `https://discord.com/channels/${S.server.id}/${S.ideas}` });
    await h.tick(2);
    expect(h.served()).toBe("");
    const answer = h.post(10, { channel: old, by: SAM });
    h.post(11, { channel: old, by: BOT });
    const post = open(12, S.ideas, JO, "Bigger\ntext");
    const more = h.post(13, { channel: post, by: DEPLOYS });
    const crash = open(14, S.crashes, JO, "Closes on export");
    h.post(15, { channel: crash, by: SAM });
    h.post(16, { channel: S.general, by: SAM });
    await h.tick(2);
    const told = h.served();
    for (const [id, name, thread, who] of [
      [answer, "Dark theme", old, `Sam Rivera (${SAM})`],
      [post, "Bigger text", post, `Jo Park (${JO})`],
      [more, "Bigger text", post, `Deploys (${DEPLOYS.webhook}, a webhook)`],
    ] as const)
      expect(told).toContain(
        `A message in the thread "${name}" (${thread}) of ${IDEAS_WORDS} by ${who} at ${iso(id)}: https://discord.com/channels/${S.server.id}/${thread}/${id}`,
      );
    expect(told.match(/A message in /g)).toHaveLength(3);
    expect(told).not.toContain(WORDS);
    await h.tick(20);
    expect(h.served()).toBe(told);
  });

  it("is caught up across a restart, posts beyond one look's pages and a long post included, each told once", async () => {
    const h = await discordEvents();
    let { cursor } = await h.look("message_posted", null, IDEAS);
    const open = (n: number) =>
      h.discord.openThread({
        channel: S.ideas,
        by: JO,
        name: `Post ${n}`,
        words: WORDS,
        at: h.at() + n * 60_000,
      });
    const long = open(1);
    const expected = [long];
    for (let n = 0; n < 1130; n += 1)
      expected.push(h.post(120 + n, { channel: long, by: n % 2 ? SAM : JO }));
    for (let n = 30; n < 90; n += 1) {
      const id = open(n);
      expected.push(id);
      if (n % 3 === 0) h.discord.archiveThread(id, h.at() + n * 60_000 + 30_000);
    }
    await h.tick(100);
    const told: string[][] = [];
    for (let look = 0; look < 4; look += 1) {
      await h.restart();
      const looked = await h.look("message_posted", cursor, IDEAS);
      expect(looked.resynced).toBeUndefined();
      cursor = looked.cursor;
      told.push(items(looked));
    }
    expect(told.flat().toSorted()).toEqual(expected.toSorted());
    expect(told[0]?.length).toBeLessThan(expected.length);
    expect(told.at(-1)).toEqual([]);
  });

  it("tells nothing written before its first look, however far back, and starts again, saying so, when too much was archived since", async () => {
    const h = await discordEvents();
    const archived = (count: number, from: number) =>
      Array.from({ length: count }, (_, n) => {
        const at = from + n * 1000;
        const id = h.discord.openThread({ channel: S.ideas, by: JO, name: "P", words: WORDS, at });
        h.discord.archiveThread(id, at + 500);
        return id;
      });
    archived(150, h.at() - 86_400_000);
    const first = await h.look("message_posted", null, IDEAS);
    expect([first.items, first.resynced]).toEqual([[], undefined]);
    const next = await h.look("message_posted", first.cursor, IDEAS);
    expect(next.items).toEqual([]);
    archived(1100, h.at());
    await h.tick(30);
    const again = await h.look("message_posted", next.cursor, IDEAS);
    expect([again.items, again.resynced]).toEqual([[], true]);
    const unread = await h.look("message_posted", "not a place", IDEAS);
    expect([unread.items, unread.resynced]).toEqual([[], true]);
  });

  it("is told by the next look when Discord's list gives it late, after a newer one elsewhere was told", async () => {
    const h = await discordLooks();
    const [quiet, busy] = ["Quiet", "Busy"].map((name) =>
      h.discord.openThread({ channel: S.ideas, by: JO, name, words: WORDS, at: h.at() - 60_000 }),
    ) as [string, string];
    const { cursor } = await h.look("message_posted", null, IDEAS);
    h.discord.listsBehind(quiet, true);
    const late = h.discord.post({ channel: quiet, by: SAM, words: WORDS, at: h.at() + 1000 });
    const newer = h.discord.post({ channel: busy, by: SAM, words: WORDS, at: h.at() + 60_000 });
    h.pass(2);
    const first = await h.look("message_posted", cursor, IDEAS);
    expect(items(first)).toEqual([newer]);
    h.discord.listsBehind(quiet, false);
    h.pass(2);
    expect(items(await h.look("message_posted", first.cursor, IDEAS))).toEqual([late]);
    await h.discord.close();
  });

  it("is not told twice when a look starts again while Discord's list is behind what was told", async () => {
    const h = await discordLooks();
    const old = Array.from({ length: 1010 }, (_, n) =>
      h.discord.openThread({
        channel: S.ideas,
        by: JO,
        name: "Old",
        words: WORDS,
        at: h.at() - 86_400_000 + n,
      }),
    );
    const post = h.discord.openThread({
      channel: S.ideas,
      by: JO,
      name: "P",
      words: WORDS,
      at: h.at() - 1000,
    });
    const { cursor } = await h.look("message_posted", null, IDEAS);
    // Old posts close over three minutes: no message is in them, but a look must list them.
    for (const [n, id] of old.slice(0, 950).entries())
      h.discord.archiveThread(id, h.at() + n * 200);
    const listed = h.discord.post({ channel: post, by: SAM, words: WORDS, at: h.at() + 195_000 });
    h.discord.listsBehind(post, true);
    const after = h.discord.post({ channel: post, by: SAM, words: WORDS, at: h.at() + 196_000 });
    h.pass(4);
    const told = await h.look("message_posted", cursor, IDEAS);
    expect(items(told)).toEqual([listed, after]);
    for (const [n, id] of old.slice(950).entries()) h.discord.archiveThread(id, h.at() + 1000 + n);
    h.pass(1);
    const again = await h.look("message_posted", told.cursor, IDEAS);
    expect([again.items, again.resynced]).toEqual([[], true]);
    h.discord.listsBehind(post, false);
    h.pass(1);
    const last = await h.look("message_posted", again.cursor, IDEAS);
    expect([last.items, last.resynced]).toEqual([[], undefined]);
    await h.discord.close();
  });

  it("is told when its post is reopened between a look's requests, long after it was written", async () => {
    const h = await discordLooks();
    const { cursor } = await h.look("message_posted", null, IDEAS);
    const missed = h.discord.openThread({
      channel: S.ideas,
      by: JO,
      name: "P",
      words: WORDS,
      at: h.at() + 1000,
    });
    h.discord.archiveThread(missed, h.at() + 2000);
    h.pass(60);
    const recent = h.discord.openThread({
      channel: S.ideas,
      by: JO,
      name: "Q",
      words: WORDS,
      at: h.at() - 1000,
    });
    h.between((path) => {
      if (path.endsWith("threads/archived/public")) h.discord.reopenThread(missed, h.at());
    });
    const told = await h.look("message_posted", cursor, IDEAS);
    const later = await h.look("message_posted", told.cursor, IDEAS);
    expect([...items(told), ...items(later)]).toEqual([missed, recent]);
    await h.discord.close();
  });

  it("in a post Discord refuses waits for the next look while the others are told; all refused fails the look", async () => {
    const h = await discordLooks();
    const { cursor } = await h.look("message_posted", null, IDEAS);
    const [one, two] = ["One", "Two"].map((name, n) =>
      h.discord.openThread({
        channel: S.ideas,
        by: JO,
        name,
        words: WORDS,
        at: h.at() + (n + 1) * 1000,
      }),
    );
    h.pass(30);
    h.discord.allow(`${one}/messages`, 0);
    const first = await h.look("message_posted", cursor, IDEAS);
    expect(items(first)).toEqual([two]);
    // Held back, nothing else is new: Discord's refusal is the look's answer.
    await expect(h.look("message_posted", first.cursor, IDEAS)).rejects.toThrow(
      /asked this bot to wait/,
    );
    h.discord.allow(`${one}/messages`, 1000);
    h.pass(5);
    expect(items(await h.look("message_posted", first.cursor, IDEAS))).toEqual([one]);
    await h.discord.close();
  });

  it("names Read Message History when Discord lists nothing for want of it, and keeps its place", async () => {
    const h = await discordEvents();
    const { cursor } = await h.look("message_posted", null, IDEAS);
    h.discord.readsHistory(false);
    const missed = h.discord.openThread({
      channel: S.ideas,
      by: JO,
      name: "P",
      words: WORDS,
      at: h.at() + 1000,
    });
    for (const at of [null, cursor])
      await expect(h.look("message_posted", at, IDEAS)).rejects.toThrow(
        /messages in #ideas .* needs the Read Message History permission/,
      );
    h.discord.readsHistory(true);
    expect(items(await h.look("message_posted", cursor, IDEAS))).toEqual([missed]);
  });
});

describe("a thread or forum post opened", () => {
  it("is told by channel, thread, who opened it, time and link, a thread from an old message included; the bot's own and private ones are not", async () => {
    const h = await discordEvents();
    const old = h.post(-86_400, { channel: S.general, by: JO });
    h.discord.openThread({ channel: S.general, by: JO, name: "Before", at: h.at() - 1000 });
    h.rule("thread_opened", { channel: S.general });
    h.rule("thread_opened", { channel: S.ideas });
    await h.tick(5);
    expect(h.served()).toBe("");
    const at = h.at() + 20_000;
    // Discord gives a thread started from a message that message's id, here a day older than the rule.
    h.discord.openThread({ channel: S.general, by: SAM, name: "Follow-up", at, from: old });
    h.discord.openThread({ channel: S.general, by: BOT, name: "The bot's", at: at + 1 });
    h.discord.openThread({ channel: S.releases, by: JO, name: "Elsewhere", at: at + 2 });
    h.discord.openThread({
      channel: S.general,
      by: JO,
      name: "Private",
      at: at + 5,
      private: true,
    });
    const post = h.discord.openThread({
      channel: S.ideas,
      by: DEPLOYS,
      name: "Dark theme",
      at: at + 3,
      words: WORDS,
    });
    const archived = h.discord.openThread({
      channel: S.general,
      by: JO,
      name: "Quick question",
      at: at + 4,
    });
    h.discord.archiveThread(archived, at + 90_000);
    await h.tick(5);
    const told = h.served();
    const when = (ms: number) => new Date(ms).toISOString();
    const link = `https://discord.com/channels/${S.server.id}`;
    expect(told).toContain(
      `The thread "Follow-up" (${old}) opened in ${GENERAL_WORDS} by Sam (ops) (${SAM}) at ${when(at)}: ${link}/${old}`,
    );
    expect(told).toContain(
      `The thread "Quick question" (${archived}) opened in ${GENERAL_WORDS} by Jo Park (${JO}) at ${when(at + 4)}: ${link}/${archived}`,
    );
    expect(told).toContain(
      `The post "Dark theme" (${post}) opened in #ideas (${S.ideas}) in the server "Harbor Crew" (${S.server.id}) by Deploys (${DEPLOYS.webhook}, a webhook) at ${when(at + 3)}: ${link}/${post}`,
    );
    expect(told.match(/ opened in /g)).toHaveLength(3);
    expect(told).not.toContain(WORDS);
    await h.tick(10);
    expect(h.served()).toBe(told);
  });

  it("is found on a later page of archived threads, and a thread opened before the rule is not told once archived", async () => {
    const h = await discordEvents();
    const before = Array.from({ length: 120 }, (_, n) =>
      h.discord.openThread({
        channel: S.general,
        by: JO,
        name: `Old ${n}`,
        at: h.at() - 500_000 + n,
      }),
    );
    for (const [n, id] of before.slice(0, 110).entries())
      h.discord.archiveThread(id, h.at() - 100_000 + n);
    const first = await h.look("thread_opened", null, { channel: S.general });
    const opened = Array.from({ length: 130 }, (_, n) =>
      h.discord.openThread({
        channel: S.general,
        by: JO,
        name: `New ${n}`,
        at: h.at() + 1000 + n,
      }),
    );
    for (const [n, id] of opened.entries()) h.discord.archiveThread(id, h.at() + 5000 + n);
    for (const id of before.slice(110)) h.discord.archiveThread(id, h.at() + 9000);
    const next = await h.look("thread_opened", first.cursor, { channel: S.general });
    expect(next.items.map((item) => item.id)).toEqual(opened);
  });

  it("starts again from now, saying so, when more was archived since than one look reads", async () => {
    const h = await discordEvents();
    const first = await h.look("thread_opened", null, { channel: S.general });
    for (let n = 0; n < 1001; n += 1)
      h.discord.archiveThread(
        h.discord.openThread({ channel: S.general, by: JO, name: "Many", at: h.at() + n }),
        h.at() + 5000 + n,
      );
    const looked = await h.look("thread_opened", first.cursor, { channel: S.general });
    expect([looked.items, looked.resynced]).toEqual([[], true]);
    const after = h.discord.openThread({
      channel: S.general,
      by: JO,
      name: "After",
      at: h.at() + 60_000,
    });
    const next = await h.look("thread_opened", looked.cursor, { channel: S.general });
    expect(next.items.map((item) => item.id)).toEqual([after]);
  });
});

describe("a mention of the person or the bot", () => {
  it("is told once wherever the bot reads, a reply to the bot counted, and says which it was", async () => {
    const h = await discordEvents();
    const thread = h.discord.openThread({
      channel: S.general,
      by: SAM,
      name: "Launch",
      at: h.at() - 5000,
    });
    const bots = h.post(-120, { channel: S.general, by: BOT });
    h.post(-100, { channel: S.general, by: JO, mentions: [SAM] });
    h.rule("mentioned");
    await h.tick(5);
    expect(h.served()).toBe("");
    const you = h.post(10, { channel: S.releases, by: JO, mentions: [SAM] });
    const bot = h.post(11, { channel: thread, by: SAM, mentions: [BOT] });
    const reply = h.post(12, { channel: S.general, by: JO, replyTo: bots });
    h.post(13, { channel: S.general, by: BOT, mentions: [SAM] });
    h.post(14, { channel: S.general, by: SAM, mentions: [JO] });
    await h.tick(5);
    const told = h.served();
    const link = `https://discord.com/channels/${S.server.id}`;
    expect(told).toContain(
      `Jo Park (${JO}) mentioned you in #releases (${S.releases}) in the server "Harbor Crew" (${S.server.id}) at ${iso(you)}: ${link}/${S.releases}/${you}`,
    );
    expect(told).toContain(
      `Sam Rivera (${SAM}) mentioned the bot in the thread "Launch" (${thread}) of ${GENERAL_WORDS} at ${iso(bot)}: ${link}/${thread}/${bot}`,
    );
    expect(told).toContain(
      `Jo Park (${JO}) replied to the bot in ${GENERAL_WORDS} at ${iso(reply)}: ${link}/${S.general}/${reply}`,
    );
    expect(told.match(/ mentioned | replied to /g)).toHaveLength(3);
    expect(told).not.toContain(WORDS);
    await h.tick(15);
    expect(h.served()).toBe(told);
  });

  it("the search finds late is still told once, up to ten minutes before the newest mention told", async () => {
    const h = await discordEvents();
    h.rule("mentioned", { server: S.server.id });
    await h.tick(5);
    const late = h.post(10, { channel: S.general, by: JO, mentions: [SAM] });
    h.discord.unindexed.add(late);
    const seen = h.post(500, { channel: S.general, by: JO, mentions: [SAM] });
    await h.tick(10);
    expect(h.served()).toContain(`/${seen}`);
    expect(h.served()).not.toContain(`/${late}`);
    h.discord.unindexed.delete(late);
    await h.tick(5);
    await h.tick(10);
    expect(h.served()).toContain(`/${late}`);
    expect(h.served().match(/ mentioned you /g)).toHaveLength(2);
  });

  it("is caught up past ten pages of search, past ten busy minutes and past a newer reply to the bot, each told once", async () => {
    const h = await discordEvents();
    let { cursor } = await h.look("mentioned", null);
    const bots = h.post(5, { channel: S.general, by: BOT });
    const posted = Array.from({ length: 330 }, (_, n) =>
      h.post(10 + n, { channel: S.general, by: JO, mentions: [SAM] }),
    );
    const reply = h.post(1200, { channel: S.general, by: JO, replyTo: bots });
    const told: string[] = [];
    for (let look = 0; look < 3; look += 1) {
      const looked = await h.look("mentioned", cursor);
      cursor = looked.cursor;
      told.push(...looked.items.map((item) => item.id));
    }
    expect(told.toSorted()).toEqual([...posted, reply].toSorted());
  });

  it("fails while Discord prepares the server's search, keeping its place", async () => {
    const h = await discordEvents();
    const { cursor } = await h.look("mentioned", null);
    const missed = h.post(10, { channel: S.general, by: JO, mentions: [BOT] });
    h.discord.searchReady(false);
    await expect(h.look("mentioned", cursor)).rejects.toThrow(
      `Discord is still preparing the search of the server "Harbor Crew" (${S.server.id}) ("Index not yet available. Try again later"); the next look tries again.`,
    );
    h.discord.searchReady(true);
    const next = await h.look("mentioned", cursor);
    expect(next.items.map((item) => item.id)).toEqual([missed]);
  });

  it("and a direct message fail in words that say to choose a member while a Discord team owns the bot", async () => {
    const h = await discordEvents();
    h.discord.teamOwned(true);
    await h.restart();
    for (const event of ["mentioned", "direct_message"])
      await expect(h.look(event, null)).rejects.toThrow(/choose which member is the person/);
  });
});

describe("your direct message to the bot", () => {
  it("is told once, and the bot's answer there is not", async () => {
    const h = await discordEvents();
    h.rule("direct_message");
    await h.tick(2);
    const said = h.post(10, { channel: S.direct, by: SAM });
    h.post(11, { channel: S.direct, by: BOT });
    await h.tick(4);
    expect(h.served()).toContain(
      `A direct message to the bot by Sam Rivera (${SAM}) at ${iso(said)}: https://discord.com/channels/@me/${S.direct}/${said}`,
    );
    expect(h.served().match(/A direct message /g)).toHaveLength(1);
    expect(h.served()).not.toContain(WORDS);
  });
});

describe("a look Discord refuses", () => {
  it("fails at the first look in Discord's words for a channel the bot cannot read, and says what a thread needs", async () => {
    const h = await discordEvents();
    await expect(h.look("message_posted", null, { channel: S.staff })).rejects.toThrow(
      "Discord refused it (403, 50001: Missing Access). This needs the bot's View Channels and Read Message History permissions there",
    );
    await expect(h.look("thread_opened", null, { channel: S.staff })).rejects.toThrow(
      /403, 50001: Missing Access/,
    );
    const thread = h.discord.openThread({ channel: S.general, by: JO, name: "T", at: h.at() });
    await expect(h.look("thread_opened", null, { channel: thread })).rejects.toThrow(
      /name the channel they open in/,
    );
  });

  it("names Read Message History when Discord lists nothing for want of it, and keeps its place", async () => {
    const h = await discordEvents();
    const thread = h.discord.openThread({ channel: S.general, by: JO, name: "T", at: h.at() });
    h.post(1, { channel: thread, by: JO });
    const { cursor } = await h.look("message_posted", null, { channel: S.general });
    h.discord.readsHistory(false);
    for (const channel of [S.general, thread])
      await expect(h.look("message_posted", null, { channel })).rejects.toThrow(
        /needs the Read Message History permission/,
      );
    // Nothing newer than its place: a quiet channel does not fail.
    expect(await h.look("message_posted", cursor, { channel: S.general })).toEqual({
      cursor,
      items: [],
    });
    const missed = h.post(10, { channel: S.general, by: JO });
    await expect(h.look("message_posted", cursor, { channel: S.general })).rejects.toThrow(
      /needs the Read Message History permission/,
    );
    h.discord.readsHistory(true);
    const next = await h.look("message_posted", cursor, { channel: S.general });
    expect(next.items.map((item) => item.id)).toEqual([missed]);
  });

  it("waits out Discord's 429 without asking again, then tells what came meanwhile", async () => {
    const h = await discordEvents();
    const listening = h.rule("message_posted", { channel: S.general });
    await h.tick(2);
    const placed = h.store.get(listening.id)?.cursor;
    h.discord.limitNext(300, true);
    const posted = h.post(10, { channel: S.general, by: JO });
    await h.tick(2);
    const asked = h.asked();
    await h.tick(2);
    expect(h.asked()).toBe(asked);
    expect(h.store.get(listening.id)?.cursor).toBe(placed);
    expect(h.served()).toBe("");
    await h.tick(4);
    expect(h.served()).toContain(`/${posted}`);
  });

  // The approved plan's "a restart misses nothing", on a backlog longer than Discord allows in one go.
  it("at a later page tells what it read, and the next look goes on from there", async () => {
    const h = await discordEvents();
    for (const [event, channel, by] of [
      ["message_posted", S.general, JO],
      ["direct_message", S.direct, SAM],
    ] as const) {
      const filter: Record<string, string> = event === "message_posted" ? { channel } : {};
      const first = await h.look(event, null, filter);
      const posted = Array.from({ length: 450 }, (_, n) => h.post(10 + n, { channel, by }));
      const told: string[][] = [];
      let { cursor } = first;
      for (let look = 0; look < 3; look += 1) {
        h.discord.allow(`${channel}/messages`, 2);
        const looked = await h.look(event, cursor, filter);
        cursor = looked.cursor;
        told.push(looked.items.map((item) => item.id));
        await h.tick(2);
      }
      expect(told).toEqual([posted.slice(0, 200), posted.slice(200, 400), posted.slice(400)]);
    }
  });

  it("at a later page of the search tells what it read, mentions and replies alike, and gets past a busy ten minutes", async () => {
    const h = await discordEvents();
    let { cursor } = await h.look("mentioned", null);
    const bots = h.post(5, { channel: S.general, by: BOT });
    // Four a second, so ten minutes hold more than one look is allowed to read.
    const posted = Array.from({ length: 400 }, (_, n) =>
      h.post(10 + n / 4, {
        channel: S.general,
        by: JO,
        ...(n % 2 ? { replyTo: bots } : { mentions: [SAM] }),
      }),
    );
    const told: string[] = [];
    for (let look = 0; look < 12; look += 1) {
      h.discord.allow("messages/search", 5);
      const looked = await h.look("mentioned", cursor);
      cursor = looked.cursor;
      told.push(...looked.items.map((item) => item.id));
      await h.tick(5);
    }
    expect(told.toSorted()).toEqual(posted.toSorted());
  });

  it("signs the row out when Discord refuses the token, then asks Discord for nothing until a new one is pasted", async () => {
    const h = await discordEvents();
    h.rule("message_posted", { channel: S.general });
    h.rule("mentioned");
    h.rule("direct_message");
    h.rule("thread_opened", { channel: S.general });
    await h.tick(5);
    h.discord.resetToken("a-token-after-reset");
    const posted = h.post(10, { channel: S.general, by: JO });
    await h.tick(2);
    const row = () =>
      h
        .integrations()
        .view()
        .integrations.find((each) => each.id === "discord");
    expect(row()?.health).toBe("needs_reauth");
    const asked = h.asked();
    await h.tick(10);
    expect(h.asked()).toBe(asked);
    expect(h.served()).not.toContain(`/${posted}`);
  });
});

describe("a task's hold on a Discord message", () => {
  it("ends on the message it waits for, not on the bot's or another member's", async () => {
    const h = await discordEvents();
    const hold = h.rule("message_posted", { channel: S.general, from: JO }, "task-1");
    await h.tick(2);
    h.post(10, { channel: S.general, by: BOT });
    h.post(11, { channel: S.general, by: SAM });
    await h.tick(2);
    expect(h.store.get(hold.id)?.state).toBe("enabled");
    const said = h.post(10, { channel: S.general, by: JO });
    await h.tick(2);
    expect(h.store.get(hold.id)?.state).toBe("completed");
    const events = h.store.runs(hold.id).flatMap((run) => run.events ?? []);
    expect(events.map((item) => item.id)).toEqual([said]);
    expect(JSON.stringify(events)).not.toContain(WORDS);
  });
});

/**
 * The rule, from the approved plan's part 2: each message or thread by
 * someone other than the bot that comes after a rule starts listening is
 * told exactly once by each event it belongs to, and none of the bot's own
 * is told, given that Discord's search finds a mention within ten minutes
 * of its post. Each case is one server looked at by all four events at
 * moments 1 to 4 minutes apart, or 11 to 30 when the computer slept, with
 * the app sometimes closed and opened between looks, while two people, a
 * webhook and the bot post messages, replies, notices, mentions and direct
 * messages, and open threads, forum posts and threads from older messages,
 * some archived before the next look; the search finds some mentions up to
 * ten minutes late, and sometimes is not ready, so that look fails. The
 * events' own cursors carry from look to look, as the Scheduler keeps them.
 */
describe("each message and thread by someone else after a rule starts listening is told exactly once", () => {
  const SEED = 17082;
  const CASES = 150;

  it(`holds in ${CASES} generated runs (seed ${SEED})`, async () => {
    const next = seededRandom(SEED);
    const upTo = (most: number) => Math.floor(next() * most);
    for (let n = 0; n < CASES; n += 1) {
      const h = await discordLooks();
      const only = next() < 0.3 ? JO : undefined;
      const filters: Record<string, Record<string, string>> = {
        message_posted: { channel: S.general, ...(only ? { from: only } : {}) },
        thread_opened: { channel: n % 2 ? S.general : S.ideas },
        mentioned: next() < 0.5 ? { server: S.server.id } : {},
        direct_message: {},
      };
      const none = () => Object.fromEntries(EVENTS.map((event) => [event, [] as string[]]));
      const [told, expected] = [none(), none()];
      const cursors: Record<string, string | null> = {};
      const late: { id: string; found: number }[] = [];
      /** Messages a thread can start from, which are in the channel and have none yet. */
      const starters: string[] = [];
      let bots = h.discord.post({ channel: S.general, by: BOT, words: WORDS, at: h.at() - 1000 });
      const look = async () => {
        for (const { id, found } of late) if (found <= h.at()) h.discord.unindexed.delete(id);
        h.discord.searchReady(cursors.mentioned === undefined || next() < 0.85);
        for (const event of EVENTS) {
          const looked = await h
            .look(event, cursors[event] ?? null, filters[event])
            .catch((error: Error) => {
              expect(error.message).toContain("Index not yet available");
              return undefined;
            });
          if (!looked) continue;
          expect(looked.resynced).toBeUndefined();
          for (const item of looked.items) expect(item.summary).not.toContain(WORDS);
          cursors[event] = looked.cursor;
          told[event]?.push(...looked.items.map((item) => item.id));
        }
      };
      await look();
      for (let round = 1 + upTo(5); round > 0; round -= 1) {
        const from = h.at();
        h.pass(next() < 0.25 ? 11 + upTo(20) : 1 + upTo(4));
        const moments = Array.from(
          { length: upTo(7) },
          () => from + 1000 + upTo(h.at() - from - 1000),
        ).toSorted((a, b) => a - b);
        for (const at of moments) {
          const by = pickFrom(next, [SAM, JO, BOT, DEPLOYS] as const);
          const other = by !== BOT;
          const kind = pickFrom(next, ["message", "message", "notice", "thread", "direct"]);
          if (kind === "thread") {
            const channel = pickFrom(next, [S.general, S.ideas]);
            const start = channel === S.general && next() < 0.5 ? starters.pop() : undefined;
            const id = h.discord.openThread({
              channel,
              by,
              name: "A thread",
              at,
              ...(start ? { from: start } : {}),
              ...(channel === S.ideas ? { words: WORDS } : {}),
            });
            if (next() < 0.4) h.discord.archiveThread(id, at + upTo(h.at() - at));
            if (other && channel === filters.thread_opened?.channel)
              expected.thread_opened?.push(id);
            continue;
          }
          if (kind === "direct") {
            const who = pickFrom(next, [SAM, BOT]);
            const id = h.discord.post({ channel: S.direct, by: who, words: WORDS, at });
            if (who === SAM) expected.direct_message?.push(id);
            continue;
          }
          const mentions = next() < 0.4 ? [pickFrom(next, [SAM, JO, BOT])] : [];
          const reply = kind === "message" && next() < 0.2;
          const id = h.discord.post({
            channel: S.general,
            by,
            words: WORDS,
            at,
            mentions,
            ...(kind === "notice" ? { type: 7 } : {}),
            ...(reply ? { replyTo: bots } : {}),
          });
          if (next() < 0.4) {
            h.discord.unindexed.add(id);
            late.push({ id, found: at + upTo(600_000) });
          }
          if (kind === "notice") continue;
          if (!other) bots = id;
          else {
            starters.push(id);
            if (!only || by === only) expected.message_posted?.push(id);
            if (reply || mentions.includes(SAM) || mentions.includes(BOT))
              expected.mentioned?.push(id);
          }
        }
        if (next() < 0.3) h.restart();
        await look();
      }
      h.discord.searchReady(true);
      for (let drain = 0; drain < 2; drain += 1) {
        h.pass(10);
        await look();
      }
      if (!cursors.mentioned) throw new Error("no mention look answered");
      h.discord.searchReady(true);
      const last = await h.look("mentioned", cursors.mentioned, filters.mentioned);
      told.mentioned?.push(...last.items.map((item) => item.id));
      for (const event of EVENTS)
        expect(told[event]?.toSorted(), `case ${n}, ${event}`).toEqual(expected[event]?.toSorted());
      await h.discord.close();
    }
  });
});

/**
 * The rule, from the ask that one rule hear a whole forum: each message
 * someone other than the bot writes in any of a forum's posts after the rule
 * starts listening is told exactly once, and none written elsewhere or by
 * the bot is told. Each case is one server with two forums, looked at 1 to 4
 * minutes apart, or 11 to 90 when the computer slept, with the app sometimes
 * closed and opened between looks. Between looks, and between the requests
 * of one look, two people, a webhook and the bot open posts and write in new,
 * old and archived ones, posts are archived and reopened, and some newest
 * messages are deleted unread; at some looks Discord refuses one post's
 * messages. A look's cursor carries to the next, as the Scheduler keeps it.
 *
 * The rule leaves out what was written before a look that finds more archived
 * since its place than ten pages hold: it starts again from now and says so
 * (`resynced`). These runs never archive that much; "starts again, saying so"
 * above holds it.
 *
 * It holds under two conditions, without which a message can be missed
 * (docs/integrations.md, "Discord's events"): Discord's lag and the look's
 * reading of its lists take less than ten minutes together, and no post is
 * both reopened and archived during that reading. These runs do not hold the
 * second back, so another seed may reach it.
 *
 * The orders themselves are checked by a spec check outside the repository;
 * the orders it failed on are replayed above on this code: a list behind what
 * was told, a message listed late, a post reopened between a look's lists.
 */
describe("each message by someone else in a forum's posts after a rule starts listening is told exactly once", () => {
  const SEED = 20760;
  const CASES = 150;

  it(`holds in ${CASES} generated runs (seed ${SEED})`, async () => {
    const next = seededRandom(SEED);
    const upTo = (most: number) => Math.floor(next() * most);
    for (let n = 0; n < CASES; n += 1) {
      const h = await discordLooks();
      const only = next() < 0.3 ? JO : undefined;
      const filter = { channel: S.ideas, ...(only ? { from: only } : {}) };
      const posts: { id: string; forum: string }[] = [];
      const expected = new Set<string>();
      const told: string[] = [];
      let listening = false;
      const heard = (id: string, forum: string, by: unknown) => {
        if (listening && forum === S.ideas && by !== BOT && (!only || by === only))
          expected.add(id);
      };
      const happen = (at: number) => {
        const by = pickFrom(next, [SAM, JO, BOT, DEPLOYS] as const);
        const kind = pickFrom(next, ["post", "message", "message", "message", "archive", "reopen"]);
        const post = posts.length ? pickFrom(next, posts) : undefined;
        if (kind === "post" || !post) {
          const forum = next() < 0.75 ? S.ideas : S.crashes;
          const id = h.discord.openThread({ channel: forum, by, name: "A post", words: WORDS, at });
          posts.push({ id, forum });
          heard(id, forum, by);
        } else if (kind === "archive") h.discord.archiveThread(post.id, at);
        else if (kind === "reopen") h.discord.reopenThread(post.id, at);
        else heard(h.discord.post({ channel: post.id, by, words: WORDS, at }), post.forum, by);
      };
      /** Someone deletes the newest message before any look read it. */
      const remove = () => {
        const newest = h.discord.messages.at(-1);
        if (!newest || told.includes(newest.id)) return;
        h.discord.messages.pop();
        expected.delete(newest.id);
      };
      for (let before = upTo(5); before > 0; before -= 1)
        happen(h.at() - 3_600_000 + upTo(3_500_000));
      let cursor: string | null = null;
      const look = async () => {
        const looked = await h.look("message_posted", cursor, filter).catch((error: Error) => {
          expect(error.message).toMatch(/asked this bot to wait/);
          return undefined;
        });
        if (!looked) return;
        expect(looked.resynced, `case ${n}`).toBeUndefined();
        for (const item of looked.items) expect(item.summary).not.toContain(WORDS);
        cursor = looked.cursor;
        told.push(...looked.items.map((item) => item.id));
      };
      await look();
      listening = true;
      for (let round = 1 + upTo(6); round > 0; round -= 1) {
        const from = h.at();
        h.pass(next() < 0.3 ? 11 + upTo(80) : 1 + upTo(4));
        const moments = Array.from(
          { length: upTo(8) },
          () => from + 1000 + upTo(h.at() - from - 1000),
        ).toSorted((a, b) => a - b);
        for (const at of moments) happen(at);
        if (next() < 0.2) remove();
        const refused = posts.length && next() < 0.2 ? pickFrom(next, posts).id : undefined;
        if (refused) h.discord.allow(`${refused}/messages`, 0);
        let during = h.at();
        h.between(() => {
          if (next() >= 0.15) return;
          during += 1;
          happen(during);
        });
        if (next() < 0.3) h.restart();
        await look();
        h.between(undefined);
        if (refused) h.discord.allow(`${refused}/messages`, 1_000_000);
      }
      for (let drain = 0; drain < 2; drain += 1) {
        h.pass(10);
        await look();
      }
      expect(told.toSorted(), `case ${n}`).toEqual([...expected].toSorted());
      await h.discord.close();
    }
  });
});

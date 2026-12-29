import {
  DISCORD_PERMISSION_BITS,
  DISCORD_READ_MAX,
  discordMessageLink,
  isDiscordId,
  parseDiscordLink,
} from "@shared/discord";
import type { IntegrationEventItem, IntegrationEventSpec, IntegrationLook } from "../../binding";
import {
  asList,
  asRaw,
  channelOf,
  channelPermissions,
  DISCORD_READ_NEEDS,
  DISCORD_WHO_IS_YOU,
  type DiscordActionContext,
  directChannel,
  FORUM_TYPES,
  type Raw,
  rolesIn,
  snowflakeOf,
  THREAD_TYPES,
  text,
} from "./discordActions";
import type { DiscordCall } from "./discordRest";

/**
 * What a Discord row tells (docs/integrations.md, "Discord's events"),
 * looked for over Discord's REST API with the row's own token, so nothing
 * stays connected and a restart misses nothing.
 *
 * Each item is one message or thread by its Discord id, told once. The
 * bot's own are left out, so a rule that answers where it listens does not
 * hear itself; the person's own are told, since the bot is not them. A
 * summary names the server, channel, author, time, link and thread, never
 * a message's words: whoever reads it reads the message through the row's
 * own read action, under its rule.
 */

export const DISCORD_MESSAGE_POSTED = "message_posted";
export const DISCORD_THREAD_OPENED = "thread_opened";
export const DISCORD_MENTIONED = "mentioned";
export const DISCORD_DIRECT_MESSAGE = "direct_message";

/** Pages one look reads of one list; the next look goes on from there. */
const PAGES = 10;
/** Message pages one look reads across a forum's posts; the next look goes on from there. */
const FORUM_PAGES = 50;
/**
 * How far before the newest thing seen in a forum its floor stays, so a post
 * the look's lists missed, or whose newest message they gave late, is still
 * read by a later look. Discord's lag and the time a look takes to read its
 * lists fit in it together.
 */
export const FORUM_LATE_MS = 10 * 60_000;
/** The most messages Discord's search answers at once. */
const SEARCH_PAGE = 25;
/**
 * How long before the newest mention a look searches again: Discord's
 * search can find a message some minutes after it is posted.
 */
export const SEARCH_LATE_MS = 10 * 60_000;
/**
 * A first mention look listens from this far before this computer's clock,
 * which may run ahead of Discord's.
 */
const CLOCK_SLACK_MS = 60_000;
/** Servers', channels' and members' names kept in memory between looks. */
const NAMES_KEPT = 500;

/** Message types that are someone's message: a plain one, a reply, and an app command's answers. */
const WRITTEN = new Set([0, 19, 20, 23]);
/** The type of a thread only its members see. */
const PRIVATE_THREAD = 12;
/** Channel types a thread can open in: text, announcement, forum and media. */
const HOLDS_THREADS = new Set([0, 5, 15, 16]);

// i18n-exempt: the agents' names and words for the events and fields; Settings shows the catalog's words
export const DISCORD_EVENTS: readonly IntegrationEventSpec[] = [
  {
    name: DISCORD_MESSAGE_POSTED,
    label: "A message is posted in a channel, thread or forum",
    description:
      "Someone other than the bot posts a message in the channel, thread or forum named (channel: its ID, or a Discord link to it). A forum tells the messages of all its posts, a new post's first message included; a text channel's threads are told only by naming the thread, and joins, pins and other notices are left out. The person's own messages are told. With from (a member's ID or a mention of them, such as <@123456789012345678>), only that member's messages. Told once per message. The summary names the server, the channel, the thread, the author, the time and the message's link, never its words: read it with read_message.",
    every: 2,
    filters: [
      {
        name: "channel",
        label: "Channel, thread or forum (its ID or a link to it)",
        required: true,
      },
      { name: "from", label: "From (a member's ID or mention, empty for anyone)" },
    ],
    checkFilter: (filter) => channelProblem(filter) ?? memberProblem(filter),
  },
  {
    name: DISCORD_THREAD_OPENED,
    label: "A thread or forum post opens",
    description:
      "Someone other than the bot opens a public thread in the text or announcement channel named, or a post in the forum channel named (channel: its ID, or a Discord link to it). Told once per thread. The summary names the server, the channel, the thread, who opened it, the time and its link, never a message's words: a thread's ID is a channel ID, so read it with read_messages.",
    every: 5,
    filters: [
      {
        name: "channel",
        label: "Text, announcement or forum channel (its ID or a link to it)",
        required: true,
      },
    ],
    checkFilter: (filter) => channelProblem(filter),
  },
  {
    name: DISCORD_MENTIONED,
    label: "Someone mentions you or the bot",
    description:
      "Someone other than the bot mentions the person or the bot by name, or replies to one of the bot's messages, in any channel or thread the bot can read; a mention of a role or of everyone is not told. The person's own messages are told. With server (its ID, or a Discord link into it), only there. Found through Discord's search, which can take some minutes to find a message; one it finds more than ten minutes after a newer mention is not told. Told once per message. The summary names the server, the channel, the thread, the author, the time and the message's link, never its words: read it with read_message.",
    every: 5,
    filters: [{ name: "server", label: "Server (its ID or a link into it, empty for every one)" }],
    checkFilter: (filter) => {
      const server = filter?.server?.trim() ?? "";
      return server === "" || serverIn(server)
        ? undefined
        : // i18n-exempt: a refusal served to the agent saving the rule, which reads English
          "server takes a Discord server's ID, its digits, or a link into it, or nothing for every server.";
    },
  },
  {
    name: DISCORD_DIRECT_MESSAGE,
    label: "You message the bot directly",
    description:
      "The person sends the bot a direct message in Discord. Told once per message. The summary names the author, the time and the message's link, never its words: read it with read_message.",
    every: 2,
  },
];

function channelProblem(filter: Record<string, string> | undefined): string | undefined {
  return channelOf(filter?.channel ?? "")
    ? undefined
    : // i18n-exempt: a refusal served to the agent saving the rule, which reads English
      "channel takes a Discord channel's or thread's ID, its digits, or a link to it, https://discord.com/channels/<server>/<channel>.";
}

/** A member's ID, bare or as Discord writes a mention of them (<@123> or <@!123>). */
export function memberOf(value: string): string | undefined {
  const said = value.trim();
  const id = /^<@!?(\d+)>$/.exec(said)?.[1] ?? said;
  return isDiscordId(id) ? id : undefined;
}

function memberProblem(filter: Record<string, string> | undefined): string | undefined {
  const from = filter?.from?.trim() ?? "";
  return from === "" || memberOf(from)
    ? undefined
    : // i18n-exempt: a refusal served to the agent saving the rule, which reads English
      "from takes a Discord member's ID, its digits, or a mention such as <@123456789012345678>, or nothing for anyone.";
}

/** The server an ID or a Discord link names. */
function serverIn(value: string): string | undefined {
  const said = value.trim();
  if (isDiscordId(said)) return said;
  const server = parseDiscordLink(said)?.server;
  return server === "@me" ? undefined : server;
}

/** Discord's epoch, the moment a snowflake's time counts from. */
const DISCORD_EPOCH_MS = 1_420_070_400_000;

/** When Discord made what an id names. */
function msOf(id: string): number {
  return Number(BigInt(id) >> 22n) + DISCORD_EPOCH_MS;
}

function idAt(ms: number): string {
  return snowflakeOf(new Date(ms).toISOString()) ?? "0";
}

/** Two ids in order, compared exactly, since a double cannot hold nineteen digits. */
const after = (a: string, b: string) => BigInt(a) > BigInt(b);
const later = (a: string, b: string) => (after(a, b) ? a : b);
const earlier = (a: string, b: string) => (after(a, b) ? b : a);
const inOrder = (a: string, b: string) => (a === b ? 0 : after(a, b) ? 1 : -1);

const idOf = (raw: Raw): string | undefined => {
  const id = text(raw.id);
  return id && isDiscordId(id) ? id : undefined;
};

/** A look could not read Discord; the words say why, and the rule keeps its place. */
export class DiscordLookError extends Error {}

type LookContext = Pick<DiscordActionContext, "bot" | "you" | "request">;
type Filter = Record<string, string> | undefined;

/**
 * A page of a list read oldest first. Refused after the first page, it
 * answers nothing, so the look tells what it read and the next goes on from
 * there: failing it would read the same pages again each time, and never
 * get past a backlog longer than Discord allows in one go.
 */
async function pageAfter<T>(first: boolean, read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (first) throw error;
    return undefined;
  }
}

/** Read through, failing the look with Discord's refusal. */
async function ask(
  context: LookContext,
  call: Omit<DiscordCall, "method" | "body">,
  where?: string,
): Promise<unknown> {
  const result = await context.request(
    { method: "GET", ...call },
    { permissions: DISCORD_READ_NEEDS },
  );
  if (!result.ok)
    throw new DiscordLookError(where ? `${where}: ${result.answer.text}` : result.answer.text);
  return result.data;
}

/** The place a mention look searches from: `from`, and the messages after it already told or passed. */
type SearchPlace = { from: string; seen: string[] };
/** The place a thread look listens from: a moment, and the threads opened at it already passed. */
type ThreadPlace = { from: number; seen: string[] };

/**
 * The place a forum look goes on from: every message up to `from` is told or
 * passed in every post, and so is each up to its id in the `posts` read past it.
 */
type ForumPlace = { from: string; posts: Record<string, string> };

function savedPlace(cursor: string | null): Raw & { seen: string[] } {
  let saved: Raw = {};
  try {
    saved = asRaw(JSON.parse(cursor ?? "null"));
  } catch {
    // Not a place this look saved: it starts again from now.
  }
  const seen = Array.isArray(saved.seen)
    ? saved.seen.filter((id): id is string => typeof id === "string" && isDiscordId(id))
    : [];
  return { ...saved, seen };
}

function searchPlace(cursor: string | null): SearchPlace | undefined {
  const { from, seen } = savedPlace(cursor);
  return typeof from === "string" && isDiscordId(from) ? { from, seen } : undefined;
}

function threadPlace(cursor: string | null): ThreadPlace | undefined {
  const { from, seen } = savedPlace(cursor);
  return typeof from === "number" && Number.isFinite(from) ? { from, seen } : undefined;
}

function forumPlace(cursor: string | null): ForumPlace | undefined {
  const { from, posts } = savedPlace(cursor);
  if (typeof from !== "string" || !isDiscordId(from)) return undefined;
  const read = Object.entries(asRaw(posts)).filter(
    (each): each is [string, string] => typeof each[1] === "string" && isDiscordId(each[1]),
  );
  return { from, posts: Object.fromEntries(read) };
}

/** A first look's answer, which tells nothing; one whose saved place cannot be read says so. */
const placed = (cursor: string, held: string | null): IntegrationLook => ({
  cursor,
  items: [],
  ...(held !== null ? { resynced: true } : {}),
});

export function discordEventLooks(now: () => number) {
  const names = new Map<string, string>();
  const remember = (key: string, value: string): string => {
    names.delete(key);
    names.set(key, value);
    if (names.size > NAMES_KEPT) names.delete(names.keys().next().value as string);
    return value;
  };

  /**
   * Words for a summary read once and kept. A summary without a name still
   * has its id, so a name Discord does not give never fails the look.
   */
  const named = async (
    key: readonly string[],
    read: () => Promise<string | undefined>,
  ): Promise<string | undefined> => {
    const known = names.get(JSON.stringify(key));
    if (known !== undefined) return known;
    const found = await read().catch(() => undefined);
    return found === undefined ? undefined : remember(JSON.stringify(key), found);
  };

  const serverWords = async (row: string, context: LookContext, server: string) => {
    const name = await named([row, "server", server], async () =>
      text(asRaw(await ask(context, { path: `guilds/${server}` })).name),
    );
    // i18n-exempt: summary words served to the agents, which stay English
    return called("the server", name, server);
  };

  /** Where a channel or thread is, in words, from what Discord says of it. */
  const placeWords = async (
    row: string,
    context: LookContext,
    channel: Raw,
    server: string,
  ): Promise<string> => {
    const id = text(channel.id) ?? "";
    const inServer = await serverWords(row, context, server);
    const own = text(channel.name);
    const parent = text(channel.parent_id);
    if (!THREAD_TYPES.has(channel.type as number) || !parent)
      return `${channelWords(own, id)} in ${inServer}`;
    const parentName = await named([row, "channel", parent], async () =>
      text(asRaw(await ask(context, { path: `channels/${parent}` })).name),
    );
    // i18n-exempt: summary words served to the agents, which stay English
    return `${called("the thread", own, id)} of ${channelWords(parentName, parent)} in ${inServer}`;
  };

  /**
   * The messages after an id, oldest first, a page at a time as Discord lists
   * them; `more` says the pages ended before the list did.
   */
  const messagesAfter = async (
    context: LookContext,
    channel: string,
    from: string,
    most = PAGES,
  ) => {
    const found: Raw[] = [];
    let at = from;
    let more = true;
    let pages = 0;
    while (more && pages < most) {
      const page = pages;
      pages += 1;
      const query = { after: at, limit: String(DISCORD_READ_MAX) };
      const answer = await pageAfter(page === 0, () =>
        ask(context, { path: `channels/${channel}/messages`, query }),
      );
      if (answer === undefined) break;
      const listed = asList(answer).filter((message) => idOf(message));
      found.push(...listed);
      at = listed.reduce((newest, message) => later(newest, idOf(message) as string), at);
      more = listed.length >= DISCORD_READ_MAX;
    }
    return { messages: found.toSorted(byId), at, more, pages };
  };

  const newestMessage = async (context: LookContext, channel: string) => {
    const [newest] = asList(
      await ask(context, { path: `channels/${channel}/messages`, query: { limit: "1" } }),
    );
    return newest ? idOf(newest) : undefined;
  };

  /**
   * Discord answers an empty list, not a refusal, where the bot may not read
   * the message history, which would leave a rule waiting on nothing. So an
   * empty answer from a channel that says it holds newer messages is checked
   * against the bot's permissions, once for each newest message.
   */
  const checkHistory = async (row: string, context: LookContext, channel: Raw, server: string) => {
    const id = text(channel.id) ?? "";
    const newest = text(channel.last_message_id) ?? "";
    const key = JSON.stringify([row, "history", id]);
    if (names.get(key) === newest) return;
    const roles = await rolesIn(context, server);
    if (!roles.ok) throw new DiscordLookError(roles.answer.text);
    // A thread has its channel's permissions.
    const parent = THREAD_TYPES.has(channel.type as number) ? text(channel.parent_id) : undefined;
    const holder = parent ? asRaw(await ask(context, { path: `channels/${parent}` })) : channel;
    const allowed = channelPermissions(roles.server, roles.bot, holder);
    if ((allowed & DISCORD_PERMISSION_BITS.readMessageHistory) === 0n)
      throw new DiscordLookError(
        // i18n-exempt: words served to the agents, which stay English
        `Discord shows the bot no messages in ${channelWords(text(channel.name), id)}: it needs the Read Message History permission there; someone who manages the server can give it to the bot's role or in the channel's settings.`,
      );
    remember(key, newest);
  };

  const lookMessages = async (
    row: string,
    context: LookContext,
    cursor: string | null,
    filter: Filter,
  ): Promise<IntegrationLook> => {
    const id = channelOf(filter?.channel ?? "");
    // i18n-exempt: words served to the agents, which stay English
    if (!id) throw new DiscordLookError("channel takes a Discord channel's ID or a link to it.");
    const said = filter?.from?.trim() ?? "";
    const from = said ? memberOf(said) : undefined;
    // i18n-exempt: words served to the agents, which stay English
    if (said && !from) throw new DiscordLookError("from takes a Discord member's ID or mention.");
    const channel = asRaw(await ask(context, { path: `channels/${id}` }));
    const server = text(channel.guild_id);
    const tells = (message: Raw) =>
      written(message, context.bot) &&
      (from === undefined || text(asRaw(message.author).id) === from);
    if (server && FORUM_TYPES.has(channel.type as number))
      return lookForum(row, context, { ...channel, id }, server, cursor, tells);
    const newest = text(channel.last_message_id);
    const hidden = async (at: string) => {
      if (server && newest && isDiscordId(newest) && after(newest, at))
        await checkHistory(row, context, channel, server);
    };
    if (cursor === null || !isDiscordId(cursor)) {
      const at = await newestMessage(context, id);
      if (at === undefined) await hidden("0");
      // An empty channel's own id is older than any message it will hold.
      return placed(at ?? id, cursor);
    }
    const { messages, at } = await messagesAfter(context, id, cursor);
    if (messages.length === 0) await hidden(cursor);
    const told = messages.filter(tells);
    if (told.length === 0) return { cursor: at, items: [] };
    const where = server
      ? await placeWords(row, context, { ...channel, id }, server)
      : // i18n-exempt: summary words served to the agents, which stay English
        `a direct message channel (${id})`;
    return {
      cursor: at,
      items: told.map((message) =>
        // i18n-exempt: a summary served to the agents, which stays English
        itemOf(message, `A message in ${where} by ${authorOf(message)}`, server, id),
      ),
    };
  };

  /**
   * A forum's posts as they stand, each once. The active list is read on both
   * sides of the archived one, since a post archived or reopened between two
   * reads would otherwise be in neither.
   */
  const forumPosts = async (
    context: LookContext,
    forum: string,
    server: string,
    since: number | undefined,
  ) => {
    const { threads, whole, archivedBefore } = await threadsSince(context, forum, server, since);
    const posts = new Map(threads.map((post) => [idOf(post) as string, post]));
    for (const post of await activeThreads(context, forum, server)) {
      const id = idOf(post);
      if (id) posts.set(id, post);
    }
    return { posts: [...posts.values()], whole, archivedBefore };
  };

  /** The messages of all of a forum's posts, each told once (`ForumPlace`). */
  const lookForum = async (
    row: string,
    context: LookContext,
    forum: Raw,
    server: string,
    cursor: string | null,
    tells: (message: Raw) => boolean,
  ): Promise<IntegrationLook> => {
    const id = text(forum.id) as string;
    const name = text(forum.name);
    if (name) remember(JSON.stringify([row, "channel", id]), name);
    const checkRead = (newest: string) =>
      checkHistory(row, context, { ...forum, last_message_id: newest }, server);
    /** The newest moment Discord itself gives, never this computer's clock, less the wait for late ones. */
    const floor = (from: string, posts: Raw[]) => {
      const newest = Math.max(
        msOf(posts.map(newestIn).reduce(later, from)),
        ...posts.map(archivedAt).filter((at) => at !== undefined),
      );
      return later(from, idAt(newest - FORUM_LATE_MS));
    };
    const place = forumPlace(cursor);
    /**
     * The first look's place: past every message there, telling none. One that
     * starts again keeps what its old place had read past, since a list that
     * lags would put it behind messages already told.
     */
    const start = async (): Promise<IntegrationLook> => {
      const { posts, archivedBefore } = await forumPosts(context, id, server, undefined);
      const newest = posts.map(newestIn).reduce(later, "0");
      if (newest !== "0") await checkRead(newest);
      // Posts on further pages were archived, so last written in, before the last one listed.
      const from = later(floor(place?.from ?? id, posts), idAt(archivedBefore ?? msOf(id)));
      const readTo = new Map(Object.entries(place?.posts ?? {}));
      for (const post of posts) {
        const own = idOf(post) as string;
        readTo.set(own, later(readTo.get(own) ?? "0", newestIn(post)));
      }
      return placed(forumPlaceAt(from, readTo), cursor);
    };
    if (!place) return start();
    // A post archived before the floor holds nothing newer than it.
    const since = msOf(place.from) - CLOCK_SLACK_MS;
    const { posts, whole } = await forumPosts(context, id, server, since);
    // More was archived since than one look reads, so what was written between is not known.
    if (!whole) return start();
    const readTo = new Map(Object.entries(place.posts));
    const placeOf = (post: Raw) => later(readTo.get(idOf(post) as string) ?? "0", place.from);
    const waiting = posts
      .filter((post) => after(newestIn(post), placeOf(post)))
      .toSorted((a, b) => inOrder(placeOf(a), placeOf(b)));
    const told: { message: Raw; post: Raw }[] = [];
    let left = FORUM_PAGES;
    let unread: string | undefined;
    let unseen = "0";
    let refusal: unknown;
    let answered = false;
    for (const post of waiting) {
      const own = idOf(post) as string;
      const held = placeOf(post);
      const read =
        left > 0
          ? await messagesAfter(context, own, held, Math.min(left, PAGES)).catch((error) => {
              refusal ??= error;
              return undefined;
            })
          : undefined;
      left -= read?.pages ?? 1;
      if (read) {
        answered = true;
        told.push(...read.messages.filter(tells).map((message) => ({ message, post })));
        const last = text(post.last_message_id) ?? "0";
        if (read.messages.length === 0 && after(last, held)) unseen = later(unseen, last);
        // The newest message may be deleted: a list read to its end passes it all the same.
        readTo.set(own, read.more ? read.at : later(read.at, last));
      }
      // A post not read to its end keeps the floor at or under its place.
      if (!read || read.more) unread = earlier(unread ?? placeOf(post), placeOf(post));
    }
    // One post's refusal waits for the next look, unless it is all Discord answered.
    if (refusal !== undefined && !answered) throw refusal;
    if (unseen !== "0") await checkRead(unseen);
    const from = floor(place.from, posts);
    const items: IntegrationEventItem[] = [];
    for (const { message, post } of told.toSorted((a, b) => byId(a.message, b.message))) {
      const where = await placeWords(row, context, post, server);
      // i18n-exempt: a summary served to the agents, which stays English
      const words = `A message in ${where} by ${authorOf(message)}`;
      items.push(itemOf(message, words, server, idOf(post) as string));
    }
    return {
      cursor: forumPlaceAt(unread === undefined ? from : earlier(from, unread), readTo),
      items,
    };
  };

  const directs = new Map<string, string>();
  const lookDirect = async (
    row: string,
    context: LookContext,
    cursor: string | null,
  ): Promise<IntegrationLook> => {
    const key = JSON.stringify([row, context.bot, context.you]);
    let id = directs.get(key);
    if (id === undefined) {
      const opened = await directChannel(context);
      if (!opened.ok) throw new DiscordLookError(opened.answer.text);
      id = opened.channel;
      directs.set(key, id);
    }
    if (cursor === null || !isDiscordId(cursor))
      return placed((await newestMessage(context, id)) ?? id, cursor);
    const { messages, at } = await messagesAfter(context, id, cursor);
    return {
      cursor: at,
      items: messages
        .filter(
          (message) =>
            written(message, context.bot) && text(asRaw(message.author).id) === context.you,
        )
        .map((message) =>
          // i18n-exempt: a summary served to the agents, which stays English
          itemOf(message, `A direct message to the bot by ${authorOf(message)}`, undefined, id),
        ),
    };
  };

  /** A channel's open threads; the server's list holds the private ones the bot was added to as well. */
  const activeThreads = async (context: LookContext, channel: string, server: string) =>
    asList(asRaw(await ask(context, { path: `guilds/${server}/threads/active` })).threads).filter(
      (thread) => text(thread.parent_id) === channel && thread.type !== PRIVATE_THREAD,
    );

  /**
   * A channel's threads opened since a moment. Threads are dated by
   * Discord's own creation time, since a thread started from a message
   * takes that message's id, however old. Archived ones come by when they
   * were archived, never before they opened, so reading back to the moment
   * finds every one; `whole` is false when the pages ran out first.
   */
  const threadsSince = async (
    context: LookContext,
    channel: string,
    server: string,
    since: number | undefined,
  ) => {
    const active = await activeThreads(context, channel, server);
    const found = new Map(active.map((thread) => [text(thread.id), thread]));
    let before: string | undefined;
    let whole = false;
    for (let page = 0; page < (since === undefined ? 1 : PAGES); page += 1) {
      const answer = asRaw(
        await ask(context, {
          path: `channels/${channel}/threads/archived/public`,
          query: { limit: String(DISCORD_READ_MAX), before },
        }),
      );
      const listed = asList(answer.threads);
      for (const thread of listed) found.set(text(thread.id), thread);
      before = listed
        .map((thread) => text(asRaw(thread.thread_metadata).archive_timestamp))
        .filter((at) => at !== undefined)
        .toSorted((a, b) => Date.parse(a) - Date.parse(b))[0];
      if (answer.has_more !== true || !before) {
        whole = true;
        before = undefined;
        break;
      }
      if (since !== undefined && Date.parse(before) <= since) {
        whole = true;
        break;
      }
    }
    return {
      threads: [...found.values()].filter((thread) => idOf(thread)),
      whole,
      archivedBefore: before === undefined ? undefined : Date.parse(before),
    };
  };

  const lookThreads = async (
    row: string,
    context: LookContext,
    cursor: string | null,
    filter: Filter,
  ): Promise<IntegrationLook> => {
    const id = channelOf(filter?.channel ?? "");
    // i18n-exempt: words served to the agents, which stay English
    if (!id) throw new DiscordLookError("channel takes a Discord channel's ID or a link to it.");
    const channel = asRaw(await ask(context, { path: `channels/${id}` }));
    const server = text(channel.guild_id);
    if (!server || !HOLDS_THREADS.has(channel.type as number))
      throw new DiscordLookError(
        // i18n-exempt: words served to the agents, which stay English
        `Threads open only in a server's text, announcement or forum channel, and ${id} is none: name the channel they open in.`,
      );
    /** The first look's place: the newest opening Discord lists, never this computer's clock. */
    const start = async (): Promise<IntegrationLook> => {
      const { threads, archivedBefore } = await threadsSince(context, id, server, undefined);
      // Threads on further pages were archived, so opened, before the last one listed.
      const from = Math.max(msOf(id), archivedBefore ?? 0, ...threads.map(openedAt));
      return placed(placeAt(from, threads), cursor);
    };
    const place = threadPlace(cursor);
    if (!place) return start();
    const { threads, whole } = await threadsSince(context, id, server, place.from);
    // More was archived since than one look reads, so what opened between is not known.
    if (!whole) return start();
    const passed = new Set(place.seen);
    const fresh = threads
      .filter((thread) => {
        const at = openedAt(thread);
        return at > place.from || (at === place.from && !passed.has(text(thread.id) as string));
      })
      .toSorted((a, b) => openedAt(a) - openedAt(b) || byId(a, b));
    const from = Math.max(place.from, ...fresh.map(openedAt));
    const items: IntegrationEventItem[] = [];
    for (const thread of fresh) {
      if (text(thread.owner_id) === context.bot) continue;
      const own = text(thread.id) as string;
      const where = await placeWords(row, context, { ...channel, id }, server);
      const who = await openerOf(row, context, thread, server, channel);
      // i18n-exempt: summary words served to the agents, which stay English
      const what = FORUM_TYPES.has(channel.type as number) ? "The post" : "The thread";
      items.push({
        id: own,
        // i18n-exempt: a summary served to the agents, which stays English
        summary: `${called(what, text(thread.name), own)} opened in ${where} by ${who} at ${new Date(openedAt(thread)).toISOString()}: https://discord.com/channels/${server}/${own}`,
      });
    }
    return {
      cursor: placeAt(from, threads, from === place.from ? place.seen : []),
      items,
    };
  };

  /**
   * Who opened a thread, in words. A forum post's first message has the
   * thread's id and says whether a webhook wrote it; any other thread names
   * only its opener's id, which the server's member list puts a name to.
   */
  const openerOf = async (
    row: string,
    context: LookContext,
    thread: Raw,
    server: string,
    channel: Raw,
  ): Promise<string> => {
    const owner = text(thread.owner_id) ?? "";
    if (FORUM_TYPES.has(channel.type as number)) {
      const path = `channels/${text(thread.id)}/messages/${text(thread.id)}`;
      const first = asRaw(await ask(context, { path }).catch(() => undefined));
      if (text(asRaw(first.author).id)) return authorOf(first);
    }
    const words = await named([row, "member", server, owner], async () => {
      const member = asRaw(await ask(context, { path: `guilds/${server}/members/${owner}` }));
      const user = asRaw(member.user);
      return whoWords(text(member.nick) ?? nameOf(user), owner, user.bot === true ? "bot" : "");
    });
    return words ?? whoWords(undefined, owner, "");
  };

  /** One page of a server's search for a query, oldest first, after an id. */
  const searchPage = async (
    context: LookContext,
    server: { id: string; words: string },
    query: DiscordCall["query"],
    from: string,
  ): Promise<{ listed: Raw[]; more: boolean }> => {
    const answer = asRaw(
      await ask(
        context,
        {
          path: `guilds/${server.id}/messages/search`,
          query: {
            ...query,
            min_id: from,
            sort_by: "timestamp",
            sort_order: "asc",
            limit: String(SEARCH_PAGE),
            // Left out, Discord skips messages in age-restricted channels without saying so.
            include_nsfw: "true",
          },
        },
        server.words,
      ),
    );
    // Discord answers 202 with no list while it builds a server's search.
    if (!Array.isArray(answer.messages))
      throw new DiscordLookError(
        // i18n-exempt: words served to the agents, which stay English
        `Discord is still preparing the search of ${server.words}${text(answer.message) ? ` ("${text(answer.message)}")` : ""}; the next look tries again.`,
      );
    const listed = answer.messages
      .map((group) => {
        const each = asList(Array.isArray(group) ? group : [group]);
        return each.find((message) => message.hit === true) ?? each[0] ?? {};
      })
      .filter((message) => {
        const id = idOf(message);
        return id !== undefined && after(id, from);
      });
    return { listed, more: listed.length > 0 && Number(answer.total_results) > listed.length };
  };

  /**
   * What one server's search answers for each query, oldest first. The
   * queries share Discord's allowance for the server's search, so they are
   * read a page each in turn: one after the other, a long first list would
   * leave the second refused at its first page, look after look. `cut` is
   * the last one read when more remain, and `stuck` says a refusal came
   * before anything new, so the same place would be refused there again.
   */
  const searched = async (
    context: LookContext,
    server: { id: string; words: string },
    queries: readonly DiscordCall["query"][],
    place: SearchPlace,
  ) => {
    const seen = new Set(place.seen);
    const lists = queries.map((query) => ({
      query,
      messages: [] as Raw[],
      at: place.from,
      fresh: 0,
      more: true,
      cut: undefined as string | undefined,
      stuck: false,
    }));
    for (let first = true; lists.some((list) => list.more); first = false)
      for (const list of lists.filter((each) => each.more)) {
        const page = await pageAfter(first, () => searchPage(context, server, list.query, list.at));
        if (!page) {
          Object.assign(list, { more: false, cut: list.at, stuck: list.fresh === 0 });
          continue;
        }
        list.messages.push(...page.listed);
        list.at = page.listed.reduce(
          (newest, message) => later(newest, idOf(message) as string),
          list.at,
        );
        // Only pages with something new count, so a busy ten minutes is still read past.
        if (page.listed.some((message) => !seen.has(idOf(message) as string))) list.fresh += 1;
        list.more = page.more && list.fresh < PAGES;
        if (page.more && !list.more) list.cut = list.at;
      }
    return lists;
  };

  const lookMentions = async (
    row: string,
    context: LookContext,
    cursor: string | null,
    filter: Filter,
  ): Promise<IntegrationLook> => {
    const said = filter?.server?.trim() ?? "";
    const only = said ? serverIn(said) : undefined;
    // i18n-exempt: words served to the agents, which stay English
    if (said && !only) throw new DiscordLookError("server takes a Discord server's ID or a link.");
    const you = context.you;
    if (!you) throw new DiscordLookError(DISCORD_WHO_IS_YOU);
    const servers = only
      ? [{ id: only, words: await serverWords(row, context, only) }]
      : asList(await ask(context, { path: "users/@me/guilds" })).flatMap((each) => {
          const id = idOf(each);
          // i18n-exempt: summary words served to the agents, which stay English
          return id ? [{ id, words: called("the server", text(each.name), id) }] : [];
        });
    const held = searchPlace(cursor);
    const place = held ?? { from: idAt(now() - CLOCK_SLACK_MS), seen: [] };
    const found = new Map<string, { message: Raw; server: { id: string; words: string } }>();
    const toBot = new Set<string>();
    let read: string | undefined;
    let stuck = false;
    const replies = { replied_to_user_id: context.bot };
    for (const server of servers)
      for (const list of await searched(
        context,
        server,
        [{ mentions: [you, context.bot] }, replies],
        place,
      )) {
        for (const message of list.messages) {
          const id = idOf(message) as string;
          found.set(id, { message, server });
          if (list.query === replies) toBot.add(id);
        }
        if (list.cut !== undefined) read = read === undefined ? list.cut : earlier(read, list.cut);
        stuck ||= list.stuck;
      }
    const newest = [...found.keys()].reduce(later, place.from);
    // The place follows the newest mention found, not this computer's clock, and
    // never passes the last one read of a list with more to read.
    const stop = earlier(newest, read ?? newest);
    // A list refused before anything new gives up the look back, or it would never get further.
    const next = stuck ? stop : later(place.from, idAt(msOf(stop) - SEARCH_LATE_MS));
    const passed = new Set(place.seen);
    const saved = JSON.stringify({
      from: next,
      seen: [...new Set([...place.seen, ...found.keys()])].filter((id) => after(id, next)),
    } satisfies SearchPlace);
    if (!held) return placed(saved, cursor);
    const items: IntegrationEventItem[] = [];
    for (const { message, server } of [...found.values()].toSorted((a, b) =>
      byId(a.message, b.message),
    )) {
      const id = idOf(message) as string;
      if (passed.has(id) || !written(message, context.bot)) continue;
      const channel = text(message.channel_id) ?? "";
      const where =
        (await named([row, "place", channel], async () => {
          const facts = asRaw(await ask(context, { path: `channels/${channel}` }));
          return placeWords(row, context, { ...facts, id: channel }, server.id);
        })) ?? `${channelWords(undefined, channel)} in ${server.words}`;
      const mentions = asList(message.mentions).map((user) => text(user.id));
      // i18n-exempt: summary words served to the agents, which stay English
      const did = [
        ...(toBot.has(id) ? ["replied to the bot"] : []),
        ...(mentions.includes(you) ? ["mentioned you"] : []),
        ...(mentions.includes(context.bot) && !toBot.has(id) ? ["mentioned the bot"] : []),
      ];
      items.push(
        itemOf(
          message,
          // i18n-exempt: a summary served to the agents, which stays English
          `${authorOf(message)} ${did.join(" and ") || "mentioned you or the bot"} in ${where}`,
          server.id,
          channel,
        ),
      );
    }
    return { cursor: saved, items };
  };

  return (
    row: string,
    context: LookContext,
    event: string,
    cursor: string | null,
    filter: Filter,
  ): Promise<IntegrationLook> => {
    if (event === DISCORD_MESSAGE_POSTED) return lookMessages(row, context, cursor, filter);
    if (event === DISCORD_THREAD_OPENED) return lookThreads(row, context, cursor, filter);
    if (event === DISCORD_MENTIONED) return lookMentions(row, context, cursor, filter);
    if (event === DISCORD_DIRECT_MESSAGE) return lookDirect(row, context, cursor);
    // i18n-exempt: words served to the agents, which stay English
    throw new DiscordLookError(`Discord tells of nothing called ${event}.`);
  };
}

/** Whether a message is one someone other than the bot wrote, not a notice of a join, a pin or a thread. */
function written(message: Raw, bot: string): boolean {
  const type = message.type === undefined ? 0 : message.type;
  return WRITTEN.has(type as number) && text(asRaw(message.author).id) !== bot;
}

function byId(a: Raw, b: Raw): number {
  return inOrder(idOf(a) ?? "0", idOf(b) ?? "0");
}

/** When a thread opened: Discord's own creation time, or for a thread older than that field, its id's. */
function openedAt(thread: Raw): number {
  const said = Date.parse(text(asRaw(thread.thread_metadata).create_timestamp) ?? "");
  return Number.isFinite(said) ? said : msOf(idOf(thread) ?? "0");
}

function placeAt(from: number, threads: Raw[], seen: readonly string[] = []): string {
  const at = threads.filter((thread) => openedAt(thread) === from).map((each) => idOf(each) ?? "");
  return JSON.stringify({ from, seen: [...new Set([...seen, ...at])] } satisfies ThreadPlace);
}

/** The newest message Discord names in a post, or the post itself, whose first message has its id. */
function newestIn(post: Raw): string {
  const last = text(post.last_message_id);
  const own = idOf(post) ?? "0";
  return last && isDiscordId(last) ? later(last, own) : own;
}

function archivedAt(post: Raw): number | undefined {
  const at = Date.parse(text(asRaw(post.thread_metadata).archive_timestamp) ?? "");
  return Number.isFinite(at) ? at : undefined;
}

/** A forum's saved place, keeping only the posts read past the floor, so it stays small. */
function forumPlaceAt(from: string, readTo: ReadonlyMap<string | undefined, string>): string {
  const past = [...readTo].filter(([post, at]) => post !== undefined && after(at, from));
  return JSON.stringify({ from, posts: Object.fromEntries(past) } satisfies ForumPlace);
}

/** A name as a summary shows it: one line, however it was written. */
function oneLine(name: string | undefined): string | undefined {
  return name?.replace(/\s+/g, " ").trim().slice(0, 100) || undefined;
}

function called(what: string, name: string | undefined, id: string): string {
  const shown = oneLine(name);
  return shown ? `${what} "${shown}" (${id})` : `${what} ${id}`;
}

function channelWords(name: string | undefined, id: string): string {
  const shown = oneLine(name);
  // i18n-exempt: summary words served to the agents, which stay English
  return shown ? `#${shown} (${id})` : `the channel ${id}`;
}

function nameOf(user: Raw): string | undefined {
  return text(user.global_name) ?? text(user.username);
}

function whoWords(name: string | undefined, id: string, kind: "bot" | "webhook" | ""): string {
  const shown = oneLine(name);
  // i18n-exempt: summary words served to the agents, which stay English
  const what = kind ? `, a ${kind}` : "";
  // i18n-exempt: summary words served to the agents, which stay English
  return shown ? `${shown} (${id}${what})` : `the member ${id}${what}`;
}

function authorOf(message: Raw): string {
  const author = asRaw(message.author);
  // Discord marks a webhook's author as a bot too, so the webhook is read first.
  const kind = message.webhook_id ? "webhook" : author.bot === true ? "bot" : "";
  return whoWords(nameOf(author), text(author.id) ?? "", kind);
}

function itemOf(
  message: Raw,
  words: string,
  server: string | undefined,
  channel: string,
): IntegrationEventItem {
  const id = idOf(message) as string;
  return {
    id,
    // i18n-exempt: a summary served to the agents, which stays English
    summary: `${words} at ${new Date(msOf(id)).toISOString()}: ${discordMessageLink(server, channel, id)}`,
  };
}

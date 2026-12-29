import {
  DISCORD_MESSAGE_MAX,
  DISCORD_READ_MAX,
  discordMessageLink,
  isDiscordId,
  parseDiscordLink,
} from "@shared/discord";
import * as m from "@shared/i18n/messages.generated";
import type { IntegrationScope } from "@shared/writeAsk";
import { z } from "zod";
import type { IntegrationActionSpec, IntegrationAnswer } from "../../binding";
import type { DiscordCall, DiscordNeeds, DiscordResult } from "./discordRest";

/**
 * A Discord row's actions (docs/integrations.md, "Discord"): a fixed table,
 * each with what it does to the world and the permissions it needs of the
 * bot. Moderation, roles, channel and server settings, invites, webhooks and
 * voice are left off, as they are off the invite link.
 */

/** What one action reaches as it runs. */
export type DiscordActionContext = {
  /** The bot's own user id: an edit or a delete reaches only its messages. */
  bot: string;
  /** The person in Discord, the application's owner, whom a direct message reaches; undefined until known. */
  you: string | undefined;
  request: (call: DiscordCall, needs?: DiscordNeeds) => Promise<DiscordResult>;
  /**
   * The server a channel or thread is in, @me for a direct message, or
   * undefined when Discord did not say. Discord's messages do not name their
   * server, so a message's link needs it.
   */
  serverOf: (channel: string) => Promise<string | undefined>;
  /** An attachment's bytes from Discord's attachment address, and nothing else. */
  attachment: (url: string) => Promise<{ bytes: Buffer; type?: string }>;
};

export type DiscordAction = IntegrationActionSpec & {
  run: (context: DiscordActionContext, input: never) => Promise<IntegrationAnswer>;
};

const id = (what: string) =>
  z
    .string()
    .trim()
    // i18n-exempt: words served to the crew, which stay English
    .regex(/^\d{1,20}$/, `${what} is a Discord id, its digits`);

/** A channel or thread by its id or a Discord link to it (a thread's link names the thread). */
const channelField = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe("A channel's or thread's id, or a Discord link to it or to a message in it");

const pingField = z
  // i18n-exempt: words served to the crew, which stay English
  .array(id("A member to ping"))
  .max(100)
  .optional()
  .describe(
    "Member ids to ping; nobody else is pinged, and @everyone, @here and roles never are, whatever the words say",
  );

const forumField = channelField
  .optional()
  .describe(
    "The forum the post is in, by id or link, when channel is a forum's post: a yes then covers sends to every post of that forum. Nothing is sent when the post is not in it",
  );

/** The channel a value names: its id, or the channel of a Discord link; undefined for anything else. */
export function channelOf(value: string): string | undefined {
  const trimmed = value.trim();
  if (isDiscordId(trimmed)) return trimmed;
  return parseDiscordLink(trimmed)?.channel;
}

/**
 * Who a post pings: only the members the call names. Discord reads
 * `allowed_mentions` over the words, so `@everyone`, `@here` and a role's
 * mention written in the words ping nobody, and a reply pings its author
 * only when the call names them.
 */
export function allowedMentions(ping: readonly string[] | undefined) {
  return { parse: [] as string[], users: [...new Set(ping ?? [])], replied_user: false };
}

/**
 * What a send's yes covers: the channel or thread it names, read the same way
 * from an id or a link; every post of the forum it names beside its post,
 * which the send checks with Discord before it posts (`forumOfPost`); or the
 * person's direct messages with the bot. A call whose channel or forum cannot
 * be read is covered only as exactly that call.
 */
export function discordChannelScope(input: unknown): IntegrationScope {
  const fields = (input ?? {}) as Record<string, unknown>;
  if (fields.direct === true && fields.channel === undefined)
    // i18n-exempt: a scope's key, only compared, and its English words, served to the crew
    return { key: "direct", words: "messages in your direct messages with the bot" };
  const named = typeof fields.channel === "string" ? channelOf(fields.channel) : undefined;
  const forum = typeof fields.forum === "string" ? channelOf(fields.forum) : undefined;
  if (named && forum && fields.direct === undefined)
    // i18n-exempt: a scope's key, only compared, and its English words, served to the crew
    return { key: `forum ${forum}`, words: forumWords(forum) };
  if (named && fields.forum === undefined && fields.direct === undefined)
    // i18n-exempt: a scope's key, only compared, and its English words, served to the crew
    return { key: `channel ${named}`, words: `messages in the Discord channel ${named}` };
  const exact = JSON.stringify(input ?? null);
  // i18n-exempt: a scope's key, only compared, and its English words, served to the crew
  return { key: `exact ${exact}`, words: "exactly this call" };
}

/**
 * A forum's posts in a yes's words. The name is whatever someone in Discord
 * wrote, and the words are read on the card and by the agents, so it is one
 * line inside quotes it cannot close.
 */
export function forumWords(forum: string, name?: string): string {
  const shown = name
    ?.replace(/[\p{C}\p{Z}\s]+/gu, " ")
    .replace(/["“”„«»<>`]/g, "'")
    .trim()
    .slice(0, 100);
  // i18n-exempt: a scope's English words, served to the crew
  return `messages in any post of the Discord forum ${shown ? `"${shown}" (${forum})` : forum}`;
}

/**
 * The forum a send names, once Discord says the post is in it: what keeps a
 * yes for one forum from reaching a message outside it. It answers why not
 * otherwise, and the send posts nothing.
 */
async function forumOfPost(
  context: Pick<DiscordActionContext, "request">,
  forum: string,
  post: string,
): Promise<{ ok: true; words: string } | { ok: false; answer: IntegrationAnswer }> {
  const facts = async (channel: string) => {
    const found = await context.request(
      { method: "GET", path: `channels/${channel}` },
      // i18n-exempt: Discord's own name for the permission
      { permissions: ["View Channels"] },
    );
    return found.ok ? { ok: true as const, data: asRaw(found.data) } : found;
  };
  const thread = await facts(post);
  if (!thread.ok) return thread;
  const holder = await facts(forum);
  if (!holder.ok) return holder;
  if (!FORUM_TYPES.has(holder.data.type as number))
    // i18n-exempt: words served to the crew, which stay English
    return { ok: false, answer: refuse(`${forum} is no Discord forum, so nothing was sent.`) };
  if (!THREAD_TYPES.has(thread.data.type as number) || text(thread.data.parent_id) !== forum)
    return {
      ok: false,
      answer: refuse(
        // i18n-exempt: words served to the crew, which stay English
        `${post} is not a post of the Discord forum ${forum}, so nothing was sent. Name the forum it is in, or leave forum out to ask for that one channel.`,
      ),
    };
  return { ok: true, words: forumWords(forum, text(holder.data.name)) };
}

/** What a send's card says its yes covers, a forum by the name Discord gives it (`IntegrationBinding.scopeWords`). */
export async function sendScopeWords(
  context: Pick<DiscordActionContext, "request">,
  input: unknown,
): Promise<{ words: string } | { refused: IntegrationAnswer } | undefined> {
  const { forum, channel } = asRaw(input);
  const [named, post] = [channelOf(text(forum) ?? ""), channelOf(text(channel) ?? "")];
  if (forum === undefined || !post) return undefined;
  if (!named) return { refused: refuse(NO_FORUM) };
  const found = await forumOfPost(context, named, post);
  return found.ok ? { words: found.words } : { refused: found.answer };
}

/**
 * A delete is covered only as exactly that call, and its place says it
 * removes, so its card offers no lasting yes (`lastingYes`).
 */
export function deleteScope(input: unknown): IntegrationScope {
  const fields = (input ?? {}) as Record<string, unknown>;
  const channel = typeof fields.channel === "string" ? channelOf(fields.channel) : undefined;
  const message = typeof fields.message === "string" ? fields.message : "";
  return {
    // i18n-exempt: a scope key, never shown
    key: `exact ${JSON.stringify(input ?? null)}`,
    // i18n-exempt: a scope's key, only compared, and its English words, served to the crew
    words: "exactly this message",
    // An exact place outside any container, as a forge's exact request is, so
    // a card never says a yes covers any removal in the channel.
    place: {
      size: "outside",
      path: `channels/${channel ?? ""}/messages/${message}`,
      removes: true,
    },
  };
}

// i18n-exempt: Discord's own permission names, in refusals served to the crew
export const DISCORD_READ_NEEDS = ["View Channels", "Read Message History"] as const;
// i18n-exempt: Discord's own permission names, in refusals served to the crew
const POST = ["View Channels", "Send Messages"] as const;

export type Raw = Record<string, unknown>;
export const asRaw = (value: unknown): Raw =>
  value && typeof value === "object" ? (value as Raw) : {};
export const asList = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(asRaw) : []);
export const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const ids = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : [];

/**
 * A message as the crew reads it: who wrote it, when, its words, its link,
 * its files and its thread. `server` is the server its channel is in, @me
 * for a direct message; with neither known the message has no link, since
 * a link without its server opens nothing.
 */
export function messageOut(raw: unknown, server: string | undefined) {
  const message = asRaw(raw);
  const author = asRaw(message.author);
  const channel = text(message.channel_id) ?? "";
  const messageId = text(message.id) ?? "";
  const reference = asRaw(message.message_reference);
  const thread = asRaw(message.thread);
  return {
    id: messageId,
    link: linkTo(text(reference.guild_id) ?? server, channel, messageId),
    channel,
    author: {
      id: text(author.id),
      name: text(author.global_name) ?? text(author.username),
      ...(author.bot === true ? { bot: true } : {}),
      ...(message.webhook_id ? { webhook: true } : {}),
    },
    time: text(message.timestamp),
    ...(message.edited_timestamp ? { edited: text(message.edited_timestamp) } : {}),
    content: text(message.content) ?? "",
    ...(reference.message_id ? { replyTo: text(reference.message_id) } : {}),
    ...(thread.id ? { thread: { id: text(thread.id), name: text(thread.name) } } : {}),
    ...(Array.isArray(message.attachments) && message.attachments.length
      ? {
          attachments: asList(message.attachments).map((file) => ({
            id: text(file.id),
            name: text(file.filename),
            type: text(file.content_type),
            size: file.size,
          })),
        }
      : {}),
    ...(Array.isArray(message.embeds) && message.embeds.length
      ? { embeds: message.embeds.length }
      : {}),
    ...(Array.isArray(message.reactions) && message.reactions.length
      ? {
          reactions: asList(message.reactions).map((reaction) => {
            const emoji = asRaw(reaction.emoji);
            return {
              emoji: emoji.id ? `${text(emoji.name)}:${text(emoji.id)}` : text(emoji.name),
              count: reaction.count,
            };
          }),
        }
      : {}),
  };
}

function answer(value: unknown): IntegrationAnswer {
  return { text: JSON.stringify(value, null, 1) };
}

/** Read through, answering Discord's refusal as it is. */
async function read<T>(
  context: DiscordActionContext,
  call: DiscordCall,
  needs: DiscordNeeds | undefined,
  then: (data: unknown) => T | Promise<T>,
): Promise<IntegrationAnswer> {
  const result = await context.request(call, needs);
  if (!result.ok) return result.answer;
  return answer(await then(result.data));
}

function refuse(words: string): IntegrationAnswer {
  return { text: words, refused: "invalid" };
}

/** A channel that cannot be read from what the call gave. */
// i18n-exempt: words served to the crew, which stay English
const NO_CHANNEL =
  "That names no Discord channel: give its id (digits) or a link, https://discord.com/channels/<server>/<channel>.";

/** A forum that cannot be read from what the call gave. */
// i18n-exempt: words served to the crew, which stay English
const NO_FORUM =
  "forum names no Discord forum: give its id (digits) or a link, https://discord.com/channels/<server>/<forum>.";

/** Discord's channel types the list shows: text, announcement, forum and media; categories only name a channel's group. */
const LISTED_TYPES = new Set([0, 5, 15, 16]);
export const THREAD_TYPES = new Set([10, 11, 12]);
export const FORUM_TYPES = new Set([15, 16]);

const ADMINISTRATOR = 1n << 3n;
const VIEW_CHANNEL = 1n << 10n;

const bits = (value: unknown) => {
  try {
    return BigInt(typeof value === "string" || typeof value === "number" ? value : 0);
  } catch {
    return 0n;
  }
};

type ServerRoles = { id: string; owner?: string; roles: Raw[] };
type BotRoles = { id: string; roles: readonly string[] };

/** Every permission, as Discord gives a server's owner and an administrator. */
const ALL_PERMISSIONS = -1n;

/**
 * What the bot may do in a channel, worked out as Discord does: the
 * @everyone role's permissions with each of the bot's roles', then the
 * channel's overwrites for @everyone, for its roles and for the bot itself.
 */
export function channelPermissions(server: ServerRoles, bot: BotRoles, channel: Raw): bigint {
  if (server.owner === bot.id) return ALL_PERMISSIONS;
  const roleBits = new Map(server.roles.map((role) => [text(role.id), bits(role.permissions)]));
  let allowed = roleBits.get(server.id) ?? 0n;
  for (const role of bot.roles) allowed |= roleBits.get(role) ?? 0n;
  if (allowed & ADMINISTRATOR) return ALL_PERMISSIONS;
  const mine = new Set(bot.roles);
  const overwrites = asList(channel.permission_overwrites);
  const everyone = overwrites.find((each) => text(each.id) === server.id);
  if (everyone) allowed = (allowed & ~bits(everyone.deny)) | bits(everyone.allow);
  let deny = 0n;
  let allow = 0n;
  for (const each of overwrites)
    if (each.type === 0 && mine.has(text(each.id) ?? "")) {
      deny |= bits(each.deny);
      allow |= bits(each.allow);
    }
  allowed = (allowed & ~deny) | allow;
  const member = overwrites.find((each) => each.type === 1 && text(each.id) === bot.id);
  if (member) allowed = (allowed & ~bits(member.deny)) | bits(member.allow);
  return allowed;
}

/** The channels the bot can see (`channelPermissions`). */
export function visibleChannels(server: ServerRoles, bot: BotRoles, channels: Raw[]): Raw[] {
  return channels.filter(
    (channel) => (channelPermissions(server, bot, channel) & VIEW_CHANNEL) !== 0n,
  );
}

/**
 * The server's owner and roles and the bot's roles there, which
 * `channelPermissions` works from, or Discord's refusal.
 */
export async function rolesIn(
  context: Pick<DiscordActionContext, "bot" | "request">,
  id: string,
): Promise<
  { ok: true; server: ServerRoles; bot: BotRoles } | { ok: false; answer: IntegrationAnswer }
> {
  const server = await context.request({ method: "GET", path: `guilds/${id}` });
  if (!server.ok) return server;
  const member = await context.request({
    method: "GET",
    path: `guilds/${id}/members/${context.bot}`,
  });
  if (!member.ok) return member;
  return {
    ok: true,
    server: {
      id,
      owner: text(asRaw(server.data).owner_id),
      roles: asList(asRaw(server.data).roles),
    },
    bot: { id: context.bot, roles: ids(asRaw(member.data).roles) },
  };
}

/** A date or a message id as the snowflake Discord's `min_id` and `max_id` take. */
export function snowflakeOf(value: string): string | undefined {
  const trimmed = value.trim();
  if (isDiscordId(trimmed)) return trimmed;
  const at = Date.parse(trimmed);
  if (!Number.isFinite(at) || at < 1_420_070_400_000) return undefined;
  return ((BigInt(at) - 1_420_070_400_000n) << 22n).toString();
}

const listServers: DiscordAction = {
  name: "list_servers",
  get label() {
    return m.integrationsDiscordActionListServers();
  },
  effect: "reads",
  // i18n-exempt: words served to the crew, which stay English
  description: "Lists the servers the bot is in, by id and name.",
  input: z.strictObject({}),
  run: (context) =>
    read(context, { method: "GET", path: "users/@me/guilds" }, undefined, (data) =>
      asList(data).map((server) => ({ id: text(server.id), name: text(server.name) })),
    ),
};

const listChannelsInput = z.strictObject({ server: id("server") });
const listChannels: DiscordAction = {
  name: "list_channels",
  get label() {
    return m.integrationsDiscordActionListChannels();
  },
  effect: "reads",
  description:
    // i18n-exempt: words served to the crew, which stay English
    "Lists the text, announcement and forum channels the bot can see in one server, with each one's group (category), by id and name.",
  input: listChannelsInput,
  run: async (context, input: z.infer<typeof listChannelsInput>) => {
    const roles = await rolesIn(context, input.server);
    if (!roles.ok) return roles.answer;
    const listed = await context.request({
      method: "GET",
      path: `guilds/${input.server}/channels`,
    });
    if (!listed.ok) return listed.answer;
    const all = asList(listed.data);
    const groups = new Map(
      all
        .filter((channel) => channel.type === 4)
        .map((group) => [text(group.id), text(group.name)]),
    );
    const seen = visibleChannels(roles.server, roles.bot, all);
    return answer(
      seen
        .filter((channel) => LISTED_TYPES.has(channel.type as number))
        .map((channel) => ({
          id: text(channel.id),
          name: text(channel.name),
          kind: FORUM_TYPES.has(channel.type as number)
            ? "forum"
            : channel.type === 5
              ? "announcement"
              : "text",
          ...(channel.parent_id && groups.has(text(channel.parent_id))
            ? { group: groups.get(text(channel.parent_id)) }
            : {}),
        })),
    );
  },
};

const readMessagesInput = z
  .strictObject({
    channel: channelField,
    before: id("before").optional().describe("Messages before this message id"),
    after: id("after").optional().describe("Messages after this message id"),
    around: id("around").optional().describe("Messages around this message id"),
    limit: z.number().int().min(1).max(DISCORD_READ_MAX).optional(),
  })
  .refine(
    (input) => [input.before, input.after, input.around].filter(Boolean).length <= 1,
    // i18n-exempt: words served to the crew, which stay English
    "Give at most one of before, after and around.",
  );
const readMessages: DiscordAction = {
  name: "read_messages",
  get label() {
    return m.integrationsDiscordActionReadMessages();
  },
  effect: "reads",
  description:
    // i18n-exempt: words served to the crew, which stay English
    "Reads a channel's or thread's messages, newest first, up to 100: the newest, or those before, after or around one message id. Each names its author, time, words, link, files and thread.",
  input: readMessagesInput,
  run: async (context, input: z.infer<typeof readMessagesInput>) => {
    const channel = channelOf(input.channel);
    if (!channel) return refuse(NO_CHANNEL);
    return read(
      context,
      {
        method: "GET",
        path: `channels/${channel}/messages`,
        query: {
          limit: String(input.limit ?? 50),
          before: input.before,
          after: input.after,
          around: input.around,
        },
      },
      { permissions: DISCORD_READ_NEEDS },
      async (data) => {
        const server = await serverNamed(context, input.channel, channel);
        return asList(data).map((message) => messageOut(message, server));
      },
    );
  },
};

function serverOfLink(value: string): string | undefined {
  const server = parseDiscordLink(value)?.server;
  return server && server !== "@me" ? server : undefined;
}

/** The server a channel the call named is in, @me for a direct message: from its link, else from Discord. */
async function serverNamed(
  context: DiscordActionContext,
  value: string,
  channel: string,
): Promise<string | undefined> {
  return parseDiscordLink(value)?.server ?? (await context.serverOf(channel));
}

function linkTo(server: string | undefined, channel: string, message: string) {
  return server && channel && message ? discordMessageLink(server, channel, message) : undefined;
}

const readMessageInput = z.strictObject({
  link: z.string().trim().min(1).max(200).describe("The message's Discord link"),
});
const readMessage: DiscordAction = {
  name: "read_message",
  get label() {
    return m.integrationsDiscordActionReadMessage();
  },
  effect: "reads",
  description:
    // i18n-exempt: words served to the crew, which stay English
    "Reads one message by its link, https://discord.com/channels/<server>/<channel>/<message> (@me for a direct message).",
  input: readMessageInput,
  run: async (context, input: z.infer<typeof readMessageInput>) => {
    const link = parseDiscordLink(input.link);
    // i18n-exempt: words served to the crew, which stay English
    if (!link?.message)
      return refuse(
        "That is not a Discord message link: https://discord.com/channels/<server>/<channel>/<message>.",
      );
    return read(
      context,
      { method: "GET", path: `channels/${link.channel}/messages/${link.message}` },
      { permissions: DISCORD_READ_NEEDS },
      (data) => messageOut(data, link.server),
    );
  },
};

const HAS = ["link", "embed", "poll", "file", "video", "image", "sound", "sticker", "snapshot"];
const searchInput = z.strictObject({
  server: id("server"),
  words: z.string().trim().min(1).max(1024).optional(),
  author: id("author").optional().describe("Only this member's messages"),
  mentions: id("mentions").optional().describe("Only messages that mention this member"),
  channel: channelField.optional().describe("Only this channel or thread"),
  has: z.enum(HAS as [string, ...string[]]).optional(),
  before: z.string().trim().max(40).optional().describe("A date (2026-12-01) or a message id"),
  after: z.string().trim().max(40).optional().describe("A date (2026-12-01) or a message id"),
});
const searchMessages: DiscordAction = {
  name: "search_messages",
  get label() {
    return m.integrationsDiscordActionSearch();
  },
  effect: "reads",
  description:
    // i18n-exempt: words served to the crew, which stay English
    "Searches one server's messages by words, author, a member they mention, channel, what they hold (has), and before or after a date or message id, newest first. Discord adds a message to its search some seconds after it is posted.",
  input: searchInput,
  run: async (context, input: z.infer<typeof searchInput>) => {
    const channel = input.channel === undefined ? undefined : channelOf(input.channel);
    if (input.channel !== undefined && !channel) return refuse(NO_CHANNEL);
    const before = input.before === undefined ? undefined : snowflakeOf(input.before);
    const after = input.after === undefined ? undefined : snowflakeOf(input.after);
    // i18n-exempt: words served to the crew, which stay English
    if ((input.before !== undefined && !before) || (input.after !== undefined && !after))
      return refuse("before and after take a date, such as 2026-12-01, or a message id.");
    const result = await context.request(
      {
        method: "GET",
        path: `guilds/${input.server}/messages/search`,
        query: {
          content: input.words,
          author_id: input.author,
          mentions: input.mentions,
          channel_id: channel,
          has: input.has,
          max_id: before,
          min_id: after,
        },
      },
      { permissions: DISCORD_READ_NEEDS },
    );
    if (!result.ok) return result.answer;
    const found = asRaw(result.data);
    // Discord answers 202 with no results while it builds the server's search.
    // i18n-exempt: words served to the crew, which stay English
    if (!Array.isArray(found.messages))
      return refuse("Discord is still preparing this server's search; try again in a minute.");
    return answer({
      total: found.total_results,
      messages: (found.messages as unknown[]).map((group) =>
        messageOut(Array.isArray(group) ? group[0] : group, input.server),
      ),
    });
  },
};

const threadsInput = z
  .strictObject({
    server: id("server").optional().describe("A server: its active threads"),
    channel: channelField.optional().describe("A channel: its archived public threads"),
  })
  .refine(
    (input) => (input.server === undefined) !== (input.channel === undefined),
    // i18n-exempt: words served to the crew, which stay English
    "Give a server for its active threads, or a channel for its archived ones.",
  );
const listThreads: DiscordAction = {
  name: "list_threads",
  get label() {
    return m.integrationsDiscordActionListThreads();
  },
  effect: "reads",
  description:
    // i18n-exempt: words served to the crew, which stay English
    "Lists a server's active threads (server), or a channel's archived public threads (channel), with each thread's id, name, channel and when it was last active. A thread's id is a channel id: read its messages with read_messages.",
  input: threadsInput,
  run: async (context, input: z.infer<typeof threadsInput>) => {
    const channel = input.channel === undefined ? undefined : channelOf(input.channel);
    if (input.channel !== undefined && !channel) return refuse(NO_CHANNEL);
    return read(
      context,
      input.server
        ? { method: "GET", path: `guilds/${input.server}/threads/active` }
        : { method: "GET", path: `channels/${channel}/threads/archived/public` },
      { permissions: DISCORD_READ_NEEDS },
      (data) =>
        asList(asRaw(data).threads).map((thread) => {
          const meta = asRaw(thread.thread_metadata);
          return {
            id: text(thread.id),
            name: text(thread.name),
            channel: text(thread.parent_id),
            ...(meta.archived === true ? { archived: true } : {}),
            last: text(meta.archive_timestamp),
            messages: thread.message_count,
          };
        }),
    );
  },
};

const memberInput = z.strictObject({ server: id("server"), member: id("member") });
const readMember: DiscordAction = {
  name: "read_member",
  get label() {
    return m.integrationsDiscordActionReadMember();
  },
  effect: "reads",
  description:
    // i18n-exempt: words served to the crew, which stay English
    "Reads one member of a server: their name there, their Discord name, whether a bot, their role ids and when they joined.",
  input: memberInput,
  run: (context, input: z.infer<typeof memberInput>) =>
    read(
      context,
      { method: "GET", path: `guilds/${input.server}/members/${input.member}` },
      undefined,
      (data) => {
        const member = asRaw(data);
        const user = asRaw(member.user);
        return {
          id: text(user.id),
          name: text(member.nick) ?? text(user.global_name) ?? text(user.username),
          username: text(user.username),
          ...(user.bot === true ? { bot: true } : {}),
          roles: member.roles,
          joined: text(member.joined_at),
        };
      },
    ),
};

const pinsInput = z.strictObject({ channel: channelField });
const listPins: DiscordAction = {
  name: "list_pins",
  get label() {
    return m.integrationsDiscordActionListPins();
  },
  effect: "reads",
  // i18n-exempt: words served to the crew, which stay English
  description: "Lists the messages pinned in a channel or thread.",
  input: pinsInput,
  run: async (context, input: z.infer<typeof pinsInput>) => {
    const channel = channelOf(input.channel);
    if (!channel) return refuse(NO_CHANNEL);
    return read(
      context,
      { method: "GET", path: `channels/${channel}/messages/pins` },
      { permissions: DISCORD_READ_NEEDS },
      async (data) => {
        const server = await serverNamed(context, input.channel, channel);
        return asList(asRaw(data).items).map((pin) => ({
          pinned: text(pin.pinned_at),
          ...messageOut(pin.message, server),
        }));
      },
    );
  },
};

const attachmentInput = z.strictObject({
  link: z.string().trim().min(1).max(200).describe("The link of the message that holds it"),
  attachment: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe("The attachment's id or file name; the first one when the message holds one"),
});
/** The most bytes one saved attachment may hold. */
export const ATTACHMENT_MAX = 50 * 1024 * 1024;

const saveAttachment: DiscordAction = {
  name: "save_attachment",
  get label() {
    return m.integrationsDiscordActionSaveAttachment();
  },
  effect: "reads",
  description:
    // i18n-exempt: words served to the crew, which stay English
    "Saves one file attached to a message into your hand-over folder, by the message's link and the attachment's id or file name.",
  delivers: "file",
  input: attachmentInput,
  run: async (context, input: z.infer<typeof attachmentInput>) => {
    const link = parseDiscordLink(input.link);
    // i18n-exempt: words served to the crew, which stay English
    if (!link?.message) return refuse("That is not a Discord message link.");
    const result = await context.request(
      { method: "GET", path: `channels/${link.channel}/messages/${link.message}` },
      { permissions: DISCORD_READ_NEEDS },
    );
    if (!result.ok) return result.answer;
    const files = asList(asRaw(result.data).attachments);
    const wanted = input.attachment;
    const file =
      wanted === undefined
        ? files.length === 1
          ? files[0]
          : undefined
        : files.find((each) => text(each.id) === wanted || text(each.filename) === wanted);
    // i18n-exempt: words served to the crew, which stay English
    if (!file)
      return refuse(
        files.length === 0
          ? "That message holds no attachment."
          : `Name the attachment: ${files.map((each) => `${text(each.filename)} (${text(each.id)})`).join(", ")}.`,
      );
    // A size the message names is checked before anything is fetched.
    if (typeof file.size === "number" && file.size > ATTACHMENT_MAX)
      return refuse(
        // i18n-exempt: words served to the crew, which stay English
        `${text(file.filename)} is ${Math.ceil(file.size / 1024 / 1024)} MB, past the 50 MB save_attachment saves, so nothing was saved. Ask the captain to download it from Discord.`,
      );
    const url = text(file.url) ?? "";
    const fetched = await context.attachment(url);
    const name = text(file.filename) ?? "attachment";
    // i18n-exempt: words served to the crew, which stay English
    return {
      text: `Saved ${name}.`,
      file: {
        name,
        bytes: fetched.bytes,
        ...(text(file.content_type) || fetched.type
          ? { type: text(file.content_type) ?? fetched.type }
          : {}),
      },
    };
  },
};

const contentField = z.string().min(1).max(DISCORD_MESSAGE_MAX);

/** Why nothing reaches or names the person: their team owns the bot, and they have not said which member they are. */
// i18n-exempt: words served to the crew, which stay English
export const DISCORD_WHO_IS_YOU =
  "This bot's application belongs to a Discord team: choose which member is the person on the Discord row in Settings → Integrations first.";

/** The person's direct messages with the bot: Discord opens the channel on the first call and answers the same one after. */
export async function directChannel(
  context: Pick<DiscordActionContext, "you" | "request">,
): Promise<{ ok: true; channel: string } | { ok: false; answer: IntegrationAnswer }> {
  if (!context.you) return { ok: false, answer: refuse(DISCORD_WHO_IS_YOU) };
  const opened = await context.request({
    method: "POST",
    path: "users/@me/channels",
    body: { recipient_id: context.you },
  });
  if (!opened.ok) return opened;
  const channel = text(asRaw(opened.data).id);
  // i18n-exempt: words served to the crew, which stay English
  if (!channel) throw new Error("Discord opened no direct message channel.");
  return { ok: true, channel };
}

/**
 * Discord refuses a bot's direct message (403, 50278 or 50007) when the
 * person shares no server with it or turned off direct messages from that
 * server's members, which no permission of the bot's changes.
 */
// i18n-exempt: words served to the crew, which stay English
const DIRECT_REFUSED =
  "Discord would not let the bot message the person directly: they share no server with the bot, or turned off Allow DMs from other members in this server in that server's Privacy Settings in Discord.";

const sendInput = z
  .strictObject({
    channel: channelField.optional(),
    forum: forumField,
    direct: z
      .literal(true)
      .optional()
      .describe("Send to the person's direct messages with the bot instead of a channel"),
    content: contentField.describe("The message, up to 2,000 characters"),
    reply_to: id("reply_to").optional().describe("A message id in the same channel to reply to"),
    ping: pingField,
  })
  .refine(
    (input) => (input.channel === undefined) !== (input.direct === undefined),
    // i18n-exempt: words served to the crew, which stay English
    "Give a channel, or direct: true for the person's direct messages with the bot.",
  )
  .refine(
    (input) => input.forum === undefined || input.channel !== undefined,
    // i18n-exempt: words served to the crew, which stay English
    "forum goes with channel, the post in it.",
  );
const sendMessage: DiscordAction = {
  name: "send_message",
  get label() {
    return m.integrationsDiscordActionSend();
  },
  effect: "sends",
  description:
    "Posts a message under the bot's name to a channel or thread, or with direct: true to the person's direct messages with the bot; optionally as a reply. It pings only the members named in ping. A yes covers that one channel; for a forum's post, naming its forum as well makes the yes cover every post of that forum and nothing else.",
  earlier:
    // i18n-exempt: the wording a yes kept before was signed with
    "Posts a message under the bot's name to a channel or thread, or with direct: true to the person's direct messages with the bot; optionally as a reply. It pings only the members named in ping. A yes covers that one channel.",
  input: sendInput,
  scope: discordChannelScope,
  run: async (context, input: z.infer<typeof sendInput>) => {
    let channel: string | undefined;
    if (input.direct) {
      const opened = await directChannel(context);
      if (!opened.ok) return opened.answer;
      channel = opened.channel;
    } else channel = channelOf(input.channel ?? "");
    if (!channel) return refuse(NO_CHANNEL);
    if (input.forum !== undefined) {
      const forum = channelOf(input.forum);
      if (!forum) return refuse(NO_FORUM);
      const found = await forumOfPost(context, forum, channel);
      if (!found.ok) return found.answer;
    }
    return read(
      context,
      {
        method: "POST",
        path: `channels/${channel}/messages`,
        body: {
          content: input.content,
          allowed_mentions: allowedMentions(input.ping),
          ...(input.reply_to
            ? { message_reference: { message_id: input.reply_to, fail_if_not_exists: true } }
            : {}),
        },
      },
      input.direct ? { permissions: [], refused: DIRECT_REFUSED } : { permissions: POST },
      async (data) => ({
        sent: messageOut(
          data,
          input.direct ? "@me" : await serverNamed(context, input.channel ?? "", channel),
        ),
      }),
    );
  },
};

const threadInput = z.strictObject({
  channel: channelField,
  name: z.string().trim().min(1).max(100),
  message: id("message").optional().describe("Start the thread from this message in the channel"),
  content: contentField
    .optional()
    .describe("The first message, up to 2,000 characters; a forum post needs one"),
  ping: pingField,
});
const startThread: DiscordAction = {
  name: "start_thread",
  get label() {
    return m.integrationsDiscordActionStartThread();
  },
  effect: "sends",
  description:
    // i18n-exempt: words served to the crew, which stay English
    "Starts a public thread in a channel, from one of its messages or on its own, or a post in a forum channel, with an optional first message under the bot's name. It pings only the members named in ping. A yes covers that one channel.",
  input: threadInput,
  scope: discordChannelScope,
  run: async (context, input: z.infer<typeof threadInput>) => {
    const channel = channelOf(input.channel);
    if (!channel) return refuse(NO_CHANNEL);
    const server = serverOfLink(input.channel);
    // i18n-exempt: Discord's own permission names, in refusals served to the crew
    const needs = { permissions: ["View Channels", "Create Public Threads"] };
    const out = (thread: unknown) => {
      const raw = asRaw(thread);
      const home = text(raw.guild_id) ?? server;
      return {
        id: text(raw.id),
        name: text(raw.name),
        channel: text(raw.parent_id),
        server: home,
        link: home ? `https://discord.com/channels/${home}/${text(raw.id)}` : undefined,
      };
    };
    if (input.message)
      return startedWith(
        context,
        await context.request(
          {
            method: "POST",
            path: `channels/${channel}/messages/${input.message}/threads`,
            body: { name: input.name },
          },
          needs,
        ),
        input,
        out,
      );
    const kind = await context.request({ method: "GET", path: `channels/${channel}` });
    if (!kind.ok) return kind.answer;
    const type = asRaw(kind.data).type as number;
    if (FORUM_TYPES.has(type)) {
      // i18n-exempt: words served to the crew, which stay English
      if (!input.content) return refuse("A forum post needs its first message in content.");
      return read(
        context,
        {
          method: "POST",
          path: `channels/${channel}/threads`,
          body: {
            name: input.name,
            message: { content: input.content, allowed_mentions: allowedMentions(input.ping) },
          },
        },
        // i18n-exempt: Discord's own permission names, in refusals served to the crew
        { permissions: ["View Channels", "Send Messages"] },
        (data) => {
          const { server: _server, ...shown } = out(data);
          return { started: shown };
        },
      );
    }
    // i18n-exempt: words served to the crew, which stay English
    if (THREAD_TYPES.has(type)) return refuse("That is a thread; start one in its channel.");
    return startedWith(
      context,
      await context.request(
        {
          method: "POST",
          path: `channels/${channel}/threads`,
          // An announcement channel's thread is its own type (10); any other channel's public one is 11.
          body: { name: input.name, type: type === 5 ? 10 : 11 },
        },
        needs,
      ),
      input,
      out,
    );
  },
};

/** A thread just started, with its first message when the call gave one. */
async function startedWith(
  context: DiscordActionContext,
  started: DiscordResult,
  input: z.infer<typeof threadInput>,
  out: (thread: unknown) => Record<string, unknown>,
): Promise<IntegrationAnswer> {
  if (!started.ok) return started.answer;
  const thread = out(started.data);
  const { server, ...shown } = thread;
  if (!input.content) return answer({ started: shown });
  const posted = await context.request(
    {
      method: "POST",
      path: `channels/${thread.id}/messages`,
      body: { content: input.content, allowed_mentions: allowedMentions(input.ping) },
    },
    // i18n-exempt: Discord's own permission names, in refusals served to the crew
    { permissions: ["Send Messages in Threads"] },
  );
  // i18n-exempt: words served to the crew, which stay English
  if (!posted.ok)
    return { text: `Started the thread ${JSON.stringify(shown)}, but ${posted.answer.text}` };
  return answer({
    started: shown,
    sent: messageOut(posted.data, typeof server === "string" ? server : undefined),
  });
}

const messageInput = z.strictObject({ channel: channelField, message: id("message") });

/** The bot's own message, or the refusal: an edit or a delete reaches nothing else. */
async function ownMessage(
  context: DiscordActionContext,
  channel: string,
  message: string,
): Promise<IntegrationAnswer | undefined> {
  const found = await context.request(
    { method: "GET", path: `channels/${channel}/messages/${message}` },
    { permissions: DISCORD_READ_NEEDS },
  );
  if (!found.ok) return found.answer;
  // i18n-exempt: words served to the crew, which stay English
  if (text(asRaw(asRaw(found.data).author).id) !== context.bot)
    return {
      text: "That message is not the bot's own: the bot edits and deletes only its own messages.",
      refused: "refused",
    };
  return undefined;
}

const reactionInput = z.strictObject({
  channel: channelField,
  message: id("message"),
  emoji: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe("A Unicode emoji (👍), or a server's own emoji as name:id"),
});
const addReaction: DiscordAction = {
  name: "add_reaction",
  get label() {
    return m.integrationsDiscordActionReact();
  },
  effect: "changes",
  // i18n-exempt: words served to the crew, which stay English
  description: "Adds the bot's reaction to a message.",
  input: reactionInput,
  run: async (context, input: z.infer<typeof reactionInput>) => {
    const channel = channelOf(input.channel);
    if (!channel) return refuse(NO_CHANNEL);
    return read(
      context,
      {
        method: "PUT",
        path: `channels/${channel}/messages/${input.message}/reactions/${encodeURIComponent(input.emoji)}/@me`,
      },
      // i18n-exempt: Discord's own permission names, in refusals served to the crew
      { permissions: ["Read Message History", "Add Reactions"] },
      // i18n-exempt: words served to the crew, which stay English
      () => ({ reacted: input.emoji }),
    );
  },
};

const editInput = z.strictObject({
  channel: channelField,
  message: id("message"),
  content: contentField.describe("The new words, up to 2,000 characters"),
  ping: pingField,
});
const editMessage: DiscordAction = {
  name: "edit_message",
  get label() {
    return m.integrationsDiscordActionEdit();
  },
  effect: "changes",
  description:
    // i18n-exempt: words served to the crew, which stay English
    "Replaces the words of a message the bot sent. It pings only the members named in ping.",
  input: editInput,
  run: async (context, input: z.infer<typeof editInput>) => {
    const channel = channelOf(input.channel);
    if (!channel) return refuse(NO_CHANNEL);
    const refused = await ownMessage(context, channel, input.message);
    if (refused) return refused;
    return read(
      context,
      {
        method: "PATCH",
        path: `channels/${channel}/messages/${input.message}`,
        body: { content: input.content, allowed_mentions: allowedMentions(input.ping) },
      },
      { permissions: POST },
      async (data) => ({
        edited: messageOut(data, await serverNamed(context, input.channel, channel)),
      }),
    );
  },
};

const deleteMessage: DiscordAction = {
  name: "delete_message",
  get label() {
    return m.integrationsDiscordActionDelete();
  },
  effect: "changes",
  destructive: true,
  description:
    // i18n-exempt: words served to the crew, which stay English
    "Deletes a message the bot sent. It cannot be undone, and each delete asks on its own.",
  input: messageInput,
  scope: deleteScope,
  run: async (context, input: z.infer<typeof messageInput>) => {
    const channel = channelOf(input.channel);
    if (!channel) return refuse(NO_CHANNEL);
    const refused = await ownMessage(context, channel, input.message);
    if (refused) return refused;
    return read(
      context,
      { method: "DELETE", path: `channels/${channel}/messages/${input.message}` },
      { permissions: DISCORD_READ_NEEDS },
      // i18n-exempt: words served to the crew, which stay English
      () => ({ deleted: input.message }),
    );
  },
};

/** Every action a Discord row offers, in the order Settings lists them. */
export const DISCORD_ACTIONS: readonly DiscordAction[] = [
  listServers,
  listChannels,
  readMessages,
  readMessage,
  searchMessages,
  listThreads,
  readMember,
  listPins,
  saveAttachment,
  sendMessage,
  startThread,
  addReaction,
  editMessage,
  deleteMessage,
];

/**
 * What the crew reads about a Discord row before its actions: how a link
 * names a server, channel and message, that a thread's link is its own
 * channel, and that every post shows under the bot's name.
 */
// i18n-exempt: words served to the crew, which stay English
export const DISCORD_ABOUT =
  "Discord, through the person's own bot: every read and post is the bot's, and every post shows under the bot's name, not the person's. The bot reads only the servers it was added to and the channels it is let into. " +
  "A Discord link, https://discord.com/channels/<server>/<channel>/<message>, names the server, the channel and the message by their ids; @me in place of the server is a direct message. " +
  "A thread is its own channel: its link is https://discord.com/channels/<server>/<thread>, and read_messages reads it by that id. " +
  "A send names its channel, a thread or direct: true for the person's direct messages with the bot; a yes to send covers that one channel, or, when a send to a forum's post names its forum as well, every post of that forum. A post pings only the members its ping names.";

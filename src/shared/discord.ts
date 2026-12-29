/**
 * Discord through a bot of the person's own (docs/integrations.md,
 * "Discord"): Discord's terms forbid automating a person's own account, and
 * a bot shared by everyone would hold one token for every person's servers,
 * so each person makes an application in Discord's Developer Portal, pastes
 * its bot token once, and the crew reads and posts as that bot in the
 * servers the person adds it to.
 */

/** The name a Discord row takes from the setup; a second bot's row takes another. */
// i18n-exempt: a name, Discord's own in every language
export const DISCORD_NAME = "Discord";

/** Discord's REST API, the only address the binding sends the bot token to. */
export const DISCORD_API = "https://discord.com/api/v10/";

/** Where a message's attachments are served; a save reaches nothing else, and sends no token there. */
export const DISCORD_CDN = "https://cdn.discordapp.com/";

/** The Developer Portal's list of the person's applications, where the setup's first step opens. */
export const DISCORD_APPLICATIONS_PAGE = "https://discord.com/developers/applications";

/** Discord's snowflake: a decimal id of up to 20 digits, for a server, channel, message, member or application. */
export const DISCORD_ID = /^\d{1,20}$/;

/** Whether a value is written as a Discord id. */
export function isDiscordId(value: string): boolean {
  return DISCORD_ID.test(value);
}

/** One application's Bot page, where Message Content Intent and Public Bot are switched. */
export function discordBotPage(application: string): string {
  return `${DISCORD_APPLICATIONS_PAGE}/${application}/bot`;
}

/**
 * The 8 permissions the invite link asks for, by Discord's bit for each:
 * View Channels (1 << 10), Send Messages (1 << 11), Embed Links (1 << 14),
 * Attach Files (1 << 15), Read Message History (1 << 16), Add Reactions
 * (1 << 6), Create Public Threads (1 << 35) and Send Messages in Threads
 * (1 << 38). Moderation, roles, channel and server settings, invites,
 * webhooks and voice stay off, as they are off the action table.
 */
export const DISCORD_PERMISSION_BITS = {
  viewChannel: 1n << 10n,
  sendMessages: 1n << 11n,
  embedLinks: 1n << 14n,
  attachFiles: 1n << 15n,
  readMessageHistory: 1n << 16n,
  addReactions: 1n << 6n,
  createPublicThreads: 1n << 35n,
  sendMessagesInThreads: 1n << 38n,
} as const;

/** The invite link's `permissions`, the 8 bits above together. */
export const DISCORD_PERMISSIONS = Object.values(DISCORD_PERMISSION_BITS).reduce(
  (all, bit) => all | bit,
  0n,
);

/**
 * The link that adds the bot to a server: Discord's own server picker, which
 * lists the servers where the person may Manage Server.
 */
export function discordInvite(application: string): string {
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", application);
  url.searchParams.set("scope", "bot");
  url.searchParams.set("permissions", DISCORD_PERMISSIONS.toString());
  return url.href;
}

/**
 * The application flags that say Message Content Intent is on: 1 << 18 for a
 * bot in 100 or more servers that Discord approved, 1 << 19 for one under
 * that limit whose owner switched it on.
 */
export const DISCORD_MESSAGE_CONTENT_FLAGS = (1 << 18) | (1 << 19);

/** Whether an application's flags say its bot may read message words. */
export function messageContentOn(flags: number): boolean {
  return (flags & DISCORD_MESSAGE_CONTENT_FLAGS) !== 0;
}

/** The label Discord's words reach every agent under (docs/integrations.md, "Data from outside"). */
export const DISCORD_DATA_FENCE = "discord-data";

/** The longest message Discord takes from a bot, in characters. */
export const DISCORD_MESSAGE_MAX = 2000;

/** The most messages one read of a channel answers. */
export const DISCORD_READ_MAX = 100;

/** What a Discord link names: a server (or the person's direct messages), a channel, and maybe a message. */
export type DiscordLink = { server: string | "@me"; channel: string; message?: string };

const LINK_HOSTS = new Set([
  "discord.com",
  "www.discord.com",
  "ptb.discord.com",
  "canary.discord.com",
  "discordapp.com",
  "www.discordapp.com",
]);

/**
 * Read a Discord link, `https://discord.com/channels/<server>/<channel>/<message>`,
 * with `@me` for direct messages; a thread's link names the thread as its
 * channel. Undefined for anything else.
 */
export function parseDiscordLink(link: string): DiscordLink | undefined {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || !LINK_HOSTS.has(url.hostname) || url.username || url.password)
    return undefined;
  const parts = url.pathname.split("/").filter((part) => part !== "");
  if (parts[0] !== "channels" || parts.length < 3 || parts.length > 4) return undefined;
  const [, server = "", channel = "", message] = parts;
  if (server !== "@me" && !isDiscordId(server)) return undefined;
  if (!isDiscordId(channel)) return undefined;
  if (message !== undefined && !isDiscordId(message)) return undefined;
  return { server, channel, ...(message !== undefined ? { message } : {}) };
}

/** A message's link, as Discord's own Copy Message Link writes it. */
export function discordMessageLink(server: string | undefined, channel: string, message: string) {
  return `https://discord.com/channels/${server ?? "@me"}/${channel}/${message}`;
}

import { type IntegrationAnswer, IntegrationOutcomeUnknown } from "../../binding";

/**
 * One request to Discord's REST API as a Discord row's bot
 * (docs/integrations.md, "Discord"), and how Discord's refusals reach the
 * caller: a 429 holds that route, or with Discord's `global` the whole row,
 * for the `retry_after` it names (a minute when it names none), and a call
 * before then is refused without reaching Discord; a 401 signs the row out
 * at once, so nothing more is sent with a token Discord refused, far from
 * Discord's limit of 10,000 refused requests in 10 minutes; a 403 answers
 * Discord's own code and words with the permission the action needs.
 */

export type DiscordMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/** A request by its path under `https://discord.com/api/v10/`, with no leading slash. */
export type DiscordCall = {
  method: DiscordMethod;
  path: string;
  /** A list goes as its field repeated, as Discord reads an array in a query. */
  query?: Readonly<Record<string, string | readonly string[] | undefined>>;
  body?: unknown;
};

/** Sends one checked request with the row's token: the `discord-bot` broker in the app. */
export type DiscordSend = (connection: string, call: DiscordCall) => Promise<Response>;

/** The request never left for Discord, such as when Secrets could not lend the token: nothing ran. */
export class DiscordNotSent extends Error {}

/** The wait when Discord says 429 with no `retry_after` it can be read from. */
export const DISCORD_WAIT_UNSAID_MS = 60_000;

/**
 * The route a 429 holds, as Discord groups its limits: the method and the
 * path with every id replaced, except the channel's or server's id that
 * leads it, which Discord limits on its own.
 */
export function discordRoute(call: Pick<DiscordCall, "method" | "path">): string {
  const parts = call.path.split("/");
  const major = parts[0] === "channels" || parts[0] === "guilds" ? 1 : -1;
  return `${call.method} ${parts
    .map((part, index) => (index !== major && /^\d+$/.test(part) ? ":id" : part))
    .join("/")}`;
}

/**
 * When each row and route may reach Discord again. The holds live in
 * memory: a restart forgets them, and Discord says again if it must.
 */
export class DiscordHolds {
  private readonly routes = new Map<string, number>();
  private readonly rows = new Map<string, number>();

  constructor(private readonly now: () => number) {}

  /** When a call on this route may go, or undefined when it may go now. */
  heldUntil(connection: string, route: string): number | undefined {
    const at = Math.max(
      this.live(this.rows, connection) ?? 0,
      this.live(this.routes, JSON.stringify([connection, route])) ?? 0,
    );
    return at > 0 ? at : undefined;
  }

  hold(connection: string, route: string, ms: number, global: boolean): number {
    const until = this.now() + ms;
    if (global) this.rows.set(connection, until);
    else this.routes.set(JSON.stringify([connection, route]), until);
    return until;
  }

  /** A row signed in again, or removed, holds nothing. */
  forget(connection: string): void {
    this.rows.delete(connection);
    for (const key of [...this.routes.keys()])
      if ((JSON.parse(key) as string[])[0] === connection) this.routes.delete(key);
  }

  private live(map: Map<string, number>, key: string): number | undefined {
    const at = map.get(key);
    if (at === undefined) return undefined;
    if (at > this.now()) return at;
    map.delete(key);
    return undefined;
  }
}

/** Discord's own error body: its JSON code and words. */
type DiscordError = { code?: unknown; message?: unknown; retry_after?: unknown; global?: unknown };

export type DiscordReach = {
  send: DiscordSend;
  holds: DiscordHolds;
  /** Whether the row's token was refused, so nothing is sent until a new one is pasted. */
  signedOut: (connection: string) => boolean;
  /** Discord refused the row's token: keep it signed out. */
  refused: (connection: string) => void;
};

export type DiscordResult = { ok: true; data: unknown } | { ok: false; answer: IntegrationAnswer };

/**
 * What an action needs of the bot in Discord, named in a 403's answer, or
 * the words that say why Discord refuses it when no permission would help.
 */
export type DiscordNeeds = { permissions: readonly string[]; refused?: string };

// i18n-exempt: words served to the crew, which stay English
export const DISCORD_SIGNED_OUT =
  "Discord refused this bot's token, so nothing is sent to Discord with it. In Discord's Developer Portal, press Reset Token on the bot's page, then paste the new token on the Discord row in Settings → Integrations.";

/**
 * Send one request and read Discord's answer. A request that changes or
 * sends something and fails after it left (a dropped connection, a server
 * error) throws `IntegrationOutcomeUnknown`, since whether Discord acted is
 * not known.
 */
export async function discordRequest(
  reach: DiscordReach,
  connection: string,
  call: DiscordCall,
  needs?: DiscordNeeds,
): Promise<DiscordResult> {
  // i18n-exempt: words served to the crew, which stay English
  if (reach.signedOut(connection)) return refusal(DISCORD_SIGNED_OUT);
  const route = discordRoute(call);
  const held = reach.holds.heldUntil(connection, route);
  // i18n-exempt: words served to the crew, which stay English
  if (held !== undefined)
    return refusal(
      `Discord asked this bot to wait: ${route} runs again after ${new Date(held).toISOString()}. Nothing ran; call it again after then.`,
    );
  const changes = call.method !== "GET";
  let response: Response;
  try {
    response = await reach.send(connection, call);
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    // i18n-exempt: words served to the crew, which stay English
    if (changes && !(error instanceof DiscordNotSent))
      throw new IntegrationOutcomeUnknown(`Discord could not be reached: ${said}`);
    throw new Error(`Discord could not be reached: ${said}`);
  }
  const text = await response.text().catch(() => "");
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (response.ok) return { ok: true, data };
  const error = (data && typeof data === "object" ? data : {}) as DiscordError;
  const said = discordSaid(error);
  if (response.status === 429) {
    // A missing value is no wait Discord said: Number(null) would read it as zero.
    const wait = error.retry_after ?? response.headers.get("retry-after");
    const seconds = wait === null || wait === undefined || wait === "" ? Number.NaN : Number(wait);
    const global =
      error.global === true || response.headers.get("x-ratelimit-global")?.toLowerCase() === "true";
    const until = reach.holds.hold(
      connection,
      route,
      Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds * 1000) : DISCORD_WAIT_UNSAID_MS,
      global,
    );
    // i18n-exempt: words served to the crew, which stay English
    return refusal(
      `Discord asked this bot to wait${global ? "" : ` on ${route}`}: it runs again after ${new Date(until).toISOString()}. Nothing ran; call it again after then.`,
    );
  }
  if (response.status === 401) {
    reach.refused(connection);
    return refusal(DISCORD_SIGNED_OUT);
  }
  if (response.status === 403) {
    const permissions = needs?.refused
      ? ` ${needs.refused}`
      : needs?.permissions.length
        ? // i18n-exempt: words served to the crew, which stay English
          ` This needs the bot's ${listed(needs.permissions)} permission${needs.permissions.length > 1 ? "s" : ""} there; someone who manages the server can give them to the bot's role or in the channel's settings.`
        : "";
    // i18n-exempt: words served to the crew, which stay English
    return refusal(`Discord refused it (403${said}).${permissions}`);
  }
  // i18n-exempt: words served to the crew, which stay English
  const words = `Discord answered ${response.status}${said}.`;
  if (response.status >= 500 && changes) throw new IntegrationOutcomeUnknown(words);
  if (response.status >= 500) throw new Error(words);
  return { ok: false, answer: { text: words, refused: "invalid" } };
}

function refusal(text: string): DiscordResult {
  return { ok: false, answer: { text, refused: "refused" } };
}

/** `, <code>: <message>` from Discord's error, or nothing when it said neither. */
function discordSaid(error: DiscordError): string {
  const code = typeof error.code === "number" ? String(error.code) : undefined;
  const message = typeof error.message === "string" ? error.message.slice(0, 300) : undefined;
  if (code && message) return `, ${code}: ${message}`;
  return code ? `, ${code}` : message ? `, ${message}` : "";
}

function listed(names: readonly string[]): string {
  return names.length <= 1
    ? (names[0] ?? "")
    : // i18n-exempt: joins Discord's permission names in refusals served to the crew
      `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

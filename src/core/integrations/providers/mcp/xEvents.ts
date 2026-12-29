import type { CustomNetworkMode } from "../../../pi/customApiPolicy";
import {
  type IntegrationEventItem,
  type IntegrationEventSpec,
  type IntegrationLook,
  PlaceError,
} from "../../binding";
import { heldApiFetch, type McpFetch, type McpResolver } from "./guardedFetch";
import { retryAfterMs } from "./slack";

/**
 * What an X row tells (docs/integrations.md, "X's events"): a post by
 * someone else that mentions the person signed in, looked for through X's
 * API v2 with the row's own sign-in, the key X's MCP server takes. X's
 * push events (its Account Activity and filtered stream) send to an
 * address on the internet, so the events would pass through someone
 * else's server; a look from this computer needs none.
 *
 * Each item is one post by its id, told once. Its summary names the post,
 * its author's handle and id, the time and the post's link, never its
 * words: whoever reads it reads the post through the row's own read
 * action, under its rule. The person's own posts are left out, since every
 * post of the crew is the person's too, and a rule that answers a mention
 * would otherwise hear its own answer.
 */

export const X_MENTIONED = "mentioned";

/** X's API v2; the looks reach nothing else there. */
export const X_API = "https://api.x.com/2/";

/** How long a look waits for one answer from X. */
const ANSWER_MS = 30_000;
/**
 * Pages one look reads, 100 posts each, X's most: X lists only a person's
 * 800 newest mentions, so more pages could find nothing older.
 */
const PAGES = 8;
const PAGE_SIZE = 100;
/** The fewest posts X lists on a page, which a first look asks for. */
const FIRST_PAGE = 5;
/**
 * A first look with no mention yet listens from this far before this
 * computer's clock, which may run ahead of X's: a mention X stamps just
 * before the look but lists just after it is still told.
 */
export const CLOCK_SLACK_MS = 60_000;

/** An X handle as X writes one: up to 15 letters, digits and underscores. */
const HANDLE = /^[A-Za-z0-9_]{1,15}$/;
/** An X post's or person's id: X's decimal snowflake. */
const ID = /^\d{1,19}$/;

// i18n-exempt: the agents' names and words for the event and its field; Settings shows the catalog's words
export const X_EVENTS: readonly IntegrationEventSpec[] = [
  {
    name: X_MENTIONED,
    label: "Someone mentions you",
    description:
      "Someone other than the person signed in posts on X naming their @handle: a post, a reply or a quote. With from (an X handle, such as @handle), only that person's posts. Told once per post. The summary names the post's id, its author's handle and id, the time and the post's link, never its words: read the post with get_posts_by_id. Each post a look reads spends the person's X credits.",
    every: 5,
    filters: [{ name: "from", label: "From (an X handle, such as @handle, empty for anyone)" }],
    checkFilter: (filter) => {
      const from = filter?.from?.trim() ?? "";
      return from === "" || handleOf(from)
        ? undefined
        : // i18n-exempt: a refusal served to the agent saving the rule, which reads English
          "from takes an X handle, such as @handle, or nothing for anyone.";
    },
  },
];

export function isXEvent(event: string): boolean {
  return X_EVENTS.some((spec) => spec.name === event);
}

/** A handle as a rule may name it, with or without its @, or as its profile link; without the @. */
export function handleOf(text: string): string | undefined {
  let said = text.trim();
  const link = /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/([^/?#]+)\/?$/i.exec(said);
  if (link?.[1]) said = link[1];
  said = said.replace(/^@/, "");
  return HANDLE.test(said) ? said : undefined;
}

/** Two post ids in order, compared exactly, since a double cannot hold nineteen digits. */
export function idAfter(a: string, b: string): boolean {
  return BigInt(a) > BigInt(b);
}

/** X's epoch, the moment a snowflake's time counts from. */
const X_EPOCH_MS = 1_288_834_974_657;

/** When X made a post, read from its id. */
function msOfId(id: string): number {
  return Number(BigInt(id) >> 22n) + X_EPOCH_MS;
}

/**
 * Where row `id`'s looks reach X's API: X's own, or beside the stand-in X
 * an unpackaged run names in X's place.
 */
export function xApiReach(
  standIn: string | undefined,
  network: (id: string) => CustomNetworkMode,
  resolve?: McpResolver,
): XLookOptions["reach"] {
  const base = standIn ? new URL("/2/", standIn).href : X_API;
  // i18n-exempt: a service's name
  return (id) => ({ base, fetch: heldApiFetch(base, network(id), "X", resolve) });
}

/** A look could not read X; the words say why, and the rule keeps its place. */
export class XLookError extends PlaceError {}

export type XLookOptions = {
  now: () => number;
  /** The row's name, for the words a refusal says. */
  name: (id: string) => string;
  /** The @handle the row signed in as, which keys the id read once from X. */
  account: (id: string) => string | null | undefined;
  /** The API fetch for row `id`, and where the API is. */
  reach: (id: string) => { fetch: McpFetch; base: string };
  /**
   * The row's key: `token` renews it near its end, `onUnauthorized` once
   * X refused it. Undefined for a row already signed out, which asks for
   * nothing, not even a renewal, until the person signs in again.
   */
  auth: (id: string) =>
    | {
        token: () => Promise<string | undefined>;
        // Its argument is the MCP client's context, which a renewal here does not read.
        onUnauthorized?: (...context: never[]) => Promise<void>;
      }
    | undefined;
  /** The row's sign-in ended: its error, the row turned signed out. */
  signedOut: (id: string) => Error;
  /** X answered 402: the row's credits ran out; the words a look fails with. */
  ranOut: (id: string) => string;
  /** X answered a request of the row's: a credits mark clears. */
  through: (id: string) => void;
};

type XPost = { id?: unknown; author_id?: unknown; created_at?: unknown };
type XUser = { id?: unknown; username?: unknown };
export type XMentionFound = { id: string; author: string; handle?: string; at: number };

export function xEventLooks(options: XLookOptions) {
  /** When each row looks again after X answered it 429. */
  const waits = new Map<string, number>();
  /** Who each row signed in as on X, by the @handle the row keeps. */
  const me = new Map<string, { account: string; user: string }>();

  const waitWords = (id: string, until: number) =>
    // i18n-exempt: words served to the agents, which stay English
    `X asked ${options.name(id)}'s mention look to wait: it looks again after ${new Date(until).toISOString()}.`;

  const call = async (
    id: string,
    path: string,
    params: Record<string, string | number>,
  ): Promise<Record<string, unknown>> => {
    const held = waits.get(id);
    if (held !== undefined && held > options.now()) throw new XLookError(waitWords(id, held));
    for (let attempt = 0; ; attempt += 1) {
      const auth = options.auth(id);
      const token = auth ? await auth.token() : undefined;
      if (!token) throw options.signedOut(id);
      const { fetch, base } = options.reach(id);
      const url = new URL(path, base);
      for (const [field, value] of Object.entries(params))
        url.searchParams.set(field, String(value));
      const response = await fetch(url.href, {
        method: "GET",
        // i18n-exempt: the HTTP authorization scheme's own name
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(ANSWER_MS),
      });
      const answer = (await response.json().catch(() => undefined)) as
        | Record<string, unknown>
        | undefined;
      if (response.status === 429) {
        const until = options.now() + waitMs(response.headers, options.now());
        waits.set(id, until);
        throw new XLookError(waitWords(id, until));
      }
      if (response.status === 402) throw new XLookError(options.ranOut(id));
      if (response.status === 401) {
        if (attempt > 0) throw options.signedOut(id);
        me.delete(id);
        await options.auth(id)?.onUnauthorized?.();
        continue;
      }
      if (response.ok && answer) {
        options.through(id);
        return answer;
      }
      throw refusalOf(options.name(id), path, answer, response.status);
    }
  };

  const whoAmI = async (id: string): Promise<string> => {
    const account = options.account(id) ?? "";
    const known = me.get(id);
    if (known && known.account === account) return known.user;
    const answer = await call(id, "users/me", {});
    const user = (answer.data as XUser | undefined)?.id;
    if (typeof user !== "string" || !ID.test(user))
      throw new XLookError(`X did not say who ${options.name(id)} is signed in as.`);
    me.set(id, { account, user });
    return user;
  };

  const lookMentions = async (
    id: string,
    cursor: string | null,
    filter: Record<string, string> | undefined,
  ): Promise<IntegrationLook> => {
    const said = filter?.from?.trim() ?? "";
    const from = said ? handleOf(said)?.toLowerCase() : undefined;
    if (said && !from) throw new XLookError("from takes an X handle, such as @handle.");
    const user = await whoAmI(id);
    const path = `users/${user}/mentions`;
    const fields = {
      "tweet.fields": "author_id,created_at",
      expansions: "author_id",
      "user.fields": "username",
    };
    const place = placeOf(cursor);
    if (!place) {
      // The newest mention X lists is where the rule listens from; X's clock counts, not this one's.
      const answer = await call(id, path, { max_results: FIRST_PAGE, ...fields });
      const newest = postsOf(answer).reduce<string | undefined>(
        (latest, post) => (latest === undefined || idAfter(post.id, latest) ? post.id : latest),
        undefined,
      );
      return {
        cursor:
          newest ??
          new Date(options.now() - CLOCK_SLACK_MS).toISOString().replace(/\.\d{3}Z$/, "Z"),
        items: [],
        ...(cursor !== null ? { resynced: true } : {}),
      };
    }
    const posts: { id: string; author?: string; created?: unknown }[] = [];
    const handles = new Map<string, string>();
    let next = "";
    for (let page = 0; page < PAGES; page += 1) {
      const answer = await call(id, path, {
        max_results: PAGE_SIZE,
        ...("since" in place ? { since_id: place.since } : { start_time: place.from }),
        ...fields,
        ...(next ? { pagination_token: next } : {}),
      });
      posts.push(...postsOf(answer));
      const users = ((answer.includes as { users?: XUser[] } | undefined)?.users ?? []).filter(
        (one): one is { id: string; username: string } =>
          typeof one.id === "string" && typeof one.username === "string",
      );
      for (const one of users) if (HANDLE.test(one.username)) handles.set(one.id, one.username);
      const meta = answer.meta as { next_token?: unknown } | undefined;
      next = typeof meta?.next_token === "string" ? meta.next_token : "";
      if (!next) break;
    }
    const after = "since" in place ? place.since : undefined;
    const found = new Map<string, XMentionFound>();
    let newest = after;
    for (const post of posts) {
      if (after !== undefined && !idAfter(post.id, after)) continue;
      if (newest === undefined || idAfter(post.id, newest)) newest = post.id;
      if (found.has(post.id) || post.author === user) continue;
      const handle = post.author ? handles.get(post.author) : undefined;
      if (from !== undefined && handle?.toLowerCase() !== from) continue;
      const created = typeof post.created === "string" ? Date.parse(post.created) : Number.NaN;
      found.set(post.id, {
        id: post.id,
        author: post.author ?? "",
        ...(handle ? { handle } : {}),
        at: Number.isFinite(created) ? created : msOfId(post.id),
      });
    }
    const told = [...found.values()].sort((a, b) => (idAfter(a.id, b.id) ? 1 : -1));
    return {
      cursor: newest ?? (cursor as string),
      items: told.map(xMentionItem),
    };
  };

  return {
    events: X_EVENTS,
    look: (
      id: string,
      event: string,
      cursor: string | null,
      filter?: Record<string, string>,
    ): Promise<IntegrationLook> => {
      if (event === X_MENTIONED) return lookMentions(id, cursor, filter);
      throw new XLookError(`${options.name(id)} tells of nothing called ${event}.`);
    },
  };
}

/** A look's cursor: the newest mention told, or, before any, the moment the rule listens from. */
function placeOf(cursor: string | null): { since: string } | { from: string } | undefined {
  if (cursor === null) return undefined;
  if (ID.test(cursor)) return { since: cursor };
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(cursor) &&
    Number.isFinite(Date.parse(cursor))
    ? { from: cursor }
    : undefined;
}

function postsOf(
  answer: Record<string, unknown>,
): { id: string; author?: string; created?: unknown }[] {
  const data = Array.isArray(answer.data) ? (answer.data as XPost[]) : [];
  return data.flatMap((post) =>
    typeof post.id === "string" && ID.test(post.id)
      ? [
          {
            id: post.id,
            ...(typeof post.author_id === "string" && ID.test(post.author_id)
              ? { author: post.author_id }
              : {}),
            created: post.created_at,
          },
        ]
      : [],
  );
}

/**
 * How long X asked a look to wait: its Retry-After when it sends one, and
 * otherwise its `x-rate-limit-reset`, the moment in seconds its window
 * opens again, which is what X's API sends with a 429.
 */
function waitMs(headers: Headers, now: number): number {
  const said = headers.get("retry-after");
  if (said?.trim()) return retryAfterMs(said, now);
  const reset = Number(headers.get("x-rate-limit-reset") ?? "");
  if (Number.isFinite(reset) && reset > 0) return Math.max(reset * 1000 - now, 0);
  return retryAfterMs(null, now);
}

/** One item: its id is the post's; its summary says who, which post, when and the link. */
export function xMentionItem(found: XMentionFound): IntegrationEventItem {
  // i18n-exempt: summary words served to the agents, which stay English
  const someone = found.author ? `The X user ${found.author}` : "Someone";
  const who = found.handle ? `@${found.handle} (${found.author})` : someone;
  const link = found.handle
    ? `https://x.com/${found.handle}/status/${found.id}`
    : `https://x.com/i/web/status/${found.id}`;
  return {
    id: found.id,
    // i18n-exempt: a summary served to the agents, which stays English
    summary: `${who} mentioned you on X in the post ${found.id} at ${new Date(found.at).toISOString()}: ${link}`,
  };
}

/** Why X refused a look, in words that say what to do. */
function refusalOf(
  name: string,
  path: string,
  answer: Record<string, unknown> | undefined,
  status: number,
): XLookError {
  const title = typeof answer?.title === "string" ? answer.title : "";
  const detail = typeof answer?.detail === "string" ? answer.detail : "";
  const said = title ? `${title}${detail ? ` (${detail})` : ""}.` : "";
  if (status === 403) {
    // i18n-exempt: words served to the agents, which stay English
    const own = `X refused ${name}'s ${path}. The app needs the Pay-per-use package and the tweet.read and users.read permissions; sign in again in Settings → Integrations.`;
    // i18n-exempt: words served to the agents, which stay English
    return said ? new XLookError(`${own} ${said}`, said) : new XLookError(own);
  }
  // i18n-exempt: words served to the agents, which stay English
  if (said) return new XLookError(`X refused ${path} with status ${status}: ${said}`, said);
  // i18n-exempt: words served to the agents, which stay English
  return new XLookError(`X answered ${path} with status ${status}.`);
}

import { cutText } from "@shared/textCut";
import type { ForgeApiResponse } from "../../api";
import { ForgeAllowanceSpent, ForgeBaseMoved, ForgeError, HOST_WAIT_FLOOR_MS } from "../../forge";

/**
 * GitHub's words for its secondary limit, which it may send with calls left
 * and no retry-after, as in this refusal of a read: "You have exceeded a
 * secondary rate limit. Please wait a few minutes before you try again."
 */
const SECONDARY_WORDS = /\bsecondary rate limit\b/i;

/** What a 403 or 429 from GitHub says about its rate limit. */
type LimitFacts = {
  status: number;
  /** `x-ratelimit-remaining` is 0: no calls are left this hour. */
  spent: boolean;
  /** `x-ratelimit-reset`, in epoch milliseconds, when GitHub sent one. */
  resetAt: number | undefined;
  /** `retry-after` as an instant in epoch milliseconds, when GitHub sent one. */
  retryAt: number | undefined;
  /** The answer's own message. */
  said: string;
};

/**
 * When GitHub said to call again after refusing a call for its rate limit;
 * undefined for any other answer. Its rate-limit page: "If the retry-after
 * response header is present, you should not retry your request until
 * after that many seconds has elapsed. If the x-ratelimit-remaining header
 * is 0, you should not make another request until after the time specified
 * by the x-ratelimit-reset header. Otherwise, wait for at least one
 * minute." Where it names both, the later holds, so no call goes before
 * either. GitHub answers 429 only for a rate limit; a 403 is one only when
 * it says so, and is otherwise a refusal of what was asked.
 */
function limitedUntil(facts: LimitFacts, now: number): number | undefined {
  if (facts.status !== 403 && facts.status !== 429) return undefined;
  if (
    facts.status === 403 &&
    !facts.spent &&
    facts.retryAt === undefined &&
    !SECONDARY_WORDS.test(facts.said)
  )
    return undefined;
  const named = [facts.retryAt, facts.spent ? facts.resetAt : undefined].filter(
    (at): at is number => at !== undefined,
  );
  return named.length > 0 ? Math.max(...named) : now + HOST_WAIT_FLOOR_MS;
}

/**
 * GitHub's `retry-after` as the instant it names: whole seconds from now,
 * as GitHub documents it, or an HTTP date; undefined when absent or
 * unreadable.
 */
export function retryAfterAt(header: string | null, now: number): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return now + Number(value) * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : at;
}

/**
 * A `retry-after` in whole seconds from now, from either form
 * (`retryAfterAt`), as `ForgeApiResponse.retryAfterSeconds` carries it;
 * null when absent, unreadable or past.
 */
export function retryAfterSecondsOf(header: string | null, now: number): number | null {
  const at = retryAfterAt(header, now);
  const seconds = at === undefined ? 0 : Math.ceil((at - now) / 1000);
  return seconds > 0 ? seconds : null;
}

/** `x-ratelimit-reset` (epoch seconds) in epoch milliseconds, when it is one. */
function resetOf(header: string | null | undefined): number | undefined {
  const reset = Number(header);
  return header && Number.isFinite(reset) && reset > 0 ? reset * 1000 : undefined;
}

/** The host's answer in a sentence, with the message it gave; `place` names the host. */
function answerWords(
  status: number,
  method: string,
  path: string,
  text: string,
  place = "GitHub",
): { said: string; what: string } {
  let said = "";
  try {
    const answer = JSON.parse(text) as { message?: string; errors?: unknown };
    said = answer.message ?? "";
    // GitHub's 400 for a header it refuses (such as an API version it does
    // not support) says only "Bad Request" and gives its reason in `errors`.
    if (/^Bad Request$/i.test(said) && typeof answer.errors === "string" && answer.errors)
      said = `${said}: ${cutText(answer.errors, 300)}`;
  } catch {
    said = cutText(text, 200);
  }
  const what = `${place} answered ${status} to ${method} ${path.split("?")[0]}${said ? `: ${said}` : ""}`;
  return { said, what };
}

function allowanceSpent(facts: LimitFacts, what: string, now: number) {
  const until = limitedUntil(facts, now);
  if (until === undefined) return undefined;
  // A secondary limit's own message says why; a spent allowance's may not.
  return new ForgeAllowanceSpent(
    until,
    facts.spent ? `${what} (the hourly allowance is spent)` : what,
  );
}

/**
 * A raw API answer (`ForgeApi.call`, which answers every status) that its
 * host refused for its rate limit, as the wait a timed read keeps; `place`
 * names the host in its words (`ForgeApi.place`). Undefined for any other
 * answer.
 */
export function githubLimitOf(
  response: Pick<ForgeApiResponse, "status" | "rateLimit" | "retryAfterSeconds" | "body">,
  method: string,
  path: string,
  now: number,
  place = "GitHub",
): ForgeAllowanceSpent | undefined {
  if (response.status !== 403 && response.status !== 429) return undefined;
  const { said, what } = answerWords(response.status, method, path, response.body, place);
  const reset = response.rateLimit?.resetAt ? Date.parse(response.rateLimit.resetAt) : Number.NaN;
  return allowanceSpent(
    {
      status: response.status,
      spent: response.rateLimit?.remaining === 0,
      resetAt: Number.isNaN(reset) ? undefined : reset,
      retryAt:
        response.retryAfterSeconds === null ? undefined : now + response.retryAfterSeconds * 1000,
      said,
    },
    what,
    now,
  );
}

/**
 * What GraphQL answered, whatever items in it GitHub refused; an answer with
 * no data throws. GitHub sends its rate limits there as a 200 too, "with an
 * error message": a spent hour with `x-ratelimit-remaining` at 0, and the
 * secondary limit by its words. Either throws as the wait a timed read keeps,
 * known by the same facts as a 403 (`limitedUntil`); live answers also name
 * the type `RATE_LIMITED`, which is one whatever else the answer carries.
 */
export function graphqlDataOf(
  answer: unknown,
  headers: Pick<Headers, "get">,
  place: string,
): unknown {
  const { data, errors, message } = (answer ?? {}) as {
    data?: unknown;
    errors?: { type?: string; message?: string }[];
    message?: string;
  };
  const listed = Array.isArray(errors) ? errors : [];
  const limited = listed.find((error) => error?.type === "RATE_LIMITED");
  const said = limited?.message ?? [message, ...listed.map((e) => e?.message)].find(Boolean) ?? "";
  // i18n-exempt: a forge failure's words, as the REST refusals beside it
  const what = `${place} did not answer POST /graphql${said ? `: ${said}` : ""}`;
  if (limited || !data) {
    const now = Date.now();
    const spent = headers.get("x-ratelimit-remaining") === "0";
    const resetAt = resetOf(headers.get("x-ratelimit-reset"));
    const retryAt = retryAfterAt(headers.get("retry-after"), now);
    const wait = allowanceSpent(
      { status: limited ? 429 : 403, spent, resetAt, retryAt, said },
      what,
      now,
    );
    if (wait) throw wait;
  }
  if (!data) throw new ForgeError("refused", what);
  return data;
}

/** A status that is no rate limit, as its failure. */
function statusFailure(status: number, what: string): ForgeError {
  if (status === 401) return new ForgeError("sign-in", what);
  if (status === 403) return new ForgeError("permission", what);
  if (status === 404) return new ForgeError("not-found", what);
  // Any 5xx is the host's own failure, not a verdict on what was asked: a
  // read retries it quietly, and a write's outcome stays unknown (INF-2675
  // finding 7: a 500 on a commit's statuses ended two check watches).
  if (status >= 500) return new ForgeError("transient", what);
  return new ForgeError("refused", what);
}

/** `failureOf` for a raw API answer (`ForgeApi.call`), which answers every status. */
export function answerFailureOf(
  answer: ForgeApiResponse,
  method: string,
  path: string,
  place: string,
): ForgeError {
  return (
    githubLimitOf(answer, method, path, Date.now(), place) ??
    statusFailure(answer.status, answerWords(answer.status, method, path, answer.body, place).what)
  );
}

export function failureOf(
  response: Response,
  method: string,
  path: string,
  text: string,
): ForgeError {
  const { said, what } = answerWords(response.status, method, path, text);
  if (response.status === 403 || response.status === 429) {
    const now = Date.now();
    const limited = allowanceSpent(
      {
        status: response.status,
        spent: response.headers.get("x-ratelimit-remaining") === "0",
        resetAt: resetOf(response.headers.get("x-ratelimit-reset")),
        retryAt: retryAfterAt(response.headers.get("retry-after"), now),
        said,
      },
      what,
      now,
    );
    if (limited) return limited;
  }
  // GitHub refuses a merge when the main branch moved while it merged: the
  // pull request may still merge once GitHub has read it again.
  if (
    response.status === 405 &&
    method === "PUT" &&
    /\/pulls\/\d+\/merge(?:-async)?(\?|$)/.test(path) &&
    /^Base branch was modified\b/i.test(said)
  )
    return new ForgeBaseMoved(what);
  return statusFailure(response.status, what);
}

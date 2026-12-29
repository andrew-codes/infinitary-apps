/**
 * GitHub's refusals of a call for its rate limit, as tests answer with
 * them (INF-16087).
 *
 * The secondary limit is GitHub's own refusal of a read on Sep 29, 2022,
 * posted whole in a public issue: a 403 with calls left, no retry-after,
 * and these words. GitHub's rate-limit page says the same refusal may come
 * as a 429, and may carry a retry-after in seconds. The spent allowance is
 * GitHub's refusal once no calls are left this hour.
 */

/** The Date header of the recorded secondary-limit answer. */
export const SECONDARY_ANSWERED = Date.parse("Thu, 29 Sep 2022 12:55:19 GMT");

export const SECONDARY_HEADERS: Readonly<Record<string, string>> = {
  "content-type": "application/json; charset=utf-8",
  date: "Thu, 29 Sep 2022 12:55:19 GMT",
  "x-github-request-id": "0780:1463:1903E5B:3347AE5:633595B7",
  "x-ratelimit-limit": "30",
  "x-ratelimit-remaining": "30",
  "x-ratelimit-reset": "1664456179",
  "x-ratelimit-resource": "search",
  "x-ratelimit-used": "1",
};

export const SECONDARY_BODY = JSON.stringify({
  message:
    "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.",
  documentation_url:
    "https://docs.github.com/en/free-pro-team@latest/rest/overview/resources-in-the-rest-api#secondary-rate-limits",
});

export const SPENT_BODY = JSON.stringify({
  message: "API rate limit exceeded for user ID 3233006.",
  documentation_url: "https://docs.github.com/rest/overview/rate-limits-for-the-rest-api",
});

/** One rate-limit refusal as a test varies it. */
export type GithubLimitKind = "secondary" | "secondary-429" | "retry-30" | "retry-150" | "spent";

export const GITHUB_LIMIT_KINDS: readonly GithubLimitKind[] = [
  "secondary",
  "secondary-429",
  "retry-30",
  "retry-150",
  "spent",
];

/**
 * The seconds after the answer GitHub named as the time to call again, by
 * the kind's own headers; none for a refusal that names no time.
 */
export const NAMED_SECONDS: Readonly<Partial<Record<GithubLimitKind, number>>> = {
  "retry-30": 30,
  "retry-150": 150,
  spent: 420,
};

/** The refusal GitHub sends at `now`, its times moved to that moment. */
export function githubLimitAnswer(kind: GithubLimitKind, now: number): Response {
  const seconds = Math.floor(now / 1000);
  const headers: Record<string, string> = {
    ...SECONDARY_HEADERS,
    date: new Date(now).toUTCString(),
    // The hourly count the app's own reads are on, with calls left, whose
    // reset is no time to call again.
    "x-ratelimit-limit": "5000",
    "x-ratelimit-remaining": "4990",
    "x-ratelimit-used": "10",
    "x-ratelimit-resource": "core",
    "x-ratelimit-reset": String(seconds + 3600),
  };
  if (kind === "retry-30") headers["retry-after"] = "30";
  if (kind === "retry-150") headers["retry-after"] = "150";
  if (kind === "spent") {
    headers["x-ratelimit-remaining"] = "0";
    headers["x-ratelimit-used"] = "5000";
    headers["x-ratelimit-reset"] = String(seconds + 420);
  }
  return new Response(kind === "spent" ? SPENT_BODY : SECONDARY_BODY, {
    status: kind === "secondary-429" ? 429 : 403,
    headers,
  });
}

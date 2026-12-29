import type { ForgeApiResponse } from "../../api";
import { retryAfterSecondsOf } from "./failures";

/** The gateway's answer from GitHub's response, given its body: what its headers say of limits, polling, pages and single sign-on. */
export function answerOfResponse(response: Response): (body: string) => ForgeApiResponse {
  const remaining = response.headers.get("x-ratelimit-remaining");
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  const limit = Number(response.headers.get("x-ratelimit-limit"));
  const poll = Number(response.headers.get("x-poll-interval"));
  const sso = response.headers.get("x-github-sso");
  return (body) => ({
    status: response.status,
    requestId: response.headers.get("x-github-request-id"),
    rateLimit:
      remaining === null
        ? null
        : {
            remaining: Number(remaining),
            resetAt:
              Number.isFinite(reset) && reset > 0 ? new Date(reset * 1000).toISOString() : null,
            ...(Number.isFinite(limit) && limit > 0 ? { limit } : {}),
          },
    retryAfterSeconds: retryAfterSecondsOf(response.headers.get("retry-after"), Date.now()),
    ...(Number.isFinite(poll) && poll > 0 ? { pollIntervalSeconds: poll } : {}),
    link: response.headers.get("link"),
    ...(sso ? { sso } : {}),
    body,
  });
}

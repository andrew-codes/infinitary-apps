/**
 * The hour a host counts an account's calls in, for a stand-in host: every
 * caller's calls in one count, a refusal once they do not fit, and a new hour
 * from the first call after the reset. Its headers are GitHub's, or with
 * `bitbucket` Bitbucket Cloud's, which names no count and no reset.
 */
const HOUR_MS = 60 * 60_000;

export class HourlyLimit {
  used = 0;
  /** Calls the host turned away because they did not fit. */
  refused = 0;
  /** Calls answered in every hour, `others`' left out. */
  calls = 0;
  resetAt: number;

  constructor(
    readonly limit: number,
    private readonly now: () => number,
    private readonly resource: string,
    private readonly host: "github" | "bitbucket" = "github",
  ) {
    this.resetAt = now() + HOUR_MS;
  }

  /** What everything else on the account spends, up to the limit. */
  others(calls: number): void {
    this.renew();
    this.used = Math.min(this.limit, this.used + calls);
  }

  private renew(): void {
    if (this.now() < this.resetAt) return;
    this.used = 0;
    this.resetAt = this.now() + HOUR_MS;
  }

  /** Spends `calls` when they fit; false when the host refuses them. */
  spend(calls: number): boolean {
    this.renew();
    if (this.used + calls > this.limit) {
      this.refused += 1;
      return false;
    }
    this.used += calls;
    this.calls += calls;
    return true;
  }

  headers(): Record<string, string> {
    if (this.host === "bitbucket")
      return {
        "x-ratelimit-limit": String(this.limit),
        "x-ratelimit-resource": this.resource,
        ...(this.used * 5 > this.limit * 4 ? { "x-ratelimit-nearlimit": "true" } : {}),
      };
    return {
      "x-ratelimit-limit": String(this.limit),
      "x-ratelimit-used": String(Math.floor(this.used)),
      "x-ratelimit-remaining": String(this.limit - Math.floor(this.used)),
      "x-ratelimit-reset": String(Math.ceil(this.resetAt / 1000)),
      "x-ratelimit-resource": this.resource,
    };
  }
}

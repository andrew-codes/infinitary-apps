import type { Query } from "@anthropic-ai/claude-agent-sdk";
import {
  ClaudeClientMissing,
  type IdleClaudeQueryFactory,
  IdleClaudeQueryTimeout,
  withIdleClaudeQuery,
} from "./claudeIdleQuery";
import type { ClaudeNetwork } from "./claudeNetwork";
import type { RenewalStepEnd } from "./claudeRenewalRecord";

/**
 * The step that renews an idle Claude sign-in: the installed client's own
 * plan-usage read, asked once in an idle session in the account's folder.
 * The client refreshes its saved sign-in before it sends that read, and again
 * once after a 401, through its own sign-in code; no model turn runs, so it
 * spends no allowance. Renewal keeps only whether the answer carried plan windows;
 * the allowance sensor also reads the windows themselves; the caller judges
 * renewal only by whether the saved sign-in changed (`ClaudeAuthBackend.renew`,
 * docs/claude-renew-probe.md).
 *
 * The SDK marks the request experimental and names it so. A client that
 * does not know it answers with an error, which makes this throw; renewal
 * reports that as failed and the account keeps its last reading. An SDK
 * that renames it fails the typecheck here.
 */
export const CLAUDE_USAGE_READ = "usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET";

export type ClaudeUsageQuery = Pick<Query, typeof CLAUDE_USAGE_READ | "close">;

/**
 * Long enough for a cold start of a 300MB single-file client and its one
 * sign-in refresh. Renewal holds the account's store slot for this long at
 * most, plus up to `CLIENT_STDERR_DRAIN_MS` while a closed session's output
 * ends (`claudeIdleQuery.ts`).
 */
export const USAGE_READ_TIMEOUT_MS = 90_000;

export async function askClaudeUsage(options: {
  /** The account's own folder; absent, the machine's default login. */
  configDir?: string;
  cwd?: string;
  timeoutMs?: number;
  factory?: IdleClaudeQueryFactory<ClaudeUsageQuery>;
  utilityQos?: boolean;
  /** Absent, the person's own settings file is read (`claudeIdleQuery.ts`). */
  network?: () => Promise<ClaudeNetwork>;
  env?: NodeJS.ProcessEnv;
  output?: (text: string) => void;
}): Promise<{
  planWindows: boolean;
  limits?: NonNullable<
    Awaited<ReturnType<ClaudeUsageQuery[typeof CLAUDE_USAGE_READ]>>["rate_limits"]
  >;
  plan?: string;
}> {
  return withIdleClaudeQuery(
    {
      ...options,
      timeoutMs: options.timeoutMs ?? USAGE_READ_TIMEOUT_MS,
      // i18n-exempt: renewal turns any failure into an outcome; nobody reads this.
      timeoutText: "Claude did not answer its usage read in time.",
    },
    async (query) => {
      const answer = await query[CLAUDE_USAGE_READ]();
      return answer?.rate_limits
        ? {
            planWindows: true,
            limits: answer.rate_limits,
            ...(answer.subscription_type ? { plan: answer.subscription_type } : {}),
          }
        : { planWindows: false };
    },
  );
}

/** How a step that threw ended. */
export function renewalStepEnd(caught: unknown): Exclude<RenewalStepEnd, "answered"> {
  if (caught instanceof IdleClaudeQueryTimeout) return "timed_out";
  if (caught instanceof ClaudeClientMissing) return "no_client";
  return "failed";
}

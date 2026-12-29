import { BEDROCK_SIGN_IN, OPENCODE_GO_PROVIDER_ID } from "./providers";

/**
 * Classifies an error as a provider auth failure (needs sign-in) from real
 * auth signal only. Exactly two channels produce the strings this sees, and
 * both have known shapes:
 *
 * - Pi's pre-request throws: deterministic texts from agent-session's auth
 *   preflight ("No API key found for <provider>", "No API key for
 *   <provider>/<model>", 'Authentication failed for "<provider>"').
 * - Provider-reported stream errors (assistant `stopReason: "error"`):
 *   pi-ai's formatProviderError renders "<status>: <body>" or
 *   "<prefix> (<status>): <body>", or passes through an SDK message that
 *   leads with the status; bodies carry machine error codes such as
 *   invalid_api_key.
 *
 * This is the classifier for Pi and for rows recorded as prose. A Claude
 * session reports typed fields, so its outcomes go through
 * `classifyClaudeSignal` below and never through these patterns.
 *
 * Never a loose substring of free-form text (fm3000-devmode-auth-message-s1):
 * a bare "token" alternative matched xAI's transient "Internal error during
 * token generation", and "auth" matched a tool error quoting the word
 * "authoritative". Callers feed this ONLY provider/session errors - never
 * tool output, bash output, or anything that can quote arbitrary text.
 */

/** An HTTP 401/403 in a position Pi's error shapes put a status. */
const STATUS_PATTERNS: readonly RegExp[] = [
  // formatProviderError "<status>: <body>"; SDK messages leading with the status.
  /^\s*40[13]\b/,
  // formatProviderError "<prefix> (<status>): <body>".
  /\(40[13]\)/,
  // "status code 401", "Error Code 403", '"status": 401'.
  /\b(?:status(?:\s+code)?|code)["']?\s*[:=]?\s*["']?40[13]\b/i,
  // "401 Unauthorized" / "403 Forbidden" reason-phrase pairs anywhere.
  /\b40[13]\s+(?:unauthorized|forbidden)\b/i,
];

/** An HTTP 402 in a position Pi's error shapes put a status. */
const PAYMENT_STATUS_PATTERNS: readonly RegExp[] = [
  // formatProviderError "<status>: <body>"; SDK messages leading with the status.
  /^\s*402\b/,
  // formatProviderError "<prefix> (<status>): <body>", as xAI's reads.
  /\(402\)/,
];

/** What a refusal of a spent allowance says of the credits past it. */
export const CREDITS_REFUSED_STATES = ["off", "spent"] as const;
export type CreditsRefusedState = (typeof CREDITS_REFUSED_STATES)[number];

/**
 * OpenCode's own error types for a Go request past the plan's allowance
 * (packages/schema/src/go-refusal.ts in its public repository). The limit
 * error comes only while Use balance is off: with it on, a request past the
 * limit goes to the balance, which answers or gives one of the other two.
 * `FreeUsageLimitError` and `EntitlementError` say nothing of the allowance.
 */
const OPENCODE_GO_REFUSALS: ReadonlyMap<string, CreditsRefusedState> = new Map([
  ["GoUsageLimitError", "off"],
  ["CreditsError", "spent"],
  ["BudgetLimitError", "spent"],
]);

/**
 * What Pi writes before the body it kept, by request style: nothing
 * (google-generative-ai), "429 " (anthropic-messages), "429: "
 * (openai-completions) or "opencode-go API error (429): " (openai-responses).
 */
const PI_ERROR_PREFIX = /^(?:\d{3}:? |[^{(]{0,80}\(\d{3}\): )?(?=\{)/;

/**
 * The machine error type in the JSON body of an OpenCode error: `error.type`
 * in OpenCode's envelope, the root's `type` where Pi kept only the inner
 * error, or the `reason` of the `opencode.ai` ErrorInfo in Google's
 * envelope, which OpenCode answers a Google-style request with.
 */
function openCodeErrorType(message: string): string | undefined {
  const prefix = PI_ERROR_PREFIX.exec(message.trimStart());
  if (!prefix) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(message.trimStart().slice(prefix[0].length));
  } catch {
    return undefined;
  }
  const root = objectOf(body);
  const error = objectOf(root?.error);
  if (Array.isArray(error?.details)) {
    const info = error.details.map(objectOf).find((detail) => detail?.domain === "opencode.ai");
    if (typeof info?.reason === "string") return info.reason;
  }
  const type = error ? error.type : root?.type;
  return typeof type === "string" ? type : undefined;
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * A Pi provider failure that says the account's allowance is spent, as a
 * typed cut-off, or undefined for every other failure:
 *
 * - xAI's status 402, read from where Pi's error puts the number and never
 *   from the words. Another provider's 402 can be about one oversized
 *   request (OpenRouter's), so it stays an ordinary failed turn.
 * - OpenCode Go's own error types (`OPENCODE_GO_REFUSALS`), which also say
 *   whether its credits are off or spent, never its words or status alone.
 *
 * Neither names a reset the host can use: Pi drops OpenCode's headers.
 */
export function spentRefusalOf(provider: string | undefined, message: string): CutOff | undefined {
  if (provider === "xai")
    return PAYMENT_STATUS_PATTERNS.some((pattern) => pattern.test(message))
      ? { class: "no_headroom" }
      : undefined;
  if (provider !== OPENCODE_GO_PROVIDER_ID) return undefined;
  const creditsState = OPENCODE_GO_REFUSALS.get(openCodeErrorType(message) ?? "");
  return creditsState ? { class: "no_headroom", creditsState } : undefined;
}

/** HTTP reason phrases: standalone words in provider errors, not prose. */
const REASON_PHRASE_PATTERN = /\b(?:unauthorized|forbidden)\b/i;

/** Provider/OAuth machine error codes that mean the credential is bad. */
const AUTH_CODE_PATTERN =
  /\b(?:invalid_api_key|authentication_error|unauthenticated|permission_denied|permission_error|invalid_grant|invalid_token|token_expired|access_denied)\b/i;

/** Pi's own deterministic pre-flight credential failures (thrown channel). */
const PI_PREFLIGHT_PATTERNS: readonly RegExp[] = [
  /^No API key (?:found )?for /m,
  /^Authentication failed for "/m,
];

export function isAuthFailureMessage(message: string): boolean {
  return (
    STATUS_PATTERNS.some((pattern) => pattern.test(message)) ||
    REASON_PHRASE_PATTERN.test(message) ||
    AUTH_CODE_PATTERN.test(message) ||
    PI_PREFLIGHT_PATTERNS.some((pattern) => pattern.test(message))
  );
}

/**
 * A refresh the provider's sign-in server answered 401 or `invalid_grant`,
 * where Pi's refresh errors put them: "(401)", "status 401". A 403 is not
 * here, since a network policy refuses with it too (docs/quota.md).
 */
const REFRESH_REFUSED_PATTERNS: readonly RegExp[] = [
  /\(401\)/,
  /\bstatus(?:\s+code)?\s*[:=]?\s*401\b/i,
  /\binvalid_grant\b/,
];

/**
 * Whether a Pi credential read failed because the provider refused the
 * stored refresh token: the lapsed-refresh-token proof that may say "sign
 * in again" (src/shared/credentialHealth.ts). `code` is the Pi failure's own
 * typed kind, and only its OAuth kind is a refresh at all; a timeout, a
 * network failure or a 5xx is never this.
 */
export function isLapsedRefresh(code: unknown, message: string): boolean {
  return code === "oauth" && REFRESH_REFUSED_PATTERNS.some((pattern) => pattern.test(message));
}

/**
 * Why a provider stopped serving an account, by class (the cut-off contract,
 * docs/quota.md "Typed cut-offs"). The names are product-neutral, so no
 * provider's own vocabulary crosses the event seam:
 *
 * - `signed_out`: the provider no longer accepts the sign-in.
 * - `no_headroom`: the plan's allowance is spent until `resetsAt`.
 * - `refused`: the provider declines to serve this sign-in here at all.
 */
export const CUT_OFF_CLASSES = ["signed_out", "no_headroom", "refused"] as const;
export type CutOffClass = (typeof CUT_OFF_CLASSES)[number];

/**
 * A typed cut-off. `resetsAt` (epoch ms) rides `no_headroom` when the provider named one.
 * `model` rides a `no_headroom` the provider gave one model alone: it needs
 * usage credits, which are spent, while the plan's own allowance may have
 * room (a Claude credits-only model). It is held on that model, not the account.
 * `limit` rides such a `model` when what is spent is a limit the model
 * shares with a group of the account's models, named as the provider names
 * the group (an Antigravity usage report's "Claude and GPT models"), not
 * usage credits.
 * `credits` rides a `refused` the provider gave because this sign-in has too
 * few usage credits for what it sent, not because it declines the sign-in.
 * `creditsState` rides a `no_headroom` whose refusal also said what the
 * credits past the allowance are (OpenCode Go's), for a provider whose
 * allowance reading never does.
 */
export type CutOff = {
  class: CutOffClass;
  resetsAt?: number;
  model?: string;
  limit?: string;
  credits?: true;
  creditsState?: CreditsRefusedState;
};

/** Bedrock's named refusal, never its HTTP status or message. */
export function classifyBedrockCode(code: string | undefined): { error: string; cutOff?: CutOff } {
  switch (code) {
    case "ExpiredTokenException":
    case "UnrecognizedClientException":
    case "BedrockProfileRenewalRejectedException":
      return {
        error: "Your AWS sign-in ended. Sign in again to use Amazon Bedrock.",
        cutOff: { class: "signed_out" },
      };
    case "BedrockProfileUnavailableException":
      return { error: BEDROCK_SIGN_IN.unavailable };
    case "ThrottlingException":
      return {
        error: "Amazon Bedrock is busy. Work will try again.",
        cutOff: { class: "no_headroom" },
      };
    case "AccessDeniedException":
      return { error: "This AWS account may not use that model." };
    default:
      return { error: "Amazon Bedrock could not answer this time." };
  }
}

/**
 * The typed fields a Claude session reports about one turn, as its own
 * messages carry them (the Agent SDK's `assistant.error`, the result's
 * `subtype` / `is_error` / `api_error_status`, and the pushed rate-limit
 * `status` / `resetsAt`). Never a sentence.
 */
export type ClaudeSignal = {
  /** `SDKAssistantMessageError` on this turn's own (main-thread) assistant message. */
  assistantError?: string;
  /** The result's subtype: `success`, or the `error_*` reason the turn stopped early. */
  resultSubtype?: string;
  /** The result's `is_error`. */
  isError?: boolean;
  /** The HTTP status of the API error that ended the turn, when there was one. */
  apiErrorStatus?: number | null;
  /** The result's `terminal_reason`: why the client's loop stopped. */
  terminalReason?: string;
  /** The latest pushed rate-limit `status` this turn. */
  rateLimitStatus?: string;
  /** That reading's reset, epoch ms; a `rejected` one is when the allowance returns. */
  resetsAt?: number;
  /** That reading's `overageStatus`: whether extra usage answers past the plan window. */
  overageStatus?: string;
  /**
   * That reading says the refused model needs usage credits: its
   * `errorCode` is `credits_required`, or what it refused is an overage
   * window rather than one of the plan's.
   */
  creditsRequired?: boolean;
  /** The model the turn asked for. */
  model?: string;
};

/**
 * `loginMissing` is a failed turn the client ended before it asked the API:
 * its `authentication_failed` with no HTTP status, the client's own word
 * that it found no login. The client gives the same word when it cannot
 * reach its store (macOS refusing its Keychain lookup, say), so it proves no
 * sign-out: the account's store is read again, and only an absent one
 * records the sign-out (docs/quota.md "Typed cut-offs").
 */
export type ClaudeOutcome =
  | { kind: "ok" }
  | { kind: "turn-failed"; loginMissing?: true }
  | { kind: "cut-off"; cutOff: CutOff };

/** The typed error the client gives a sign-in the API refused or it could not find. */
const SIGN_IN_ERRORS: ReadonlySet<string> = new Set(["authentication_failed"]);
/** The typed errors that mean the provider declines this sign-in here. */
const REFUSED_ERRORS: ReadonlySet<string> = new Set(["oauth_org_not_allowed"]);
/**
 * The typed errors that mean the provider declines for want of usage
 * credits: the client types "Credit balance is too low" as `billing_error`.
 */
const CREDITS_REFUSED_ERRORS: ReadonlySet<string> = new Set(["billing_error"]);
/** The loop stopped because it was cut short: a steer or an interrupt landed. */
const ABORTED_REASONS: ReadonlySet<string> = new Set(["aborted_streaming", "aborted_tools"]);
/**
 * The result subtypes an API error ends a turn with. Every other `error_*`
 * subtype is the loop stopping on a bound of its own (turns, budget,
 * structured-output retries), which it reached with its requests answered.
 */
const API_STOP_SUBTYPES: ReadonlySet<string> = new Set(["success", "error_during_execution"]);

/**
 * The one classifier of a Claude turn's outcome, over typed fields only
 * (the cut-off contract's signal table, docs/quota.md). Whether the turn
 * FAILED is the result's to say (`is_error`, or a subtype other than
 * `success`): a turn that answered is `ok` whatever else it saw - a
 * subagent's error it recovered from, or a pushed quota reading, which is
 * the quota store's fact, not the turn's. A failed turn is a cut-off only
 * when a typed field names one; every other failure (`overloaded`,
 * `server_error`, `max_output_tokens`, an `error_*` result, ...) is an
 * ordinary failed turn, which takes the honest retry.
 *
 * A spent allowance needs the vendor's own word: a `rejected` rate-limit
 * reading in the same turn, and no word in that reading that extra usage
 * still answers (`overageStatus` `allowed` or `allowed_warning`): an
 * account on extra usage keeps working past its plan window, so a turn
 * that failed there failed for another reason. The client also types a transient capacity 429
 * and a model it has switched off as `rate_limit`, so that error alone is
 * an ordinary failure, and a typed error that is not a cut-off beats a
 * reading. So does a loop that stopped on its own bound (`error_max_turns`,
 * ...): its requests were answered, so a reading it saw on the way is not
 * why it stopped, and an allowance held on it would hold a working login.
 *
 * Only proof of a lost sign-in is `signed_out`: the API's 401. The client
 * types a 403 as `authentication_failed` too, and a 403 is also a
 * firewall's block page, which no sign-in changes; so a 403 is never a
 * cut-off on its own - neither a lost sign-in nor a refusal - and takes the
 * honest retry. `authentication_failed` with no status at all is the
 * client's own lookup finding no login before any request, which a store it
 * cannot reach answers the same way: a failed turn that says so
 * (`loginMissing`), never a sign-out by itself.
 *
 * A turn the client cut short (`terminal_reason` `aborted_*`) with no API
 * error behind it is the cut a steer or an interrupt makes, not a failure:
 * the client can close such a turn with an `error_*` result.
 *
 * When one turn carries several signals, the sign-in wins (a login that is
 * no longer accepted explains everything after it), then a refusal, then a
 * spent allowance.
 */
export function classifyClaudeSignal(signal: ClaudeSignal): ClaudeOutcome {
  const failed =
    signal.isError === true ||
    (signal.resultSubtype !== undefined && signal.resultSubtype !== "success");
  if (!failed) return { kind: "ok" };
  const error = signal.assistantError;
  const apiError = error !== undefined || typeof signal.apiErrorStatus === "number";
  if (!apiError && signal.terminalReason && ABORTED_REASONS.has(signal.terminalReason)) {
    return { kind: "ok" };
  }
  // The real client sends no request before a no-status
  // `authentication_failed`, and gives a real 401 its status even when its
  // words say "Not logged in": the status decides, never the words.
  const status = typeof signal.apiErrorStatus === "number" ? signal.apiErrorStatus : undefined;
  if (status === 401) return { kind: "cut-off", cutOff: { class: "signed_out" } };
  if (error !== undefined && SIGN_IN_ERRORS.has(error) && status === undefined) {
    return { kind: "turn-failed", loginMissing: true };
  }
  // A refusal needs the client's own word for one; a bare 403 is not it.
  if (error && REFUSED_ERRORS.has(error)) {
    return { kind: "cut-off", cutOff: { class: "refused" } };
  }
  if (error && CREDITS_REFUSED_ERRORS.has(error)) {
    return { kind: "cut-off", cutOff: { class: "refused", credits: true } };
  }
  const onExtraUsage =
    signal.overageStatus === "allowed" || signal.overageStatus === "allowed_warning";
  const rejected = signal.rateLimitStatus === "rejected" && !onExtraUsage;
  const apiStop = signal.resultSubtype === undefined || API_STOP_SUBTYPES.has(signal.resultSubtype);
  if (rejected && apiStop && (error === undefined || error === "rate_limit")) {
    return {
      kind: "cut-off",
      cutOff: {
        class: "no_headroom",
        ...(signal.resetsAt !== undefined ? { resetsAt: signal.resetsAt } : {}),
        ...(signal.creditsRequired && signal.model ? { model: signal.model } : {}),
      },
    };
  }
  return { kind: "turn-failed" };
}

import type { Options, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { RenewalOutcome, RenewReason } from "../accounts/credentialHealth";
import { ClaudeAuthBackend } from "./claudeAuth";
import type { ClaudeStoreRead } from "./claudeQuota";
import {
  acquireSessionLease,
  resetStoreLeasesForTest,
  runExclusiveStoreTask,
} from "./claudeStoreLease";
import { askClaudeUsage, CLAUDE_USAGE_READ, type ClaudeUsageQuery } from "./claudeUsageRead";

/**
 * The idle renewal's rules from the captain's approved plan (INF-8652, piece
 * 2), checked over every case of a small closed space rather than a few
 * examples. Each expected value is worked out from the rule's own sentence,
 * never from the backend:
 *
 * 1. After Anthropic rejects an idle sign-in, renewal is reported as renewed
 *    exactly when the saved sign-in read after the client step is present and
 *    differs from the one before, whatever the step answered.
 * 2. The client step starts only after a vendor rejection, with no token
 *    command set, no live session on the account, its store slot free and a
 *    saved sign-in to renew.
 * 3. The client session the step opens is closed exactly once on every path:
 *    an answer, a refusal, a throw and the time limit.
 */

const TOKEN = "saved";
type Store = "absent" | "unreadable" | "same" | "rewritten-same" | "fresh" | "fresh-expiry";
const STORES: Store[] = ["absent", "unreadable", "same", "rewritten-same", "fresh", "fresh-expiry"];
type Step = "answers" | "throws";
const STEPS: Step[] = ["answers", "throws"];
const REASONS: RenewReason[] = ["vendor_rejected", "proactive", "remedy"];

function read(store: Store): ClaudeStoreRead {
  const identity = {};
  switch (store) {
    case "absent":
      return { state: "absent" };
    case "unreadable":
      return { state: "unreadable" };
    case "same":
      return { state: "present", auth: { accessToken: TOKEN, expiresAt: 1000 }, identity };
    case "rewritten-same":
      // The client wrote the same sign-in back: a new write, the same sign-in.
      return {
        state: "present",
        auth: { accessToken: TOKEN, expiresAt: 1000 },
        identity,
        written: "file:2",
      };
    case "fresh":
      return { state: "present", auth: { accessToken: "renewed", expiresAt: 9000 }, identity };
    case "fresh-expiry":
      return { state: "present", auth: { accessToken: TOKEN, expiresAt: 9000 }, identity };
  }
}

/** Rule 1 and the store half of rule 2, written from their sentences. */
function expectedOutcome(before: Store, after: Store, step: Step): RenewalOutcome["outcome"] {
  if (before === "absent") return "no_credential";
  if (before === "unreadable") return "unreadable";
  if (after === "absent" || after === "unreadable") return "unreadable";
  const changed = after === "fresh" || after === "fresh-expiry";
  if (changed) return "renewed";
  return step === "answers" ? "unchanged" : "failed";
}

beforeEach(resetStoreLeasesForTest);
afterEach(resetStoreLeasesForTest);

describe("the idle renewal's rules, every case", () => {
  it("rule 1: renewed exactly when the saved sign-in changed, whatever the step answered", async () => {
    let cases = 0;
    for (const before of ["same", "absent", "unreadable"] as const) {
      for (const after of STORES) {
        for (const step of STEPS) {
          const dir = scratchDir("infinitary-renew-rule-");
          let current = read(before);
          let steps = 0;
          const backend = new ClaudeAuthBackend({
            available: () => true,
            configDir: () => dir,
            readStore: async () => current,
            usageRead: async () => {
              steps += 1;
              current = read(after);
              if (step === "throws") throw new Error("the client refused");
            },
          });
          const outcome = await backend.renew(
            { providerId: "anthropic-claude", accountId: "acct_rule", dir },
            "vendor_rejected",
          );
          const label = `before ${before}, after ${after}, step ${step}`;
          expect(outcome.outcome, label).toBe(expectedOutcome(before, after, step));
          expect(steps, label).toBe(before === "same" ? 1 : 0);
          cases += 1;
        }
      }
    }
    expect(cases).toBe(3 * STORES.length * STEPS.length);
  });

  it("rule 2: the client step starts only when every gate is open", async () => {
    let cases = 0;
    for (const reason of REASONS) {
      for (const tokenCommand of [false, true]) {
        for (const session of [false, true]) {
          for (const busy of [false, true]) {
            for (const saved of [true, false]) {
              resetStoreLeasesForTest();
              const dir = scratchDir("infinitary-renew-gate-");
              let steps = 0;
              const backend = new ClaudeAuthBackend({
                available: () => true,
                configDir: () => dir,
                readStore: async () => read(saved ? "same" : "absent"),
                access: async () =>
                  tokenCommand ? { access: { source: "organization", digest: "command" } } : {},
                usageRead: async () => {
                  steps += 1;
                },
              });
              const release = session ? await acquireSessionLease(dir) : undefined;
              let free: (() => void) | undefined;
              const login = busy
                ? runExclusiveStoreTask(
                    dir,
                    () =>
                      new Promise<void>((resolve) => {
                        free = resolve;
                      }),
                  )
                : undefined;
              try {
                await backend.renew(
                  { providerId: "anthropic-claude", accountId: "acct_gate", dir },
                  reason,
                );
              } finally {
                free?.();
                await login;
                release?.();
              }
              const open =
                reason === "vendor_rejected" && !tokenCommand && !session && !busy && saved;
              expect(steps, JSON.stringify({ reason, tokenCommand, session, busy, saved })).toBe(
                open ? 1 : 0,
              );
              cases += 1;
            }
          }
        }
      }
    }
    expect(cases).toBe(REASONS.length * 2 * 2 * 2 * 2);
  });

  it("rule 3: the client session is closed exactly once on every path", async () => {
    const paths = ["answers", "refuses", "throws at once", "never answers"] as const;
    for (const path of paths) {
      let closed = 0;
      let inputEnded = false;
      const factory = (params: {
        prompt: AsyncIterable<SDKUserMessage>;
        options: Options;
      }): ClaudeUsageQuery => {
        const iterator = params.prompt[Symbol.asyncIterator]();
        void iterator.next().then((next) => {
          inputEnded = next.done === true;
        });
        return {
          [CLAUDE_USAGE_READ]: () => {
            if (path === "answers") return Promise.resolve({} as never);
            if (path === "refuses") return Promise.reject(new Error("Unsupported control request"));
            if (path === "throws at once") throw new Error("transport closed");
            return new Promise<never>(() => {});
          },
          close: () => {
            closed += 1;
          },
        };
      };
      const step = askClaudeUsage({ factory, network: async () => ({}), timeoutMs: 20 });
      // An answer without `rate_limits` carries no plan windows.
      if (path === "answers") await expect(step).resolves.toEqual({ planWindows: false });
      else await expect(step).rejects.toThrow();
      await Promise.resolve();
      expect(closed, path).toBe(1);
      expect(inputEnded, path).toBe(true);
    }
  });
});

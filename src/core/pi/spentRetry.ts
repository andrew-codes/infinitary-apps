import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { spentRefusalOf } from "@shared/authFailure";

/**
 * Ends Pi's wait to send again a request refused because its sign-in's
 * allowance and credits are spent: Pi reads OpenCode's 429 for a spent
 * budget as a busy provider. The wait exists only once Pi's event returns,
 * so it is ended right after.
 */
export function endSpentRetries(session: AgentSession): () => void {
  return session.subscribe((event) => {
    if (event.type !== "auto_retry_start") return;
    if (!spentRefusalOf(session.model?.provider, event.errorMessage)) return;
    queueMicrotask(() => session.abortRetry());
  });
}

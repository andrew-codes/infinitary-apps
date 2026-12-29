import { allowanceProviderOf, learnsCredits } from "@shared/quota";
import { crewFacade } from "./crewFacade";
import type { ModelRuntime } from "./types";

/**
 * A per-session facade that says when a provider whose credits are learned
 * from its answers (`learnsCredits`) served a request it charges for: past
 * the spent allowance, that is the only word that credits pay
 * (`OwnAllowance.noteServedPaid`). A free model still answers at the limit,
 * so a reply Pi prices at nothing says nothing.
 */
export function servedPaidRuntime(
  runtime: ModelRuntime,
  /** `startedAt` is when the request left, to hold against a reading's time. */
  onServedPaid: (startedAt: number) => void,
  now: () => number = Date.now,
): ModelRuntime {
  return crewFacade(runtime, (model) => {
    const provider = allowanceProviderOf(model.provider);
    if (!provider || !learnsCredits(provider)) return undefined;
    const startedAt = now();
    return Promise.resolve({
      rewrite: (body) => body,
      refused: () => false,
      fallBack: () => {},
      ended: (result) => {
        if (result.stopReason === "error" || result.stopReason === "aborted") return;
        if (result.usage.cost.total > 0) onServedPaid(startedAt);
      },
    });
  });
}

import type { SecretsView } from "@shared/secrets";
import { brokerCheckedFacts, checkedFacts } from "./approvalCard";
import { giveCheckedFacts } from "./giveCard";
import type { HistoryItem } from "./journal";
import type { ProtectedSecrets } from "./protected";
import type { SecretRequests, UseReceipt } from "./requests";

export function receiptView(
  owner: { protected: ProtectedSecrets; requests: SecretRequests },
  receipt: UseReceipt,
  historyByRequest?: ReadonlyMap<string, HistoryItem>,
): SecretsView["uses"][number] {
  const script = owner.protected.describe(receipt.request);
  const broker = owner.protected.describeBrokered(receipt.request);
  const historical = historyByRequest
    ? historyByRequest.get(receipt.request)
    : owner.protected.history().find((item) => item.request === receipt.request);
  // The count of removed files is for the task that asked; the view's closed shape has no place for it.
  const { filesRemoved: _filesRemoved, ...shown } = receipt;
  return {
    ...shown,
    reason: script?.reason ?? broker?.reason ?? historical?.reason ?? "",
    recipient: script?.facts.executable.path ?? broker?.facts.label ?? historical?.program ?? "",
    facts: script
      ? checkedFacts(script.facts, script.secrets, script.computer?.label, script.checkedAgain)
      : broker
        ? broker.facts.give
          ? giveCheckedFacts(broker.facts.give)
          : brokerCheckedFacts(broker.facts, broker.secrets)
        : [],
    // The record the use prepared, never a later lookup that could describe a replacement.
    secrets: (script?.secrets ?? broker?.secrets ?? []).map(
      ({ ref, label, version, environment }) => ({
        ref,
        label,
        version,
        environment: environment ?? "",
      }),
    ),
    shortReadEligible: broker?.shortReadEligible ?? false,
    expires: owner.requests.pending(receipt.request)?.expires ?? null,
  };
}

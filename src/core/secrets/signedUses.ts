import type { RemoteApprovals, RowsDecision } from "./approvals";
import type { ProtectedSecrets } from "./protected";
import { leavesComputers } from "./recipient";

/** Resolve the scope from the waiting uses, never from a list of keys supplied by the signer. */
export function checkSignedUses(
  owner: ProtectedSecrets,
  remote: RemoteApprovals,
  decision: RowsDecision,
  uses: readonly { request: string; digest: string }[],
  keys: readonly { ref: string; discoverable: boolean }[],
  computer?: string,
) {
  const authority = owner.authority();
  if (!authority) return undefined;
  const lasting = decision.kind === "always" || decision.kind === "short";
  if (lasting && !computer) return undefined;
  if (decision.kind === "always" && !owner.standing()) return undefined;
  const visible = new Set(keys.filter((entry) => entry.discoverable).map((entry) => entry.ref));
  const refs = new Set<string>();
  for (const { request } of uses) {
    const program = owner.describe(request);
    const broker = owner.describeBrokered(request);
    if (!program && !broker) return undefined;
    if (decision.kind === "task" && !program?.forTask) return undefined;
    if (decision.kind === "short" && (!broker?.shortReadEligible || uses.length !== 1))
      return undefined;
    if (decision.kind === "always" && broker?.shortReadEligible) return undefined;
    // A run at a provider asks each time, so no card of one offers a lasting yes to sign.
    if (decision.kind === "always" && program && leavesComputers(program.facts)) return undefined;
    for (const secret of program?.secrets ?? broker?.secrets ?? [])
      if (decision.kind !== "always" || visible.has(secret.ref)) refs.add(secret.ref);
  }
  if (decision.kind === "always" && refs.size === 0) return undefined;
  const checked = remote.consumeRows(decision, {
    home: authority.home,
    uses,
    devices: lasting
      ? owner.approvers().filter((device) => device.paired === computer)
      : authority.devices,
  });
  if (!checked) return undefined;
  return { proofs: checked.proofs, refs: [...refs], authority };
}

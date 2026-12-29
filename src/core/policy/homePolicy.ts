import { join } from "node:path";
import type { CoreEventSink } from "../events";
import type { HostCapabilities } from "../host";
import type { AppPaths } from "../paths";
import type { StandIns } from "../standIns";
import { policyOnComputer, SaidPolicies } from "./computerPolicies";
import { createManagedPolicy, type ManagedPolicyOwner } from "./managedPolicy";
import { POLICY_ADDRESS_FOLDER, policyUserAgent } from "./policyAddress";
import { policyChangeRecordPath } from "./policyChangeRecord";

/**
 * The home's administrator policy (docs/managed-policy.md), read whole before
 * this answers and followed from here on: this computer's own, and what each
 * computer that runs work says of its own. The stop is the caller's, which
 * ends it in its own order.
 */
export async function startHomePolicy({
  host,
  paths,
  emit,
  standIns,
  given,
}: {
  host: HostCapabilities;
  paths: AppPaths;
  emit: CoreEventSink;
  standIns: StandIns;
  /** The owner the caller already built, which the caller also stops. */
  given: ManagedPolicyOwner | undefined;
}) {
  const policy =
    given ??
    (await createManagedPolicy({
      standIns,
      changes: policyChangeRecordPath(paths.userData),
      address: {
        folder: join(paths.userData, POLICY_ADDRESS_FOLDER),
        userAgent: policyUserAgent(host.app.version),
      },
    }));
  const stopPolicyPush = policy.subscribe((current) => emit("inf:policy", current));
  const saidPolicies = new SaidPolicies();
  const devicePolicy = policyOnComputer(policy, saidPolicies);
  return { policy, stopPolicyPush, saidPolicies, devicePolicy };
}

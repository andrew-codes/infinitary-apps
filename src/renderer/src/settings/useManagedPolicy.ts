import type { ManagedPolicy } from "@shared/managedPolicy";
import { useEffect, useState } from "react";
import { followPolicy } from "../app/followPolicy";

/** The first mate's computer's policy as the window last heard it (`followPolicy`); null before the first read. */
export function useManagedPolicy(): ManagedPolicy | null {
  return useManagedPolicyRead().policy;
}

export function useManagedPolicyRead() {
  const [read, setRead] = useState<{ policy: ManagedPolicy | null; failed: boolean }>({
    policy: null,
    failed: false,
  });
  useEffect(
    () =>
      followPolicy(
        (policy) => setRead({ policy, failed: false }),
        () => setRead({ policy: null, failed: true }),
      ),
    [],
  );
  return read;
}

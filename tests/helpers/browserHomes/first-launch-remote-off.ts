import type { HomePolicy } from "../browserFreshHome";

/**
 * A fresh install on a computer whose organization turned remote access off
 * (docs/managed-policy.md, "Remote access by kind"): nothing is written to
 * its data folder, and its boot reads the one key the admin guide's samples
 * set for it.
 */
export default function seed(): void {}

export const policy = { disableRemoteAccess: true } satisfies HomePolicy;

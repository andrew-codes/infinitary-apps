import { signInServingProject } from "@shared/forgeAccounts";
import { type HostCommitNames, NO_HOST_NAMES } from "../workspace/commitName";
import type { ForgeSignInStore, ForgeSignIns } from "./signIns";

/** The names a commit on one host can carry, from that host's account for the task. */
export type CommitNamesOn = (host: string) => HostCommitNames;

/**
 * "Commits as" and the private commit address are each account's own
 * (docs/forge.md, "Several accounts on one host"): on the project's host,
 * the account serving the project names its commits; on any other host,
 * that host's first account does.
 */
export function projectCommitNames(
  signIns: Pick<ForgeSignIns, "keyServing" | "keyOn" | "commitNames">,
  project: { host?: { name: string | null } | null; forgeAccount?: string | null } | undefined,
): CommitNamesOn {
  return (host) => {
    const key =
      project?.host?.name === host
        ? signIns.keyServing({ host, account: project.forgeAccount })
        : signIns.keyOn(host);
    return key ? signIns.commitNames(key) : NO_HOST_NAMES;
  };
}

/**
 * The same names on a computer that runs work, from its own sign-ins and
 * the account its task's working copy was made for. Unlike the home's, it
 * looks for that account on every host, not only the project's.
 */
export function accountCommitNames(
  store: Pick<ForgeSignInStore, "accounts" | "commitNames">,
  account: string | undefined,
): CommitNamesOn {
  return (host) => {
    const key = signInServingProject({ host, account }, store.accounts(host));
    return key ? store.commitNames(key) : NO_HOST_NAMES;
  };
}

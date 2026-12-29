import { join } from "node:path";
import { settingFrom } from "@shared/envSettings";
import { clearGitRoute, configureGitRoute } from "../../hostEnv";
import type { ForgeSignIns } from "../signIns";
import { GitEndpoint, type GitEndpointOptions, type GitSignIn } from "./gitEndpoint";
import type { KeyOwner } from "./keys";

/**
 * The sign-in that serves this key's owner's request for a repository on
 * this host: the one function the endpoint asks (`docs/forge.md`, "Crew git
 * through the app", "Several accounts on one host"). A request a project
 * makes is sent with that project's account or not sent (`accountFor`
 * names the project; `signInServingProject` picks its sign-in), never with
 * another account on the host; one no project makes uses the host's first.
 */
export async function signInServing(
  signIns: Pick<GitSignInSource, "gitSignIn" | "keyServing" | "keyOn">,
  accountFor: AccountFor,
  owner: KeyOwner,
  host: string,
  repository: string,
): Promise<GitSignIn | undefined> {
  const project = await accountFor(owner, host, repository);
  const key = project
    ? signIns.keyServing({ host, account: project.account })
    : signIns.keyOn(host);
  if (!key) return undefined;
  const signIn = await signIns.gitSignIn(key);
  return signIn ? { ...signIn, key } : undefined;
}

/**
 * The project a request is made for: the owner's task's project, else the
 * app's project at this repository; `undefined` when no project makes it.
 * `account` is the host's number for the account it records, absent while
 * its host held one account.
 */
export type AccountFor = (
  owner: KeyOwner,
  host: string,
  repository: string,
) =>
  | { account?: string | undefined }
  | undefined
  | Promise<{ account?: string | undefined } | undefined>;

export { isRepository } from "@shared/forge";

/** What the endpoint reads of a computer's own sign-ins: the home's `ForgeSignIns`, or a computer's held ones. */
export type GitSignInSource = Pick<
  ForgeSignIns,
  "gitSignIn" | "routedGitHosts" | "noteGit" | "rejected" | "keyServing" | "keyOn"
>;

export type GitRouteHandle = {
  endpoint: GitEndpoint;
  /** What the endpoint reads of the app's tasks and projects, once the stack that holds them is built. */
  attach: (reads: {
    ownedBranches: (taskId: string) => readonly string[] | Promise<readonly string[]>;
    workingBranches?: (
      host: string,
      repository: string,
    ) => readonly string[] | Promise<readonly string[]>;
    /** The project a request is made for (`signInServing`); absent, none is, and the host's first account serves. */
    accountFor?: AccountFor;
  }) => void;
  /** Closes the endpoint, deleting its keys, and sets its route aside. */
  close: () => void;
};

/**
 * Opens a computer's git endpoint over its own sign-ins and points every
 * child it starts at it (`configureGitRoute`): the home and each computer
 * that runs work call this one function, each over its own store.
 */
export async function openGitRoute(options: {
  /** The endpoint's folder: its keys (emptied at each open) and the branches tasks created. */
  dir: string;
  /** The shipped credential helper (`resources/git-credential-infinitary`). */
  helper: string;
  signIns: GitSignInSource;
  /** The hosts whose own credential helpers are set aside on this computer. */
  resetHosts: () => readonly string[];
  /**
   * Whether it runs from a packaged app. Off one, `INFINITARY_GIT_UPSTREAM_URL`
   * stands in for every host's own address in development and end-to-end
   * runs, read at each request, as the GitHub API's override is
   * (`githubApiBaseUrl`); a packaged app reaches only the host itself.
   */
  packaged: boolean;
  upstream?: GitEndpointOptions["upstream"];
}): Promise<GitRouteHandle> {
  let reads: Parameters<GitRouteHandle["attach"]>[0] = { ownedBranches: () => [] };
  const { signIns } = options;
  const endpoint = await GitEndpoint.open({
    keysDir: join(options.dir, "keys"),
    createdFile: join(options.dir, "created.json"),
    hosts: () => signIns.routedGitHosts(options.resetHosts()),
    signInFor: (owner, host, repository) =>
      signInServing(signIns, (...asked) => reads.accountFor?.(...asked), owner, host, repository),
    ownedBranches: (taskId) => reads.ownedBranches(taskId),
    workingBranches: (host, repository) => reads.workingBranches?.(host, repository) ?? [],
    log: (line) => signIns.noteGit(line),
    onRejected: (host) => signIns.rejected(host),
    upstream: options.upstream ?? ((host) => standInUpstream(options.packaged, host)),
  });
  configureGitRoute({
    endpoint: endpoint.address,
    helper: options.helper,
    hosts: (resetHosts) => signIns.routedGitHosts(resetHosts),
    resetHosts: options.resetHosts,
    taskKey: (taskId) => endpoint.taskKey(taskId),
    fetchKey: () => endpoint.fetchKey(),
    operationKey: (refs, operation) => endpoint.operationKey(refs, operation),
  });
  return {
    endpoint,
    attach: (next) => {
      reads = next;
    },
    close: () => {
      clearGitRoute(endpoint.address);
      endpoint.close();
    },
  };
}

function standInUpstream(packaged: boolean, host: string): { origin: string } {
  const standIn = packaged ? undefined : settingFrom(process.env, "GIT_UPSTREAM_URL")?.trim();
  return { origin: standIn || `https://${host}` };
}

import { isForgeHostName } from "./forges";

/**
 * The key one code-host sign-in is kept under (`docs/forge.md`, "Several
 * accounts on one host"): the host's own name for the first account there,
 * which every earlier version reads, and `<host>+<id>` for each further
 * account, a folder an earlier version's host-name rule never lists. The id
 * is random and says nothing; which account a key holds is its record's
 * permanent user number. `+` is in no host name and in no gate or card id's
 * other separators (`@` names a computer, `-` joins a card id's parts).
 */
const FURTHER_KEY = /^([^+@]+)\+([a-z0-9]{8,32})$/;

/** Whether `key` names a sign-in: a host, or a host and a further account's id. */
export function isForgeSignInKey(key: string): boolean {
  if (isForgeHostName(key)) return true;
  const further = FURTHER_KEY.exec(key);
  return further !== null && isForgeHostName(further[1] as string);
}

/** The host a sign-in key is for; the key itself for a host's first account. */
export function hostOfSignInKey(key: string): string {
  const further = FURTHER_KEY.exec(key);
  return further ? (further[1] as string) : key;
}

/** Whether a key is a host's first account, the one every earlier version reads. */
export function isFirstSignInKey(key: string): boolean {
  return !FURTHER_KEY.test(key);
}

/** A further account's key on `host`, from a random id. */
export function furtherSignInKey(host: string, id: string): string {
  return `${host}+${id}`;
}

/** One sign-in on file as the project rule reads it: its key, host and account. */
export type HeldAccount = {
  key: string;
  host: string;
  /** The host's permanent number for the account; absent where the host never named one. */
  user?: string | undefined;
  createdAt: number;
};

/** What the project rule reads of a project: where it lives and the account it records. */
export type ProjectAccount = {
  host: string;
  /** The host's permanent number for the account the project uses; absent while its host held one account. */
  account?: string | null | undefined;
};

/**
 * The one sign-in that serves a project's requests, or none
 * (`docs/forge.md`, "Several accounts on one host"). A project that records
 * its account is served by that account alone, and by nothing while it is
 * signed out: never by another account on the host. A project with none
 * recorded was added while its host held one account, so it is served by
 * the only account there, else by the host's first account, the one it
 * used before a second was added; with neither, by nothing.
 */
export function signInServingProject(
  project: ProjectAccount,
  held: readonly HeldAccount[],
): string | undefined {
  const onHost = held.filter((account) => account.host === project.host);
  if (project.account) return onHost.find((account) => account.user === project.account)?.key;
  if (onHost.length === 1) return onHost[0]?.key;
  return onHost.find((account) => account.key === project.host)?.key;
}

/**
 * The account work with no project uses on a host - the first mate's own
 * calls, /feedback, the star ask: the host's first account, else the one
 * signed in longest.
 */
export function firstAccountOn(host: string, held: readonly HeldAccount[]): string | undefined {
  const onHost = held.filter((account) => account.host === host);
  const first = onHost.find((account) => account.key === host);
  if (first) return first.key;
  return [...onHost].sort((a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key))[0]
    ?.key;
}

/**
 * What a task waits behind for a project's account: the account by its
 * host and number (`<host>#<user>`), which outlasts its sign-in, so a task
 * waits for that account alone even once it is signed out; the host itself
 * for a project that records none.
 */
export function accountWaitTarget(host: string, user?: string | null): string {
  return user ? `${host}#${user}` : host;
}

/**
 * Whether someone else opened a pull request (docs/delivery-rigor.md, "Someone else's
 * pull request"): its author's permanent id is none of the app's sign-ins on
 * its host. It is decided by the host's number for each account, never by
 * comparing handles, which can be renamed and reused. A sign-in that names
 * no number could be the author's, so while one does, or while the host
 * holds no sign-in or the author is unknown, it is not someone else's.
 * Numbers match in any case: Bitbucket Data Center's are user names, which
 * it matches in any case too.
 */
export function pullIsTheirs(
  author: { id: string } | undefined,
  host: string,
  held: readonly HeldAccount[],
): boolean {
  const onHost = held.filter((account) => account.host === host);
  const id = author?.id.toLowerCase();
  return (
    id !== undefined &&
    id !== "" &&
    onHost.length > 0 &&
    onHost.every((account) => Boolean(account.user) && account.user?.toLowerCase() !== id)
  );
}

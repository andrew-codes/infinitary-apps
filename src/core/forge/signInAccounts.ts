import { randomBytes } from "node:crypto";
import {
  furtherSignInKey,
  type HeldAccount,
  hostOfSignInKey,
  isFirstSignInKey,
  signInServingProject,
} from "@shared/forgeAccounts";
import * as m from "@shared/i18n/messages.generated";
import type { ForgeSignInFacts } from "./signInStore";
import type { ForgeSignInsOptions } from "./signIns";

/**
 * What the account rules of several sign-ins on one host (docs/forge.md,
 * "Several accounts on one host") read and call on `ForgeSignIns`.
 */
export type SignInAccountReach = {
  options: Pick<
    ForgeSignInsOptions,
    "store" | "recordsNoAccount" | "onAccountAdded" | "onAccountRemoved"
  >;
  /** Every sign-in key on file. */
  keys: () => readonly string[];
  readable: (key: string) => ForgeSignInFacts | undefined;
  checkHost: (key: string) => Promise<void>;
  nameOf: (key: string) => string | undefined;
};

/**
 * Every sign-in on file, readable or not, as the project rule reads them
 * (`@shared/forgeAccounts`); an unreadable one names no account.
 */
export function heldAccounts(reach: SignInAccountReach, host?: string): HeldAccount[] {
  return reach.keys().flatMap((key) => {
    const on = hostOfSignInKey(key);
    if (host !== undefined && on !== host) return [];
    const facts = reach.readable(key);
    return [
      {
        key,
        host: on,
        ...(facts?.user ? { user: facts.user } : {}),
        createdAt: facts?.createdAt ?? 0,
      },
    ];
  });
}

/** The sign-in on `host` that is the account a host answered for, by its number, or else its login. */
export function sameAccountOn(
  reach: SignInAccountReach,
  host: string,
  reading: { user?: string | undefined; login: string | null },
): string | undefined {
  return heldAccounts(reach, host).find((account) => {
    if (reading.user && account.user) return account.user === reading.user;
    const record = reach.readable(account.key);
    return reading.login !== null && record?.login === reading.login;
  })?.key;
}

/**
 * Where a new sign-in on `host` is kept: over the sign-in of the same
 * account, which it renews; else over the one a sign-in again was asked for
 * (`wanted`) or any other on the host that cannot be read, which names no
 * account; else under the host's own name while that is free; else under a
 * new further key. An account the host did not name replaces `wanted` or the
 * host's first, as before several accounts. Before a further account is
 * kept, every project on the host that records no account is given the one
 * it used until now (`onAccountAdded`), so the new account serves none of them.
 */
export async function placeNewSignIn(
  reach: SignInAccountReach,
  host: string,
  reading: { user?: string | undefined; login: string | null },
  wanted?: string,
): Promise<string> {
  const onHost = heldAccounts(reach, host);
  const same = sameAccountOn(reach, host, reading);
  if (same) return same;
  const unreadable = (key: string) => reach.options.store.facts(key) === "unreadable";
  if (wanted && hostOfSignInKey(wanted) === host && (unreadable(wanted) || !reading.login))
    return wanted;
  if (!reading.login) return onHost.find((account) => account.key === host)?.key ?? host;
  const broken = onHost.find((account) => unreadable(account.key));
  if (broken) return broken.key;
  if (onHost.length === 0) return host;
  // The account every project there without one uses now learns its number first.
  const serving = signInServingProject({ host }, onHost);
  const needed = !!serving && !!reach.options.recordsNoAccount?.(host);
  if (needed && serving && !reach.readable(serving)?.user) await reach.checkHost(serving);
  const servingUser = serving ? reach.readable(serving)?.user : undefined;
  // Without its number those projects could not keep it, and the new account would serve them.
  if (needed && serving && !servingUser) {
    const name = reach.nameOf(serving) ?? host;
    throw new Error(
      reach.readable(serving)
        ? m.settingsForgeAccountUnconfirmed({ host: name })
        : m.settingsForgeAccountSignInAgain({ host: name }),
    );
  }
  if (servingUser) reach.options.onAccountAdded?.(host, servingUser);
  if (!onHost.some((account) => account.key === host)) return host;
  return furtherSignInKey(host, randomBytes(8).toString("hex"));
}

/**
 * Before the sign-in `key` goes while another stays on its host: the
 * projects it served without recording an account are given its number, so
 * they wait for it rather than move to the other. Nothing is written while
 * the host holds one account, since the next one serves its projects.
 * Without its number they could not keep it, and the sign-out is refused.
 */
export function beforeSignOut(
  reach: SignInAccountReach,
  key: string,
  record: ForgeSignInFacts | undefined,
): void {
  const on = hostOfSignInKey(key);
  const onHost = heldAccounts(reach, on);
  if (onHost.length < 2 || signInServingProject({ host: on }, onHost) !== key) return;
  if (!record?.user && reach.options.recordsNoAccount?.(on)) {
    const name = reach.nameOf(key) ?? on;
    if (!record) throw new Error(m.settingsForgeAccountSignInAgain({ host: name }));
    void reach.checkHost(key);
    throw new Error(m.settingsForgeAccountUnconfirmed({ host: name }));
  }
  if (record?.user) reach.options.onAccountRemoved?.(on, record.user);
}

/**
 * Whether a sign-in is on file (whatever its health): the one a key names
 * (`@shared/forgeAccounts`), or for a host, any account there.
 */
export function signedInWith(reach: SignInAccountReach, target: string): boolean {
  const readable = (key: string) => reach.readable(key) !== undefined;
  if (readable(target)) return true;
  if (target !== hostOfSignInKey(target)) return false;
  return heldAccounts(reach, target).some((account) => readable(account.key));
}

/** A host's first account first, then the others in the order they were added. */
export function bySignInOrder(
  a: { host: string; key?: string | undefined; since: number },
  b: { host: string; key?: string | undefined; since: number },
): number {
  return (
    a.host.localeCompare(b.host) ||
    Number(!isFirstSignInKey(a.key ?? a.host)) - Number(!isFirstSignInKey(b.key ?? b.host)) ||
    a.since - b.since
  );
}

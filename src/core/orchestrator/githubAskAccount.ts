import type { ForgeWriteAsk } from "@shared/writeAsk";
import type { Forge } from "../forge";
import { forgeSignInKey } from "../forge/signIns";

/** The host's address a forge with none of its own stands for. */
export const GITHUB_HOST = "github.com";

/**
 * The sign-in a write through `target` would go through: the project's, or
 * the named host's for a write through a host's sign-in, by the sign-in
 * store's key, which is how a kept write finds its connection (docs/forge.md,
 * "A write that asks").
 */
export function sendingSignIn(target: { forge: Forge }): string {
  return forgeSignInKey(target.forge.signInKey?.() ?? target.forge.host ?? GITHUB_HOST);
}

/**
 * Whether a kept write still goes where it was asked: the same way, kind and
 * host, and, where it was kept with an account, that account. A key can come
 * to hold another account after a sign-out, and the write then goes nowhere.
 */
export function sameAskTarget(
  ask: Pick<ForgeWriteAsk, "via" | "kind" | "host" | "account">,
  target: { via: ForgeWriteAsk["via"]; forge: Forge },
  account: string | undefined,
): boolean {
  return (
    target.via === ask.via &&
    target.forge.kind === ask.kind &&
    (target.forge.host ?? GITHUB_HOST) === ask.host &&
    (ask.account === undefined || account === ask.account)
  );
}

/**
 * The account fields a kept write through an account's sign-in carries: the
 * sign-in it names, where that is not its host's first account, and the
 * host's permanent number for the account it held when kept, so the click
 * sends it through that account or not at all.
 */
export function accountAskFields(
  forge: Forge,
  account: string | undefined,
): { signIn?: string; account?: string } {
  const key = forge.signInKey?.();
  return {
    ...(forge.host && key && key !== forge.host ? { signIn: key } : {}),
    ...accountField(account),
  };
}

export function accountField(account: string | undefined): { account?: string } {
  return account ? { account } : {};
}

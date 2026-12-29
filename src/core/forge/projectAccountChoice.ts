import { forgeOf } from "@shared/forge";
import { accountWaitTarget } from "@shared/forgeAccounts";
import * as m from "@shared/i18n/messages.generated";
import type { RepoPolicyPatch, RepoSetupSpec, RepoView } from "@shared/repos";
import type { CoreServices } from "../coreServices";
import { blockedProjectError, SignInRequiredError, signInRefusal } from "./signInRefusal";

type AccountServices = Pick<CoreServices, "forgeAccountToAdd" | "forges">;

/**
 * The account a project added or moved onto a host with several accounts
 * takes (docs/forge.md, "Several accounts on one host"): the one that can
 * open it, else the only one of those that can push. None that can open
 * it asks for a sign-in; several that can open it, none or several of which
 * can push, take `chosen`, the person's Account choice, when it is one of
 * them and else ask for one; a read that failed says the check could not be
 * made. Each refusal throws. Nothing while the host holds one account,
 * which serves it unrecorded.
 */
export async function accountForOrigin(
  services: AccountServices,
  origin: string,
  chosen?: string,
): Promise<string | undefined> {
  const found = await services.forgeAccountToAdd(origin);
  if (found.kind === "use") return found.account;
  if (found.kind === "choose") {
    if (found.accounts.some((account) => account.user === chosen)) return chosen;
    throw new Error(
      m.settingsAddProjectChooseAccount({
        accounts: found.accounts.map((account) => account.login ?? account.user).join(", "),
      }),
    );
  }
  const name = services.forges.nameOf(found.host) ?? found.host;
  if (found.kind === "unknown")
    throw new Error(m.settingsAddProjectAccountCheckFailed({ host: name }));
  const where = forgeOf(origin, services.forges.knownHosts());
  if (found.block) throw blockedProjectError(found.block, where.name ?? "This project");
  throw new SignInRequiredError(
    m.settingsAddProjectNoAccountOpens({ host: name }),
    signInRefusal({
      host: found.host,
      name,
      // i18n-exempt: a refusal served to the first mate, which stays English
      context: `${where.name ?? "This project"} could not be added. Sign in to an account that can open it, then try again.`,
    }),
  );
}

/** A clone that names no account takes the one `accountForOrigin` answers. */
export async function withForgeAccount(
  services: AccountServices,
  spec: RepoSetupSpec,
): Promise<RepoSetupSpec> {
  if (spec.kind !== "clone" || spec.forgeAccount) return spec;
  const account = await accountForOrigin(services, spec.origin, spec.accountChoice);
  return account ? { ...spec, forgeAccount: account } : spec;
}

/**
 * The account a folder being adopted takes, from the address its git names,
 * read before anything is added so a refusal leaves nothing behind.
 */
export async function adoptingAccount(
  services: Pick<CoreServices, "forgeAccountToAdd" | "forges" | "repos">,
  spec: RepoSetupSpec,
): Promise<string | undefined> {
  if (spec.kind !== "adopt") return undefined;
  const checked = await services.repos.check(spec);
  if ("existing" in checked || !checked.origin) return undefined;
  return accountForOrigin(services, checked.origin, spec.accountChoice);
}

/**
 * Add project under the account its rule picks: a clone carries it into the
 * setup, and a folder adopted from a host with several accounts records it
 * once added.
 */
export async function setupWithAccount(
  services: Pick<CoreServices, "forgeAccountToAdd" | "forges" | "repos">,
  spec: RepoSetupSpec,
) {
  const adopting = await adoptingAccount(services, spec);
  const result = await services.repos.setup(await withForgeAccount(services, spec));
  if (adopting && result.created && !result.repo.forgeAccount)
    result.repo = services.repos.configure(result.repo.id, { forgeAccount: adopting });
  return result;
}

/**
 * A project moved onto another host takes that host's account by the Add
 * project rule; an account sent with the address decides only when the rule
 * leaves several. Changes that keep the host pass unchanged.
 */
export async function withMovedAccount(
  services: AccountServices,
  before: RepoView | undefined,
  changes: RepoPolicyPatch,
): Promise<RepoPolicyPatch> {
  if (!changes.origin) return changes;
  if (forgeOf(changes.origin, services.forges.knownHosts()).host === (before?.host?.name ?? null))
    return changes;
  const { forgeAccount: chosen, ...rest } = changes;
  const account = await accountForOrigin(services, changes.origin, chosen ?? undefined);
  return account ? { ...rest, forgeAccount: account } : rest;
}

/**
 * Saves the project's changes; when its account changed, a task held behind the account the
 * project used goes again, and waits anew only if its account still lacks.
 */
export function configureWithAccount(
  services: Pick<CoreServices, "repos" | "supervisor">,
  before: RepoView | undefined,
  repoId: string,
  changes: RepoPolicyPatch,
): RepoView {
  const configured = services.repos.configure(repoId, changes);
  const host = before?.host?.name;
  if (host && host === configured.host?.name && before?.forgeAccount !== configured.forgeAccount)
    void services.supervisor.resumeForgeSignInTasks(accountWaitTarget(host, before?.forgeAccount));
  return configured;
}

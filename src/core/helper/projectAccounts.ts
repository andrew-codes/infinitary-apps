import { forgeOf, isRepository, type KnownForgeHost } from "@shared/forge";

/**
 * The account each project uses on this computer, as the home last named it
 * (docs/forge.md, "Several accounts on one host"). The work mode holds the
 * one record, so its git and its question about an organization use a named
 * account before the conversations' code loads (docs/helper.md, "Loaded only
 * with work"); the working copies read the same one after.
 */
export class ProjectAccounts {
  private readonly named = new Map<string, string | undefined>();

  constructor(private readonly knownHosts: () => readonly KnownForgeHost[]) {}

  /** Notes a project's account, replacing the one named under another spelling of its address. */
  name(origin: string, account: string | undefined): void {
    const { host, owner, name } = forgeOf(origin, this.knownHosts());
    if (host && owner && name)
      for (const known of [...this.named.keys()])
        if (isRepository(known, host, `${owner}/${name}`)) this.named.delete(known);
    this.named.set(origin, account);
  }

  /** The project the home named at a repository; `undefined` when it named none. */
  at(host: string, repository: string): { account?: string } | undefined {
    for (const [origin, account] of this.named)
      if (isRepository(origin, host, repository)) return account ? { account } : {};
    return undefined;
  }
}

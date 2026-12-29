import { isRepository } from "@shared/forge";
import type { AppDatabase } from "../storage/db";

/**
 * The code-host account each project uses (docs/forge.md, "Several accounts
 * on one host"): the `forge_account` column, written here alone for
 * `RepoRegistry`, and the account of a clone still under way, whose project
 * has no row yet.
 */
export class RepoAccounts {
  private readonly cloning = new Map<string, string | undefined>();
  /** The accounts held on each host, by the host's permanent number; none until the forge's sign-ins open. */
  private held: (host: string) => readonly string[] = () => [];

  constructor(private readonly db: AppDatabase) {}

  know(accounts: (host: string) => readonly string[]): void {
    this.held = accounts;
  }

  /** Runs a clone whose fetch is sent with `account` alone, as `cloningAccount` answers while it runs. */
  async whileCloning<T>(origin: string, account: string | undefined, run: () => Promise<T>) {
    this.cloning.set(origin, account);
    try {
      return await run();
    } finally {
      this.cloning.delete(origin);
    }
  }

  cloningAccount(host: string, repository: string): { account?: string } | undefined {
    for (const [origin, account] of this.cloning)
      if (isRepository(origin, host, repository)) return account ? { account } : {};
    return undefined;
  }

  /** Records `account` on each of `ids` that records none; says which were given it. */
  stamp(ids: readonly string[], account: string): string[] {
    // i18n-exempt: a database statement, read by no person
    const given = this.db.prepare(
      "UPDATE repos SET forge_account = ? WHERE id = ? AND forge_account IS NULL",
    );
    return ids.filter((id) => given.run(account, id).changes > 0);
  }

  record(id: string, account: string | null): void {
    // i18n-exempt: a database statement, read by no person
    this.db.prepare("UPDATE repos SET forge_account = ? WHERE id = ?").run(account, id);
  }

  /** Why a project's Account cannot be set to `account` on `host`, where it lives or moves to, or nothing when it can. */
  refusal(host: string | null | undefined, account: string): string | undefined {
    if (!host)
      // i18n-exempt: a tool answer served to the first mate
      return "Choose an account only for a project that lives on a code host.";
    if (!this.held(host).includes(account))
      // i18n-exempt: a tool answer served to the first mate
      return `No account with that number is signed in to ${host}; sign it in first.`;
    return undefined;
  }
}

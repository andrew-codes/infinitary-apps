/**
 * The models each account has refused, so an offer to move work off one
 * never names another the account refused too (docs/inbox.md, "Stuck at its
 * provider"): the first mate's failure card and a stuck task's move both
 * read it. A model that answers a turn on the account is taken off.
 *
 * Kept in memory, as `AccountRefusals` is: after a restart a refused model
 * can be offered once more, and it is still moved to only when asked.
 */
export class RefusedModels {
  private readonly refused = new Map<string, Set<string>>();

  /** `account` is the account a turn ran on, or its provider for a turn on none. */
  note(account: string, modelId: string): void {
    const models = this.refused.get(account) ?? new Set<string>();
    models.add(modelId);
    this.refused.set(account, models);
  }

  answered(account: string, modelId: string): void {
    this.refused.get(account)?.delete(modelId);
  }

  has(account: string, modelId: string): boolean {
    return this.refused.get(account)?.has(modelId) === true;
  }
}

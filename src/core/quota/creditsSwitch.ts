import {
  type CreditsOffered,
  clockDay,
  creditsOfferOf,
  learnsCredits,
  type QuotaCreditState,
  type QuotaProviderView,
  type QuotaSnapshotView,
  savedResetsNow,
  servedProviderOf,
} from "@shared/quota";
import type { AccountVault } from "../pi/accountVault";
import { effectiveFromProvider, limitingResetOf } from "./catalog";

/**
 * Keep going on credits (INF-4104 piece 2, docs/quota.md "Keep going on
 * credits"): the account's switch laid over its quota row, and what a new
 * snapshot says about an account that keeps going - it started spending
 * credits, its credits ran out, or they answer again.
 */

/**
 * What the vault holds of an account's credits, as every row is stamped
 * with it: its switch while no refusal is held, and what its provider's
 * answers taught where its reading says nothing.
 */
export type CreditsHeld = Pick<AccountVault, "servesOnCredits" | "learnedCredits">;

export function stampSwitch(row: QuotaProviderView, held: CreditsHeld): QuotaProviderView {
  const { keepGoingOnCredits: _was, credits: read, ...rest } = row;
  // A learned state is laid on afresh, so one whose hold ended never stays
  // on a saved reading.
  const credits = learnsCredits(row.provider)
    ? row.accountId && held.learnedCredits(row.accountId)
    : read;
  return {
    ...rest,
    ...(credits ? { credits } : {}),
    ...(row.accountId && held.servesOnCredits(row.accountId) ? { keepGoingOnCredits: true } : {}),
  };
}

export function stampSnapshot(snapshot: QuotaSnapshotView, held: CreditsHeld): QuotaSnapshotView {
  return {
    ...snapshot,
    providers: snapshot.providers.map((row) => stampSwitch(row, held)),
  };
}

/** What one snapshot changed for the accounts that keep going on credits. */
export type CreditsChange = {
  /** One feed line each: an account started spending credits, or its credits ran out. */
  lines: string[];
  /** Accounts whose credits answer again after they were spent or off (a top-up). */
  available: string[];
};

type Seen = { spending: boolean; state: QuotaCreditState | undefined };

function nameOf(row: QuotaProviderView): string {
  return row.accountLabel ? `${row.label} · ${row.accountLabel}` : row.label;
}

/**
 * Reads each snapshot against the one before it. A line is said only for a
 * change seen while the app runs, so a restart says nothing again.
 */
export class CreditsWatch {
  private readonly seen = new Map<string, Seen>();

  /**
   * `switchOn` reads the account's switch itself, held by a refusal or not;
   * `where` says which computer that runs work the accounts are on ("on
   * Mac mini"), absent for this Mac's own.
   */
  constructor(
    private readonly switchOn: (accountId: string) => boolean,
    private readonly where?: string,
  ) {}

  observe(snapshot: QuotaSnapshotView, now: number): CreditsChange {
    const lines: string[] = [];
    const available: string[] = [];
    const named = (row: QuotaProviderView) =>
      this.where ? `${nameOf(row)} ${this.where}` : nameOf(row);
    for (const row of snapshot.providers) {
      const accountId = row.accountId;
      if (!accountId) continue;
      const before = this.seen.get(accountId);
      const state = row.credits?.state;
      // Where the reading never says the credits answer, only a paid
      // request served past it does.
      const spending =
        row.status === "ok" &&
        !row.stale &&
        effectiveFromProvider(row, now).onCredits === true &&
        (!learnsCredits(row.provider) || row.credits?.inUse === true);
      this.seen.set(accountId, { spending, state });
      if (!before || !this.switchOn(accountId)) continue;
      if (spending && !before.spending) {
        const reset = limitingResetOf(row, now);
        lines.push(
          `${named(row)} is spending credits now: its allowance is used up${
            reset !== undefined ? ` until ${clockDay(reset, now)}` : ""
          }.`,
        );
      }
      if (state === "spent" && before.state !== "spent") {
        lines.push(
          `${named(row)} has used up its credits. Work on it waits until its allowance resets.`,
        );
      }
      if (state === "available" && (before.state === "spent" || before.state === "off")) {
        available.push(accountId);
      }
    }
    return { lines, available };
  }
}

/** One crew run-out card to raise: the account and what its credits are. */
export type CreditsOffer = {
  accountId: string;
  name: string;
  resetsAt?: string;
  /** Absent when only its saved resets are offered. */
  credits?: CreditsOffered;
  /** Saved resets that would apply now, when its provider says so (docs/quota.md, "Saved resets"). */
  savedResets?: { provider: string; count: number };
};

/**
 * The crew's run-out cards a decision earns (docs/quota.md "Keep going on
 * credits"): each account of the named providers whose allowance is spent,
 * whose provider says its credits are available or a saved reset would
 * refill it (docs/codex-client.md), and whose switch is off
 * (`switchOn`) - once per account until its allowance answers again,
 * remembered in `offered` (`forgetAnsweredOffers`). A reset time is not the
 * key: Codex's moves with every reading.
 */
export function creditsOffers(
  snapshot: QuotaSnapshotView | undefined,
  piProviders: readonly string[],
  offered: Set<string>,
  switchOn: (accountId: string) => boolean,
  now: number,
): CreditsOffer[] {
  const offers: CreditsOffer[] = [];
  for (const row of snapshot?.providers ?? []) {
    const accountId = row.accountId;
    if (!accountId || switchOn(accountId)) continue;
    const credits = creditsOfferOf(row);
    const savedResets = savedResetsNow(row);
    if (credits === undefined && savedResets === undefined) continue;
    if (!piProviders.includes(servedProviderOf(row.provider))) continue;
    const effective = effectiveFromProvider(row, now).effectivePercentRemaining;
    if (effective === undefined || effective > 0) continue;
    if (offered.has(accountId)) continue;
    offered.add(accountId);
    const reset = limitingResetOf(row, now);
    offers.push({
      accountId,
      name: nameOf(row),
      ...(reset !== undefined ? { resetsAt: clockDay(reset, now) } : {}),
      ...(credits ? { credits } : {}),
      ...(savedResets !== undefined
        ? { savedResets: { provider: row.provider, count: savedResets } }
        : {}),
    });
  }
  return offers;
}

/**
 * Each offered account whose allowance answers again (a measured reading
 * above zero) may be offered once more when it is next spent.
 */
export function forgetAnsweredOffers(
  snapshot: QuotaSnapshotView | undefined,
  offered: Set<string>,
  now: number,
): void {
  for (const row of snapshot?.providers ?? []) {
    if (!row.accountId || !offered.has(row.accountId)) continue;
    const effective = effectiveFromProvider(row, now).effectivePercentRemaining;
    if (effective !== undefined && effective > 0) offered.delete(row.accountId);
  }
}

/** Accounts in `snapshot` whose allowance answers again (a measured reading above zero). */
export function answeredOfferAccounts(
  snapshot: QuotaSnapshotView | undefined,
  now: number,
): string[] {
  const answered: string[] = [];
  for (const row of snapshot?.providers ?? []) {
    if (!row.accountId) continue;
    const effective = effectiveFromProvider(row, now).effectivePercentRemaining;
    if (effective !== undefined && effective > 0) answered.push(row.accountId);
  }
  return answered;
}

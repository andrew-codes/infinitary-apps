import type { Card } from "@shared/cards";
import { choicesCoveredBy, normalizeOfferChoices } from "@shared/offerAnswers";
import type { QuotaSnapshotView } from "@shared/quota";
import type { ComputerSignIns, SignInPlace } from "@shared/signIns";
import type { ComputerSignInsSide } from "../computers/computers";
import {
  creditsOfferCard,
  creditsOfferCardId,
  creditsOfferChoices,
} from "../orchestrator/hostCards";
import type { OfferAnswers } from "../orchestrator/offerAnswers";
import {
  answeredOfferAccounts,
  type CreditsOffer,
  CreditsWatch,
  creditsOffers,
} from "./creditsSwitch";

/**
 * Keep going on credits at the home (docs/quota.md "Keep going on credits"):
 * each account's switch, the crew's run-out card that offers it and the feed
 * lines that say it started spending or ran out, for this Mac's own accounts
 * and for each computer that runs work's. A computer's switch is saved on
 * that computer, so the home only sends it there and reads its rows back.
 */
export type CreditsCardsOptions = {
  /** Each computer's own accounts, where the switch is saved (`ComputerPort`). */
  at: (deviceId: string | null) => { signIns: Pick<ComputerSignInsSide, "said" | "fresh" | "set"> };
  /** Whether this Mac's own account's switch is on, held by a refusal or not. */
  onHere: (accountId: string) => boolean;
  /** This Mac's newest allowance reading. */
  latest: () => QuotaSnapshotView | undefined;
  /** The feed lines a new reading of this Mac's own says (`HomeQuota.noteCredits`). */
  noteHere: (snapshot: QuotaSnapshotView) => string[];
  /** Each computer that runs work's own sign-ins and its switch there (`DeviceSignIns`). */
  computers: {
    lastSaid: (deviceId: string) => ComputerSignIns | null;
    placeOf: (deviceId: string) => Pick<SignInPlace, "where" | "said"> | undefined;
    /** Whether that computer can use a saved reset now: it takes the order and is in reach. */
    canUseSavedReset: (deviceId: string) => boolean;
    /** Whether that computer takes the switch for a provider whose credits it learns (`learnsCredits`). */
    takesLearnedCredits: (deviceId: string) => boolean;
  };
  /**
   * Whether a run-out card may offer to turn on the account's Use saved
   * resets on their own (docs/quota.md): it is off, and where it is the
   * switch can be turned on. Absent offers it nowhere.
   */
  offersAutoResets?: (accountId: string, deviceId?: string) => boolean;
  cards: {
    raiseHostCard: (card: Omit<Card, "author" | "priority" | "status" | "createdAt">) => unknown;
    withdrawHostCard: (id: string, reason: string) => void;
  };
  /** One feed line. */
  note: (text: string) => void;
  /** Persistent offer-decline record at the home (`OfferAnswers`, INF-9313 part 2). */
  offerAnswers?: Pick<OfferAnswers, "isDeclined" | "clear">;
  now: () => number;
};

export class CreditsCards {
  /** Choices offered in the current spent episode, by account (so an unanswered card does not stack, while a new choice still raises). */
  private readonly offeredHere = new Map<string, string[]>();
  private readonly offeredThere = new Map<string, Map<string, string[]>>();
  private readonly watchThere = new Map<string, CreditsWatch>();

  constructor(private readonly options: CreditsCardsOptions) {}

  /** Turns an account's switch; with `deviceId`, that computer's own, saved there. */
  async setKeepGoing(accountId: string, on: boolean, deviceId?: string): Promise<void> {
    await this.options.at(deviceId ?? null).signIns.set({ kind: "keep-going", accountId, on });
    if (on)
      this.options.cards.withdrawHostCard(creditsOfferCardId(accountId, deviceId), "kept going");
  }

  /**
   * A committed crew decision dropped a level or waits on these providers'
   * spent allowance, on this Mac or on `deviceId`: the run-out card, once
   * per spent allowance of an account.
   */
  spentAt(piProviders: string[], deviceId?: string): void {
    if (!deviceId) {
      for (const offer of creditsOffers(
        this.options.latest(),
        piProviders,
        new Set(),
        this.options.onHere,
        this.options.now(),
      )) {
        const auto = this.autoOffer(offer, offer.accountId);
        const choices = creditsOfferChoices({ ...offer, ...auto });
        if (
          this.alreadyAnsweredOrOffered(offer.accountId, this.offeredHere, offer.accountId, choices)
        )
          continue;
        this.rememberOffered(this.offeredHere, offer.accountId, choices);
        this.options.cards.raiseHostCard(creditsOfferCard({ ...offer, ...auto }));
      }
      return;
    }
    const place = this.options.computers.placeOf(deviceId);
    if (!place) return;
    const resets = this.options.computers.canUseSavedReset(deviceId);
    const learned = this.options.computers.takesLearnedCredits(deviceId);
    const offered = this.offeredOn(deviceId);
    for (const offer of creditsOffers(
      this.options.computers.lastSaid(deviceId)?.quota ?? undefined,
      piProviders,
      new Set(),
      this.onThere(deviceId),
      this.options.now(),
    )) {
      // A computer that cannot use a saved reset now is offered none: an older one, or one out of reach.
      const { savedResets, credits, ...rest } = offer;
      const shown: CreditsOffer = {
        ...rest,
        // An older one refuses the switch for a provider that never says what its credits are.
        ...(credits && (learned || !credits.unknown) ? { credits } : {}),
        ...(resets && savedResets ? { savedResets } : {}),
      };
      if (!shown.credits && !shown.savedResets) continue;
      const auto = this.autoOffer(shown, shown.accountId, deviceId);
      const choices = creditsOfferChoices({ ...shown, ...auto });
      const subject = `${shown.accountId}@${deviceId}`;
      if (this.alreadyAnsweredOrOffered(subject, offered, shown.accountId, choices)) continue;
      this.rememberOffered(offered, shown.accountId, choices);
      this.options.cards.raiseHostCard(
        creditsOfferCard({
          ...shown,
          ...auto,
          computer: { deviceId, where: place.where, said: place.said },
        }),
      );
    }
  }

  /** A new reading of this Mac's own allowance. */
  readHere(snapshot: QuotaSnapshotView | undefined): void {
    const now = this.options.now();
    for (const accountId of answeredOfferAccounts(snapshot, now)) {
      this.offeredHere.delete(accountId);
      // A Claude switch no holds until that account's allowance answers again (INF-9313 part 2).
      this.options.offerAnswers?.clear("claude-switch", accountId);
    }
    // Keep going on credits: started spending, ran out, answers again.
    for (const text of snapshot ? this.options.noteHere(snapshot) : []) this.options.note(text);
  }

  /** A computer that runs work said its sign-ins, its allowance as read there. */
  readThere(deviceId: string): void {
    const snapshot = this.options.computers.lastSaid(deviceId)?.quota;
    const where = this.options.computers.placeOf(deviceId)?.where;
    if (!snapshot || !where) return;
    const now = this.options.now();
    const offered = this.offeredOn(deviceId);
    for (const accountId of answeredOfferAccounts(snapshot, now)) {
      offered.delete(accountId);
      this.options.offerAnswers?.clear("claude-switch", `${accountId}@${deviceId}`);
    }
    // That computer ends its own refusal hold on a top-up; the home only says the lines.
    let watch = this.watchThere.get(deviceId);
    if (!watch) {
      watch = new CreditsWatch(this.onThere(deviceId), where);
      this.watchThere.set(deviceId, watch);
    }
    for (const text of watch.observe(snapshot, now).lines) this.options.note(text);
  }

  private alreadyAnsweredOrOffered(
    subject: string,
    offered: Map<string, string[]>,
    accountId: string,
    choices: readonly string[],
  ): boolean {
    if (this.options.offerAnswers?.isDeclined("credits", subject, choices)) return true;
    const prior = offered.get(accountId);
    return prior !== undefined && choicesCoveredBy(choices, prior);
  }

  private rememberOffered(
    offered: Map<string, string[]>,
    accountId: string,
    choices: readonly string[],
  ): void {
    const prior = offered.get(accountId) ?? [];
    offered.set(accountId, normalizeOfferChoices([...prior, ...choices]));
  }

  /** The card's offer to turn on Use saved resets on their own, beside a saved reset it offers. */
  private autoOffer(
    offer: CreditsOffer,
    accountId: string,
    deviceId?: string,
  ): { offerAutoResets?: true } {
    return offer.savedResets && this.options.offersAutoResets?.(accountId, deviceId)
      ? { offerAutoResets: true }
      : {};
  }

  private offeredOn(deviceId: string): Map<string, string[]> {
    let offered = this.offeredThere.get(deviceId);
    if (!offered) {
      offered = new Map();
      this.offeredThere.set(deviceId, offered);
    }
    return offered;
  }

  /** Whether an account's switch is on there, as that computer's own rows say. */
  private onThere(deviceId: string): (accountId: string) => boolean {
    return (accountId) =>
      this.options.computers
        .lastSaid(deviceId)
        ?.accounts.some((account) => account.id === accountId && account.keepGoingOnCredits) ===
      true;
  }
}

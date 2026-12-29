import { HOME } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import {
  SECRET_DEVICE_WORDS,
  SECRET_ENROLL_CARD,
  type SecretApprovals,
  type SecretEnrollInput,
  type SecretsView,
} from "@shared/secrets";
import { askingView, askingViewLists } from "../askedFromAView";
import { approvalKey, type RemoteDecision } from "./approvals";
import type { ApprovalDevice } from "./authority";
import { ApproverNeeds, enrollCardBody } from "./enrollment";
import {
  askingWindow,
  SECRET_APPROVER_FROM_CONTROLLER,
  type SecretChangeElsewhere,
  SIGNED_SECRET_UPKEEP,
} from "./fromAWindow";
import type { ProtectedSecrets } from "./protected";
import { SECRET_REQUEST_LIFETIME_MS } from "./requests";

/** What setting up an approving device needs of Settings' controller (`SecretsSettings`). */
export type EnrollHost = {
  owner: () => Promise<ProtectedSecrets | undefined>;
  /** Whether a pass of this card group is still unspent. */
  offering: (group: string) => boolean;
  /** Raises a host card whose answers are spent through its chrome (`SecretOffers.offer`). */
  offer: (
    group: string,
    title: string,
    body: string,
    actions: { label: string; run: () => Promise<void> }[],
  ) => void;
  /** Keeps a pass only the program of the window `window` spends (`inf:secrets:enroll-confirm`). */
  offerTo: (
    group: string,
    window: string,
    run: (proof?: RemoteDecision) => Promise<void>,
  ) => string;
  /** The passes kept for `window`'s program, by card group. */
  offeredTo: (window: string) => { group: string; pass: string }[];
  now: () => number;
  spend: (pass: string, proof?: RemoteDecision) => Promise<void>;
  /** Drops every unspent pass of a card group. */
  drop: (group: string) => void;
  /** Saves the next approving devices under this computer's own fresh confirmation. */
  saveDevices: (
    change: (devices: ApprovalDevice[]) => ApprovalDevice[],
    reason: string,
  ) => Promise<boolean>;
  withdraw: (id: string, reason: string) => void;
  changed: () => void;
  /** The status line of the window this request came from. */
  say: (line: string) => void;
  controller: (device: string) => boolean;
  approvingComputer: (device: string) => boolean;
  computerName: (device: string) => string | undefined;
  homeName: () => string | undefined;
  changedElsewhere?: (change: SecretChangeElsewhere) => void;
};

/**
 * Setting up an approving device (docs/secrets.md, "Signed removals" and
 * "Setting up from a computer that controls it"): the switch on a paired
 * device's row asks it to offer its key, and the code card the key raises is
 * the one confirmation. Only the asking computer gets the Confirm pass.
 */
export class SecretEnrollments {
  /**
   * Paired devices whose switch the captain turned on, each with the window
   * that turned it on (`askingWindow`, "" for this computer's own): each
   * offers its key when it next reads its approvals.
   */
  private readonly asked = new Map<string, { window: string; upkeep: boolean }>();
  /** The paired device each waiting enrollment offer came from, by its approval device. */
  private readonly offeredFrom = new Map<string, string>();
  private readonly needs = new ApproverNeeds();
  private readonly offers = new Map<
    string,
    Omit<NonNullable<SecretApprovals["confirmHere"]>[number], "card" | "pass"> & { upkeep: boolean }
  >();
  /** Two simultaneous presses must not both read the first one's success. */
  private readonly saved = new Map<string, boolean>();

  constructor(private readonly host: EnrollHost) {}

  /** An enrolled phone can sign a use, not the addition of another approver. */
  private confirmation(
    devices: readonly ApprovalDevice[] | undefined,
    window: string,
    homeConfirms: boolean,
    upkeep: boolean,
  ): "local" | "signed" | undefined {
    if (!devices || !this.host.controller(window)) return;
    if (!devices.length) return upkeep || !homeConfirms ? "local" : undefined;
    if (!this.host.approvingComputer(window)) return;
    if (devices.some(({ paired }) => paired === window)) return upkeep ? "signed" : undefined;
    if (
      !homeConfirms &&
      !devices.some(({ paired }) => paired && this.host.approvingComputer(paired))
    )
      return "local";
  }

  setupView(devices: ApprovalDevice[] | undefined, homeConfirms: boolean) {
    const window = askingView();
    if (!window || !askingViewLists(SIGNED_SECRET_UPKEEP)) return {};
    const setupConfirmation = this.confirmation(devices, window, homeConfirms, true);
    return setupConfirmation ? { setupConfirmation } : {};
  }

  async canAsk(owner: ProtectedSecrets, window: string) {
    return this.confirmation(
      owner.authority()?.devices,
      window,
      await owner.canConfirm(),
      askingViewLists(SIGNED_SECRET_UPKEEP),
    );
  }

  ask(paired: string, upkeep: boolean): void {
    this.asked.set(paired, { window: askingWindow(), upkeep });
  }

  askedBy(paired: string, window: string): boolean {
    return this.asked.get(paired)?.window === window;
  }

  isAsked(paired: string): boolean {
    return this.asked.has(paired);
  }

  /** The switch turned off before its key enrolled: stop asking, and take down its card. */
  cancel(paired: string): void {
    this.asked.delete(paired);
    this.needs.delete(paired);
    for (const [device, from] of this.offeredFrom) {
      if (from !== paired) continue;
      this.offeredFrom.delete(device);
      this.offers.delete(`enroll-${device}`);
      this.host.drop(`enroll-${device}`);
      this.host.withdraw(`${SECRET_ENROLL_CARD}${device}`, SECRET_DEVICE_WORDS.cancelled);
    }
  }

  /**
   * A code card an earlier run of Infinitary left on the stack: the asking
   * and the passes behind it ended with that run, so its Confirm and allow
   * would save nothing. It comes down as Secrets starts, and turning the
   * switch on again asks the device to offer its key anew.
   */
  endEarlier(card: string): void {
    if (!card.startsWith(SECRET_ENROLL_CARD)) return;
    // A card this run raised holds a pass it can still spend.
    if (this.host.offering(`enroll-${card.slice(SECRET_ENROLL_CARD.length)}`)) return;
    this.host.withdraw(card, SECRET_DEVICE_WORDS.restarted);
  }

  /** Paired devices on their way to approving: a key's card is up, or the home waits for the key. */
  setups(): NonNullable<SecretsView["phones"]> {
    const comparing = new Map(
      [...this.offeredFrom]
        .filter(([device]) => this.host.offering(`enroll-${device}`))
        .map(([device, paired]) => [paired, `${SECRET_ENROLL_CARD}${device}`]),
    );
    return [
      ...[...comparing].map(([paired, card]) => ({ paired, state: "comparing" as const, card })),
      ...[...this.asked.keys()]
        .filter((paired) => !comparing.has(paired))
        .map((paired) => ({ paired, state: "waiting" as const, ...this.needs.of(paired) })),
    ];
  }

  /** The cards the asking window's program confirms, with their passes. */
  confirmHere(): SecretApprovals["confirmHere"] {
    const view = askingView();
    if (!view || !this.host.controller(view)) return undefined;
    const cards = this.host.offeredTo(view).flatMap(({ group, pass }) => {
      const offer = this.offers.get(group);
      if (!offer || (offer.upkeep && !askingViewLists(SIGNED_SECRET_UPKEEP))) return [];
      const { label, challenge } = offer;
      return [{ card: `card-secrets-${group}`, pass, label, ...(challenge ? { challenge } : {}) }];
    });
    return cards.length > 0 ? cards : undefined;
  }

  /**
   * A paired device offers its approval key. Nothing changes until the
   * captain compares the code on both screens and confirms; a new key for
   * the same device enrolls it at the next generation.
   */
  async enroll(input: SecretEnrollInput): Promise<void> {
    // The paired device that asks, so its row in Settings -> Devices carries the switch.
    const paired = askingView();
    const key = input.key;
    if (paired && this.needs.heard(paired, input, this.asked.has(paired))) this.host.changed();
    if (key === undefined) return;
    const owner = await this.host.owner().catch(() => undefined);
    if (!owner || (await owner.status()) !== "available" || !approvalKey(key)) return;
    const authority = owner.authority();
    if (!authority) return;
    const current = authority.devices.find((one) => one.device === input.device);
    // The same key offered again from a paired device the home has not linked
    // it to links it, through the same comparison and confirmation as a new key.
    if (current?.publicKey === key && (!paired || current.paired === paired)) return;
    const asked = paired ? this.asked.get(paired) : undefined;
    const homeConfirms = await owner.canConfirm();
    const controller = asked?.window || undefined;
    const confirmation = controller
      ? this.confirmation(authority.devices, controller, homeConfirms, !!asked?.upkeep)
      : undefined;
    if (controller ? !confirmation : !homeConfirms) return;
    if (paired && this.asked.get(paired) !== asked) return;
    if (paired) this.offeredFrom.set(input.device, paired);
    else this.offeredFrom.delete(input.device);
    const group = `enroll-${input.device}`;
    const settled = () => {
      if (paired) this.asked.delete(paired);
      this.offeredFrom.delete(input.device);
      this.offers.delete(group);
    };
    const next = (devices: ApprovalDevice[]): ApprovalDevice[] => [
      ...devices.filter((one) => one.device !== input.device),
      {
        device: input.device,
        label: input.label,
        generation: (devices.find((one) => one.device === input.device)?.generation ?? 0) + 1,
        publicKey: key,
        ...(paired ? { paired } : {}),
        ...(controller ? { confirmedOn: controller } : {}),
      },
    ];
    const expires = this.host.now() + SECRET_REQUEST_LIFETIME_MS;
    const proposal = { rules: authority.rules, devices: next(authority.devices) };
    const signed =
      controller && confirmation === "signed"
        ? owner.proposeEnrollment(proposal, controller, expires)
        : undefined;
    if (confirmation === "signed" && !signed) return;
    const there = controller
      ? asked?.upkeep && homeConfirms
        ? m.secretsEnrollOnComputer({ computer: this.host.computerName(controller) ?? controller })
        : m.secretsEnrollConfirmOn({
            home: this.host.homeName() ?? HOME.the,
            computer: this.host.computerName(controller) ?? controller,
          })
      : m.secretsEnrollConfirmHere();
    this.host.offer(
      group,
      SECRET_DEVICE_WORDS.enrollTitle(input.label),
      enrollCardBody(input, key, there, current),
      [
        ...(controller
          ? []
          : [
              {
                label: SECRET_DEVICE_WORDS.confirm,
                run: async () => {
                  const saved = await this.host.saveDevices(
                    next,
                    m.secretsEnrollHomeReason({ device: input.label }),
                  );
                  settled();
                  this.host.say(
                    saved
                      ? SECRET_DEVICE_WORDS.enrolled(input.label)
                      : SECRET_DEVICE_WORDS.unchanged,
                  );
                },
              },
            ]),
        { label: SECRET_DEVICE_WORDS.notNow, run: async () => settled() },
      ],
    );
    // The Confirm of a setup the controlling computer confirms is only its
    // program's, after that computer's own system confirmation: no card
    // chrome, no other window and no phone holds its pass.
    this.offers.delete(group);
    if (controller) {
      const upkeep = !!asked?.upkeep;
      this.offers.set(group, {
        label: input.label,
        upkeep,
        ...(signed ? { challenge: signed.challenge } : {}),
      });
      const active = () =>
        this.host.now() < expires &&
        this.host.controller(controller) &&
        (!paired || this.asked.get(paired) === asked);
      const pass = this.host.offerTo(group, controller, async (proof) => {
        let saved = false;
        try {
          saved = signed
            ? await signed.save(proof, () => active() && this.host.approvingComputer(controller))
            : !proof &&
              (await owner.saveEnrollmentConfirmedOn(
                proposal,
                controller,
                authority.revision,
                (canConfirm) =>
                  active() &&
                  this.confirmation(authority.devices, controller, canConfirm, upkeep) === "local",
              )) === "stored";
        } finally {
          // The pass is spent whether the save stored, refused or threw (a throw
          // reaches `decide`, which says the store is unavailable and answers
          // the program unsaved), so no window can answer the card any more:
          // it comes down everywhere, as the home's own card does once answered.
          settled();
          this.saved.set(pass, saved);
          const line = saved
            ? SECRET_DEVICE_WORDS.enrolled(input.label)
            : SECRET_DEVICE_WORDS.unchanged;
          this.host.say(line);
          this.host.withdraw(`card-secrets-${group}`, line);
        }
        if (saved)
          this.host.changedElsewhere?.({
            kind: "approver",
            window: controller,
            device: input.label,
          });
      });
    }
    this.host.changed();
  }

  async confirm(pass: string, proof?: RemoteDecision): Promise<{ saved: boolean }> {
    const view = askingView();
    if (!view || !askingViewLists(SECRET_APPROVER_FROM_CONTROLLER) || !this.host.controller(view))
      return { saved: false };
    const offered = this.host.offeredTo(view).find((one) => one.pass === pass);
    if (!offered) return { saved: false };
    const offer = this.offers.get(offered.group);
    if (!offer || (offer.upkeep && !askingViewLists(SIGNED_SECRET_UPKEEP))) return { saved: false };
    await this.host.spend(pass, proof);
    const saved = this.saved.get(pass) ?? false;
    this.saved.delete(pass);
    return { saved };
  }
}

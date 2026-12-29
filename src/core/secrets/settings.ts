import { randomUUID } from "node:crypto";
import type { Card } from "@shared/cards";
import type { RestartLock } from "@shared/channels/secrets";
import { HOME } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import { type RecoveryAnswer, type RecoveryAsk, recoveryOperation } from "@shared/recoveryWindow";
import { SECRET_GIVE_WORDS } from "@shared/secretGive";
import { secretName as nameOf } from "@shared/secretNames";
import {
  type PairedCopyAnswer,
  type PairedCopyInput,
  SAVED_DECISION_WORDS,
  SECRET_COPY_SECONDS,
  SECRET_COPY_WORDS,
  SECRET_QUESTION_WORDS,
  SECRETS_CREW_OFF_WORDS,
  SECRETS_WORDS,
  type SecretAction,
  type SecretApprovals,
  type SecretDecision,
  type SecretDecisionInput,
  type SecretEnrollConfirmInput,
  type SecretEnrollInput,
  type SecretEntryInput,
  type SecretKeep,
  type SecretKeepInput,
  type SecretRehearsal,
  type SecretRehearsalInput,
  type SecretsDesktop,
  type SecretsInstall,
  type SecretsView,
  secretProgramName,
  secretsCrewOff,
  secretsRestartWords,
} from "@shared/secrets";
import type {
  PlacedSecretAskAnswer,
  PlacedSecretAskInput,
  PlacedSecretTakeAnswer,
  PlacedSecretUseAnswer,
  PlacedSecretUseInput,
} from "@shared/workSecrets";
import { askingView, askingViewLists } from "../askedFromAView";
import type { HostSecretsRecovery } from "../host";
import { checkedFacts, secretAllowsWhere } from "./approvalCard";
import { approvalCode, type ChallengeNonce, type RemoteDecision } from "./approvals";
import { type HiddenEntryInput, SecretAppServices } from "./appServices";
import type { SecretAskAnswer, SecretAskEnded, SecretAskInput } from "./asks";
import { SecretAsks } from "./askToKeep";
import { namedSecrets } from "./authority";
import { SecretAuthorityChanges } from "./authorityChanges";
import type { BrokeredUse, SecretBroker } from "./brokers";
import { copyView, type SecretClipboard } from "./clipboard";
import type { KeyringPassword } from "./custody";
import { SecretUsesElsewhere } from "./elsewhere";
import { SecretEnrollments } from "./enrollments";
import {
  acceptsWindowAction,
  askingWindow,
  fromAnotherWindow,
  PAIRED_SECRET_COPY,
  type SecretChangeElsewhere,
  SIGNED_SECRET_REMOVALS,
  SIGNED_SECRET_SETTINGS,
  SIGNED_SECRET_UPKEEP,
} from "./fromAWindow";
import {
  type GiveConnections,
  type SecretGiveEnded,
  type SecretGiveRequest,
  SecretGives,
} from "./give";
import { type HistoryItem, lastUseOf } from "./journal";
import { allowedKept, withoutKept } from "./keptDecisions";
import type { KeyPlace } from "./keyPlaces";
import {
  failedSeal,
  keyringPasswordHere,
  lockedCopy,
  restartDetails,
  sealReading,
  unlockStorage,
} from "./keyringFromAWindow";
import { type Offer, SecretOffers } from "./offers";
import type { ProtectedSecrets, ProtectedSecretsOptions, RecoveryRestore } from "./protected";
import { receiptView } from "./receiptView";
import { runsFromPrivateCopy } from "./recipient";
import type { RecoveryFiles } from "./recoveryArchive";
import { newReference } from "./references";
import { SecretRemoteDecisions } from "./remoteDecisions";
import { stopDevice } from "./removalQuestion";
import {
  cutOffTasks,
  intentGive,
  intentTask,
  type SecretUseConsent,
  taskIntent,
  UseRequesters,
} from "./requesters";
import {
  type EndedUseReceipt,
  type Injection,
  type KeyUnavailable,
  SecretRequests,
  type SecretsCommand,
  type UseCheck,
  type UseCheckInput,
  type UseComputer,
  type UseReceipt,
  type UseState,
  validInjection,
} from "./requests";
import { copiesOf } from "./secretGiveCopies";
import { type SealHost, SecretsRecovery } from "./settingsRecovery";
import { identitiesOf, savedIdentities } from "./settingsUseView";
import { SecretUseOffers } from "./useOffers";
import type { VaultEntry } from "./vault";

export type SecretsSettingsOptions = {
  /** Waited on before a secret is used, which cannot be taken back (docs/devices.md). */
  beforeUse?: () => Promise<void>;
  open?: (initialize: boolean) => Promise<ProtectedSecrets>;
  unlock?: () => Promise<boolean>;
  /** GNOME Keyring's password methods, for a password typed in another window (./keyringFromAWindow.ts). */
  keyringPassword?: KeyringPassword;
  /** Whether the store's prompt has a screen to show on now (`HostCapabilities["secrets"].screen`). */
  screen?: () => Promise<boolean>;
  /** Why this computer's own desktop cannot confirm the person (`HostCapabilities["secrets"].desktop`). */
  desktop?: () => Promise<SecretsDesktop | undefined>;
  recovery?: HostSecretsRecovery;
  seal?: SealHost;
  /** The host's private clipboard writer; absent, no row offers Copy value. */
  clipboard?: SecretClipboard;
  /** How this app was installed, which Settings names as the way out when it cannot confirm the person. */
  install?: SecretsInstall;
  /**
   * Whether the administrator's policy turns Always allowed off
   * (`disableSecretsWithoutAsking`, docs/managed-policy.md): no secret can be
   * set to it, the card offers no Always allow, and a saved one applies to nothing.
   */
  alwaysOff?: () => boolean;
  raise: (card: Omit<Card, "author" | "priority" | "status" | "createdAt">) => void;
  openCard?: (id: string) => Pick<Card, "actions"> | undefined;
  withdraw: (id: string, reason: string) => void;
  changed: () => void;
  /**
   * A waiting requester hears the terminal receipt through the existing task
   * inbox, never values; `restarted` marks a use a restart ended, which its
   * requester hears as Secrets opens again.
   */
  settled?: (task: string, receipt: EndedUseReceipt, restarted?: boolean) => void;
  /**
   * A requester told its use waits on the captain hears once when the
   * approved program starts, so it no longer waits on the captain for it.
   * A crew program's use also carries `consent`: the card the captain allowed
   * it on and the crewmate's reason, which the task keeps as the captain's
   * yes for the check that reason names, apart from the secret's own
   * permission (docs/secrets.md, "One yes for a check and its key").
   */
  started?: (task: string, request: string, consent?: SecretUseConsent) => void;
  /** A task's title, so the approval card says which task asks and the page which task last used a secret. */
  taskTitle?: (task: string) => string | undefined;
  /** Where the asks waiting for the captain are kept across a restart (`SecretAskBook`); none keeps them in memory. */
  asksFile?: string;
  /**
   * An ask ended (docs/secrets.md, "Asking to keep a secret"): its asker, a
   * task or the first mate (null), hears once through its inbox, never a value.
   */
  asked?: (task: string | null, ended: SecretAskEnded) => void;
  /** The connections a kept secret can be handed to; absent until integrations stand. */
  connections?: () => GiveConnections | undefined;
  /** The event rules listening to a connection, by its reference, as a person reads each. */
  listening?: (connection: string) => string[];
  /**
   * A give ended (docs/secrets.md, "Handing a kept secret to a connection"):
   * its asker, a task or the first mate (null), hears once, never a value.
   */
  gave?: (task: string | null, ended: SecretGiveEnded) => void;
  /** An allowed give that left the connection as it was, which the feed says by name. */
  notGiven?: (secret: string, connection: string, place?: string) => void;
  /** Whether an asking task is still open: a closed task's ask keeps nothing. */
  taskOpen?: (task: string) => boolean;
  /** Whether the task closed at or after `since`, even if it is open again (`TaskService.closedSince`). */
  taskClosedSince?: (task: string, since: number) => boolean;
  keyBrings?: (nonce: ChallengeNonce) => SecretApprovals["brings"];
  /**
   * A change a window on another computer made, which the feed names with
   * that computer (docs/secrets.md, "From a window on another computer").
   */
  changedElsewhere?: (change: SecretChangeElsewhere) => void;
  /** This computer's name, which a refusal sent to another window names; absent, its role. */
  homeName?: () => string | undefined;
  approvingMac?: (paired: string) => boolean;
  /** An enrolled computer may come online after the card was drawn. */
  approvingComputer?: (paired: string) => boolean;
  /**
   * Whether a paired device is a computer that controls this first mate and
   * sets up approving devices for it (`SecretEnrollments`): never a phone or a
   * computer that only runs work.
   */
  controller?: (device: string) => boolean;
  /** A paired device's name, which a card naming where to confirm shows. */
  computerName?: (device: string) => string | undefined;
  now?: ProtectedSecretsOptions["now"];
};
type Owner = { protected: ProtectedSecrets; requests: SecretRequests };

/** Kept here too: the secrets journey reads it from this module. */
export { newReference } from "./references";

/**
 * Trusted Settings/controller facade. It shares the protected owner and coordinator with
 * brokered consumers; no plaintext getter, approval proof or broker result crosses its view.
 * Agent commands receive only commandFor's metadata/receipt methods, never this controller.
 * Offers are process-local and single-use: a persisted host card after restart grants nothing,
 * and the use and code cards an earlier run left come down as Secrets starts (`endEarlierCards`).
 * The passes that answer a card or a question are `SecretOffers`' (`offers.ts`) and the
 * approval card a waiting use is decided on is `SecretUseOffers`' (`useOffers.ts`).
 * Asks to keep a secret, their cards and their Keep are `SecretAsks`' (`askToKeep.ts`);
 * app services' brokers and hidden entries are `SecretAppServices`' (`appServices.ts`),
 * uses on a computer that runs work are `SecretUsesElsewhere`' (`elsewhere.ts`),
 * Backup, restore, Start over and the copies' sealed values are `SecretsRecovery`'
 * (`settingsRecovery.ts`), a phone's or a Mac's approvals are `SecretRemoteDecisions`'
 * (`remoteDecisions.ts`), setting up an approving device, its code card and a controlling
 * computer's confirmation of it are `SecretEnrollments`' (`enrollments.ts`), and changes to the saved decisions and approving devices
 * are `SecretAuthorityChanges`' (`authorityChanges.ts`).
 */
export class SecretsSettings {
  private opening: Promise<Owner> | undefined;
  private owner: Owner | undefined;
  /** Undefined until the startup read; a lock id survives failed reads until Secrets opens. Null rules out later locks. */
  private lockedStart: string | null | undefined;
  private readonly offers: SecretOffers;
  private readonly requesters = new UseRequesters();
  private readonly now: () => number;
  /** Each window's status line, by `askingWindow`: a line said to one window never shows in another. */
  private readonly said = new Map<string, string>();
  /** The value Copy value last put on the clipboard, while its clearing is still to come. */
  private copied: { ref: string; clears: number; timer: ReturnType<typeof setTimeout> } | null =
    null;
  private readonly useOffers: SecretUseOffers;
  /** The switch on each paired device's row in Settings -> Devices, and the code cards it leads to. */
  private readonly enrollments: SecretEnrollments;
  private viewEpoch = 0;
  private readonly asks: SecretAsks;
  private readonly appServices: SecretAppServices;
  private readonly gives: SecretGives;
  private readonly usesElsewhere: SecretUsesElsewhere;
  private readonly recovery: SecretsRecovery;
  private readonly remoteDecisions: SecretRemoteDecisions;
  private readonly authorityChanges: SecretAuthorityChanges;

  constructor(private readonly options: SecretsSettingsOptions) {
    this.now = options.now ?? Date.now;
    // Every published change invalidates older async snapshots, including ones
    // that kept the same owner (for example an explicit history deletion).
    this.options = {
      ...options,
      changed: () => {
        this.viewEpoch += 1;
        options.changed();
      },
    };
    const say = (line: string | null) => {
      this.message = line;
    };
    this.offers = new SecretOffers({
      options: this.options,
      now: () => this.now(),
      say,
      said: this.said,
    });
    this.useOffers = new SecretUseOffers({
      options: this.options,
      now: () => this.now(),
      owner: () => this.owner,
      say,
      offers: this.offers,
      requesters: this.requesters,
    });
    this.asks = new SecretAsks({
      options: this.options,
      offers: this.offers.passes,
      ready: (initialize) => this.ready(initialize),
      now: () => this.now(),
    });
    this.appServices = new SecretAppServices({
      options: this.options,
      ready: (initialize) => this.ready(initialize),
      now: () => this.now(),
      owner: () => this.owner,
      track: (owner, receipt, task) => this.track(owner, receipt, task),
      offerUse: (owner, request) => this.useOffers.offerUse(owner, request),
      deciding: this.offers.deciding,
    });
    this.gives = new SecretGives({
      options: {
        ...this.options,
        notGiven: (secret, connection, place) => void this.notGiven(secret, connection, place),
      },
      ready: () => this.ready(),
      offerUse: (owner, request) => this.useOffers.offerUse(owner, request),
      keepHidden: (input) => this.appServices.keepHidden(input),
      forgetHidden: (ref) => this.appServices.forgetHidden(ref),
      requesters: this.requesters,
    });
    this.appServices.registerBroker(this.gives.broker());
    this.enrollments = new SecretEnrollments({
      owner: async () => (await this.ready())?.protected,
      offering: (group) => this.offers.offering(group),
      offer: (group, title, body, actions) => this.offers.offer(group, title, body, actions),
      offerTo: (group, window, run) => this.offers.offerTo(group, window, run),
      offeredTo: (window) => this.offers.offeredTo(window),
      spend: (pass, proof) => this.offers.decide(pass, "controller", proof),
      now: this.now,
      drop: (group) => this.offers.drop(group),
      saveDevices: async (change, reason) => {
        const owner = await this.ready();
        return !!owner && this.authorityChanges.saveDevices(owner, change, reason);
      },
      withdraw: (id, reason) => this.options.withdraw(id, reason),
      changed: () => this.options.changed(),
      say,
      controller: (device) => this.options.controller?.(device) === true,
      approvingComputer: (device) => this.options.approvingComputer?.(device) === true,
      computerName: (device) => this.options.computerName?.(device),
      homeName: () => this.options.homeName?.(),
      ...(this.options.changedElsewhere ? { changedElsewhere: this.options.changedElsewhere } : {}),
    });
    this.usesElsewhere = new SecretUsesElsewhere({
      ready: () => this.ready(),
      now: () => this.now(),
      owner: () => this.owner,
      track: (owner, receipt, task) => this.track(owner, receipt, task),
      offerUse: (owner, request, notice, revises) =>
        this.useOffers.offerUse(owner, request, notice, revises),
      revisable: (owner, request, task) => this.useOffers.revisable(owner, request, task),
      requesters: this.requesters,
    });
    this.recovery = new SecretsRecovery({
      options: this.options,
      ready: (initialize) => this.ready(initialize),
      say,
      homeReplaced: () => this.homeReplaced(),
    });
    this.authorityChanges = new SecretAuthorityChanges({
      options: this.options,
      now: () => this.now(),
      askInPlace: (...question) => this.offers.askInPlace(...question),
      liveQuestion: (window) => this.offers.liveQuestion(window),
      say,
      said: this.said,
    });
    this.remoteDecisions = new SecretRemoteDecisions({
      options: this.options,
      ready: () => this.ready(),
      offering: (group) => this.offers.offering(group),
      namesOf: (owner, refs) => this.namesOf(owner, refs),
      offers: (group, pass, kind) => {
        const offer = this.offers.passes.get(pass);
        return offer?.group === group && offer.place === "card" && offer.kind === `allow-${kind}`;
      },
      enrollments: this.enrollments,
      useCards: this.useOffers.cards,
      ask: (owner, request) => this.useOffers.ask(owner, request),
      withdrawUseCard: (receipt) => this.useOffers.withdrawUseCard(receipt),
      answerCard: (card, run) => this.useOffers.answerCard(card, run),
    });
  }

  /**
   * The status line of the window this request came from. Work no window
   * asked for, such as a use's card, says it to this computer's own window.
   */
  private get message(): string | null {
    return this.said.get(askingWindow()) ?? null;
  }

  private set message(line: string | null) {
    if (line === null) this.said.delete(askingWindow());
    else this.said.set(askingWindow(), line);
  }

  /**
   * A change made from a window on another computer, for its feed line; nothing from this
   * computer's own. `secret` names it, and runs only for a line: this computer's own window
   * reads no names for one.
   */
  private async changedHere(
    kind: "added" | "replaced" | "forgot" | "ended" | "cancelled" | "history",
    secret?: () => string | Promise<string>,
  ): Promise<void> {
    if (!fromAnotherWindow() || !this.options.changedElsewhere) return;
    const window = askingWindow();
    this.options.changedElsewhere(
      kind === "history" || !secret
        ? { kind: "history", window }
        : { kind, secret: await secret(), window },
    );
  }

  /**
   * The protected owner every reader opens Secrets through. An owner that
   * opened its store stays until recovery replaces it, so its uses wait and
   * run on it even once the store locks again. One that opened without its
   * store keeps that opening's reading (`ProtectedSecrets.status`), so each
   * read opens the store again and sees one unlocked elsewhere meanwhile,
   * such as a keyring unlocked over SSH; while the store reads the same, the
   * kept owner stays, with the receipts its readers hold.
   */
  async ready(initialize = false): Promise<Owner | undefined> {
    if (!this.options.open) return undefined;
    const joined = this.opening;
    if (joined) await joined;
    const kept = this.owner;
    if (kept) {
      const reading = kept.protected.availability;
      // A read that waited for an opening under way takes what that opening read.
      if (reading === "available" || (joined && !(initialize && reading === "uninitialized")))
        return kept;
    }
    const opening = this.options.open(initialize).then((protectedOwner) => {
      const changed = (receipt: UseReceipt) => this.receiptChanged(receipt);
      const before = this.options.beforeUse;
      const began = (request: string) => {
        const consent = this.useOffers.consentOf(protectedOwner, request);
        for (const task of this.requesters.began(request))
          this.options.started?.(task, request, consent);
      };
      const requests = new SecretRequests(protectedOwner, this.now, changed, before, began);
      return { protected: protectedOwner, requests };
    });
    this.opening = opening;
    try {
      const opened = await opening;
      const still = this.owner;
      if (still && still.protected.availability === opened.protected.availability) return still;
      for (const broker of this.appServices.brokers.values())
        opened.protected.registerBroker(broker);
      this.owner = opened;
      // Only Linux supplies the password probe, even when its store answers no.
      if (this.lockedStart === undefined) {
        this.lockedStart =
          (this.options.keyringPassword && opened.protected.availability === "locked") ||
          (opened.protected.availability === "unavailable" && failedSeal(this.options))
            ? randomUUID()
            : null;
      } else if (this.lockedStart && opened.protected.availability === "available") {
        this.lockedStart = null;
        // An unlock outside Infinitary sends no Settings change of its own.
        this.options.changed();
      }
      const open = (task: string) => this.options.taskOpen?.(task) !== false;
      for (const { task, receipt } of cutOffTasks(opened.protected.cutOff(), open))
        this.options.settled?.(task, receipt, true);
      if (opened.protected.availability === "available")
        await opened.protected.endClosedTaskAllowances(
          (task, since) => !open(task) || this.options.taskClosedSince?.(task, since) === true,
        );
      this.gives.cutOff(opened.protected.cutOff());
      await this.appServices.sweepUnnamed(opened);
      return this.owner;
    } finally {
      if (this.opening === opening) this.opening = undefined;
    }
  }

  private receiptChanged(receipt: UseReceipt): void {
    this.usesElsewhere.handoffs.wake(receipt.request);
    if (receipt.state !== "waiting" && receipt.state !== "executing") {
      this.useOffers.ended(receipt);
      this.appServices.ending.get(receipt.request)?.(receipt);
      this.gives.ended({ ...receipt, state: receipt.state });
      for (const task of this.requesters.ended(receipt.request)) {
        this.options.settled?.(task, { ...receipt, state: receipt.state });
      }
    }
    this.options.changed();
  }

  private track(owner: Owner, receipt: UseReceipt, task: string): void {
    if (!this.requesters.heard(receipt, task)) return;
    // An allowed operation can finish between returning its initial receipt and this continuation.
    const settled = owner.requests.settled(receipt.request);
    if (settled) this.receiptChanged(settled);
  }

  /**
   * Opens Secrets once as Infinitary starts, as Settings does, which shows no
   * dialog: a use a restart ended is told to its requester now. A store that
   * reads locked or unavailable is opened again by its next read (`ready`),
   * which tells the ended uses then.
   */
  async resumeUses(): Promise<void> {
    await this.ready().catch(() => undefined);
  }

  /**
   * Takes down the use cards and code cards an earlier run of Infinitary
   * left on the stack (docs/secrets.md, "Saved decisions" and "Signed
   * removals"): their answers were passes only that run held, so a press
   * would close the card as chosen while nothing ran or saved. A waiting
   * ask's card comes back with a new pass instead (`resumeAsks`), and a
   * bring's card ends with its bring (`SecretBrings.resume`).
   */
  endEarlierCards(cards: Iterable<string>): void {
    for (const card of cards) {
      this.enrollments.endEarlier(card);
      this.useOffers.endEarlier(card);
    }
  }

  /**
   * The tasks whose uses wait on a use card, which each wait on the captain
   * while it is up: a card several tasks share names none of them as its own.
   */
  tasksOnCard(card: string): string[] {
    return this.useOffers.tasksOn(card);
  }

  /** Whether this build keeps protected storage at all; it never opens the storage to answer. */
  shown(): boolean {
    return !!this.options.open;
  }

  /**
   * A window's startup and reconnect read needs neither the list nor history.
   * Like `resumeUses`, it opens silently through `ready`, which rereads a locked store.
   */
  async windowStatus(verifyTpm = false): Promise<{ crewOff: boolean; restartLock?: RestartLock }> {
    const owner = await this.ready().catch(() => undefined);
    const availability = (await owner?.protected.status().catch(() => null)) ?? "unavailable";
    const crewOff = owner
      ? secretsCrewOff({ availability, allows: await secretAllowsWhere(owner.protected) })
      : false;
    if (this.lockedStart && (availability === "locked" || availability === "unavailable")) {
      const details = await restartDetails(this.options, availability, verifyTpm);
      // Another window may have opened Secrets during the bus or device read.
      if (this.lockedStart) return { crewOff, restartLock: { id: this.lockedStart, ...details } };
    }
    return { crewOff };
  }

  tpmLockCurrent(id: string): boolean {
    return (
      this.lockedStart === id &&
      this.owner?.protected.availability === "locked" &&
      sealReading(this.options) === "access"
    );
  }

  async view(): Promise<SecretsView> {
    const owner = await this.ready().catch(() => undefined);
    // An entry a sweep is forgetting is not shown as left over.
    await this.appServices.sweeping;
    const epoch = this.viewEpoch;
    const empty: SecretsView = {
      availability: this.options.open ? "unavailable" : "not-enabled",
      home: null,
      // Only the reply to the Review request that brought a card forward names it (`action`).
      offeredCard: null,
      question: this.offers.questionView(),
      entries: [],
      uses: [],
      rules: [],
      history: [],
      historyBytes: 0,
      recoveryAvailable: !!this.options.open && !!this.options.recovery,
      reads: [],
      devices: [],
      message: this.message,
    };
    if (!owner) return empty;
    const authority = owner.protected.authority();
    const metadata = await owner.protected.metadata();
    const availability = await owner.protected.status();
    // What the store lacks before Secrets can keep anything (`ProtectedSecrets.setup`).
    const setup = await owner.protected.setup(availability);
    const allows = await secretAllowsWhere(owner.protected);
    // Only the crew-off notice on a package install names its way out by it.
    const desktop =
      this.options.install === "package" && secretsCrewOff({ availability, allows })
        ? await this.options.desktop?.().catch(() => undefined)
        : undefined;
    const noPassword = allows !== "here" && (await owner.protected.lacksPassword());
    const removalMac =
      allows === "elsewhere" && (!fromAnotherWindow() || askingViewLists(SIGNED_SECRET_REMOVALS))
        ? this.authorityChanges.removalMac(authority?.devices)?.label
        : undefined;
    const history = owner.protected.history();
    const historyByRequest = new Map(history.map((item) => [item.request, item]));
    const seal = sealReading(this.options);
    const copyLocked = await lockedCopy(this.options, seal);
    const snapshot: SecretsView = {
      ...empty,
      availability,
      home: authority?.home ?? null,
      recoveryAvailable: this.recovery.available(owner.protected),
      entries: metadata.map(
        ({
          ref,
          label,
          version,
          revision,
          updatedAt,
          environment,
          discoverable,
          forProgram,
          consumer,
        }) => ({
          ref,
          label,
          version,
          revision,
          updatedAt,
          environment: environment ?? "",
          ...this.lastUse(lastUseOf(history, ref)),
          ...(discoverable
            ? {}
            : {
                kept: true as const,
                ...(forProgram ? { forProgram: true as const } : {}),
                ...(consumer ? { consumer } : {}),
                ...(consumer && this.appServices.namedFor(consumer)?.includes(ref) === false
                  ? { unnamed: true as const }
                  : {}),
              }),
        }),
      ),
      uses: owner.requests
        .receipts()
        .map((receipt) => receiptView(owner, receipt, historyByRequest)),
      rules: withoutKept(authority?.rules ?? [], metadata),
      alwaysAllowed: allowedKept(authority?.alwaysAllowed ?? [], metadata),
      ...(this.options.alwaysOff?.() ? { alwaysOff: true as const } : {}),
      history,
      historyBytes: await owner.protected.storageUse(),
      reads: owner.protected.readPermissions(),
      allowances: owner.protected.taskAllowances().map((kept) => ({
        id: kept.id,
        program: secretProgramName(kept.program),
        secrets: kept.secrets.map((secret) => secret.ref),
        task: this.options.taskTitle?.(kept.task) ?? kept.task,
        ...(kept.computer ? { computer: kept.computer.label } : {}),
      })),
      devices: (authority?.devices ?? []).map(
        ({ device, label, generation, publicKey, paired }) => ({
          device,
          label,
          generation,
          code: approvalCode(publicKey),
          ...(paired ? { paired } : {}),
          ...(this.offers.offering(`forget-device-${device}`) ? { stopping: true } : {}),
        }),
      ),
      phones: this.enrollments.setups(),
      ...this.enrollments.setupView(authority?.devices, allows === "here"),
      ...copyView(
        this.options.clipboard,
        allows === "here",
        fromAnotherWindow() ? null : this.copied,
      ),
      allows,
      ...(removalMac ? { removalMac } : {}),
      ...(this.options.install ? { install: this.options.install } : {}),
      ...(desktop ? { desktop } : {}),
      ...(noPassword ? { noPassword: true as const } : {}),
      ...(setup ? { setup } : {}),
      ...(owner.protected.needsRestart() ? { restart: true as const } : {}),
      ...(seal ? { seal } : {}),
      ...(copyLocked ? { copyLocked: true as const } : {}),
      ...((await keyringPasswordHere(this.options, availability, setup, copyLocked))
        ? { keyringPassword: true }
        : {}),
    };
    // Recovery can replace the owner; other changes can invalidate its snapshot
    // while native status or metadata is being read.
    return this.owner === owner && this.viewEpoch === epoch ? snapshot : this.view();
  }

  /**
   * Copy value on a secret's row (docs/secrets.md, "Copying a value"): the
   * owner confirms and journals, the host writes, and the clipboard is
   * cleared after `SECRET_COPY_SECONDS` while it still holds the value. A
   * second copy replaces the first and starts the time again.
   */
  private async copy(owner: Owner, action: Extract<SecretAction, { kind: "copy" }>): Promise<void> {
    const clipboard = this.options.clipboard;
    if (!clipboard) {
      this.message = SECRET_COPY_WORDS.unavailable;
      return;
    }
    const entries = await owner.protected.metadata();
    const result = await owner.protected.copyValue(
      action.ref,
      { version: action.version, revision: action.revision },
      () => SECRET_COPY_WORDS.reason(nameOf(identitiesOf(entries), action.ref)),
      (value) => clipboard.write(value),
    );
    if (result === "copied") {
      this.forgetCopy();
      const timer = setTimeout(() => void this.clearCopy(), SECRET_COPY_SECONDS * 1000);
      // A pending clear never keeps a quitting process alive; the host clears on quit.
      timer.unref?.();
      this.copied = { ref: action.ref, clears: this.now() + SECRET_COPY_SECONDS * 1000, timer };
      return;
    }
    if (result === "unknown") await this.clearCopy();
    this.message = SECRET_COPY_WORDS[result];
  }

  async pairedCopy(input: PairedCopyInput): Promise<PairedCopyAnswer> {
    const paired = askingView();
    if (!paired || !askingViewLists(PAIRED_SECRET_COPY)) return { state: "refused" };
    const owner = await this.ready();
    if (!owner) return { state: "unavailable" };
    const answer = await owner.protected.pairedCopy(
      paired,
      input,
      () => this.options.approvingComputer?.(paired) === true,
    );
    if (answer.state === "copied")
      this.options.changedElsewhere?.({ kind: "copy", window: paired });
    if (input.proof) this.options.changed();
    return answer;
  }

  private forgetCopy(): void {
    if (this.copied) clearTimeout(this.copied.timer);
    this.copied = null;
  }

  private async clearCopy(): Promise<void> {
    this.forgetCopy();
    await this.options.clipboard?.clear().catch(() => undefined);
    this.options.changed();
  }

  private lastUse(item: HistoryItem | undefined): {
    lastRequest: number | null;
    lastTask?: string;
  } {
    if (!item) return { lastRequest: null };
    const task =
      this.requesters.first(item.request) ??
      intentTask(item.intent) ??
      intentGive(item.intent)?.task;
    const title = task ? this.options.taskTitle?.(task) : undefined;
    return {
      lastRequest: item.requestedAt,
      ...(title ? { lastTask: title } : {}),
      ...(item.copied ? { lastCopied: true as const } : {}),
    };
  }

  /**
   * Only secure Settings entry invokes this; the value is not stored in cards, receipts or history.
   * Every entry saved here joins the one catalog every crewmate's command lists; listing grants no use.
   */
  async put(input: SecretEntryInput): Promise<SecretsView> {
    const value = Buffer.from(input.value);
    let saved: SecretsView["saved"];
    try {
      // Setting storage up asks this computer's own system, so only its own window starts it.
      const elsewhere = fromAnotherWindow();
      const owner = await this.ready(!elsewhere);
      const replacing = input.expectedVersion !== 0 || input.expectedRevision !== null;
      if (elsewhere && owner?.protected.availability === "uninitialized")
        this.message = this.onlyThere();
      else if (!owner) this.message = SECRETS_WORDS.disabled;
      // A new secret the crew could never use is not kept (docs/secrets.md,
      // "On a computer that cannot confirm you"); replacing one still is.
      else if (!replacing && (await secretAllowsWhere(owner.protected)) === "nowhere")
        this.message = SECRETS_CREW_OFF_WORDS.refused;
      else {
        const metadata = await owner.protected.metadata();
        // An app sign-in is replaced only by signing in again where it was made.
        const kept = metadata.some((entry) => entry.ref === input.ref && !entry.discoverable);
        const ref =
          input.ref ??
          (replacing
            ? undefined
            : newReference(input.label, [
                ...metadata.map((entry) => entry.ref),
                ...namedSecrets(owner.protected.authority()),
                ...owner.protected.history().flatMap((item) => item.secrets),
              ]));
        const written =
          ref && !kept
            ? await owner.protected.putSecret(ref, input.label, value, {
                discoverable: true,
                expectedVersion: input.expectedVersion,
                expectedRevision: input.expectedRevision,
                environment: input.environment,
              })
            : undefined;
        if (written) {
          this.message = replacing
            ? await this.savedWords(owner, written.ref, written.version)
            : SECRETS_WORDS.saved;
          saved = { ref: written.ref, version: written.version };
          // Saving the value never grants access. A view signs a separate proposal after the write.
          if (
            input.alwaysAllowed &&
            !replacing &&
            (!elsewhere ||
              (askingViewLists(SIGNED_SECRET_SETTINGS) &&
                this.options.approvingMac?.(askingWindow()))) &&
            !(await this.alwaysOn(owner, written.ref))
          )
            this.message = m.settingsSecretsSavedStillAsks();
          // Named among the list read before the write, with this write's own name and place.
          await this.changedHere(replacing ? "replaced" : "added", () =>
            nameOf(
              identitiesOf([
                ...metadata.filter((entry) => entry.ref !== written.ref),
                { ref: written.ref, label: input.label, environment: input.environment },
              ]),
              written.ref,
            ),
          );
        } else {
          const current = (await owner.protected.metadata()).find((entry) => entry.ref === ref);
          this.message =
            ref &&
            ((current?.version ?? 0) !== input.expectedVersion ||
              (current?.revision ?? null) !== input.expectedRevision)
              ? SECRETS_WORDS.stale
              : SECRETS_WORDS.unavailable;
        }
      }
    } catch {
      this.message = SECRETS_WORDS.unavailable;
    } finally {
      value.fill(0);
      this.options.changed();
    }
    const view = await this.view();
    return saved ? { ...view, saved } : view;
  }

  /** Saved, with the connections the replaced secret went on to and any that kept the earlier value. */
  private async savedWords(owner: Owner, ref: string, version: number): Promise<string> {
    const { updated, held } = this.holders(await owner.protected.metadata(), ref, version);
    return SECRET_GIVE_WORDS.saved(updated, held, SECRETS_WORDS.saved);
  }

  /** The connections and services holding a copy of this secret, by name, by whether the copy is of this version. */
  private holders(
    entries: readonly VaultEntry[],
    ref: string,
    version: number,
  ): { updated: string[]; held: string[] } {
    const copies = copiesOf(entries, ref);
    const named = (current: boolean) => {
      const refs = copies
        .filter((copy) => (copy.source.version === version) === current)
        .map((copy) => copy.ref);
      return this.gives.holding(refs);
    };
    return { updated: named(true), held: named(false) };
  }

  async action(
    action: SecretAction,
    ask?: (paired: string, input: RecoveryAsk) => Promise<RecoveryAnswer>,
  ): Promise<SecretsView> {
    if (action.kind === "answer") {
      this.offers.questionView();
      if (fromAnotherWindow() && action.proof && !askingViewLists(SIGNED_SECRET_REMOVALS))
        return this.view();
      await this.offers.decide(action.pass, "settings", action.proof);
      return this.view();
    }
    const remote = askingView();
    const removal =
      action.kind === "save-rules" ||
      action.kind === "forget-device" ||
      action.kind === "always-off";
    if (remote && !acceptsWindowAction(action.kind, remote, this.options, !!ask)) {
      this.message = this.onlyThere();
      return this.view();
    }
    this.message = null;
    /** The card this action brought forward, for its own reply only: another window never follows it. */
    let offered: string | null = null;
    // Starting another Secrets action drops a question still open, and changes nothing.
    this.offers.dropQuestion();
    const owner = await this.ready();
    if (!owner) return this.view();
    if (
      (remote &&
        action.kind === "cancel-phone" &&
        !this.enrollments.askedBy(action.paired, remote)) ||
      (remote &&
        action.kind === "ask-phone" &&
        !(await this.enrollments.canAsk(owner.protected, remote))) ||
      (remote &&
        removal &&
        !owner.protected.authority()?.devices.some(({ paired }) => paired === remote))
    ) {
      this.message = this.onlyThere();
      return this.view();
    }
    if (remote && recoveryOperation(action.kind)) {
      if (!ask || !owner.protected.approvers().some((device) => device.paired === remote)) {
        this.message = this.onlyThere();
        return this.view();
      }
      const window = {
        paired: remote,
        active: () => this.options.approvingComputer?.(remote) === true,
        ask: (input: RecoveryAsk) => ask(remote, input),
      };
      if (await this.recovery.fromWindow(owner, action.kind, window))
        this.options.changedElsewhere?.({ kind: action.kind, window: remote });
      this.options.changed();
      return this.view();
    }
    switch (action.kind) {
      case "backup-recovery":
      case "restore-recovery":
        await this.recovery.recoveryAction(owner, action.kind);
        break;
      case "start-over":
        await this.recovery.startOver(owner);
        break;
      case "unlock": {
        const there = this.options.homeName?.() ?? HOME.the;
        // No store prompt reconciles a write whose outcome is unknown; only the next start does.
        if (owner.protected.needsRestart()) {
          this.message = secretsRestartWords(remote ? there : null);
          break;
        }
        if (
          action.password?.recover &&
          !action.password.create &&
          sealReading(this.options) === "recover"
        )
          await this.recovery.recoverSeal(owner, action.password.value, there);
        else
          this.message = await unlockStorage(
            this.options,
            owner.protected,
            action.password,
            { remote, there },
            () => this.onlyThere(),
          );
        break;
      }
      case "review-use":
        offered = await this.useOffers.review(owner, action.request);
        break;
      case "cancel-use": {
        const receipt = owner.requests.status(action.request);
        // Read before cancelling: a cancelled use no longer describes what it prepared. Only a
        // feed line from another window reads it.
        const refs =
          receipt && fromAnotherWindow()
            ? receiptView(owner, receipt).secrets.map((secret) => secret.ref)
            : [];
        const cancelled = await owner.requests.cancel(action.request);
        if (receipt?.state === "waiting" && cancelled?.state === "cancelled")
          await this.changedHere("cancelled", () => this.namesOf(owner, refs));
        break;
      }
      case "end-read": {
        const read = owner.protected.readPermissions().find((one) => one.id === action.id);
        owner.protected.endReadAccess(action.id);
        if (read) await this.changedHere("ended", () => this.namesOf(owner, read.secrets));
        break;
      }
      case "end-allowance": {
        const kept = owner.protected.taskAllowances().find((one) => one.id === action.id);
        const { ended, saved } = await owner.protected.endTaskAllowance({ id: action.id });
        if (!saved) this.message = m.settingsSecretsEndNotSaved();
        if (ended && kept)
          await this.changedHere("ended", () =>
            this.namesOf(
              owner,
              kept.secrets.map((secret) => secret.ref),
            ),
          );
        break;
      }
      case "forget": {
        const entries = await owner.protected.metadata();
        // An app sign-in is forgotten by signing out where it was made, never here; a service's
        // entry its saved settings no longer name is left over, and nothing else can forget it.
        const entry = entries.find(
          (one) =>
            one.ref === action.ref &&
            (one.discoverable ||
              (one.consumer !== undefined &&
                this.appServices.namedFor(one.consumer)?.includes(one.ref) === false)),
        );
        // A window on another computer names the first mate's, where the secret is kept.
        const there = fromAnotherWindow() ? (this.options.homeName?.() ?? HOME.the) : undefined;
        const { updated, held } = entry
          ? this.holders(entries, entry.ref, entry.version)
          : { updated: [], held: [] };
        const holders = [...new Set([...updated, ...held])];
        const holds = holders.length > 0 ? [SECRET_GIVE_WORDS.forgetHolds(holders)] : [];
        if (entry)
          this.offers.askInPlace(
            `forget-${entry.ref}`,
            { kind: "forget", ref: entry.ref },
            SECRET_QUESTION_WORDS.forgetTitle(nameOf(identitiesOf(entries), entry.ref)),
            [...SECRET_QUESTION_WORDS.forgetLines(there), ...holds],
            {
              confirm: {
                label: SECRET_QUESTION_WORDS.forget,
                run: async () => {
                  const forgotten = await owner.protected.forgetSecret(
                    entry.ref,
                    entry.version,
                    entry.revision,
                  );
                  this.message = !forgotten
                    ? SECRET_QUESTION_WORDS.notForgotten
                    : there
                      ? SECRET_QUESTION_WORDS.forgottenOn(there)
                      : SECRET_QUESTION_WORDS.forgotten;
                  if (forgotten)
                    await this.changedHere("forgot", () =>
                      nameOf(identitiesOf(entries), entry.ref),
                    );
                },
              },
              keep: SECRET_QUESTION_WORDS.keepSecret,
            },
          );
        break;
      }
      case "forget-device": {
        const authority = owner.protected.authority();
        const device = authority?.devices.find((one) => one.device === action.device);
        if (!authority || !device) break;
        await this.authorityChanges.offerRemoval(owner, authority, stopDevice(device), () =>
          this.authorityChanges.saveDevices(
            owner,
            (devices) => devices.filter((one) => one.device !== device.device),
            `Stop Secrets approvals from ${device.label}.`,
          ),
        );
        break;
      }
      case "ask-phone":
        this.enrollments.ask(action.paired, askingViewLists(SIGNED_SECRET_UPKEEP));
        break;
      case "cancel-phone":
        this.enrollments.cancel(action.paired);
        break;
      case "copy":
        await this.copy(owner, action);
        break;
      case "clear-copy":
        await this.clearCopy();
        this.message = SECRET_COPY_WORDS.cleared;
        break;
      case "delete-history":
        this.offers.askInPlace(
          "delete-history",
          { kind: "history" },
          SECRET_QUESTION_WORDS.historyTitle,
          SECRET_QUESTION_WORDS.historyLines,
          {
            confirm: {
              label: SECRET_QUESTION_WORDS.deleteHistory,
              run: async () => {
                const result = await owner.protected.clearHistory();
                if (result === "cleared") await this.changedHere("history");
                this.message =
                  result === "cleared"
                    ? SECRET_QUESTION_WORDS.historyDeleted
                    : result === "busy"
                      ? SECRET_QUESTION_WORDS.historyBusy
                      : SECRETS_WORDS.unavailable;
              },
            },
            keep: SECRET_QUESTION_WORDS.keepHistory,
          },
        );
        break;
      case "always-on":
        await this.alwaysOn(owner, action.ref, true);
        break;
      case "always-off": {
        const entries = await owner.protected.metadata();
        if (entries.some((entry) => entry.ref === action.ref && entry.discoverable))
          await this.authorityChanges.offerAlwaysOff(
            owner,
            action.ref,
            nameOf(identitiesOf(entries), action.ref),
          );
        break;
      }
      case "save-rules": {
        const authority = owner.protected.authority();
        if (!authority) break;
        const entries = await owner.protected.metadata();
        await this.authorityChanges.offerDecisions(
          owner,
          withoutKept(authority.rules, entries),
          structuredClone(action.rules),
          entries,
        );
        break;
      }
    }
    this.options.changed();
    const view = await this.view();
    return offered ? { ...view, offeredCard: offered } : view;
  }

  sealedState(): Promise<{ home: string; revisions: string[] } | undefined> {
    return this.recovery.sealedState();
  }

  sealForStandbys<T>(seal: (files: RecoveryFiles, home: string) => T) {
    return this.recovery.sealForStandbys(seal);
  }

  moveOwner(): Promise<import("./protected").MoveOwner | undefined> {
    return this.recovery.moveOwner();
  }

  adoptStandby(
    files: import("./carriedApprovers").StandbyFiles,
    replaceOwn = false,
  ): Promise<RecoveryRestore | "kept-own"> {
    return this.recovery.adoptStandby(files, replaceOwn);
  }

  /**
   * Sets one of the captain's own secrets to Always allowed (docs/secrets.md,
   * "Always allowed"), via local confirmation or a signed offer: never while
   * the administrator's policy turns the setting off, and only for a secret
   * the crew can use. The caller has checked the window. `asksFirst` is a
   * press on the secret's row, whose question states the risk before the
   * system confirms; Add secret's form stated it when it was chosen there.
   */
  private async alwaysOn(owner: Owner, ref: string, asksFirst = false): Promise<boolean> {
    if (this.options.alwaysOff?.()) {
      this.message = m.settingsSecretsAlwaysPolicyOff();
      return false;
    }
    const entries = await owner.protected.metadata();
    if (!entries.some((entry) => entry.ref === ref && entry.discoverable)) return false;
    const name = nameOf(identitiesOf(entries), ref);
    const remote = askingView();
    if (remote) {
      this.authorityChanges.offerAlwaysOn(owner, ref, name, remote, entries);
      return false;
    }
    if (asksFirst) {
      // The answer runs every check again: the policy or the secret may change while it waits.
      this.authorityChanges.askAlwaysOn(ref, name, async () => {
        await this.alwaysOn(owner, ref);
      });
      return false;
    }
    const stored = await this.authorityChanges.alwaysOn(owner, ref, name, entries);
    this.message = stored
      ? m.settingsSecretsAlwaysOnSaved({ name })
      : SAVED_DECISION_WORDS.unchanged;
    return stored;
  }

  /** What another window hears of an act only this computer's own window does. */
  private onlyThere(): string {
    return m.settingsSecretsOnlyThere({ mac: this.options.homeName?.() ?? HOME.the });
  }

  private async notGiven(secret: string, connection: string, place?: string): Promise<void> {
    const owner = await this.ready().catch(() => undefined);
    if (owner) this.options.notGiven?.(await this.namesOf(owner, [secret]), connection, place);
  }

  /** The names Settings shows for these secrets, as one list for a feed line. */
  private async namesOf(owner: Owner, refs: readonly string[]): Promise<string> {
    const identities = await savedIdentities(owner);
    return refs.map((ref) => nameOf(identities, ref)).join(", ");
  }

  /** A restore or start-over replaced the home: earlier offers no longer apply, and the next read reopens. */
  private homeReplaced(): void {
    const groups = this.offers.voidAll();
    this.owner = undefined;
    for (const group of groups) {
      if (group.startsWith("ask-")) continue;
      try {
        this.options.withdraw(
          `card-secrets-${group}`,
          "Recovery changed protected storage. This earlier choice no longer applies.",
        );
      } catch {
        /* A failed presentation update cannot restore the retired authority. */
      }
    }
    // An ask still waits, but what it replaces is read again from the new home.
    this.asks.homeReplaced();
  }

  approvals(device: string): Promise<SecretApprovals> {
    return this.remoteDecisions.approvals(device);
  }

  /** A paired device offers its approval key, or says why it keeps none (`SecretEnrollments`). */
  async enroll(input: SecretEnrollInput): Promise<SecretApprovals> {
    await this.enrollments.enroll(input);
    return this.remoteDecisions.approvals(input.device);
  }

  /** A computer that controls this one confirmed a setup there (`inf:secrets:enroll-confirm`). */
  confirmEnrollment(input: SecretEnrollConfirmInput): Promise<{ saved: boolean }> {
    return this.enrollments.confirm(input.pass, input.proof);
  }

  decideRemotely(input: SecretDecisionInput): Promise<SecretDecision> {
    return this.remoteDecisions.decideRemotely(input);
  }

  async rehearse(input: SecretRehearsalInput): Promise<SecretRehearsal> {
    const owner = await this.ready();
    const result = await owner?.protected.rehearse(input);
    return result
      ? { ...result.evaluation, operation: result.operation, facts: checkedFacts(result.facts, []) }
      : null;
  }

  async exportHistory(): Promise<string | undefined> {
    return (await this.ready())?.protected.exportHistory();
  }

  /**
   * A task closed (INF-7339's plan, piece 4): each use still waiting that only
   * closed tasks asked for ends, and every allowance the task held ends.
   * Every task's close reaches here, and each change signal means something
   * in Secrets changed, which its readers act on; a close that ended nothing
   * sends none.
   */
  async taskClosed(task: string): Promise<void> {
    const owner = this.owner;
    if (!owner) return;
    // A close the save missed ends the allowance at the next start (`ready`).
    let { ended } = await owner.protected.endTaskAllowance({ task });
    for (const receipt of owner.requests.receipts()) {
      if (receipt.state !== "waiting" || !this.requesters.names(receipt.request, task)) continue;
      const open = this.requesters
        .tasks(receipt.request)
        .some((other) => other !== task && this.options.taskOpen?.(other) !== false);
      if (!open) {
        await owner.requests.cancel(receipt.request);
        ended = true;
      }
    }
    if (ended) this.options.changed();
  }

  /** One question of the app's own on a host card, each answer run when the captain picks it. */
  offer(
    group: string,
    title: string,
    body: string,
    actions: { label: string; run: () => Promise<void> }[],
  ): void {
    this.offers.offer(group, title, body, actions);
  }

  /** Spends one pass, once, in the place it was made for (`SecretOffers.decide`). */
  decide(
    id: string,
    place: Offer["place"] = "card",
    proof?: RemoteDecision,
    answers?: readonly { name: string; values: readonly string[] }[],
  ): Promise<void> {
    return this.offers.decide(id, place, proof, answers);
  }

  /**
   * One task's command. Discovery is global: every crewmate lists the same
   * catalog of secrets the captain added, metadata only, and listing grants
   * no use. The task names its own receipts and inbox, never authority.
   */
  commandFor(context: { task: string }): SecretsCommand {
    return {
      receipts: () =>
        (this.owner?.requests.receipts() ?? []).filter((receipt) =>
          this.requesters.names(receipt.request, context.task),
        ),
      list: async () => (await this.ready())?.protected.list() ?? [],
      // The crew's pre-check: the same checks a request meets, with no card or record.
      check: async (input: UseCheckInput): Promise<UseCheck> => {
        const owner = await this.ready();
        if (!owner) return { problem: "unavailable" };
        return owner.requests.check(structuredClone(input), { task: context.task });
      },
      inject: async (input: Injection) => {
        const copied = structuredClone(input);
        if (!validInjection(copied)) throw new Error("Invalid injection request.");
        const owner = await this.ready();
        if (!owner) return { request: copied.id, state: "unavailable" as const };
        const receipt = await owner.requests.inject(
          { ...copied, id: taskIntent(context.task, copied.id) },
          { task: context.task },
        );
        this.track(owner, receipt, context.task);
        if (receipt.state === "waiting")
          await this.useOffers.offerUse(
            owner,
            receipt.request,
            undefined,
            this.useOffers.revisable(owner, receipt.request, context.task),
          );
        // Described only until the use ends; its receipt then counts what was removed.
        const use = owner.protected.describe(receipt.request);
        const allowedBy = owner.requests.allowedBy(receipt.request);
        const answer = allowedBy ? { ...receipt, allowedBy } : receipt;
        return use && use.allowance === undefined && !allowedBy && runsFromPrivateCopy(use.facts)
          ? { ...answer, privateCopy: true as const }
          : answer;
      },
      status: async (request: string) => (await this.ready())?.requests.status(request),
      ask: (input: SecretAskInput) => this.askToKeep(context.task, input),
      cancelAsk: (id: string) => this.cancelAsk(context.task, id),
      askStatus: (id: string) => this.asks.askStatus(context.task, id),
      give: (input) => this.gives.ask(context.task, input),
      giveStatus: (id) => this.gives.status(context.task, id),
      cancelGive: (id) => this.gives.cancel(context.task, id),
      cancel: async (request: string) => {
        const owner = await this.ready();
        // The caller receives its cancellation directly; other requesters still need the result.
        this.requesters.left(request, context.task);
        return owner?.requests.cancel(request);
      },
    };
  }

  elsewhere(
    context: { task: string; computer: UseComputer },
    input: PlacedSecretUseInput,
  ): Promise<PlacedSecretUseAnswer> {
    return this.usesElsewhere.elsewhere(context, input);
  }

  take(
    context: { task: string; computer: UseComputer },
    request: string,
    call: string,
  ): Promise<PlacedSecretTakeAnswer> {
    return this.usesElsewhere.take(context, request, call);
  }

  elsewhereGone(context: { task: string; computer: string }): void {
    this.usesElsewhere.elsewhereGone(context);
  }

  askToKeep(task: string | null, input: SecretAskInput): Promise<SecretAskAnswer> {
    return this.asks.askToKeep(task, input);
  }

  /**
   * A task's ask to keep a secret from a computer that runs work, or its
   * withdrawal (docs/secrets.md, "Asking to keep a secret"), and its gives
   * ("Handing a kept secret to a connection"): the same ask as
   * one from here, keyed by the task, raised on this computer's own card. The
   * task is the work route's own, never the request's words, and whether the
   * captain kept it reaches that task's inbox once.
   */
  async askElsewhere(task: string, input: PlacedSecretAskInput): Promise<PlacedSecretAskAnswer> {
    if (input.op === "cancel") return { withdrawn: this.cancelAsk(task, input.id) };
    if (input.op === "status") return { status: this.asks.askStatus(task, input.id) ?? null };
    if (input.op === "give") {
      const { op: _op, ...give } = input;
      return { give: await this.gives.ask(task, give) };
    }
    if (input.op === "give-status")
      return { giveStatus: this.gives.status(task, input.id) ?? null };
    if (input.op === "give-cancel") return { withdrawn: await this.gives.cancel(task, input.id) };
    const { op: _op, ...ask } = input;
    return { ask: await this.askToKeep(task, ask) };
  }

  firstMateAsks() {
    return {
      restartLocked: () => !!this.lockedStart,
      ask: (input: SecretAskInput) => this.askToKeep(null, input),
      cancel: (id: string) => this.cancelAsk(null, id),
      give: (input: SecretGiveRequest) => this.gives.ask(null, input),
      cancelGive: (id: string) => this.gives.cancel(null, id),
      giveCard: (id: string) => this.gives.card(id),
    };
  }

  cancelAsk(task: string | null, id: string): boolean {
    return this.asks.cancelAsk(task, id);
  }

  resumeAsks(): Promise<void> {
    return this.asks.resumeAsks();
  }

  /** Keep on an ask card, with the values typed on it (`SecretAsks.keep`). */
  keep(input: SecretKeepInput): Promise<SecretKeep> {
    return this.asks.keep(input);
  }

  registerBroker(broker: SecretBroker): void {
    this.appServices.registerBroker(broker);
  }

  /** A service's own key field a kept secret can be given to (docs/secrets.md, "The other places a key goes"). */
  registerPlace(place: KeyPlace): void {
    this.gives.places.register(place);
  }

  /** A Replace wrote these copies of a kept secret: what holds each takes the new value. */
  copiesReplaced(refs: readonly string[]): void {
    this.gives.copiesReplaced(refs);
  }

  broker(input: BrokeredUse, task?: string): Promise<UseReceipt> {
    return this.appServices.broker(input, task);
  }

  takeBrokerResult(request: string): Promise<unknown> {
    return this.appServices.takeBrokerResult(request);
  }

  use(input: BrokeredUse): Promise<{ state: UseState; result?: unknown; why?: KeyUnavailable }> {
    return this.appServices.use(input);
  }

  keepHidden(input: HiddenEntryInput): Promise<string | undefined> {
    return this.appServices.keepHidden(input);
  }

  reference(label: string): Promise<string | undefined> {
    return this.appServices.reference(label);
  }

  programKeys(): Promise<string[] | undefined> {
    return this.appServices.programKeys();
  }

  forgetHidden(ref: string): Promise<boolean> {
    return this.appServices.forgetHidden(ref);
  }
}

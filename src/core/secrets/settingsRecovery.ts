import * as m from "@shared/i18n/messages.generated";
import { canReplaceSeal } from "@shared/secretSeal";
import { SECRETS_KEYRING_WORDS, SECRETS_RECOVERY_WORDS } from "@shared/secrets";
import { askingViewLists } from "../askedFromAView";
import type { HostSecretsRecovery, RecoveryNoPicker } from "../host";
import type { LinuxSeal, SealRecovery } from "./custody";
import { SIGNED_SECRET_UPKEEP } from "./fromAWindow";
import type { ProtectedSecrets, RecoveryRestore } from "./protected";
import type { RecoveryFiles } from "./recoveryArchive";
import type { RecoveryWindow } from "./recoveryWindow";
import type { SecretRequests } from "./requests";

/** What recovery reads of Secrets' protected owner (`SecretsSettings`' own). */
type Owner = { protected: ProtectedSecrets; requests: SecretRequests };

export type SealHost = Pick<LinuxSeal, "setup" | "copyLocked" | "state"> & {
  recover: (password: Buffer) => Promise<SealRecovery>;
};

/** What `SecretsSettings` lends its recovery. */
export type RecoveryHost = {
  /** The controller's options (`SecretsSettingsOptions`, where each is described). */
  options: {
    seal?: SealHost;
    recovery?: HostSecretsRecovery;
    approvingComputer?: (id: string) => boolean;
    changed: () => void;
  };
  /** The protected owner, opened (and set up, with `initialize`) when it is not open yet. */
  ready: (initialize?: boolean) => Promise<Owner | undefined>;
  /** Says a line in the status line of the window that asked. */
  say: (line: string) => void;
  /** Earlier offers no longer apply once the home is replaced, and the next read reopens. */
  homeReplaced: () => void;
};

/** Why no recovery file was chosen, in the words Settings says. */
export function recoveryPickerMessage(reason: RecoveryNoPicker | undefined): string {
  if (reason === "no-window") return m.secretsRecoveryNoWindow();
  if (reason === "old-window") return m.secretsRecoveryOldWindow();
  return SECRETS_RECOVERY_WORDS.cancelled;
}

/**
 * Backup, restore and Start over (docs/secrets.md, "Recovery boundary",
 * "Starting over") and the sealed values a copy or a move carries ("Sealed
 * for each computer that keeps a copy"), for Settings' controller
 * (`SecretsSettings`): one of them runs at a time.
 */
export class SecretsRecovery {
  private choosingRecovery = false;

  constructor(private readonly host: RecoveryHost) {}

  /** A phone can approve a use, but has neither the picker nor the recovery signature. */
  available(owner: ProtectedSecrets): boolean {
    if (!askingViewLists(SIGNED_SECRET_UPKEEP)) return !!this.host.options.recovery;
    if (canReplaceSeal(this.host.options.seal?.state())) return false;
    return owner
      .approvers()
      .some(({ paired }) => !!paired && this.host.options.approvingComputer?.(paired));
  }

  async fromWindow(
    owner: Owner,
    kind: "backup-recovery" | "restore-recovery" | "start-over",
    window: RecoveryWindow,
  ): Promise<boolean> {
    if (this.choosingRecovery) {
      this.host.say(SECRETS_RECOVERY_WORDS.choosing);
      return false;
    }
    this.choosingRecovery = true;
    const pause = () => owner.requests.pauseForRecovery();
    try {
      if (kind === "backup-recovery") {
        const result = await owner.protected.backupRecovery(window);
        this.host.say(SECRETS_RECOVERY_WORDS.save[result]);
        return result === "saved";
      }
      if (kind === "restore-recovery") {
        const result = await owner.protected.restoreRecovery(window, pause);
        this.host.say(SECRETS_RECOVERY_WORDS.restore[result]);
        if (result === "restored" || result === "unknown") this.host.homeReplaced();
        return result === "restored";
      }
      const result = await owner.protected.startOver(pause, window);
      this.host.say(SECRETS_RECOVERY_WORDS.startOver[result]);
      if (result === "started" || result === "unknown") this.host.homeReplaced();
      return result === "started";
    } catch {
      this.host.say(
        kind === "backup-recovery"
          ? SECRETS_RECOVERY_WORDS.save.unknown
          : kind === "restore-recovery"
            ? SECRETS_RECOVERY_WORDS.restore.unknown
            : SECRETS_RECOVERY_WORDS.startOver.unknown,
      );
      return false;
    } finally {
      this.choosingRecovery = false;
    }
  }

  async recoverSeal(owner: Owner, value: string, there: string): Promise<void> {
    const seal = this.host.options.seal;
    if (
      this.choosingRecovery ||
      !seal ||
      seal.state() !== "recover" ||
      owner.protected.availability !== "unavailable" ||
      !value ||
      value.includes("\0")
    ) {
      this.host.say(SECRETS_KEYRING_WORDS.changed(there));
      return;
    }
    this.choosingRecovery = true;
    const password = Buffer.from(value);
    let resume: (() => void) | undefined;
    try {
      resume = await owner.requests.pauseForRecovery();
      if (!resume) {
        this.host.say(SECRETS_RECOVERY_WORDS.restore.busy);
        return;
      }
      const result = await seal.recover(password);
      if (result === "restored" || result === "unknown") this.host.homeReplaced();
      this.host.say(
        result === "still-locked"
          ? SECRETS_KEYRING_WORDS.wrong(there)
          : SECRETS_RECOVERY_WORDS.restore[result],
      );
    } finally {
      password.fill(0);
      resume?.();
      this.choosingRecovery = false;
    }
  }

  async recoveryAction(owner: Owner, kind: "backup-recovery" | "restore-recovery"): Promise<void> {
    const files = this.host.options.recovery;
    if (!files) {
      this.host.say(SECRETS_RECOVERY_WORDS.unavailable);
      return;
    }
    if (this.choosingRecovery) {
      this.host.say(SECRETS_RECOVERY_WORDS.choosing);
      return;
    }
    // A local restore cannot use another computer's signature. Do not ask for
    // files when this computer cannot confirm the change.
    if (kind === "restore-recovery" && !(await owner.protected.canConfirm())) {
      this.host.say(SECRETS_RECOVERY_WORDS.cannotConfirmRefused);
      return;
    }
    this.choosingRecovery = true;
    let selected: RecoveryFiles | undefined;
    let restoring = false;
    try {
      if (kind === "backup-recovery") {
        const writer = await files.chooseSave();
        this.host.say(
          typeof writer === "function"
            ? SECRETS_RECOVERY_WORDS.save[await owner.protected.backupRecovery(writer)]
            : recoveryPickerMessage(writer),
        );
      } else {
        const chosen = await files.chooseRestore();
        if (chosen === undefined || typeof chosen === "string") {
          this.host.say(recoveryPickerMessage(chosen));
          return;
        }
        selected = chosen;
        restoring = true;
        // A broken seal can leave the local history unreadable. Only the
        // password path restores it with the old root from the keyring.
        const replacingSeal = canReplaceSeal(this.host.options.seal?.state());
        const result = await owner.protected.restoreRecovery(selected, () =>
          owner.requests.pauseForRecovery(),
        );
        this.host.say(
          replacingSeal && result === "restored"
            ? m.secretsSealRestored()
            : SECRETS_RECOVERY_WORDS.restore[result],
        );
        if (result === "restored" || result === "unknown") this.host.homeReplaced();
      }
    } catch {
      this.host.say(
        kind === "restore-recovery"
          ? restoring
            ? SECRETS_RECOVERY_WORDS.restore.unknown
            : SECRETS_RECOVERY_WORDS.unreadable
          : SECRETS_RECOVERY_WORDS.save.unknown,
      );
    } finally {
      selected?.archive.fill(0);
      selected?.key.fill(0);
      this.choosingRecovery = false;
    }
  }

  /**
   * Start over where storage needs recovery (docs/secrets.md, "Starting over").
   * For a local choice the owner asks the system to confirm, so no card,
   * crewmate or phone can start over by itself.
   */
  async startOver(owner: Owner): Promise<void> {
    if (this.choosingRecovery) {
      this.host.say(SECRETS_RECOVERY_WORDS.choosing);
      return;
    }
    this.choosingRecovery = true;
    try {
      // An owner that opened without its records keeps the reading it opened
      // with. Open again first (`ready`), so a data folder or root item that
      // came back is read now, and used rather than replaced.
      const current =
        owner.protected.availability === "available" ? owner : await this.host.ready();
      if (!current) {
        this.host.say(SECRETS_RECOVERY_WORDS.startOver.unavailable);
        return;
      }
      // The local path cannot substitute an approval from a different computer.
      const reading = await current.protected.status();
      const replacingSeal = canReplaceSeal(this.host.options.seal?.state());
      if (
        (reading === "lost" || reading === "tampered" || replacingSeal) &&
        !(await current.protected.canConfirm())
      ) {
        this.host.say(SECRETS_RECOVERY_WORDS.cannotConfirmRefused);
        return;
      }
      const result = await current.protected.startOver(() => current.requests.pauseForRecovery());
      this.host.say(
        replacingSeal && result === "started"
          ? m.secretsSealStarted()
          : SECRETS_RECOVERY_WORDS.startOver[result],
      );
      if (result === "started" || result === "unknown") this.host.homeReplaced();
    } catch {
      this.host.say(SECRETS_RECOVERY_WORDS.startOver.unknown);
    } finally {
      this.choosingRecovery = false;
    }
  }

  private async openOwner(initialize = false): Promise<Owner | undefined> {
    const owner = await this.host.ready(initialize).catch(() => undefined);
    return owner?.protected.availability === "available" ? owner : undefined;
  }

  async sealedState(): Promise<{ home: string; revisions: string[] } | undefined> {
    return (await this.openOwner())?.protected.sealedState();
  }

  /** The values sealed for the copies (`ProtectedSecrets.sealForStandbys`); no card asks. */
  async sealForStandbys<T>(seal: (files: RecoveryFiles, home: string) => T) {
    return (await this.openOwner())?.protected.sealForStandbys(seal) ?? "unavailable";
  }

  /** The owner's side of a move's Secrets (`ProtectedSecrets.confirmMove`, `sealForMove`). */
  async moveOwner(): Promise<import("./protected").MoveOwner | undefined> {
    return (await this.openOwner())?.protected;
  }

  /** Takes a copy's or a move's sealed values as a restore would, where none are kept here or by choice. */
  async adoptStandby(
    files: import("./carriedApprovers").StandbyFiles,
    replaceOwn = false,
  ): Promise<RecoveryRestore | "kept-own"> {
    const owner = this.choosingRecovery ? undefined : await this.openOwner(true);
    const state = await owner?.protected.sealedState();
    if (!owner || !state) return "unavailable";
    if (state.revisions.length > 0 && !replaceOwn) return "kept-own";
    this.choosingRecovery = true;
    try {
      const result = await owner.protected.adoptStandby(
        files,
        () => owner.requests.pauseForRecovery(),
        replaceOwn,
      );
      if (result === "restored" || result === "unknown") this.host.homeReplaced();
      this.host.options.changed();
      return result;
    } finally {
      this.choosingRecovery = false;
    }
  }
}

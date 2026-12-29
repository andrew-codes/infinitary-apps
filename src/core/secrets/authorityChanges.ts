import * as m from "@shared/i18n/messages.generated";
import { secretName as nameOf } from "@shared/secretNames";
import { SAVED_DECISION_WORDS, SECRETS_WORDS, type SecretsView } from "@shared/secrets";
import { askingView } from "../askedFromAView";
import type { RemoteDecision } from "./approvals";
import type { ApprovalDevice, Authority, AuthorityChange, Rule } from "./authority";
import type { SecretChangeElsewhere } from "./fromAWindow";
import { allowedKept, allowingKeys, type DecisionEntries, withoutKept } from "./keptDecisions";
import type { ProtectedSecrets } from "./protected";
import { alwaysOff, type RemovalQuestion, removeRule, withoutRemoval } from "./removalQuestion";
import { SECRET_REQUEST_LIFETIME_MS, type SecretRequests } from "./requests";
import { identitiesOf } from "./settingsUseView";

/** What a change to the saved authority reads of Secrets' protected owner (`SecretsSettings`' own). */
type Owner = { protected: ProtectedSecrets; requests: SecretRequests };
type Question = NonNullable<SecretsView["question"]>;

/** What `SecretsSettings` lends the changes to its saved decisions and approving devices. */
export type AuthorityChangesHost = {
  /** The controller's options (`SecretsSettingsOptions`, where each is described). */
  options: {
    approvingMac?: (paired: string) => boolean;
    alwaysOff?: () => boolean;
    changedElsewhere?: (change: SecretChangeElsewhere) => void;
  };
  now: () => number;
  /**
   * Asks one question on its row in Settings (docs/secrets.md, "Asking in
   * place"), in the window that asked or the one `window` names.
   */
  askInPlace: (
    group: string,
    about: Question["about"],
    title: string,
    lines: readonly string[],
    answers: {
      confirm: { label: string; run: (proof?: RemoteDecision) => Promise<void> };
      keep: string;
      removal?: Question["removal"];
      handedOff?: true;
      onKeep?: (proof?: RemoteDecision) => Promise<void>;
    },
    window?: string,
  ) => void;
  /** The question waiting in that window, once one whose time ran out is dropped. */
  liveQuestion: (window: string) => Question | undefined;
  /** Says a line in the status line of the window that asked. */
  say: (line: string) => void;
  /** Each window's status line, by `askingWindow`; `""` is this computer's own window. */
  said: Map<string, string>;
};

/**
 * Changes to the saved decisions and approving devices (docs/secrets.md,
 * "Saved decisions", "Signed removals"), for Settings' controller
 * (`SecretsSettings`): a removal asked on its row and saved under this
 * computer's fresh confirmation, or signed by an approving computer, and the devices an enrollment saves.
 */
export class SecretAuthorityChanges {
  constructor(private readonly host: AuthorityChangesHost) {}

  /** Rules stay as saved; only the approval devices change, under fresh local confirmation. */
  async saveDevices(
    owner: Owner,
    change: (devices: ApprovalDevice[]) => ApprovalDevice[],
    reason: string,
  ): Promise<boolean> {
    const authority = owner.protected.authority();
    if (!authority) return false;
    return this.saveAuthority(
      owner,
      authority.rules,
      change(structuredClone(authority.devices)),
      reason,
    );
  }

  /**
   * Sets one of the captain's own secrets to Always allowed (docs/secrets.md,
   * "Always allowed") under this computer's fresh confirmation: its Ask rules
   * go, since the setting outranks them, and its Never rules stay and still
   * refuse. The caller has checked the window, the policy and the secret.
   */
  async alwaysOn(
    owner: Owner,
    ref: string,
    name: string,
    entries: DecisionEntries,
  ): Promise<boolean> {
    const authority = owner.protected.authority();
    if (!authority) return false;
    return this.confirmChange(
      owner,
      allowingKeys(authority, [ref], entries),
      m.settingsSecretsAlwaysConfirm({ name }),
    );
  }

  /**
   * Asks on the secret's row in this computer's own window, stating what
   * Always allowed gives away. The system's prompt after it cannot: Linux
   * shows the installed policy's fixed words, not the reason it is given.
   */
  askAlwaysOn(ref: string, name: string, run: () => Promise<void>): void {
    this.host.askInPlace(
      `always-${ref}`,
      { kind: "always", ref },
      m.settingsSecretsAlwaysConfirm({ name }),
      [m.settingsSecretsAlwaysNote(), SAVED_DECISION_WORDS.confirm],
      { confirm: { label: SECRETS_WORDS.always, run }, keep: SECRETS_WORDS.deny },
    );
  }

  offerAlwaysOn(owner: Owner, ref: string, name: string, paired: string, entries: DecisionEntries) {
    const signed = owner.protected.proposeAuthorityAddition(
      ref,
      paired,
      this.host.now() + SECRET_REQUEST_LIFETIME_MS,
      () => !this.host.options.alwaysOff?.() && this.host.options.approvingMac?.(paired) === true,
      entries,
    );
    if (!signed) return;
    const saved = m.settingsSecretsAlwaysOnSaved({ name });
    this.host.askInPlace(
      `always-${ref}`,
      { kind: "always", ref },
      m.settingsSecretsAlwaysConfirm({ name }),
      [m.settingsSecretsAlwaysNote()],
      {
        confirm: {
          label: SECRETS_WORDS.always,
          run: async (proof) => {
            const stored = await signed.save(proof);
            if (stored) this.confirmed(paired, saved);
            this.host.say(stored ? saved : SAVED_DECISION_WORDS.unchanged);
          },
        },
        keep: SECRETS_WORDS.deny,
        removal: signed.challenge,
      },
    );
  }

  private confirmed(window: string, decision: string, secret?: string) {
    this.host.options.changedElsewhere?.({
      kind: "decision",
      window,
      decision,
      ...(secret ? { secret } : {}),
    });
  }

  /**
   * Asks on the secret's row before it asks you again, then saves under this
   * computer's fresh confirmation, or an approving computer's signed removal.
   */
  async offerAlwaysOff(owner: Owner, ref: string, name: string): Promise<void> {
    const authority = owner.protected.authority();
    if (!authority?.alwaysAllowed?.includes(ref)) return;
    await this.offerRemoval(owner, authority, alwaysOff(ref, name), () =>
      this.saveAuthority(
        owner,
        authority.rules,
        authority.devices,
        m.settingsSecretsAlwaysOffConfirm({ name }),
        authority.revision,
        (authority.alwaysAllowed ?? []).filter((one) => one !== ref),
      ),
    );
  }

  /**
   * The next saved decisions and approval devices, under fresh local
   * confirmation. A card shown against an older revision saves nothing.
   * `alwaysAllowed` absent keeps the secrets set to Always allowed; a hidden
   * entry's or a forgotten secret's is left out either way.
   */
  private async saveAuthority(
    owner: Owner,
    rules: Rule[],
    devices: ApprovalDevice[],
    reason: string,
    revision?: number,
    alwaysAllowed?: string[],
  ): Promise<boolean> {
    const current = owner.protected.authority();
    if (!current || (revision !== undefined && current.revision !== revision)) return false;
    const metadata = await owner.protected.metadata();
    return this.confirmChange(
      owner,
      {
        rules: withoutKept(rules, metadata),
        devices,
        alwaysAllowed: allowedKept(alwaysAllowed ?? current.alwaysAllowed ?? [], metadata),
      },
      reason,
    );
  }

  private async confirmChange(owner: Owner, change: AuthorityChange, reason: string) {
    const proposal = owner.protected.proposeAuthority(change);
    if (!proposal) return false;
    const proof = await owner.protected.confirmAuthority(
      proposal.digest,
      this.host.now() + SECRET_REQUEST_LIFETIME_MS,
      reason,
    );
    return !!proof && (await owner.protected.saveAuthority(proposal.authority, proof)) === "stored";
  }

  async offerDecisions(
    owner: Owner,
    current: readonly Rule[],
    next: Rule[],
    entries: readonly { ref: string; label: string; environment?: string }[],
  ): Promise<void> {
    const words = SAVED_DECISION_WORDS;
    const named = identitiesOf(entries);
    const same = (a: Rule, b: Rule) =>
      a.id === b.id &&
      a.effect === b.effect &&
      a.secret === b.secret &&
      a.operation === b.operation &&
      a.note === b.note;
    const removed = current.filter((rule) => !next.some((one) => same(one, rule)));
    const kept = next.every((rule) => current.some((one) => same(one, rule)));
    const authority = owner.protected.authority();
    const [rule] = removed;
    if (!kept || removed.length !== 1 || !rule || !authority) {
      this.host.say(words.onlyRemove);
      return;
    }
    await this.offerRemoval(owner, authority, removeRule(rule, nameOf(named, rule.secret)), () =>
      this.saveAuthority(
        owner,
        next,
        authority.devices,
        "Confirm the exact change to your saved Secrets decisions shown in Infinitary.",
        authority.revision,
      ),
    );
  }

  async offerRemoval(
    owner: Owner,
    authority: Authority,
    spec: RemovalQuestion,
    local: () => Promise<boolean>,
  ) {
    const { group, about, title, lines, confirm, keep, saved, unchanged } = spec;
    const remote = askingView();
    const target = remote
      ? undefined
      : (await owner.protected.canConfirm())
        ? undefined
        : this.removalMac(authority.devices);
    const next = withoutRemoval(authority, about);
    const signed = remote ? this.signedRemoval(owner, next, remote) : undefined;
    if (remote && !signed) return;
    this.host.askInPlace(
      group,
      about,
      title,
      target
        ? [...lines.slice(0, -1), m.settingsSecretsRemovalOnMac({ mac: target.label })]
        : lines,
      {
        confirm: {
          label: confirm,
          run: async (proof) => {
            if (target) return this.handOffRemoval(owner, target, authority, spec);
            const stored = signed ? await signed.save(proof) : await local();
            if (stored && remote) this.confirmed(remote, saved, spec.secret);
            this.host.say(stored ? saved : unchanged);
          },
        },
        keep,
        removal: signed?.challenge,
      },
    );
  }

  removalMac(devices: ApprovalDevice[] = []) {
    return devices.find(
      (device): device is ApprovalDevice & { paired: string } =>
        !!device.paired && this.host.options.approvingMac?.(device.paired) === true,
    );
  }

  private handOffRemoval(
    owner: Owner,
    target: ApprovalDevice & { paired: string },
    authority: Authority,
    spec: RemovalQuestion,
  ): void {
    const { about, title, lines, confirm, keep, saved, unchanged } = spec;
    const reachable = this.host.options.approvingMac?.(target.paired);
    if (reachable && this.host.liveQuestion(target.paired)) {
      this.host.say(m.settingsSecretsRemovalMacBusy({ mac: target.label }));
      return;
    }
    const next = withoutRemoval(authority, about);
    const signed =
      reachable &&
      owner.protected.authority()?.revision === authority.revision &&
      this.signedRemoval(owner, next, target.paired);
    if (!signed) {
      this.host.say(unchanged);
      return;
    }
    const status = (message: string) => {
      this.host.said.set("", message);
      this.host.say(message);
    };
    this.host.say(m.settingsSecretsRemovalOnMac({ mac: target.label }));
    this.host.askInPlace(
      "handed-off-removal",
      about,
      title,
      lines,
      {
        confirm: {
          label: confirm,
          run: async (proof) => {
            const stored = await signed.save(proof);
            if (stored) this.confirmed(target.paired, saved, spec.secret);
            status(stored ? saved : unchanged);
          },
        },
        keep,
        onKeep: async () => status(unchanged),
        removal: signed.challenge,
        handedOff: true,
      },
      target.paired,
    );
  }

  private signedRemoval(owner: Owner, next: AuthorityChange, paired: string) {
    return owner.protected.proposeAuthorityRemoval(
      next,
      paired,
      this.host.now() + SECRET_REQUEST_LIFETIME_MS,
    );
  }
}

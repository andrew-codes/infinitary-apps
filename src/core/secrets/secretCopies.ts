import { isUtf8 } from "node:buffer";
import { randomUUID } from "node:crypto";
import { secretName } from "@shared/secretNames";
import type { PairedCopyAnswer, PairedCopyInput } from "@shared/secrets";
import { type FreshAuthentication, RemoteApprovals } from "./approvals";
import type { ProtectedAuthority } from "./authority";
import { canonical, sha256 } from "./custody";
import type { UseJournal } from "./journal";
import type { SecretVault, VaultEntry } from "./vault";

/**
 * A Copy value's outcome (docs/secrets.md, "Copying a value"), never the
 * value: `refused` when the system confirmed no one, `changed` when the
 * secret is not the record the row showed, `unknown` when the writer failed
 * after the copy was journaled.
 */
export type SecretCopy = "copied" | "refused" | "changed" | "unavailable" | "unknown";
type Ready = { vault: SecretVault; authority: ProtectedAuthority; journal: UseJournal };

export class SecretCopies {
  private readonly copyApprovals: RemoteApprovals;

  constructor(
    private readonly ready: Ready | undefined,
    private readonly options: {
      now: () => number;
      current: () => Promise<boolean>;
      change: <T>(work: () => Promise<T>) => Promise<T>;
      authentication: FreshAuthentication | undefined;
    },
  ) {
    this.copyApprovals = new RemoteApprovals(options.now);
  }

  /**
   * Copy value (docs/secrets.md, "Copying a value"): the captain's own read of
   * one value, handed to the host's clipboard writer in this process. Every
   * copy asks the system to confirm the person again, with `reason` naming the
   * secret, and nothing an earlier confirmation covered is reused. The copy is
   * journaled before the value moves, so a journal that cannot be written
   * refuses it. Only a secret the person gave copies, never a sign-in the app
   * keeps for one of its own services. No answer holds the value.
   */
  async copyValue(
    ref: string,
    shown: { version: number; revision: string },
    reason: (label: string) => string,
    write: (value: Buffer) => Promise<boolean>,
  ): Promise<SecretCopy> {
    return this.copy(
      ref,
      shown,
      async (entry) => {
        try {
          if (await this.options.authentication?.confirm(reason(entry.label)))
            return { method: "local" };
        } catch {
          // Failed or cancelled native confirmation authorizes no copy.
        }
        return undefined;
      },
      write,
    );
  }

  async pairedCopy(
    paired: string,
    { ref, version, revision, proof }: PairedCopyInput,
    active: () => boolean = () => true,
  ): Promise<PairedCopyAnswer> {
    const ready = this.ready;
    if (!ready) return { state: "unavailable" };
    const request = `clipboard:${paired}`;
    const digest = sha256(canonical({ copy: ref, version, revision, paired }));
    const eligible = () =>
      active()
        ? ready.authority.authority.devices.filter((device) => device.paired === paired)
        : [];
    if (!proof) {
      return this.options.change(async () => {
        if (!(await this.options.current()) || !eligible().length) return { state: "refused" };
        const entry = await ready.vault.entry(ref);
        if (!entry || entry.version !== version || entry.revision !== revision)
          return { state: "changed" };
        if (!entry.discoverable && !entry.forProgram) return { state: "unavailable" };
        this.copyApprovals.forget(request);
        const challenge = this.copyApprovals.challenge(
          request,
          digest,
          this.options.now() + 300_000,
        );
        if (!challenge) return { state: "refused" };
        return {
          state: "confirm",
          request,
          home: ready.authority.authority.home,
          digest,
          ...challenge,
          label: secretName(
            (await ready.vault.list()).map(({ ref, label, environment }) => ({
              ref,
              label,
              environment: environment ?? "",
            })),
            entry.ref,
          ),
        };
      });
    }
    let encoded: string | undefined;
    const state = await this.copy(
      ref,
      { version, revision },
      async () => {
        const devices = eligible();
        const device = this.copyApprovals.consume(proof, {
          home: ready.authority.authority.home,
          request,
          digest,
          devices,
        });
        const approver = devices.find((candidate) => candidate.device === device);
        if (!approver) return undefined;
        this.copyApprovals.forget(request);
        return { method: "remote", device: approver.device, computer: approver.label };
      },
      async (value) => {
        if (!active() || !isUtf8(value)) return false;
        encoded = value.toString("base64");
        return true;
      },
    );
    return state === "copied" && encoded !== undefined
      ? { state, value: encoded }
      : { state: state === "copied" ? "unavailable" : state };
  }

  private async copy(
    ref: string,
    shown: { version: number; revision: string },
    approve: (
      entry: VaultEntry,
    ) => Promise<
      { method: "local" } | { method: "remote"; device: string; computer: string } | undefined
    >,
    write: (value: Buffer) => Promise<boolean>,
  ): Promise<SecretCopy> {
    return this.options.change(async () => {
      const ready = this.ready;
      if (!ready || !(await this.options.current())) return "unavailable";
      const same = (entry: VaultEntry | undefined): entry is VaultEntry =>
        entry?.version === shown.version && entry.revision === shown.revision;
      const entry = await ready.vault.entry(ref);
      if (!same(entry)) return "changed";
      if (!entry.discoverable && !entry.forProgram) return "unavailable";
      const approval = await approve(entry);
      if (!approval) return "refused";
      if (!(await this.options.current())) return "unavailable";
      if (!same(await ready.vault.entry(ref))) return "changed";
      const request = randomUUID();
      try {
        await ready.journal.append({
          kind: "requested",
          request,
          intent: `copy:${request}`,
          inputDigest: sha256(canonical({ copy: ref, revision: shown.revision })),
          digest: sha256(canonical({ request, copy: ref, revision: shown.revision })),
          secrets: [ref],
          program: "",
          reason: "",
          rule: "ask",
          copied: true,
          ...(approval.method === "remote" ? { computer: approval.computer } : {}),
        });
        await ready.journal.append({
          kind: "approved",
          request,
          method: approval.method,
          ...(approval.method === "remote" ? { device: approval.device } : {}),
        });
        await ready.journal.append({ kind: "consumed", request });
      } catch {
        return "unavailable";
      }
      const end = (state: "unavailable" | "unknown") =>
        ready.journal.append({ kind: "ended", request, state }).catch(() => undefined);
      const opened = await ready.vault.open(ref).catch(() => undefined);
      try {
        if (opened?.entry.revision !== shown.revision) {
          await end("unavailable");
          return "changed";
        }
        let written: boolean;
        try {
          written = await write(opened.value);
        } catch {
          // The writer may have replaced the clipboard before it failed.
          await end("unknown");
          return "unknown";
        }
        if (!written) {
          await end("unavailable");
          return "unavailable";
        }
        await ready.journal.append({ kind: "completed", request }).catch(() => undefined);
        return "copied";
      } finally {
        opened?.value.fill(0);
      }
    });
  }
}

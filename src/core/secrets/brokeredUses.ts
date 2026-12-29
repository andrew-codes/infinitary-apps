import type { RemoteApprovals } from "./approvals";
import type { Evaluation, ProtectedAuthority } from "./authority";
import {
  type BrokeredUse,
  type BrokerFacts,
  brokerInputDigest,
  NothingChanged,
  type SecretBroker,
} from "./brokers";
import { canonical, sha256 } from "./custody";
import type { EndState as Ended, UseJournal } from "./journal";
import type { ReadAccess } from "./readAccess";
import type { PreparedUse, UseGone } from "./requests";
import { type PreparedSecret, preparedSecret, type SecretVault, type VaultEntry } from "./vault";

export type BrokerUseDescription = {
  request: string;
  /** The operation key a saved Allow names, as for a program. */
  operation: string;
  facts: BrokerFacts;
  secrets: PreparedSecret[];
  reason: string;
  evaluation: Evaluation;
  shortReadEligible: boolean;
};

/** A brokered use while it waits or runs; an approved bounded read marks it with its permission. */
export type KeptBroker = {
  description: BrokerUseDescription;
  key: string;
  permission?: string;
  permissionEpoch?: number;
  permissionExpires?: number;
};

type Ready = {
  vault: SecretVault;
  authority: ProtectedAuthority;
  journal: UseJournal;
  remote: RemoteApprovals;
};

/**
 * The brokered uses (docs/secrets.md, "Brokered uses and bounded reads"): the
 * trusted adapters registered as code, each use one prepares while it waits or
 * runs, and the response its registered consumer takes once. The protected
 * owner (`protected.ts`) keeps custody, the bounded reads and the epochs a use
 * is checked against, and hands them in.
 */
export class BrokeredUses {
  private readonly brokers = new Map<string, SecretBroker>();
  private readonly brokered = new Map<string, KeptBroker>();
  private readonly brokerResults = new Map<string, unknown>();

  constructor(
    private readonly ready: Ready | undefined,
    private readonly host: {
      now: () => number;
      /** Whether the owner is recovering or retired: no use is prepared then. */
      stopped: () => boolean;
      /** The named secrets' own counts of writes and removals (`secretWrites`). */
      writes: (refs: readonly string[]) => string;
      /** How many recoveries or start-overs began; one that fails keeps this owner, and still ends the uses before it. */
      recoveries: () => number;
      readEpoch: () => number;
      readAccess: ReadAccess;
      current: () => Promise<boolean>;
      authorizationCurrent: (authorityRevision: number) => boolean;
      /** Whether Always allowed applies now (`ProtectedSecretsOptions.standing`). */
      standing: () => boolean;
    },
  ) {}

  /** A core consumer's code capability, never accepted from a command, IPC or saved record. */
  registerBroker(broker: SecretBroker): void {
    if (this.brokers.has(broker.id)) throw new Error("Duplicate secret broker.");
    this.brokers.set(broker.id, broker);
  }

  get(request: string): KeptBroker | undefined {
    return this.brokered.get(request);
  }

  has(request: string): boolean {
    return this.brokered.has(request);
  }

  clear(): void {
    this.brokered.clear();
  }

  /** Whether a registered consumer has a response still to take, which refuses replacing the home. */
  holdsResults(): boolean {
    return this.brokerResults.size > 0;
  }

  /**
   * The broker uses this owner's custody, protected rules, journal and approvals.
   * A bounded grant never covers a launch, renewal or write, nor an explicit Ask rule.
   * Results stay private for the trusted adapter's consumer; the command gets a receipt only.
   */
  async prepareBrokered(
    input: BrokeredUse,
    request: string,
    _expires: number,
  ): Promise<PreparedUse | UseGone | undefined> {
    if (this.host.stopped()) return undefined;
    const ready = this.ready;
    const adapter = this.brokers.get(input.broker);
    const recoveries = this.host.recoveries();
    if (!ready || !adapter || !(await this.host.current())) return undefined;
    const prepared = await adapter.prepare(structuredClone(input.input));
    if (!prepared) return undefined;
    const facts = structuredClone(prepared.facts);
    const refs = [...new Set(Object.values(facts.secrets))].sort();
    // Read before the records, so a write to one of them from here on ends this use; another secret's write leaves it.
    const written = this.host.writes(refs);
    const entries: VaultEntry[] = [];
    for (const ref of refs) {
      const entry = await ready.vault.entry(ref);
      // A registered app service may use hidden credentials; registration alone is not approval.
      // A hand-over copies only a secret the crew's catalog lists.
      if (!entry || (adapter.handsOver && !entry.discoverable)) {
        await prepared.dispose?.();
        return { gone: true };
      }
      entries.push(entry);
    }
    if (
      facts.broker !== adapter.id ||
      refs.length === 0 ||
      !/^[0-9a-f]{64}$/.test(facts.inputDigest)
    ) {
      await prepared.dispose?.();
      return undefined;
    }
    const authority = ready.authority.authority;
    const operation = sha256(canonical({ kind: "broker", facts }));
    // The person's own giving is the consent, so the use meets no saved decision
    // and asks nothing: a sign-in made in the app, spent by an adapter declaring
    // `signIn` (docs/secrets.md, "App sign-ins"), or keys given with a program,
    // started by one declaring `givenWithProgram` ("Programs that keep running").
    // Every secret is hidden, and kept for a program exactly when the adapter
    // starts one; anything else, a crew-visible entry above all, is evaluated as
    // always.
    const hidden = entries.every((entry) => !entry.discoverable);
    const consent: "sign-in" | "given" | undefined = !hidden
      ? undefined
      : adapter.signIn === true && entries.every((entry) => entry.forProgram !== true)
        ? "sign-in"
        : adapter.givenWithProgram === true && entries.every((entry) => entry.forProgram === true)
          ? "given"
          : undefined;
    const evaluate = () => ready.authority.evaluate(refs, operation, this.host.standing());
    const saved: Evaluation = consent ? { effect: "allow", matched: [] } : evaluate();
    // Always allowed lets a secret into runs of the crew's, never into a connection for good.
    const evaluation: Evaluation =
      adapter.handsOver && saved.effect === "allow" ? { effect: "ask", matched: [] } : saved;
    const versions = entries.map(({ ref, version, revision }) => ({ ref, version, revision }));
    const key = sha256(
      canonical({
        home: authority.home,
        operation,
        secrets: versions,
        authority: authority.revision,
      }),
    );
    const digest = sha256(canonical({ key, request }));
    const shortReadEligible =
      !adapter.handsOver &&
      !consent &&
      facts.read &&
      evaluation.effect === "ask" &&
      evaluation.matched.length === 0;
    const permission = shortReadEligible ? this.host.readAccess.find(key) : undefined;
    const kept: KeptBroker = {
      key,
      ...(permission
        ? {
            permission: permission.id,
            permissionEpoch: this.host.readEpoch(),
            permissionExpires: permission.expires,
          }
        : {}),
      description: {
        request,
        operation,
        facts,
        secrets: entries.map(preparedSecret),
        reason: input.reason,
        evaluation,
        shortReadEligible,
      },
    };
    try {
      await ready.journal.append({
        kind: "requested",
        request,
        intent: input.id,
        inputDigest: brokerInputDigest(input),
        digest,
        secrets: refs,
        program: facts.label,
        reason: input.reason,
        rule: evaluation.effect,
        ...(consent === "given" ? { given: true as const } : {}),
        ...(!consent && evaluation.allowedBy === "setting" ? { bySetting: true as const } : {}),
      });
      if (consent !== "given" && (evaluation.effect === "allow" || permission))
        await ready.journal.append({
          kind: "approved",
          request,
          method: consent ?? (permission ? "short-read" : "rule"),
        });
    } catch {
      await prepared.dispose?.();
      return undefined;
    }
    this.brokered.set(request, kept);
    let ended = false;
    const end = async (state: Ended) => {
      if (ended) return;
      ended = true;
      await ready.journal.append({ kind: "ended", request, state });
    };
    // A give waits for the captain however long, so an unrelated decision must
    // not end it, as it ends other uses; a Never for its own secret does.
    const handOver = () => !this.host.stopped() && evaluate().effect !== "never";
    const authorized = () =>
      this.host.recoveries() === recoveries &&
      this.host.writes(refs) === written &&
      (adapter.handsOver
        ? handOver()
        : this.host.authorizationCurrent(authority.revision) &&
          (kept.permission === undefined ||
            (kept.permissionEpoch === this.host.readEpoch() &&
              this.host.now() < (kept.permissionExpires ?? 0))));
    const current = async () => {
      if (!(await this.host.current()) || !authorized() || prepared.stands?.() === false)
        return false;
      for (const { ref, version, revision } of versions) {
        const entry = await ready.vault.entry(ref);
        if (!authorized() || !entry || entry.version !== version || entry.revision !== revision)
          return false;
      }
      return authorized();
    };
    return {
      digest,
      rule: permission ? "allow" : evaluation.effect,
      current,
      execute: async (began) => {
        if (kept.permission && !this.host.readAccess.consume(kept.permission, key)) {
          await end("invalidated");
          return { state: "invalidated" };
        }
        try {
          await ready.journal.append({ kind: "consumed", request });
        } catch {
          await end("unavailable").catch(() => {});
          return { state: "unavailable" };
        }
        const values: Record<string, Buffer> = Object.create(null);
        try {
          for (const [name, ref] of Object.entries(facts.secrets)) {
            const opened = await ready.vault.open(ref);
            const bound = versions.find((one) => one.ref === ref);
            if (
              !opened ||
              !bound ||
              opened.entry.version !== bound.version ||
              opened.entry.revision !== bound.revision
            ) {
              opened?.value.fill(0);
              await end("invalidated");
              return { state: "invalidated" };
            }
            values[name] = opened.value;
          }
          if (!(await current()) || !authorized()) {
            await end("invalidated");
            return { state: "invalidated" };
          }
          began?.();
          const result = await prepared.run(
            values,
            Object.fromEntries(versions.map(({ ref, version }) => [ref, version])),
          );
          // A response object belongs only to the registered consumer. It never enters the journal.
          if (!adapter.handsOver) this.brokerResults.set(request, result);
          ended = true;
          await ready.journal.append({ kind: "completed", request }).catch(() => {});
          return { completed: true };
        } catch (error) {
          const state = error instanceof NothingChanged ? "unavailable" : "unknown";
          await end(state).catch(() => {});
          return { state };
        } finally {
          for (const value of Object.values(values)) value.fill(0);
        }
      },
      dispose: async (state) => {
        this.brokered.delete(request);
        ready.remote.forget(request);
        try {
          await prepared.dispose?.();
        } catch (error) {
          this.brokerResults.delete(request);
          await end("unknown");
          throw error;
        }
        if (state !== "waiting" && state !== "executing" && state !== "completed") await end(state);
      },
    };
  }

  describeBrokered(request: string): BrokerUseDescription | undefined {
    const described = this.brokered.get(request)?.description;
    return described ? structuredClone(described) : undefined;
  }

  /** The registered consumer takes its response once; never exposed through AXI or a general IPC. */
  takeBrokerResult(request: string): unknown {
    const result = this.brokerResults.get(request);
    this.brokerResults.delete(request);
    return result;
  }
}

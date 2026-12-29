import type { SecretConsumer } from "@shared/secrets";
import { namedSecrets } from "./authority";
import { type BrokeredUse, type SecretBroker, validBrokeredUse } from "./brokers";
import type { ProtectedSecrets } from "./protected";
import { newReference } from "./references";
import type { KeyUnavailable, SecretRequests, UseReceipt, UseState } from "./requests";
import type { SecretSource } from "./vault";

/** What an app service's use reads of Secrets' protected owner (`SecretsSettings`' own). */
type Owner = { protected: ProtectedSecrets; requests: SecretRequests };

/** What `SecretsSettings` lends its app services. */
export type AppServicesHost = {
  /** The controller's options (`SecretsSettingsOptions`, where each is described). */
  options: { changed: () => void };
  /** The protected owner, opened (and set up, with `initialize`) when it is not open yet. */
  ready: (initialize?: boolean) => Promise<Owner | undefined>;
  now: () => number;
  /** The owner open now, without opening one. */
  owner: () => Owner | undefined;
  /** Names the asking task as a requester, so it hears how the use ends. */
  track: (owner: Owner, receipt: UseReceipt, task: string) => void;
  /** Raises a waiting use's approval card. */
  offerUse: (owner: Owner, request: string) => Promise<void>;
  /** Each card choice still running, by its card's group (`SecretOffers.deciding`). */
  deciding: ReadonlyMap<string, Promise<void>>;
};

/** A host consumer's own credential, kept hidden (`SecretAppServices.keepHidden`). */
export type HiddenEntryInput = {
  ref?: string;
  label: string;
  value: Buffer;
  /** Kept for a program the service starts (docs/secrets.md, "Programs that keep running"). */
  forProgram?: true;
  /** The app service it belongs to, when not an Integrations sign-in. */
  consumer?: SecretConsumer;
  /** The kept secret it is a copy of (`SecretGives`). */
  source?: SecretSource;
};

/**
 * App services' keys (docs/secrets.md, "Brokered uses and bounded reads",
 * "App services"), for Settings' controller (`SecretsSettings`): the brokers
 * core composition registers, their uses, and the hidden entries each service
 * keeps and forgets, swept once its saved settings no longer name them.
 */
export class SecretAppServices {
  readonly brokers = new Map<string, SecretBroker>();
  /** The sweep of left-over service entries now running, which never rejects. */
  sweeping: Promise<void> = Promise.resolve();
  /** Host consumers awaiting a use's end (`use`), by request. */
  readonly ending = new Map<string, (receipt: UseReceipt) => void>();
  /**
   * Fresh references handed out (`keepHidden`, `reference`) whose entry is
   * not written yet. Two keeps under one label at the same moment would
   * otherwise both read the entries before either writes, pick the same
   * reference, and the second write would replace the first's value.
   */
  private readonly unwritten = new Set<string>();

  constructor(private readonly host: AppServicesHost) {}

  /** Core composition supplies executable adapters, never data from a renderer or agent. */
  registerBroker(broker: SecretBroker): void {
    if (this.brokers.has(broker.id)) throw new Error("Duplicate secret broker.");
    this.host.owner()?.protected.registerBroker(broker);
    this.brokers.set(broker.id, broker);
    const owner = this.host.owner();
    if (owner) this.sweeping = this.sweeping.then(() => this.sweepUnnamed(owner));
  }

  /** The references a service's saved settings name for `consumer`; undefined while unknown. */
  namedFor(consumer: SecretConsumer): readonly string[] | undefined {
    for (const broker of this.brokers.values())
      if (broker.keeps?.consumer === consumer) return broker.keeps.named();
    return undefined;
  }

  /**
   * Forgets each hidden entry a service keeps that its saved settings no
   * longer name, left by a crash between keeping and saving or a forget
   * refused while Secrets was closed (docs/secrets.md, "App sign-ins").
   */
  async sweepUnnamed(owner: Owner): Promise<void> {
    try {
      for (const entry of await owner.protected.metadata()) {
        if (entry.discoverable || !entry.consumer) continue;
        const named = this.namedFor(entry.consumer);
        if (named && !named.includes(entry.ref)) {
          await owner.protected.forgetSecret(entry.ref, entry.version, entry.revision);
          this.host.options.changed();
        }
      }
    } catch {
      // A sweep that cannot run now leaves the entry for Forget on the Secrets page.
    }
  }

  /** Host-registered consumers only. The caller keeps raw results inside its trusted boundary. */
  async broker(input: BrokeredUse, task?: string): Promise<UseReceipt> {
    const copied = structuredClone(input);
    if (!validBrokeredUse(copied)) throw new Error("Invalid brokered request.");
    const owner = await this.host.ready();
    if (!owner) return { request: copied.id, state: "unavailable" };
    return this.brokerOn(owner, copied, task);
  }

  /**
   * `broker` on an owner its caller already opened: a store unlocked
   * elsewhere between two openings gives the second a new owner, and a use
   * must read its receipt and result from the owner that holds it.
   */
  private async brokerOn(owner: Owner, input: BrokeredUse, task?: string): Promise<UseReceipt> {
    const receipt = await owner.requests.broker(input);
    if (task) this.host.track(owner, receipt, task);
    if (receipt.state === "waiting") await this.host.offerUse(owner, receipt.request);
    return receipt;
  }
  async takeBrokerResult(request: string): Promise<unknown> {
    return (await this.host.ready())?.protected.takeBrokerResult(request);
  }

  /**
   * A host-registered consumer's use, awaited to its end (docs/secrets.md,
   * "App services"): the receipt once it is no longer waiting or running,
   * and the broker's private result when it completed. A use with no saved
   * decision raises the ordinary exact-use card and waits on it. An
   * unavailable one says why (`KeyUnavailable`).
   */
  async use(
    input: BrokeredUse,
  ): Promise<{ state: UseState; result?: unknown; why?: KeyUnavailable }> {
    let resolve: (receipt: UseReceipt) => void = () => {};
    const ended = new Promise<UseReceipt>((done) => {
      resolve = done;
    });
    const owner = await this.host.ready();
    if (!owner) return { state: "unavailable", why: "unreadable" };
    const copied = structuredClone(input);
    if (!validBrokeredUse(copied)) throw new Error("Invalid brokered request.");
    const receipt = await this.brokerOn(owner, copied);
    let final: UseReceipt = receipt;
    if (receipt.state === "waiting" || receipt.state === "executing") {
      this.ending.set(receipt.request, resolve);
      const settled = owner.requests.settled(receipt.request);
      if (settled) resolve(settled);
      // Expiry is read lazily: reading the receipt once its time is up ends it.
      const expires = owner.requests.pending(receipt.request)?.expires;
      const timer =
        expires === undefined
          ? undefined
          : setTimeout(
              () => owner.requests.status(receipt.request),
              Math.max(0, expires - this.host.now()) + 1,
            );
      timer?.unref?.();
      try {
        final = await ended;
      } finally {
        if (timer) clearTimeout(timer);
        this.ending.delete(receipt.request);
      }
    }
    // Always allow sets its secrets once the use has begun: the consumer's next use waits for that save.
    await this.host.deciding.get(`use-${final.request}`);
    if (final.state === "unavailable")
      return { state: final.state, why: await whyOf(owner, owner.requests.gone(final.request)) };
    if (final.state !== "completed") return { state: final.state };
    return { state: "completed", result: owner.protected.takeBrokerResult(final.request) };
  }

  /**
   * A host consumer's own credential (docs/secrets.md, "App services"),
   * kept hidden from the crew's catalog and shown in Settings by its label.
   * Without a reference, the controller makes a fresh one no entry, rule,
   * history or other unwritten fresh reference names, and writes it only
   * where no entry stands. Answers the reference, or undefined when
   * protection cannot keep it now.
   */
  async keepHidden(input: HiddenEntryInput): Promise<string | undefined> {
    try {
      const owner = await this.host.ready(true);
      if (!owner) return undefined;
      const hidden = {
        discoverable: false,
        ...(input.forProgram ? { forProgram: true as const } : {}),
        ...(input.consumer ? { consumer: input.consumer } : {}),
        ...(input.source ? { source: input.source } : {}),
      };
      if (input.ref) {
        const current = (await owner.protected.metadata()).find((entry) => entry.ref === input.ref);
        // A consumer replaces only its own hidden entry, never one the captain added.
        if (current?.discoverable) return undefined;
        const written = await owner.protected.putSecret(
          input.ref,
          input.label,
          input.value,
          hidden,
        );
        if (written) this.unwritten.delete(written.ref);
        return written?.ref;
      }
      for (;;) {
        const ref = await this.freshReference(owner, input.label);
        const written = await owner.protected
          .putSecret(ref, input.label, input.value, {
            ...hidden,
            expectedVersion: 0,
            expectedRevision: null,
          })
          .finally(() => this.unwritten.delete(ref));
        if (written) return written.ref;
        // Refused because another writer, such as the captain saving a secret,
        // took the reference after it was picked: the next pick passes it.
        if (!(await owner.protected.metadata()).some((entry) => entry.ref === ref))
          return undefined;
      }
    } catch {
      return undefined;
    } finally {
      input.value.fill(0);
      this.host.options.changed();
    }
  }

  /**
   * A reference for a hidden entry before it is written, so a move can record
   * it first. No other fresh reference takes it until a keep writes it.
   */
  async reference(label: string): Promise<string | undefined> {
    const owner = await this.host.ready(true);
    return owner ? this.freshReference(owner, label) : undefined;
  }

  /**
   * Every hidden entry kept for a program, so its service can forget one no
   * saved program names; undefined when Secrets cannot answer now.
   */
  async programKeys(): Promise<string[] | undefined> {
    try {
      const owner = await this.host.ready();
      if (!owner) return undefined;
      return (await owner.protected.metadata())
        .filter((entry) => !entry.discoverable && entry.forProgram === true)
        .map((entry) => entry.ref);
    } catch {
      return undefined;
    }
  }

  /** Forget a host consumer's hidden entry; the captain's own entries are never touched. */
  async forgetHidden(ref: string): Promise<boolean> {
    try {
      const owner = await this.host.ready();
      if (!owner) return false;
      const current = (await owner.protected.metadata()).find((entry) => entry.ref === ref);
      if (!current) return true;
      if (current.discoverable) return false;
      return await owner.protected.forgetSecret(ref, current.version, current.revision);
    } catch {
      return false;
    } finally {
      this.host.options.changed();
    }
  }

  private async freshReference(owner: Owner, label: string): Promise<string> {
    const entries = await owner.protected.metadata();
    const ref = newReference(label, [
      ...entries.map((entry) => entry.ref),
      ...namedSecrets(owner.protected.authority()),
      ...owner.protected.history().flatMap((item) => item.secrets),
      ...this.unwritten,
    ]);
    // Taken in the same step it is picked, with no await between, so an overlapping pick passes it.
    this.unwritten.add(ref);
    return ref;
  }
}

/** Why a use answered unavailable: a secret no longer kept, a lock read now, or anything else. */
async function whyOf(owner: Owner, gone: boolean): Promise<KeyUnavailable> {
  if (gone) return "gone";
  const status = await owner.protected.status().catch(() => "unavailable" as const);
  return status === "locked" ? "locked" : "unreadable";
}

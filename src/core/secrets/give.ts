import { SECRET_USE_CARD, type SecretConsumer } from "@shared/secrets";
import type { KeyHandOver } from "../integrations/keyHandOver";
import { secretAllowsWhere } from "./approvalCard";
import type { AppServicesHost, HiddenEntryInput } from "./appServices";
import {
  type BrokerInput,
  type GiveFacts,
  NothingChanged,
  type PreparedBroker,
  type SecretBroker,
} from "./brokers";
import { SECRET_GIVE_COMMAND_WORDS as WORDS } from "./commandWords";
import { canonical, sha256 } from "./custody";
import {
  type KeyPlaceNamed,
  KeyPlaces,
  type KeyPlaceTarget,
  placeStands,
  validKeyPlaceNamed,
} from "./keyPlaces";
import { giveIntent, intentGive, type UseRequesters } from "./requesters";
import { type EndedUseReceipt, mayHoldKey, type UseReceipt } from "./requests";
import type { SecretSource } from "./vault";

/**
 * Handing a kept secret to a connection (docs/secrets.md, "Handing a kept
 * secret to a connection"): an agent names a kept secret and where it goes, a
 * connection's program and the variable it reads or a key field
 * (`KeyPlace`), and never a value. Infinitary raises its own card, and one
 * Allow copies the secret into a hidden entry of that place's own.
 */
export type SecretGiveRequest = {
  /** The asker's own id: asking again with it answers how the first ask stands. */
  id: string;
  reason: string;
  /** The kept secret's reference. */
  secret: string;
  to: ProgramNamed | KeyPlaceNamed;
};

/** A program connection's variable; `runs`, the program and its arguments, adds the connection with the same press. */
type ProgramNamed = { connection: string; variable: string; runs?: string };

export type SecretGiveRefusal =
  | "secret"
  | "connection"
  | "not-a-program"
  | "variable"
  | "policy"
  | "name"
  | "runs"
  | "place"
  | "never"
  | "id"
  | "cannot-confirm"
  | "not-offered"
  | "unavailable";

/** How a give ended: what its asker hears once, by name and never a value. */
export type SecretGiveEnded = {
  give: string;
  state: "given" | "not-given" | "failed" | "changed" | "withdrawn" | "unknown";
  /** The secret's reference, and the connection and variable it was for; absent when a restart ended it. */
  secret?: string;
  /** The place's id, for a give to a key field: `connection` and `variable` are then its name and the field's. */
  place?: string;
  connection?: string;
  variable?: string;
};

export type SecretGiveStatus = { give: string; state: "waiting" } | SecretGiveEnded;

export type SecretGiveAnswer =
  | SecretGiveStatus
  | { give: string; state: "unavailable"; refused: SecretGiveRefusal; help: string };

/** What a give reaches of the connections. */
export type GiveConnections = Pick<
  KeyHandOver,
  "target" | "stands" | "give" | "holding" | "restart"
>;

/** The give verbs of a task's command (`SecretsCommand`). */
export type SecretGiveCommand = {
  give: (input: SecretGiveRequest) => Promise<SecretGiveAnswer>;
  giveStatus: (id: string) => SecretGiveStatus | undefined | Promise<SecretGiveStatus | undefined>;
  /** Withdraws a waiting give; false when none waits by that id. */
  cancelGive: (id: string) => Promise<boolean>;
};

const BROKER = "secret-give";
/** The one credential a key field's give opens, as its facts name it. */
const KEY = "key";
const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function validSecretGive(input: SecretGiveRequest): boolean {
  if (!input || typeof input !== "object") return false;
  const { id, reason, secret, to } = input;
  if (!only(input, ["id", "reason", "secret", "to"])) return false;
  if (typeof id !== "string" || !REFERENCE.test(id)) return false;
  if (typeof reason !== "string" || !reason.trim()) return false;
  if (typeof secret !== "string" || !REFERENCE.test(secret)) return false;
  if (!to || typeof to !== "object") return false;
  if ("place" in to) return validKeyPlaceNamed(to);
  if (!only(to, ["connection", "variable", "runs"])) return false;
  return filled(to.connection) && filled(to.variable) && (to.runs === undefined || filled(to.runs));
}

const only = (value: object, keys: string[]) =>
  Object.keys(value).every((key) => keys.includes(key));
const filled = (value: unknown) => typeof value === "string" && value.trim().length > 0;

/** The prepared input: closed strings, so the use's digest binds each. */
type Input = {
  secret: string;
  task: string | null;
  to:
    | { connection: string; variable: string; runs: string | null }
    | { place: string; name: string | null; field: string | null; with: Record<string, string> };
};

/** Where a give goes, as its card shows it and its press reaches it: a program's variable or a key field. */
type Target = {
  facts: GiveFacts;
  /** What gets the key, by name, and what the key is there. */
  named: { place?: string; connection: string; variable: string };
  /** The address or program shown as the use's destination. */
  destination: string;
  /** What the use's digest binds beside the facts. */
  bound: BrokerInput;
  stands(): boolean;
  give(value: Buffer, keep: Keep): Promise<void>;
  /** Whether what was saved names this copy. */
  holds(copy: string): boolean;
  /** The copy was replaced while the give ran: what uses it takes the new value. */
  replaced(copy: string): void;
};

type Keep = (copy: {
  label: string;
  forProgram?: true;
  consumer?: SecretConsumer;
}) => Promise<string | undefined>;

type Kept = {
  request: string;
  digest: string;
  task: string | null;
  /** What the asker hears beside the state. */
  named: Omit<SecretGiveEnded, "state">;
  ended?: SecretGiveEnded;
  /** Its asker withdrew it, and heard so directly. */
  left?: true;
};

const callerOf = (task: string | null) =>
  task ? ({ kind: "task", taskId: task } as const) : ({ kind: "firstmate" } as const);

const ENDED: Record<EndedUseReceipt["state"], SecretGiveEnded["state"]> = {
  completed: "given",
  denied: "not-given",
  cancelled: "withdrawn",
  expired: "withdrawn",
  invalidated: "changed",
  unavailable: "failed",
  unknown: "unknown",
};

type Owner = NonNullable<Awaited<ReturnType<AppServicesHost["ready"]>>>;

/**
 * Gives for Settings' controller (`SecretsSettings`): each is a brokered use
 * whose adapter hands the opened secret to the integrations side
 * (`KeyHandOver`) or to a registered place (`KeyPlaces`), so custody, the
 * card, the confirmation and the history are those of every other use. A
 * waiting give ends at a restart, as uses do.
 */
export class SecretGives {
  private readonly gives = new Map<string, Kept>();

  constructor(
    private readonly host: Pick<AppServicesHost, "ready" | "offerUse"> & {
      options: {
        connections?: () => GiveConnections | undefined;
        listening?: (connection: string) => string[];
        gave?: (task: string | null, ended: SecretGiveEnded) => void;
        notGiven?: (secret: string, connection: string, place?: string) => void;
        taskOpen?: (task: string) => boolean;
      };
      keepHidden: (input: HiddenEntryInput) => Promise<string | undefined>;
      forgetHidden: (ref: string) => Promise<boolean>;
      requesters: UseRequesters;
    },
  ) {}

  /** The other places that take a key; each service registers its own (`KeyPlace`). */
  readonly places = new KeyPlaces();

  private get connections(): GiveConnections | undefined {
    return this.host.options.connections?.();
  }

  /** The adapter core composition registers with the protected owner. */
  broker(): SecretBroker {
    return {
      id: BROKER,
      handsOver: true,
      prepare: async (input) => {
        const asked = input as Input;
        const target = await this.target(asked);
        return "refused" in target ? undefined : this.prepared(target, asked.secret);
      },
    };
  }

  /** Where a give points, for its asker, or why no key can go there. */
  private async target({
    to,
    task,
  }: Input): Promise<Target | { refused: SecretGiveRefusal; help?: string }> {
    const caller = callerOf(task);
    if (!("place" in to)) return this.programTarget(to, caller);
    const { place, name, field, with: settings } = to;
    const found = await this.places.find(
      {
        place,
        ...(name === null ? {} : { name }),
        ...(field === null ? {} : { field }),
        ...(Object.keys(settings).length === 0 ? {} : { with: settings }),
      },
      caller,
    );
    return "refused" in found
      ? { refused: "place", help: found.refused }
      : this.placeTarget(place, found);
  }

  private programTarget(
    { connection, variable, runs }: Exclude<Input["to"], { place: string }>,
    caller: ReturnType<typeof callerOf>,
  ): Target | { refused: SecretGiveRefusal } {
    const connections = this.connections;
    if (!connections) return { refused: "not-offered" };
    if (!mayHoldKey(variable)) return { refused: "variable" };
    const target = connections.target({ connection, ...(runs === null ? {} : { runs }) }, caller);
    if ("refused" in target) return target;
    const listens = () =>
      "ref" in target.at ? (this.host.options.listening?.(target.at.ref) ?? []) : [];
    const events = listens();
    return {
      facts: {
        connection: target.name,
        program: target.program,
        variable,
        adds: "runs" in target.at,
        replaces: target.keyed.includes(variable),
        keeps: { ...target.keeps, events },
      },
      named: { connection: target.name, variable },
      destination: target.program,
      bound: { ...target, at: { ...target.at }, variable },
      stands: () => connections.stands(target) && listens().every((rule) => events.includes(rule)),
      give: (_value, keep) =>
        connections.give(target, { variable, keep: (label) => keep({ label, forProgram: true }) }),
      holds: (copy) => connections.holding([copy]).length > 0,
      replaced: (copy) => void connections.restart([copy]).catch(() => undefined),
    };
  }

  private placeTarget(place: string, target: KeyPlaceTarget): Target {
    const { name, field, sentTo, adds, replaces, details = [] } = target;
    const facts = { place, connection: name, field, sentTo, adds, replaces, details };
    const stands = placeStands(target);
    // The place tried the key with its service first, which takes time: a target
    // changed meanwhile is another one, and keeps the key it has.
    const unchanged = () => {
      if (!stands()) throw new NothingChanged();
    };
    return {
      facts,
      named: { place, connection: name, variable: field },
      destination: sentTo.join(", "),
      bound: { place, name, field, sentTo: [...sentTo], adds, replaces, at: target.at() },
      stands,
      give: (value, keep) =>
        target.give({
          value,
          keep: async (label, consumer) => {
            unchanged();
            const ref = await keep({ label, ...(consumer ? { consumer } : {}) });
            if (!ref) throw new NothingChanged();
            unchanged();
            return ref;
          },
        }),
      holds: (copy) => this.places.holding([copy]).length > 0,
      replaced: (copy) => this.places.replaced([copy]),
    };
  }

  private prepared(target: Target, secret: string): PreparedBroker {
    const slot = target.facts.place ? KEY : target.named.variable;
    return {
      facts: {
        broker: BROKER,
        label: target.named.connection,
        destination: target.destination,
        operation: target.named.variable,
        inputDigest: sha256(canonical(target.bound)),
        read: false,
        result: "none",
        secrets: { [slot]: secret },
        give: target.facts,
      },
      stands: target.stands,
      run: async (values, versions) => {
        const value = values[slot];
        const version = versions?.[secret];
        if (!value || version === undefined) throw new NothingChanged();
        const source: SecretSource = { ref: secret, version };
        const copies: string[] = [];
        // What was saved, never an error or its absence, says whether the place
        // has it: a stop of the earlier program can fail once the new line is
        // saved, and a place can go while its key is on the way.
        await target
          .give(value, async (copy) => {
            const ref = await this.host.keepHidden({ ...copy, value: Buffer.from(value), source });
            if (ref) copies.push(ref);
            return ref;
          })
          .catch(() => undefined);
        const held = copies.filter((copy) => target.holds(copy));
        for (const copy of copies)
          if (!held.includes(copy)) await this.host.forgetHidden(copy).catch(() => false);
        if (held.length === 0) throw new NothingChanged();
        // Replaced between this opening and the save: what got it holds the earlier value.
        for (const copy of held)
          if ((await this.versionOf(copy)) !== version) target.replaced(copy);
        return null;
      },
    };
  }

  /** What holds any of these copies, by name. */
  holding(refs: readonly string[]): string[] {
    return [
      ...(this.connections?.holding(refs) ?? []).map((one) => one.name),
      ...this.places.holding(refs),
    ];
  }

  /** A Replace wrote these copies: each holder takes the new value. */
  copiesReplaced(refs: readonly string[]): void {
    void this.connections?.restart(refs).catch(() => undefined);
    this.places.replaced(refs);
  }

  private async versionOf(copy: string): Promise<number | undefined> {
    const entries = await (await this.host.ready())?.protected.metadata().catch(() => []);
    return entries?.find((entry) => entry.ref === copy)?.source?.version;
  }

  async ask(task: string | null, input: SecretGiveRequest): Promise<SecretGiveAnswer> {
    const copied = structuredClone(input);
    if (!validSecretGive(copied)) throw new Error("Invalid give request.");
    const refuse = (refused: SecretGiveRefusal, help: string = WORDS.refused[refused]) => ({
      give: copied.id,
      state: "unavailable" as const,
      refused,
      help,
    });
    const digest = sha256(canonical(copied));
    const earlier = this.gives.get(giveIntent(task, copied.id));
    if (earlier) return earlier.digest === digest ? this.standing(earlier) : refuse("id");
    if (!this.connections) return refuse("not-offered");
    const owner = await this.host.ready().catch(() => undefined);
    if (!owner || (await owner.protected.status()) !== "available") return refuse("unavailable");
    const kept = (await owner.protected.metadata()).find((entry) => entry.ref === copied.secret);
    if (!kept?.discoverable) return refuse("secret");
    const { to } = copied;
    const asked: Input = {
      secret: copied.secret,
      task,
      to:
        "place" in to
          ? {
              place: to.place,
              name: to.name ?? null,
              field: to.field ?? null,
              with: { ...to.with },
            }
          : { connection: to.connection, variable: to.variable, runs: to.runs ?? null },
    };
    const target = await this.target(asked);
    if ("refused" in target)
      return refuse(target.refused, "help" in target ? target.help : undefined);
    if ((await secretAllowsWhere(owner.protected)) === "nowhere") return refuse("cannot-confirm");
    return this.submit(owner, task, copied, asked, target.named, digest, refuse);
  }

  private async submit(
    owner: Owner,
    task: string | null,
    { id, reason }: SecretGiveRequest,
    asked: Input,
    where: Target["named"],
    digest: string,
    refuse: (refused: SecretGiveRefusal) => SecretGiveAnswer,
  ): Promise<SecretGiveAnswer> {
    const intent = giveIntent(task, id);
    let receipt: UseReceipt;
    try {
      receipt = await owner.requests.broker(
        { id: intent, reason, broker: BROKER, input: asked },
        true,
      );
    } catch {
      // An id spent before a restart answers only the same request.
      return refuse("id");
    }
    const kept: Kept = {
      request: receipt.request,
      digest,
      task,
      named: { give: id, secret: asked.secret, ...where },
    };
    if (receipt.state === "waiting" || receipt.state === "executing") {
      this.gives.set(intent, kept);
      if (task) this.host.requesters.asks(receipt.request, task);
      if (receipt.state === "waiting") await this.host.offerUse(owner, receipt.request);
      return this.standing(kept);
    }
    // Asked before the app last started: the answer is how that give ended.
    if (owner.requests.settledEarlier(receipt.request))
      return { ...kept.named, state: ENDED[receipt.state] };
    // Refused before any card: a saved Never, or a check that no longer passes.
    if (receipt.state === "denied") return refuse("never");
    if (receipt.state === "unavailable") return refuse("unavailable");
    return { ...kept.named, state: ENDED[receipt.state] };
  }

  status(task: string | null, id: string): SecretGiveStatus | undefined {
    const kept = this.gives.get(giveIntent(task, id));
    return kept && this.standing(kept);
  }

  /** The first mate's give's own card, which its turn counts as shown; its gives join no other card. */
  card(id: string): string | undefined {
    const kept = this.gives.get(giveIntent(null, id));
    return kept && `${SECRET_USE_CARD}${kept.request}`;
  }

  async cancel(task: string | null, id: string): Promise<boolean> {
    const kept = this.gives.get(giveIntent(task, id));
    if (!kept || kept.ended) return false;
    const owner = await this.host.ready().catch(() => undefined);
    kept.left = true;
    const receipt = await owner?.requests.cancel(kept.request);
    if (receipt?.state === "cancelled") return true;
    // Already running: its asker still hears how it ends.
    delete kept.left;
    return false;
  }

  /** Whether this use is a give, so its end reaches its asker as one. */
  ended(receipt: EndedUseReceipt): void {
    const kept = [...this.gives.values()].find((one) => one.request === receipt.request);
    if (!kept || kept.ended) return;
    kept.ended = { ...kept.named, state: ENDED[receipt.state] };
    if (kept.ended.state === "failed" && kept.named.secret && kept.named.connection)
      this.host.options.notGiven?.(kept.named.secret, kept.named.connection, kept.named.place);
    if (!kept.left) this.tell(kept.task, kept.ended);
  }

  /** The gives a restart ended, each told to its asker once as Secrets opens. */
  cutOff(cut: { intent: string; receipt: EndedUseReceipt }[]): void {
    for (const { intent, receipt } of cut) {
      const give = intentGive(intent);
      if (give) this.tell(give.task, { give: give.id, state: ENDED[receipt.state] });
    }
  }

  private tell(task: string | null, ended: SecretGiveEnded): void {
    if (task && this.host.options.taskOpen?.(task) === false) return;
    this.host.options.gave?.(task, ended);
  }

  private standing(kept: Kept): SecretGiveStatus {
    return kept.ended ?? { give: kept.named.give, state: "waiting" };
  }
}

import {
  type DriverCommand,
  DriverConnection,
  type Exec,
  type ExecValues,
  startExec,
} from "../../../worker-environments/lib/client.ts";
import { gitAddress } from "../../../worker-environments/lib/git.ts";
import {
  type DriverFacts,
  type Environment,
  EnvironmentError,
  type EnvironmentSpec,
  type Method,
  type Methods,
  PROTOCOL_VERSION,
  providerFailed,
  refused,
  refuseUnsupported,
  requireShape,
  specDigest,
  unmetField,
} from "../../../worker-environments/lib/protocol.ts";
import { hostEnv } from "../hostEnv";

/** A spec as the app's own code writes it: the host adds the owner. */
export type HostSpec = Omit<EnvironmentSpec, "labels"> & { labels?: Record<string, string> };

export type Connection = {
  readonly lost: boolean;
  request<M extends Method>(method: M, params: Methods[M]["params"]): Promise<Methods[M]["result"]>;
  close(): Promise<void>;
};

export type DriverHostOptions = {
  /** The driver's command, and what it needs beyond the environment every child gets. */
  driver: { command: string; args: readonly string[]; env?: Readonly<Record<string, string>> };
  /** Whose environments this host makes, lists and destroys. It never touches another's. */
  owner: string;
  log?: (line: string) => void;
  /** Stands in for a real driver process in a test. */
  connect?: () => Connection;
};

// i18n-exempt: the protocol's own words beside a failure's kind and field, for a log and an agent.
const REASONS = {
  otherSpec: "this id has a different spec",
  weakLease: "a paid environment needs a lease its provider keeps",
  weakened: "the driver gave less than was asked, so the environment was destroyed",
  destroyed: "this environment was destroyed",
  otherOwner: "this environment has another owner",
  noStart: "this driver cannot start a stopped environment",
  noRenewal: "this driver cannot renew a lease",
  otherVersion: (version: string) => `the driver speaks version ${version}`,
  notTheirs: (field: string) => `the driver answered with someone else's environment (${field})`,
};

type Driver = { connection: Connection; facts: DriverFacts };
type Creating = { digest: string; environment: Promise<Environment> };

/**
 * The one way the app reaches a driver of the worker environments standard
 * (docs/worker-environments.md). A driver is someone else's program, so the
 * host holds the standard's six rules on its own side as well: what a driver
 * says it did is checked before anything runs in it.
 *
 * Every rejection is an `EnvironmentError`, whose `failure` says whose it is.
 */
export class DriverHost {
  readonly #options: DriverHostOptions;
  readonly #creating = new Map<string, Creating>();
  /** Kept for the host's life. After a restart the driver's own record answers. */
  readonly #destroyed = new Set<string>();
  readonly #owned = new Set<string>();
  #open: Promise<Driver> | undefined;

  constructor(options: DriverHostOptions) {
    this.#options = options;
  }

  #command(): DriverCommand {
    const { command, args, env } = this.#options.driver;
    return { command, args, env: hostEnv(env) };
  }

  /** The running driver. One that ended is started again for the next call; a request it lost is its caller's to repeat. */
  async #driver(): Promise<Driver> {
    const known = this.#open;
    const open = await known?.catch(() => undefined);
    if (open && !open.connection.lost) return open;
    // Another call can have started it again while this one waited.
    if (!this.#open || this.#open === known) this.#open = this.#start();
    return this.#open;
  }

  async #start(): Promise<Driver> {
    const connection =
      this.#options.connect?.() ?? new DriverConnection(this.#command(), this.#options.log);
    try {
      const facts = await connection.request("initialize", { protocolVersion: PROTOCOL_VERSION });
      if (facts.protocolVersion !== PROTOCOL_VERSION) {
        throw providerFailed(REASONS.otherVersion(facts.protocolVersion), false);
      }
      return { connection, facts };
    } catch (error) {
      await connection.close();
      throw error;
    }
  }

  async #request<M extends Method>(method: M, params: Methods[M]["params"]) {
    return (await this.#driver()).connection.request(method, params);
  }

  async facts(): Promise<DriverFacts> {
    return (await this.#driver()).facts;
  }

  /** Makes the environment, or gives the one this id already has. */
  async create(id: string, spec: HostSpec): Promise<Environment> {
    const full: EnvironmentSpec = {
      ...spec,
      labels: { ...spec.labels, owner: this.#options.owner },
    };
    requireShape(id, "driver.schema.json#/$defs/id", "id");
    requireShape(full, "environment-spec.schema.json", "spec");
    this.#refuseDestroyed(id);
    const digest = specDigest(full);
    const running = this.#creating.get(id);
    if (running) {
      if (running.digest !== digest) throw refused("id", REASONS.otherSpec);
      return running.environment;
    }
    const environment = this.#create(id, full).finally(() => this.#creating.delete(id));
    this.#creating.set(id, { digest, environment });
    return environment;
  }

  async #create(id: string, spec: EnvironmentSpec): Promise<Environment> {
    const facts = await this.facts();
    refuseUnsupported(spec, facts);
    // A clock the driver keeps stops with the driver, and the bill would run on.
    if (facts.capabilities.paid && facts.capabilities.lease === "driver") {
      throw refused("lease", REASONS.weakLease);
    }
    this.#refuseDestroyed(id);
    const environment = await this.#request("environment/create", { id, spec });
    if (this.#destroyed.has(id)) {
      // Destroy ran while the driver was still creating, and may have found nothing.
      await this.#remove(id);
      this.#refuseDestroyed(id);
    }
    const unmet = unmetField(id, spec, environment);
    if (unmet === "id" || unmet === "labels.owner") {
      throw providerFailed(REASONS.notTheirs(unmet), false);
    }
    if (unmet) {
      this.#destroyed.add(id);
      await this.#remove(id);
      throw new EnvironmentError({
        kind: "provider",
        field: unmet,
        message: REASONS.weakened,
        retry: false,
      });
    }
    this.#owned.add(id);
    return environment;
  }

  #refuseDestroyed(id: string): void {
    if (this.#destroyed.has(id)) throw refused("id", REASONS.destroyed);
  }

  async #remove(id: string): Promise<void> {
    await this.#request("environment/destroy", { id, owner: this.#options.owner });
  }

  async get(id: string): Promise<Environment> {
    this.#refuseDestroyed(id);
    const environment = await this.#request("environment/get", { id });
    if (environment.id !== id || environment.owner !== this.#options.owner) {
      throw refused("id", REASONS.otherOwner);
    }
    this.#owned.add(id);
    return environment;
  }

  /** This owner's environments, such as those a restart left, or whose destroy failed. */
  async list(): Promise<Environment[]> {
    const { owner } = this.#options;
    const { environments } = await this.#request("environment/list", { owner });
    return environments.filter((one) => one.owner === owner);
  }

  /** Removes the environment and retires its id. Repeating it, or naming an id nobody has, succeeds. */
  async destroy(id: string): Promise<void> {
    if (!this.#owned.has(id)) await this.#refuseOthers(id);
    this.#destroyed.add(id);
    await this.#remove(id);
  }

  async #refuseOthers(id: string): Promise<void> {
    let owner: string;
    try {
      ({ owner } = await this.#request("environment/get", { id }));
    } catch (error) {
      // A driver refuses to tell of an id it has not or no longer has.
      if (error instanceof EnvironmentError && error.failure.kind === "spec") return;
      throw error;
    }
    if (owner !== this.#options.owner) throw refused("id", REASONS.otherOwner);
  }

  /** Starts a stopped environment again with what it held. */
  async start(id: string): Promise<Environment> {
    this.#refuseDestroyed(id);
    const { capabilities } = await this.facts();
    if (!capabilities.methods.includes("environment/start")) throw refused("id", REASONS.noStart);
    return this.#request("environment/start", { id, owner: this.#options.owner });
  }

  /** Starts the lease's time again. */
  async renewLease(id: string): Promise<Environment> {
    this.#refuseDestroyed(id);
    const { capabilities } = await this.facts();
    if (!capabilities.methods.includes("lease/renew")) {
      throw refused("lease", REASONS.noRenewal);
    }
    return this.#request("lease/renew", { id, owner: this.#options.owner });
  }

  /**
   * Runs a command inside. Its streams and its exit are the child's; `ended`
   * also carries a failure when the command never ran or lost its
   * environment. Ending the child with TERM ends the command, and KILL may
   * leave it running. `values` become its variables, on no command line.
   */
  async exec(id: string, command: readonly string[], values?: ExecValues): Promise<Exec> {
    this.#refuseDestroyed(id);
    if (!this.#owned.has(id)) await this.get(id);
    this.#refuseDestroyed(id);
    return startExec(this.#command(), id, command, values);
  }

  /** Git's address for a repository inside (`gitAddress`), for an environment this host has. */
  gitAddress(id: string, path: string, options?: readonly string[]): string {
    return gitAddress(this.#command(), id, path, options);
  }

  /** Ends the driver's process. Environments stay, and the next call starts a driver again. */
  async close(): Promise<void> {
    const open = await this.#open?.catch(() => undefined);
    this.#open = undefined;
    await open?.connection.close();
  }
}

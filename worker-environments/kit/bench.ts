import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import {
  type DriverCommand,
  DriverConnection,
  type Exec,
  type ExecEnd,
  startExec,
} from "../lib/client.ts";
import type { Start } from "../lib/files.ts";
import type { DriverFacts, Environment, EnvironmentSpec, Failure } from "../lib/protocol.ts";
import { EnvironmentError } from "../lib/protocol.ts";

export function expect(holds: unknown, otherwise: string): asserts holds {
  if (!holds) throw new Error(otherwise);
}

export type Ran = ExecEnd & { stdout: string; stderr: string };

/** What every check works with: one driver, a fresh owner, and the environments made under it. */
export class Bench {
  readonly driver: DriverCommand;
  readonly image: string;
  readonly connection: DriverConnection;
  readonly owner = `kit-${randomUUID()}`;
  facts!: DriverFacts;
  /** The environment the numbered checks share. */
  shared!: Environment;
  readonly #others: string[] = [];

  constructor(driver: DriverCommand, image: string) {
    this.driver = driver;
    this.image = image;
    this.connection = this.connect();
  }

  connect(): DriverConnection {
    return new DriverConnection(this.driver, (line) => console.error(`  driver: ${line}`));
  }

  /** A second owner, whose environments are cleaned up too. */
  otherOwner(): string {
    const owner = `kit-${randomUUID()}`;
    this.#others.push(owner);
    return owner;
  }

  spec(more: Partial<EnvironmentSpec> = {}): EnvironmentSpec {
    const { paid, lease } = this.facts.capabilities;
    return {
      base: { image: this.image },
      resources: { cpus: 1, memoryMiB: 512 },
      ...(this.facts.isolation === "none" && { isolation: "none" }),
      // A driver that can close the network gets no more than the kit needs.
      ...(!this.facts.capabilities.egress.includes("none") && { network: { egress: "open" } }),
      ...(paid && lease !== "none" && { lease: { seconds: 900 } }),
      labels: { owner: this.owner },
      ...more,
    };
  }

  create(spec: EnvironmentSpec, id: string = randomUUID()): Promise<Environment> {
    return this.connection.request("environment/create", { id, spec });
  }

  async list(owner = this.owner): Promise<Environment[]> {
    return (await this.connection.request("environment/list", { owner })).environments;
  }

  async destroy(id: string, owner = this.owner): Promise<void> {
    await this.connection.request("environment/destroy", { id, owner });
  }

  start(id: string, command: readonly string[], values?: Record<string, string>): Promise<Exec> {
    return startExec(this.driver, id, command, values);
  }

  /** What the library's own file and journal readers start commands with. */
  starter(id: string): Start {
    return (command) => this.start(id, command);
  }

  async run(
    id: string,
    command: readonly string[],
    { input = "", values = {} }: { input?: string; values?: Record<string, string> } = {},
  ): Promise<Ran> {
    const { child, ended } = await this.start(id, command, values);
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
    const [stdout, stderr, end] = await Promise.all([
      text(child.stdout as NodeJS.ReadableStream),
      text(child.stderr as NodeJS.ReadableStream),
      ended,
    ]);
    return { ...end, stdout, stderr };
  }

  /** Runs a script inside that must work, and gives its output. */
  async sh(id: string, script: string, more?: { input?: string; values?: Record<string, string> }) {
    const ran = await this.run(id, ["sh", "-c", script], more);
    expect(
      ran.code === 0,
      `"${script}" ended with ${ran.code}: ${ran.failure?.message ?? ran.stderr}`,
    );
    return ran.stdout.trim();
  }

  async cleanUp(): Promise<void> {
    for (const owner of [this.owner, ...this.#others]) {
      const connection = this.connect();
      try {
        await connection.request("initialize", { protocolVersion: "0.1" });
        const { environments } = await connection.request("environment/list", { owner });
        await Promise.all(
          environments.map(({ id }) => connection.request("environment/destroy", { id, owner })),
        );
      } finally {
        await connection.close();
      }
    }
  }
}

/** The failure a call must end in. A call that works, or ends in another way, fails the check. */
export async function failureOfCall(call: Promise<unknown>, what: string): Promise<Failure> {
  try {
    await call;
  } catch (error) {
    if (error instanceof EnvironmentError) return error.failure;
    throw error;
  }
  throw new Error(`${what} was not refused`);
}

export async function until(holds: () => Promise<boolean>, seconds: number, what: string) {
  const deadline = performance.now() + seconds * 1000;
  while (!(await holds())) {
    expect(performance.now() < deadline, `${what} did not happen within ${seconds} s`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** Reads a stream's lines one at a time. */
export function lineReader(input: Readable): () => Promise<string> {
  const lines = createInterface({ input })[Symbol.asyncIterator]();
  return async () => {
    const { value, done } = await lines.next();
    expect(!done, "the stream ended early");
    return value;
  };
}

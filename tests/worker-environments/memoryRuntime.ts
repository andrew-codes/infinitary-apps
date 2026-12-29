import { writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Claim, Ledger, Mark } from "../../worker-environments/drivers/container/ledger.ts";
import type {
  Found,
  NewContainer,
  Output,
  Runtime,
  RuntimeHost,
} from "../../worker-environments/drivers/container/runtimes.ts";
import { providerFailed } from "../../worker-environments/lib/protocol.ts";

/** What the real engines do, as probed: one container for a name, and a removed one is gone for start and exec. */
type Container = NewContainer & {
  handle: string;
  running: boolean;
  startedAt?: string;
  removing?: true;
};

export type Event = {
  by: string;
  /** `answered` is written by a test, when a destroy has told its caller it is done. */
  did: "create" | "start" | "remove" | "run" | "answered";
  handle: string;
};

export const HOST: RuntimeHost = {
  arch: "arm64",
  cpus: 8,
  memoryMiB: 16_384,
  limitsCpus: true,
  limitsMemory: true,
};

/** The runtime and the ledger every driver process on one computer shares, kept in memory. */
export class MemoryComputer {
  readonly containers = new Map<string, Container>();
  readonly events: Event[] = [];
  readonly claims = new Map<string, Claim>();
  readonly marks = new Map<string, string>();
  readonly leases = new Map<string, string>();
  #made = 0;

  #byHandle(handle: string): Container {
    for (const one of this.containers.values()) if (one.handle === handle) return one;
    throw providerFailed("no such container", true);
  }

  /**
   * One driver process. `step` runs before each operation, which itself is
   * never cut in half but for a removal: an engine takes a while over one,
   * shows the container until its end and refuses a second. `removing` is
   * that while.
   */
  runtime(
    by: string,
    step: () => Promise<void> = async () => {},
    more: Partial<Pick<Runtime, "isolation" | "wholeCpus">> & {
      host?: Partial<RuntimeHost>;
      removing?: () => Promise<void>;
    } = {},
  ): Runtime {
    const saw = (did: Event["did"], handle: string) => this.events.push({ by, did, handle });
    const found = ({ handle, labels, running, startedAt }: Container): Found => ({
      handle,
      labels,
      running,
      ...(startedAt && { startedAt }),
    });
    return {
      name: "docker",
      isolation: more.isolation ?? "container",
      wholeCpus: more.wholeCpus ?? false,
      host: async () => ({ ...HOST, ...more.host }),
      create: async (container) => {
        await step();
        if (this.containers.has(container.name)) throw providerFailed("the name is taken", true);
        const handle = `c${++this.#made}`;
        this.containers.set(container.name, { ...container, handle, running: false });
        saw("create", handle);
      },
      start: async (handle) => {
        await step();
        const one = this.#byHandle(handle);
        one.running = true;
        one.startedAt ??= "2026-12-26T00:00:00Z";
        saw("start", handle);
      },
      inspect: async (name) => {
        await step();
        const one = this.containers.get(name);
        return one && found(one);
      },
      list: async (label, value) => {
        await step();
        return [...this.containers.values()]
          .filter(({ labels }) => labels[label] === value)
          .map(found);
      },
      run: async (handle, _script, args = []): Promise<Output> => {
        await step();
        const one = this.#byHandle(handle);
        if (!one.running) throw providerFailed("not running", true);
        // The one command that writes in a shared folder: the driver's look at who owns the file.
        const [, back = ""] = args;
        const mount = one.mounts.find(({ path }) => dirname(back) === path);
        if (mount) writeFileSync(join(mount.source, basename(back)), "");
        saw("run", handle);
        return { code: 0, stdout: "", stderr: "" };
      },
      remove: async (handle) => {
        await step();
        const one = this.#byHandle(handle);
        if (one.removing) throw providerFailed("its removal is already in progress", true);
        one.removing = true;
        one.running = false;
        await more.removing?.();
        this.containers.delete(one.name);
        saw("remove", handle);
      },
    };
  }

  ledger(step: () => Promise<void> = async () => {}): Ledger {
    const key = (id: string, mark: Mark) => `${mark} ${id}`;
    return {
      claim: async (claim) => {
        await step();
        if (!this.claims.has(claim.id)) this.claims.set(claim.id, claim);
        return this.claims.get(claim.id) as Claim;
      },
      read: async (id) => {
        await step();
        return this.claims.get(id);
      },
      mark: async (id, mark, note = "") => {
        await step();
        if (this.marks.has(key(id, mark))) return false;
        this.marks.set(key(id, mark), note);
        return true;
      },
      marked: async (id, mark) => {
        await step();
        return this.marks.get(key(id, mark));
      },
      setLeaseEnd: async (id, at) => {
        this.leases.set(id, at);
      },
      leaseEnd: async (id) => this.leases.get(id),
    };
  }
}

import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export type Claim = { id: string; owner: string; digest: string };

/**
 * `made`: the container existed. `setup`: its commands began. `ready` and
 * `failed`: how create ended. `user`: whom its commands run as, when not root.
 */
export type Mark = "made" | "setup" | "user" | "ready" | "failed" | "destroyed";

/**
 * What the driver must remember when a container is absent: whose an id is,
 * and that it was destroyed. A claim and a mark are written once, by whichever
 * caller comes first, and never change after.
 */
export interface Ledger {
  /** Takes the id, or gives the claim that already holds it. */
  claim(claim: Claim): Promise<Claim>;
  read(id: string): Promise<Claim | undefined>;
  /** True only for the caller that set it. */
  mark(id: string, mark: Mark, note?: string): Promise<boolean>;
  marked(id: string, mark: Mark): Promise<string | undefined>;
  setLeaseEnd(id: string, at: string): Promise<void>;
  leaseEnd(id: string): Promise<string | undefined>;
}

export const nameOf = (id: string) =>
  `workenv-${createHash("sha256").update(id).digest("hex").slice(0, 32)}`;

/** One folder for each id. Several driver processes share it: a serve face and each exec face. */
export class FileLedger implements Ledger {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }

  #path(id: string, file: string): string {
    return join(this.#folder, nameOf(id), file);
  }

  async #read(id: string, file: string): Promise<string | undefined> {
    try {
      return await readFile(this.#path(id, file), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  async #written(id: string, text: string): Promise<string> {
    const draft = this.#path(id, `draft-${randomUUID()}`);
    await mkdir(join(this.#folder, nameOf(id)), { recursive: true, mode: 0o700 });
    await writeFile(draft, text, { mode: 0o600 });
    return draft;
  }

  /** A link appears whole or not at all, and only for the first caller. */
  async #once(id: string, file: string, text: string): Promise<boolean> {
    const draft = await this.#written(id, text);
    try {
      await link(draft, this.#path(id, file));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    } finally {
      await rm(draft, { force: true });
    }
  }

  async claim(claim: Claim): Promise<Claim> {
    if (await this.#once(claim.id, "claim", JSON.stringify(claim))) return claim;
    return (await this.read(claim.id)) as Claim;
  }

  async read(id: string): Promise<Claim | undefined> {
    const text = await this.#read(id, "claim");
    return text === undefined ? undefined : (JSON.parse(text) as Claim);
  }

  mark(id: string, mark: Mark, note = ""): Promise<boolean> {
    return this.#once(id, mark, note);
  }

  marked(id: string, mark: Mark): Promise<string | undefined> {
    return this.#read(id, mark);
  }

  async setLeaseEnd(id: string, at: string): Promise<void> {
    await rename(await this.#written(id, at), this.#path(id, "lease"));
  }

  leaseEnd(id: string): Promise<string | undefined> {
    return this.#read(id, "lease");
  }
}

export function ledgerFolder(runtime: string, env: NodeJS.ProcessEnv = process.env): string {
  const state = env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  return join(env.WORKENV_DRIVER_STATE || join(state, "worker-environments"), runtime);
}

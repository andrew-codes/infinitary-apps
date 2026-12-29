import { STANDBY_LOCK_ORDER, type StandbyLock, standbyOrders } from "@shared/standby";
import type { FreshAuthentication } from "../secrets/approvals";
import type { SecretCustody } from "../secrets/custody";
import {
  type HeldHalf,
  type HeldLock,
  makeHalf,
  makeLock,
  readHeldHalf,
  readHeldLock,
} from "./sealedSecrets";

/**
 * What a computer keeps its own lock with (docs/devices.md, "Secrets on a
 * computer that keeps a copy"): a custody item under a name of its own, apart
 * from this computer's own Secrets, and this computer's own confirmation of
 * the person - Touch ID or the password - which alone makes or hands the lock
 * to a home for a copy. A move's lock is the exception: `inf:home:lock` makes
 * and hands it with no confirmation here, since the captain confirms the move
 * on the old home (docs/devices.md, "Secrets in a move").
 */
export type StandbyLockHost = { custody: SecretCustody; authentication: FreshAuthentication };

/** What the computer's own confirmation dialog says. */
export const STANDBY_LOCK_REASON =
  "Keep your first mate's secrets on this computer, sealed with its own lock.";

/**
 * A computer's side of keeping the first mate's secrets sealed with a copy:
 * the home asks it to keep them, this computer asks the person there once,
 * and only then hands the home its lock's public half. The private half stays
 * in this computer's own custody, which the first mate reads on this computer
 * when it starts here from the copy (`readStandbyLock`).
 */
export class StandbyLockKeeper {
  /** The one request the home made, and where it stands. */
  private current: { request: string; state: StandbyLock } | null = null;

  constructor(
    private readonly host: StandbyLockHost | undefined,
    private readonly log: (line: string) => void,
  ) {}

  async answer(args: unknown): Promise<StandbyLock> {
    const [{ request, ask, hybrid, upgrade }] =
      standbyOrders[STANDBY_LOCK_ORDER].request.parse(args);
    if (this.current?.request === request) return this.current.state;
    if (upgrade) return this.upgrade(upgrade);
    if (!ask) return { state: "none", key: null };
    const host = this.host;
    if (!host || !(await host.authentication.available().catch(() => false)))
      return { state: "unavailable", key: null };
    const entry = { request, state: { state: "asking", key: null } as StandbyLock };
    this.current = entry;
    void this.confirm(host, hybrid === true).then(
      (state) => {
        if (this.current === entry) entry.state = state;
      },
      (error: unknown) => {
        this.log(
          `keeping secrets failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        if (this.current === entry) entry.state = { state: "unavailable", key: null };
      },
    );
    return entry.state;
  }

  /**
   * The home's ask for the ML-KEM half of a lock the person already
   * confirmed here (docs/devices.md, "The post-quantum half"): answered with
   * no confirmation, and only when `confirmed` is this computer's own lock,
   * so that earlier consent carries. The lock itself is never written.
   */
  private async upgrade(confirmed: string): Promise<StandbyLock> {
    const custody = this.host?.custody;
    if (!custody) return { state: "unavailable", key: null };
    const held = await readStandbyLock(custody);
    if (held === "unavailable") return { state: "unavailable", key: null };
    if (!held || held.publicKey !== confirmed) return { state: "none", key: null };
    const half = await keepHalf(custody);
    if (half === "unavailable") return { state: "unavailable", key: null };
    return { state: "kept", key: held.publicKey, ...(half ? { pq: half.publicKey } : {}) };
  }

  private async confirm(host: StandbyLockHost, hybrid: boolean): Promise<StandbyLock> {
    let confirmed = false;
    try {
      confirmed = (await host.authentication.confirm(STANDBY_LOCK_REASON)) === true;
    } catch {
      /* A failed or cancelled confirmation keeps nothing. */
    }
    if (!confirmed) return { state: "refused", key: null };
    const lock = await keepStandbyLock(host.custody);
    if (lock === "unavailable") return { state: "unavailable", key: null };
    const key = lock.key;
    // A half this store cannot keep now leaves the lock X25519 until the home's next upgrade.
    const half = hybrid ? await keepHalf(host.custody) : undefined;
    return {
      state: "kept",
      key,
      ...(half && half !== "unavailable" ? { pq: half.publicKey } : {}),
    };
  }
}

/**
 * This computer's own lock, read from its custody: undefined when it never
 * kept one, unavailable when the store cannot be read now.
 */
export async function readStandbyLock(
  custody: SecretCustody,
): Promise<HeldLock | undefined | "unavailable"> {
  try {
    const read = await custody.read("root");
    if (read.kind === "absent") return undefined;
    if (read.kind !== "value") return "unavailable";
    try {
      return readHeldLock(read.bytes);
    } finally {
      read.bytes.fill(0);
    }
  } catch {
    return "unavailable";
  }
}

/**
 * This computer's ML-KEM half, read from its own item beside the lock:
 * undefined when it never kept one, unavailable when the store cannot be
 * read now.
 */
export async function readStandbyHalf(
  custody: SecretCustody,
): Promise<HeldHalf | undefined | "unavailable"> {
  try {
    const read = await custody.read("post-quantum");
    if (read.kind === "absent") return undefined;
    if (read.kind !== "value") return "unavailable";
    try {
      return readHeldHalf(read.bytes);
    } finally {
      read.bytes.fill(0);
    }
  } catch {
    return "unavailable";
  }
}

/**
 * Keeping a lock follows confirmation here or the move's confirmation at
 * the sending home. Passive reads above never exercise a renewal capability.
 */
async function keepKey<T>(
  custody: SecretCustody,
  slot: "root" | "post-quantum",
  decode: (bytes: Buffer) => T | undefined,
  make: () => T | undefined,
): Promise<{ held: T; made: boolean } | "unavailable" | undefined> {
  try {
    const read = await custody.read(slot);
    if (read.kind === "value") {
      try {
        const held = decode(read.bytes);
        if (held) return { held, made: false };
      } finally {
        read.bytes.fill(0);
      }
    }
    const renew = read.kind === "unavailable" ? read.renew : undefined;
    if (read.kind === "locked" || (read.kind === "unavailable" && !renew)) return "unavailable";
    const held = make();
    if (!held) return undefined;
    const bytes = Buffer.from(JSON.stringify(held));
    try {
      const result = await (renew ? renew(bytes) : custody.write(slot, bytes));
      return result === "stored" ? { held, made: true } : "unavailable";
    } finally {
      bytes.fill(0);
    }
  } catch {
    return "unavailable";
  }
}

export async function keepStandbyLock(custody: SecretCustody) {
  const kept = await keepKey(custody, "root", readHeldLock, makeLock);
  if (!kept || kept === "unavailable") return "unavailable" as const;
  return { key: kept.held.publicKey, made: kept.made };
}

/** A runtime without ML-KEM can still keep the original lock. */
export async function keepHalf(
  custody: SecretCustody,
): Promise<HeldHalf | undefined | "unavailable"> {
  const kept = await keepKey(custody, "post-quantum", readHeldHalf, makeHalf);
  return kept === "unavailable" ? kept : kept?.held;
}

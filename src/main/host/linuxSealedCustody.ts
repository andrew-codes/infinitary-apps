import {
  constants,
  type FileHandle,
  lstat,
  mkdir,
  mkdtemp,
  open,
  rename,
  rm,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  type CustodyRead,
  type CustodyRemove,
  type CustodySlot,
  type CustodyWrite,
  type SealRecovery,
  type SealState,
  type SecretCustody,
  sha256,
  syncDirectory,
  writePrivateFile,
} from "@core/secrets/custody";
import { keyringCopy, readKeyringCopy } from "@core/secrets/recoveryHome";
import { canReplaceSeal } from "@shared/secretSeal";
import { type Credentials, probeCredentials, TPM_DEVICE, type TpmProbe } from "./linuxCredentials";
import type { LinuxSecretCustody } from "./linuxSecretCustody";
import { linuxTpmSetup } from "./linuxTpmSetup";

const SLOTS = [
  "root",
  "authority-head",
  "task-uses-head",
  "post-quantum",
  "forge-sign-ins",
] as const satisfies readonly CustodySlot[];
const CLOSED = { kind: "unavailable", cause: "seal" } as const;

type Choices = {
  name: string;
  standby: boolean;
  screen: () => Promise<boolean>;
  keyring: LinuxSecretCustody;
  probe?: () => Promise<TpmProbe>;
  home?: string;
};

async function present(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** Only absence of the file itself is absence. A service can fail with ENOENT too. */
async function inspectCredential(
  dir: string,
  name: string,
  service?: Credentials,
): Promise<{ result: CustodyRead; digest?: string }> {
  const path = join(dir, name);
  let file: FileHandle;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    return {
      result: (error as NodeJS.ErrnoException).code === "ENOENT" ? { kind: "absent" } : CLOSED,
    };
  }
  let blob: Buffer;
  try {
    if (!(await file.stat()).isFile()) return { result: CLOSED };
    blob = await file.readFile();
  } catch {
    return { result: CLOSED };
  } finally {
    await file.close();
  }
  const result = await decryptCredential(name, blob, service);
  // Recovery may replace only the exact bytes the service failed to open,
  // never a file read again after an intervening rename.
  return result.kind === "unavailable" ? { result, digest: sha256(blob) } : { result };
}

async function decryptCredential(
  name: string,
  blob: Buffer,
  service?: Credentials,
): Promise<CustodyRead> {
  if (!service) return CLOSED;
  try {
    const bytes = await service.decrypt(name, blob.toString("utf8").trim());
    return bytes.length ? { kind: "value", bytes } : CLOSED;
  } catch {
    return CLOSED;
  }
}

export async function readCredential(
  dir: string,
  name: string,
  service?: Credentials,
): Promise<CustodyRead> {
  return (await inspectCredential(dir, name, service)).result;
}

async function verified(
  dir: string,
  name: string,
  bytes: Buffer,
  service: Credentials,
): Promise<void> {
  await writePrivateFile(join(dir, name), `${await service.encrypt(name, bytes)}\n`);
  const check = await readCredential(dir, name, service);
  if (check.kind !== "value") throw new Error("The credential could not be opened.");
  try {
    if (!bytes.equals(check.bytes)) throw new Error("The credential changed.");
  } finally {
    check.bytes.fill(0);
  }
}

/**
 * Selection is the publication of a whole directory, not a choice repeated
 * after each error. The directory lives apart from both the data folder and
 * the systemd host key, and survives even if a slot goes missing.
 */
export function linuxSealedCustody(options: Choices): SecretCustody {
  const { keyring, standby } = options;
  const prefix = options.name
    .replaceAll(/[^a-zA-Z0-9]+/g, "-")
    .replace(/-$/, "")
    .toLowerCase();
  const name = (slot: CustodySlot) => `${prefix}-${slot}`;
  const parent = join(
    options.home ?? homedir(),
    ".local",
    "share",
    "infinitary-credentials",
    prefix,
  );
  const active = join(parent, "active");
  const alone = join(active, "seal-only");
  // This marker disqualifies the old item until the keyring holds a
  // verified copy of the newly selected home, even across restarts.
  const pendingCopy = join(active, "retired-copy");
  const waiting = join(parent, "locked-start");
  const retiring = join(active, "retire-head");
  let chosen = false;
  let copyBlocked = false;
  const observed = new Set<CustodySlot>();
  let screen: Promise<boolean> | undefined;
  let probe: TpmProbe | undefined;
  let state: SealState | undefined;
  let failure: { slot: CustodySlot; digest: string } | undefined;
  let queued = Promise.resolve();
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const next = queued.then(work);
    queued = next.then(
      () => {},
      () => {},
    );
    return next;
  }
  const credentials = async () => {
    probe ??= await (options.probe ?? probeCredentials)();
    if (typeof probe === "string") {
      if (!chosen && (probe === "access" || probe === "libraries")) state = probe;
      return undefined;
    }
    return probe;
  };

  async function storeCopy(bytes: Buffer): Promise<CustodyWrite> {
    const copy = keyringCopy(bytes);
    if (!copy) throw new Error("Invalid Secrets root.");
    try {
      const result = await keyring.write("root", copy);
      if (result !== "stored") return result;
      const saved = await keyring.read("root");
      // A refused write is definite; a lost readback after storing is not.
      if (saved.kind !== "value") throw new Error("Cannot verify the root copy.");
      try {
        if (!saved.bytes.equals(copy)) throw new Error("The root copy changed.");
        return "stored";
      } finally {
        saved.bytes.fill(0);
      }
    } finally {
      copy.fill(0);
    }
  }

  async function copyState(): Promise<"locked" | "open" | "missing"> {
    const ring = await keyring.read("root");
    // A locked match is exactly the copy the password can open.
    if (ring.kind !== "value") return ring.kind === "locked" ? "locked" : "missing";
    try {
      return readKeyringCopy(ring.bytes) ? "open" : "missing";
    } finally {
      ring.bytes.fill(0);
    }
  }

  async function retire(service: Credentials): Promise<void> {
    const refresh = !standby && (await present(pendingCopy));
    if (!refresh && !(await present(retiring))) return;
    const ring = await keyring.read("root");
    if (ring.kind !== "value" && !(refresh && ring.kind === "absent")) return;
    const item = ring.kind === "value" ? ring.bytes : undefined;
    try {
      const root = await readCredential(active, name("root"), service);
      if (root.kind !== "value") return;
      try {
        if (!standby) {
          const copy = keyringCopy(root.bytes);
          const original = item && keyringCopy(item);
          try {
            if (!copy) return;
            if (!item?.equals(copy)) {
              // Migration accepts an advanced head, not a different root.
              // Only a confirmed replacement can supersede a missing or stale item.
              if (!refresh && !original?.equals(copy)) return;
              if ((await storeCopy(root.bytes)) !== "stored") return;
            }
            if (refresh) {
              await rm(pendingCopy, { force: true });
              await syncDirectory(active);
            }
          } finally {
            original?.fill(0);
            copy?.fill(0);
          }
        }
        const answer = await keyring.remove("authority-head");
        if (answer === "absent" || answer === "removed") await rm(retiring, { force: true });
      } finally {
        root.bytes.fill(0);
      }
    } finally {
      item?.fill(0);
    }
  }

  async function publish(service: Credentials, slots: Map<CustodySlot, Buffer>, only: boolean) {
    await mkdir(parent, { recursive: true, mode: 0o700 });
    const staging = await mkdtemp(join(parent, "move-"));
    try {
      for (const [slot, bytes] of slots) await verified(staging, name(slot), bytes, service);
      await writePrivateFile(join(staging, only ? "seal-only" : "retire-head"), "");
      await rename(staging, active);
      chosen = true;
      state = service.kind;
      await syncDirectory(parent);
      await rm(waiting, { force: true });
      if (!only) await retire(service);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  async function migrate(service: Credentials): Promise<void> {
    const slots = new Map<CustodySlot, Buffer>();
    try {
      for (const slot of SLOTS) {
        const read = await keyring.read(slot);
        if (read.kind === "value") slots.set(slot, read.bytes);
        else if (read.kind !== "absent") return;
      }
      if (slots.size) await publish(service, slots, false);
    } finally {
      for (const bytes of slots.values()) bytes.fill(0);
    }
  }

  async function select(): Promise<"sealed" | "keyring" | "new"> {
    chosen ||= await present(active);
    if (chosen) {
      const service = await credentials();
      if (service && !failure) {
        state = service.kind;
        await retire(service).catch(() => {});
      }
      return "sealed";
    }
    screen ??= options.screen();
    if ((await screen) && !(await present(waiting))) return "keyring";
    const service = await credentials();
    if (!service) return "keyring";
    if ((await keyring.setup?.()) === "no-store") return "new";
    try {
      await migrate(service);
    } catch {
      // An interrupted move that never published leaves the keyring authoritative.
      chosen ||= await present(active);
    }
    return chosen ? "sealed" : "keyring";
  }

  async function read(slot: CustodySlot): Promise<CustodyRead> {
    const selection = await select();
    if (selection === "new") return { kind: "absent" };
    if (selection === "keyring") {
      const answer = await keyring.read(slot);
      // Locking an already open desktop during the day is not a locked start.
      if (answer.kind === "locked" && !observed.has(slot)) {
        await writePrivateFile(waiting, "").catch(() => {});
        await credentials();
      }
      if (answer.kind !== "unavailable") observed.add(slot);
      return answer;
    }
    const service = await credentials();
    const { result, digest } = await inspectCredential(active, name(slot), service);
    if (result.kind === "unavailable") {
      state = "unavailable";
      if (digest && service && standby && slot !== "authority-head") {
        // Passive reads must remain unavailable, never absent. Only the caller
        // making a new standby key receives the guarded replacement capability.
        return {
          ...CLOSED,
          renew: (bytes) => serial(() => replace(slot, bytes, service, false, digest)),
        };
      }
      if (digest && service && !standby && (slot === "root" || slot === "authority-head")) {
        // Do not retarget an outstanding password request at a different seal.
        failure ??= { slot, digest };
        if (failure.slot === slot && failure.digest === digest) {
          state =
            !(await present(alone)) &&
            !(await present(pendingCopy)) &&
            (await copyState()) !== "missing" &&
            (await keyring.keyringPassword.offered())
              ? "recover"
              : "no-copy";
          if (slot === "root") return { ...CLOSED, sealDigest: digest };
        }
      }
    } else if (failure?.slot === slot && result.kind === "value") {
      failure = undefined;
      state = service?.kind;
    }
    return result;
  }

  async function stillFailed(service: Credentials, expected = failure): Promise<boolean> {
    if (!expected) return false;
    const { result, digest } = await inspectCredential(active, name(expected.slot), service);
    if (result.kind === "value") result.bytes.fill(0);
    return result.kind === "unavailable" && digest === expected.digest;
  }

  async function replace(
    slot: CustodySlot,
    bytes: Buffer,
    service: Credentials,
    recovery = false,
    renewal?: string,
  ): Promise<CustodyWrite> {
    const staging = await mkdtemp(join(parent, "write-"));
    try {
      await verified(staging, name(slot), bytes, service);
      if (renewal && !(await stillFailed(service, { slot, digest: renewal }))) return "unavailable";
      const fresh = !standby && !recovery && slot === "root" && canReplaceSeal(state);
      if (fresh) {
        if (!(await stillFailed(service))) return "unavailable";
        // Invalidate the old copy before publication. Retirement copies only
        // the active root, so a locked keyring need not block a fresh start.
        if (!(await present(alone))) await writePrivateFile(pendingCopy, "");
      } else if (!standby && slot === "root" && !(await present(alone))) {
        // A recovered home stores its changing head inside root. Ordinary
        // head advances must never need to open the locked keyring again.
        const previous = recovery ? undefined : await readCredential(active, name(slot), service);
        const before = previous?.kind === "value" ? keyringCopy(previous.bytes) : undefined;
        if (previous?.kind === "value") previous.bytes.fill(0);
        const next = keyringCopy(bytes);
        try {
          if (!next || previous?.kind === "unavailable") return "unavailable";
          if (!before?.equals(next)) {
            const result = await storeCopy(bytes);
            copyBlocked = result === "locked";
            if (result !== "stored") return result;
          }
        } finally {
          before?.fill(0);
          next?.fill(0);
        }
      }
      await rename(join(staging, name(slot)), join(active, name(slot)));
      await syncDirectory(active);
      if (fresh) {
        failure = undefined;
        state = service.kind;
        await retire(service).catch(() => {});
      }
      return "stored";
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  async function recover(
    password: Buffer,
    stage: Parameters<NonNullable<SecretCustody["seal"]>["recover"]>[1],
  ): Promise<SealRecovery> {
    const service = await credentials();
    if (!service || state !== "recover" || !keyring.keyringPassword.confirmRoot) return "changed";
    if (!password.length || password.includes(0) || !(await stillFailed(service))) return "changed";
    const confirmation = await keyring.keyringPassword.confirmRoot(password);
    if (confirmation !== "unlocked") return confirmation;
    const copy = await keyring.read("root");
    if (copy.kind !== "value") return "unavailable";
    try {
      // commitSecretHome compares the confirmed copy before writing and
      // verifies the newly selected seal afterwards. No normal read sees it.
      let attempted = false;
      const answer = await stage(copy.bytes, {
        read: async (slot) =>
          attempted ? readCredential(active, name(slot), service) : keyring.read(slot),
        write: async (slot, bytes) => {
          if (attempted || slot !== "root" || !(await stillFailed(service))) return "unavailable";
          attempted = true;
          return replace(slot, bytes, service, true);
        },
      });
      if (answer === "restored") {
        failure = undefined;
        state = service.kind;
      }
      return answer;
    } finally {
      copy.bytes.fill(0);
    }
  }

  return {
    seal: {
      state: () => state,
      setup: (verify) =>
        serial(async () => {
          if (standby || chosen || (state !== "access" && state !== "libraries")) return;
          // Polling a locked window must not launch systemd every five seconds. An SSH
          // offer or grant, unlike the status line, needs fresh evidence of the block.
          if (verify && (await (options.probe ?? probeCredentials)()) !== state) return;
          return linuxTpmSetup(state, TPM_DEVICE);
        }).catch(() => undefined),
      copyLocked: () =>
        serial(async () => {
          if (copyBlocked) copyBlocked = (await copyState()) === "locked";
          return copyBlocked;
        }),
      recover: (password, stage) =>
        serial(() => recover(password, stage)).catch(() => "unavailable" as const),
    },
    read: (slot) =>
      serial(() => read(slot)).catch(() => (chosen ? CLOSED : { kind: "unavailable" as const })),
    write: (slot, bytes) =>
      serial(async (): Promise<CustodyWrite> => {
        const selection = await select();
        if (selection === "keyring") return keyring.write(slot, bytes);
        const service = await credentials();
        if (!service) return "unavailable";
        if (selection === "new") {
          await publish(service, new Map([[slot, bytes]]), true);
          return "stored";
        }
        return replace(slot, bytes, service);
      }),
    // Settings reads setup after an unavailable read; it must not erase the
    // reason that read failed by selecting a healthy probe a second time.
    setup: () =>
      serial(async () =>
        !chosen && (await select()) === "keyring" ? keyring.setup?.() : undefined,
      ),
    remove: (slot) =>
      serial(async (): Promise<CustodyRemove> => {
        const only = await present(alone);
        const removed = only ? "absent" : await keyring.remove(slot);
        if (removed !== "absent" && removed !== "removed") return removed;
        await rm(join(active, name(slot)), { force: true });
        if (
          slot === SLOTS.at(-1) &&
          !(await Promise.all(SLOTS.map((s) => present(join(active, name(s))))).then((items) =>
            items.some(Boolean),
          ))
        ) {
          await rm(parent, { recursive: true, force: true });
          chosen = false;
        }
        return "removed";
      }),
  };
}

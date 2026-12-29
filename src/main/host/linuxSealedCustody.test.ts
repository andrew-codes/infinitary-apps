import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { asAView } from "@core/askedFromAView";
import { type KeptSignIn, sealedSignInValues } from "@core/forge/signInValues";
import { ProtectedAuthority } from "@core/secrets/authority";
import { type CustodySlot, RootKeys, type SecretCustody, sha256 } from "@core/secrets/custody";
import { LINUX_SEALED_SECRETS } from "@core/secrets/fromAWindow";
import { ProtectedSecrets } from "@core/secrets/protected";
import { recoverSeal } from "@core/secrets/recoverSeal";
import { sealRecovery } from "@core/secrets/recoveryArchive";
import { copiedRoot, openSecretHome } from "@core/secrets/recoveryHome";
import { stageRecovery } from "@core/secrets/recoveryStage";
import { SavedTaskUses } from "@core/secrets/savedTaskUses";
import { SecretsSettings } from "@core/secrets/settings";
import { SecretVault } from "@core/secrets/vault";
import { keepHalf, keepStandbyLock, readStandbyHalf, readStandbyLock } from "@core/standby/lock";
import { describe, expect, it } from "vitest";
import { disposableCustody, standInKeyring } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { Credentials, TpmProbe } from "./linuxCredentials";
import { linuxSealedCustody, readCredential } from "./linuxSealedCustody";
import { createLinuxSecretCustody } from "./linuxSecretCustody";

const slots: CustodySlot[] = [
  "root",
  "authority-head",
  "task-uses-head",
  "post-quantum",
  "forge-sign-ins",
];
// A move seals each slot and reads it back.
const moveSteps = slots.length * 2;
const password = "disposable-login-password";
const name = "Infinitary Secrets";
const value = "calendar-staging-token";

// The chip stays outside the process in production. Opaque handles here let a
// test lose the chip without touching a person's store or native session.
function fixture() {
  const home = scratchDir("linux-tpm-");
  const dir = join(home, "data", "secrets");
  const ring = disposableCustody();
  const prompt = standInKeyring(ring, password);
  if (!ring.remove) throw new Error("No disposable reset");
  const keyring = {
    ...ring,
    remove: ring.remove,
    unlock: async () => false,
    keyringPassword: {
      ...prompt,
      confirmRoot: async (typed: Buffer) => {
        ring.state = "locked";
        return prompt.open(typed, false);
      },
    },
  };
  const blobs = new Map<string, Buffer>();
  const service: Credentials = {
    kind: "user",
    async encrypt(slot, bytes) {
      const blob = randomUUID();
      blobs.set(`${slot}/${blob}`, Buffer.from(bytes));
      return blob;
    },
    async decrypt(slot, blob) {
      const bytes = blobs.get(`${slot}/${blob}`);
      if (!bytes) throw new Error("The chip was cleared.");
      return Buffer.from(bytes);
    },
  };
  const start = (screen = false, credentials: TpmProbe = service, store = name) =>
    linuxSealedCustody({
      home,
      keyring,
      name: store,
      screen: async () => screen,
      standby: store !== name,
      probe: async () => credentials,
    });
  const settings = ({ seal, ...storage }: SecretCustody, confirm = async () => true) =>
    new SecretsSettings({
      open: (initialize) =>
        ProtectedSecrets.open({
          dir,
          custody: { ...storage, seal },
          initialize,
          environment: () => ({}),
          authentication: { available: async () => true, confirm },
        }),
      seal: seal && {
        state: seal.state,
        copyLocked: seal.copyLocked,
        recover: (typed) => recoverSeal(dir, seal, typed),
      },
      controller: (device) => device === "office-laptop",
      keyringPassword: keyring.keyringPassword,
      homeName: () => "Build server",
      raise: () => {},
      withdraw: () => {},
      changed: () => {},
    });
  return { home, dir, ring, blobs, service, start, settings, prompt, keyring };
}

async function open(dir: string, native: SecretCustody, initialize = false) {
  const home = await openSecretHome(dir, native);
  if (typeof home === "string") throw new Error(home);
  const keys = await RootKeys.open(home.custody, { initialize, hasRecords: !initialize });
  if (typeof keys === "string") throw new Error(keys);
  const owner = await ProtectedAuthority.load(home.dir, keys, home.custody);
  if (typeof owner === "string") throw new Error(owner);
  return { owner, vault: new SecretVault(home.dir, keys) };
}

// Approved Linux restart plan, custody rule: an unopened credential is never
// absent. Exercise every slot, including an ENOENT from the *service*.
describe("a selected Linux credential", () => {
  it("distinguishes a missing file from all failed opens", async () => {
    const { home, service } = fixture();
    for (const slot of slots) {
      expect(await readCredential(home, slot, service)).toEqual({ kind: "absent" });
      const path = join(home, slot);
      await writeFile(path, await service.encrypt(slot, randomBytes(32)));
      const missingSocket = {
        ...service,
        decrypt: async () => readFile(join(home, "missing-socket")),
      };
      for (const failed of [
        undefined,
        missingSocket,
        { ...service, decrypt: async () => Buffer.alloc(0) },
      ])
        expect(await readCredential(home, slot, failed)).toEqual({
          kind: "unavailable",
          cause: "seal",
        });
      await writeFile(path, "");
      expect(await readCredential(home, slot, service)).toEqual({
        kind: "unavailable",
        cause: "seal",
      });
      await rm(path);
      await symlink(join(home, "missing-target"), path);
      expect(await readCredential(home, slot, service)).toEqual({
        kind: "unavailable",
        cause: "seal",
      });
      await rm(path);
      await mkdir(path);
      expect(await readCredential(home, slot, service)).toEqual({
        kind: "unavailable",
        cause: "seal",
      });
    }
  });

  // Approved migration order: both store names, every slot's seal and
  // readback boundary, then publication and retirement across a locked boot.
  it("keeps the original root until the whole verified store can reopen on its own", async () => {
    for (const store of [name, "Infinitary Standby Secrets"]) {
      for (let interrupt = 1; interrupt <= moveSteps + 1; interrupt++) {
        const { ring, start, service, home } = fixture();
        const original = randomBytes(32);
        ring.slots.set("root", original);
        for (const slot of slots.slice(1)) ring.slots.set(slot, randomBytes(32));
        let step = 0;
        const boundary = () => {
          expect(ring.slots.get("root")).toEqual(original);
          if (++step === interrupt) throw new Error("Power cut");
        };
        const custody = start(
          false,
          {
            ...service,
            encrypt: (slot, bytes) => {
              boundary();
              return service.encrypt(slot, bytes);
            },
            decrypt: (slot, blob) => {
              if (step < moveSteps) boundary();
              return service.decrypt(slot, blob);
            },
          },
          store,
        );
        expect(await custody.read("root")).toEqual({ kind: "value", bytes: original });
        expect(step).toBe(Math.min(interrupt, moveSteps));
        ring.state = "locked";
        const restarted = start(true, service, store);
        if (interrupt <= moveSteps) {
          expect(ring.slots.get("root")).toEqual(original);
          expect(ring.slots.has("authority-head")).toBe(true);
          expect(await restarted.read("root")).toEqual({ kind: "locked" });
        } else {
          expect(await restarted.read("root")).toEqual({ kind: "value", bytes: original });
          expect(ring.slots.has("authority-head")).toBe(false);
          expect(await start(true, service, store).read("root")).toEqual({
            kind: "value",
            bytes: original,
          });
          const parent = join(home, ".local", "share", "infinitary-credentials");
          const [folder] = await readdir(parent);
          if (!folder) throw new Error("No selected custody");
          const active = join(parent, folder, "active");
          const files = await readdir(active);
          expect(files).toHaveLength(slots.length);
          for (const file of files) {
            expect((await stat(join(active, file))).mode & 0o777).toBe(0o600);
            expect((await readFile(join(active, file))).includes(original)).toBe(false);
          }
        }
      }
    }
  });

  // Recovery keeps a root, not the head that happened to be current when the move began.
  it("retires a recovered keyring head even after the sealed head advanced", async () => {
    const { dir, ring, start, keyring } = fixture();
    const stage = await stageRecovery(dir, undefined, { entries: [], recovered: [] }, Date.now());
    try {
      expect(await stage.commit(keyring, { kind: "absent" })).toBe("committed");
    } finally {
      await stage.dispose();
    }
    const envelope = ring.slots.get("root");
    if (!envelope) throw new Error("Missing recovered root");
    const write = keyring.write;
    keyring.write = async () => "locked";
    const custody = start();
    expect((await custody.read("root")).kind).toBe("value");
    ring.state = "locked";
    keyring.write = write;
    const { owner, vault } = await open(dir, custody);
    await vault.put("calendar", "Calendar", Buffer.from(value));
    expect(
      await owner.save(
        owner.proposal({ rules: [], devices: [], alwaysAllowed: ["calendar"] }).authority,
      ),
    ).toBe("stored");
    expect(ring.slots.get("root")).toEqual(envelope);
    ring.state = "open";
    const reopened = await open(dir, start());
    expect(reopened.owner.authority.alwaysAllowed).toEqual(["calendar"]);
    const { root, generation } = JSON.parse(envelope.toString("utf8"));
    expect(JSON.parse(ring.slots.get("root")?.toString("utf8") ?? "null")).toEqual({
      format: "infinitary-secrets-copy/1",
      root,
      generation,
    });
  });

  // A computer with no Secret Service can start with a seal alone, including
  // when the native adapter cannot load the client library at all.
  it("reopens with the TPM alone when libsecret is missing", async () => {
    const { home, dir, service } = fixture();
    const start = () =>
      linuxSealedCustody({
        home,
        name,
        standby: false,
        screen: async () => false,
        keyring: createLinuxSecretCustody(undefined, { store: name }),
        probe: async () => service,
      });
    const { vault } = await open(dir, start(), true);
    await vault.put("calendar", "Calendar", Buffer.from(value));
    expect((await (await open(dir, start())).vault.open("calendar"))?.value.toString()).toBe(value);
  });

  // A probe result is not evidence of a locked store or a broken seal.
  it("does not ask to unlock a missing store on a TPM access or library refusal", async () => {
    for (const reason of ["access", "libraries"] as const) {
      const { ring, start, settings } = fixture();
      ring.lacks = "no-store";
      const closed = settings(start(false, reason));
      expect((await closed.windowStatus()).restartLock).toBeUndefined();
      expect(await closed.view()).toMatchObject({ setup: "no-store", seal: reason });
    }
  });

  // The approved no-copy path needs a fresh local choice, even when the
  // keyring originally had a copy but it no longer supplies a usable root.
  it.each(["removed", "malformed", "unavailable"])(
    "offers a confirmed fresh start when the root copy is %s",
    async (problem) => {
      const { dir, ring, start, blobs, settings, prompt } = fixture();
      await open(dir, start(true), true);
      expect((await start().read("root")).kind).toBe("value");
      blobs.clear();
      if (problem === "removed") ring.slots.delete("root");
      if (problem === "malformed") ring.slots.set("root", Buffer.from('{"format":'));
      if (problem === "unavailable") ring.state = "unavailable";
      const home = settings(start());
      expect((await home.windowStatus()).restartLock).toMatchObject({
        seal: "no-copy",
        takesPassword: false,
      });
      expect(await home.view()).toMatchObject({ availability: "unavailable", seal: "no-copy" });
      expect(
        (
          await asAView(() => home.action({ kind: "start-over" }), {
            view: "office-laptop",
            changes: [LINUX_SEALED_SECRETS],
          })
        ).availability,
      ).toBe("unavailable");
      expect(blobs.size).toBe(0);
      expect((await home.action({ kind: "start-over" })).availability).toBe("available");
      expect((await settings(start()).view()).availability).toBe("available");
      expect(prompt.sent).toHaveLength(0);
      // The copy belongs to the new home even if its predecessor was absent
      // or unreadable. An unavailable store can rejoin on the next open.
      ring.state = "open";
      const next = await open(dir, start());
      await next.vault.put("calendar", "Calendar", Buffer.from(value));
      blobs.clear();
      const again = settings(start());
      expect((await again.view()).seal).toBe("recover");
      const recovered = await again.action({
        kind: "unlock",
        password: { value: password, create: false, recover: true },
      });
      expect(recovered.availability).toBe("available");
      expect((await (await open(dir, start())).vault.open("calendar"))?.value.toString()).toBe(
        value,
      );
    },
  );

  // On a legacy home the root stays readable if just the separate head
  // failed. A fresh confirmation cannot replace a seal that opened meanwhile.
  it("keeps the original home when a failed head opens during Start over", async () => {
    const { dir, ring, blobs, start } = fixture();
    const { vault } = await open(dir, start(true), true);
    await vault.put("calendar", "Calendar", Buffer.from(value));
    const custody = start();
    expect((await custody.read("root")).kind).toBe("value");
    const head = [...blobs].find(([slot]) => slot.includes("-authority-head/"));
    if (!head) throw new Error("Missing sealed head");
    ring.slots.delete("root");
    blobs.delete(head[0]);
    const owner = await ProtectedSecrets.open({
      dir,
      custody,
      environment: () => ({}),
      authentication: {
        available: async () => true,
        confirm: async () => {
          blobs.set(...head);
          return true;
        },
      },
    });
    expect(custody.seal?.state()).toBe("no-copy");
    expect(await owner.startOver(async () => () => {})).toBe("unavailable");
    expect((await (await open(dir, start())).vault.open("calendar"))?.value.toString()).toBe(value);
  });

  // Only a controller that understands the recovery warning can send the
  // explicit confirmation. Neither an older window nor ordinary Unlock may.
  it("limits seal recovery to a current controlling window", async () => {
    const { dir, ring, start, settings, blobs, prompt } = fixture();
    await open(dir, start(true), true);
    expect((await start().read("root")).kind).toBe("value");
    blobs.clear();
    ring.state = "locked";
    const closed = settings(start());
    const recover = {
      kind: "unlock",
      password: { value: password, create: false, recover: true },
    } as const;
    for (const view of ["office-laptop", "work-computer"]) {
      for (const changes of [[], [LINUX_SEALED_SECRETS]]) {
        await asAView(
          async () => {
            const allowed = view === "office-laptop" && changes.length > 0;
            const lock = (await closed.windowStatus()).restartLock;
            expect(lock?.takesPassword).toBe(allowed);
            expect(lock?.seal).toBe(allowed ? "recover" : undefined);
            expect((await closed.view()).seal).toBe(allowed ? "recover" : undefined);
            const plain = await closed.action({
              kind: "unlock",
              password: { value: password, create: false },
            });
            expect(plain.availability).toBe("unavailable");
            if (!allowed) expect((await closed.action(recover)).availability).toBe("unavailable");
            expect(prompt.sent).toHaveLength(0);
          },
          { view, changes },
        );
      }
    }
    const restored = await asAView(() => closed.action(recover), {
      view: "office-laptop",
      changes: [LINUX_SEALED_SECRETS],
    });
    expect(restored.availability).toBe("available");
    expect(prompt.sent).toHaveLength(1);
  });

  // The Linux recovery choices allow a forgotten password or a non-GNOME
  // store to start over, but never from another window or without confirmation.
  it.each([true, false])(
    "requires local confirmation to replace a failed seal (GNOME: %s)",
    async (gnome) => {
      const { dir, ring, start, settings, blobs, prompt } = fixture();
      const { vault } = await open(dir, start(true), true);
      await vault.put("calendar", "Calendar", Buffer.from(value));
      expect((await start().read("root")).kind).toBe("value");
      blobs.clear();
      prompt.gnome = gnome;
      ring.state = "locked";
      let confirm = false;
      const closed = settings(start(), async () => confirm);
      expect((await closed.windowStatus()).restartLock).toMatchObject({
        seal: gnome ? "recover" : "no-copy",
        takesPassword: gnome,
      });
      const fresh = () => closed.action({ kind: "start-over" });
      expect((await fresh()).availability).toBe("unavailable");
      confirm = true;
      expect(
        (await asAView(fresh, { view: "office-laptop", changes: [LINUX_SEALED_SECRETS] }))
          .availability,
      ).toBe("unavailable");
      expect(blobs.size).toBe(0);
      expect(await fresh()).toMatchObject({ availability: "available", entries: [] });
      expect(await (await open(dir, start())).vault.open("calendar")).toBeUndefined();
      expect(prompt.sent).toHaveLength(0);
      // A second fault before refresh must not offer the superseded copy.
      const stillSealed = new Map(blobs);
      blobs.clear();
      ring.state = "open";
      expect((await settings(start()).view()).seal).toBe("no-copy");
      for (const [slot, bytes] of stillSealed) blobs.set(slot, bytes);
      const root = await start().read("root");
      if (root.kind !== "value") throw new Error("Missing replacement root");
      const { generation, root: expected } = JSON.parse(root.bytes.toString());
      expect(JSON.parse(ring.slots.get("root")?.toString() ?? "null")).toEqual({
        format: "infinitary-secrets-copy/1",
        root: expected,
        generation,
      });
      blobs.clear();
      expect((await settings(start()).view()).seal).toBe(gnome ? "recover" : "no-copy");
      expect(await start().remove?.("root")).toBe("removed");
      expect(ring.slots.has("root")).toBe(false);
    },
  );

  // Restore shares the fresh-home copy rule with Start over. A failed
  // readback cannot make the former key usable, even across a restart.
  it("retries a restored home's keyring copy until it verifies", async () => {
    const { dir, ring, start, settings, blobs, keyring } = fixture();
    await open(dir, start(true), true);
    expect((await start().read("root")).kind).toBe("value");
    const stale = ring.slots.get("root");
    if (!stale) throw new Error("Missing first copy");
    blobs.clear();
    ring.state = "locked";
    const closed = settings(start());
    const owner = (await closed.ready())?.protected;
    if (!owner) throw new Error("Missing owner");
    const files = sealRecovery({
      format: 1,
      sourceHome: randomUUID(),
      createdAt: Date.now(),
      values: [],
      history: [],
    });
    expect(await owner.restoreRecovery(files, async () => () => {})).toBe("restored");
    expect(ring.slots.get("root")).toEqual(stale);
    ring.state = "open";
    const write = keyring.write;
    keyring.write = async () => "stored";
    expect((await start().read("root")).kind).toBe("value");
    keyring.write = write;
    const current = await open(dir, start());
    await current.vault.put("calendar", "Calendar", Buffer.from(value));
    expect(ring.slots.get("root")).not.toEqual(stale);
    blobs.clear();
    const again = settings(start());
    expect((await again.view()).seal).toBe("recover");
    await again.action({
      kind: "unlock",
      password: { value: password, create: false, recover: true },
    });
    expect((await (await open(dir, start())).vault.open("calendar"))?.value.toString()).toBe(value);
  });

  // A refused recovery-copy write on a healthy TPM must be retryable without
  // restarting or losing the old home. Unlock cannot itself activate a backup.
  it("keeps the healthy home until Unlock and a separate restore retry", async () => {
    const { dir, ring, start, settings, prompt } = fixture();
    const { vault } = await open(dir, start(true), true);
    await vault.put("calendar", "Calendar", Buffer.from(value));
    const custody = start();
    const home = settings(custody);
    expect((await home.view()).availability).toBe("available");
    const owner = (await home.ready())?.protected;
    if (!owner) throw new Error("Missing owner");
    ring.state = "locked";
    const files = sealRecovery({
      format: 1,
      sourceHome: randomUUID(),
      createdAt: Date.now(),
      values: [],
      history: [],
    });
    const restore = () => owner.restoreRecovery(files, async () => () => {});
    expect(await restore()).toBe("locked");
    expect(owner.needsRestart()).toBe(false);
    expect(await home.view()).toMatchObject({
      availability: "available",
      copyLocked: true,
      keyringPassword: true,
    });
    const unlock = () =>
      home.action({ kind: "unlock", password: { value: password, create: false } });
    for (const from of [
      { view: "office-laptop" },
      { view: "work-computer", changes: [LINUX_SEALED_SECRETS] },
    ]) {
      expect((await asAView(unlock, from)).copyLocked).toBeUndefined();
      expect(prompt.sent).toHaveLength(0);
    }
    const view = await asAView(unlock, { view: "office-laptop", changes: [LINUX_SEALED_SECRETS] });
    expect(view.copyLocked).toBeUndefined();
    expect(prompt.sent).toHaveLength(1);
    expect((await (await open(dir, start())).vault.open("calendar"))?.value.toString()).toBe(value);
    expect(await restore()).toBe("restored");
    expect(await (await open(dir, start())).vault.open("calendar")).toBeUndefined();
  });

  // A new lock request and signing in again can renew standby keys after
  // a TPM clear. Looking up an old lock or sign-in must never do it.
  it("renews only the requested standby keys, and never overwrites a subsequent renewal", async () => {
    const { ring, start, blobs } = fixture();
    ring.lacks = "no-store";
    const standby = () => start(false, undefined, "Infinitary Standby Secrets");
    const custody = standby();
    const first = await keepStandbyLock(custody);
    const oldHalf = await keepHalf(custody);
    const oldSignIn = await sealedSignInValues(custody).keep(value, "GitHub");
    if (first === "unavailable" || !oldSignIn) throw new Error("Missing initial keys");
    blobs.clear();
    const next = standby();
    expect(await readStandbyLock(next)).toBe("unavailable");
    if (oldHalf) expect(await readStandbyHalf(next)).toBe("unavailable");
    const use = (kept: KeptSignIn) =>
      sealedSignInValues(standby()).use({
        host: "github.com",
        name: "GitHub",
        kept,
        use: "read",
        work: async (token) => token === "new-calendar-sign-in",
      });
    expect(await use(oldSignIn)).toEqual({ problem: "unavailable" });
    expect(blobs.size).toBe(0);
    const stale = await next.read("root");
    const renewed = await keepStandbyLock(next);
    if (renewed === "unavailable") throw new Error("Cannot renew standby lock");
    expect(renewed.key).not.toBe(first.key);
    if (stale.kind !== "unavailable" || !stale.renew) throw new Error("Missing renewal");
    expect(await stale.renew(randomBytes(32))).toBe("unavailable");
    expect(await readStandbyLock(standby())).toMatchObject({ publicKey: renewed.key });
    const half = await keepHalf(next);
    if (oldHalf) {
      expect(half).not.toEqual(oldHalf);
      expect(half).toBeTypeOf("object");
      expect(await readStandbyHalf(standby())).toEqual(half);
    }
    const newSignIn = await sealedSignInValues(next).keep("new-calendar-sign-in", "GitHub");
    if (!newSignIn) throw new Error("Cannot keep new sign-in");
    expect(await use(newSignIn)).toEqual({ value: true });
    expect(await use(oldSignIn)).toEqual({ problem: "absent" });
  });

  // A crash after publication must not require an open keyring for the next boot.
  it("finishes an interrupted retirement only when the keyring opens again", async () => {
    const { dir, ring, keyring, start } = fixture();
    await open(dir, start(true), true);
    const original = ring.slots.get("root");
    if (!original) throw new Error("Missing original root");
    const remove = keyring.remove;
    keyring.remove = async () => {
      throw new Error("Interrupted");
    };
    expect(await start().read("root")).toEqual({ kind: "value", bytes: original });
    keyring.remove = remove;
    ring.state = "locked";
    expect(ring.slots.has("authority-head")).toBe(true);
    expect(await start(true).read("root")).toEqual({ kind: "value", bytes: original });
    ring.state = "open";
    expect(await start(true).read("root")).toEqual({ kind: "value", bytes: original });
    expect(ring.slots.has("authority-head")).toBe(false);
    const copy = ring.slots.get("root");
    if (!copy) throw new Error("No recovery copy");
    expect(copiedRoot(dir, copy)?.root).toEqual(original);
  });

  // An outstanding password must not authorize replacement of a changed credential.
  it("refuses a different broken seal without spending the password", async () => {
    const { dir, home, blobs, start, settings, prompt } = fixture();
    await open(dir, start(true), true);
    expect((await start().read("root")).kind).toBe("value");
    blobs.clear();
    const closed = settings(start());
    expect((await closed.windowStatus()).restartLock?.seal).toBe("recover");
    const path = join(
      home,
      ".local",
      "share",
      "infinitary-credentials",
      "infinitary-secrets",
      "active",
      "infinitary-secrets-root",
    );
    const replacement = randomUUID();
    await writeFile(path, replacement);
    const view = await closed.action({
      kind: "unlock",
      password: { value: password, create: false, recover: true },
    });
    expect(view.availability).toBe("unavailable");
    expect(prompt.sent).toHaveLength(0);
    expect(await readFile(path, "utf8")).toBe(replacement);
  });

  // Login-unlocked desktops keep the keyring unless a later start finds it locked.
  it("does not move a desktop just because its keyring locked mid-session", async () => {
    const { dir, ring, start, blobs } = fixture();
    const desktop = start(true);
    await open(dir, desktop, true);
    ring.state = "locked";
    expect(await desktop.read("root")).toEqual({ kind: "locked" });
    ring.state = "open";
    expect((await start(true).read("root")).kind).toBe("value");
    expect(blobs.size).toBe(0);
  });

  // Approved desktop exception and password fallback. The original vault,
  // restore staging, native selection, card reading and Settings action all run.
  it("waits for an initially locked desktop, then restores values but not authority after a chip clear", async () => {
    const { dir, ring, blobs, start, settings, prompt } = fixture();
    const desktop = start(true);
    const { owner, vault } = await open(dir, desktop, true);
    await vault.put("calendar", "Calendar", Buffer.from(value));
    const saved = owner.proposal({
      rules: [
        { id: "old", effect: "allow", secret: "calendar", operation: sha256("calendar-sync") },
      ],
      devices: [
        {
          device: randomUUID(),
          label: "Office laptop",
          generation: 1,
          publicKey: generateKeyPairSync("ec", { namedCurve: "prime256v1" })
            .publicKey.export({ type: "spki", format: "der" })
            .toString("base64"),
        },
      ],
      alwaysAllowed: ["calendar"],
    });
    expect(await owner.save(saved.authority)).toBe("stored");
    expect(blobs.size).toBe(0);
    ring.state = "locked";
    const first = settings(start(true));
    expect((await first.windowStatus()).restartLock?.takesPassword).toBe(true);
    const action = { kind: "unlock", password: { value: password, create: false } } as const;
    expect((await first.action(action)).availability).toBe("available");
    const backup = ring.slots.get("root");
    if (!backup) throw new Error("The move dropped the copy");
    expect(copiedRoot(dir, backup)?.root).toHaveLength(32);
    ring.state = "locked";
    expect((await settings(start(true)).view()).seal).toBe("user");
    blobs.clear();
    const closed = settings(start(true));
    expect((await closed.windowStatus()).restartLock).toMatchObject({
      seal: "recover",
      takesPassword: true,
    });
    expect((await closed.action(action)).availability).toBe("unavailable");
    const recover = (value: string) =>
      closed.action({ kind: "unlock", password: { value, create: false, recover: true } });
    expect((await recover("wrong")).availability).toBe("unavailable");
    expect((await recover(password)).availability).toBe("available");
    expect((await closed.windowStatus()).restartLock).toBeUndefined();
    expect(prompt.sent.every((typed) => typed.every((byte) => byte === 0))).toBe(true);
    ring.state = "locked";
    const reopened = await open(dir, start(true));
    expect(reopened.owner.authority.home).not.toBe(owner.authority.home);
    expect(reopened.owner.authority).toMatchObject({ rules: [], devices: [] });
    expect(reopened.owner.authority.alwaysAllowed).toBeUndefined();
    expect((await reopened.vault.open("calendar"))?.value.toString()).toBe(value);
    blobs.clear();
    const again = settings(start(true));
    expect(
      (
        await again.action({
          kind: "unlock",
          password: { value: password, create: false, recover: true },
        })
      ).availability,
    ).toBe("available");
    expect((await (await open(dir, start(true))).vault.open("calendar"))?.value.toString()).toBe(
      value,
    );
  });

  // Intent: INF-17050, the captain's choice that Allow for this task holds
  // through restarts, on a computer whose Secrets move to its TPM. A recovery
  // resets every saved Allow, this one included.
  it("keeps a task's allowance through the move and a restart, and drops it on recovery", async () => {
    const { dir, ring, blobs, start, settings } = fixture();
    const saved = async () => {
      const home = await openSecretHome(dir, start(true));
      if (typeof home === "string") throw new Error(home);
      const keys = await RootKeys.open(home.custody, { initialize: false, hasRecords: true });
      if (typeof keys === "string") throw new Error(keys);
      return new SavedTaskUses(home.dir, keys, home.custody);
    };
    const { vault } = await open(dir, start(true), true);
    await vault.put("calendar", "Calendar", Buffer.from(value));
    const allowance = {
      id: randomUUID(),
      task: "calendar-sync",
      program: "node",
      secrets: [{ ref: "calendar", version: 1, revision: randomUUID() }],
      since: 1000,
    };
    expect(await (await saved()).save(() => [allowance])).toBe(true);
    ring.state = "locked";
    const unlock = (recover: boolean) => ({
      kind: "unlock" as const,
      password: { value: password, create: false, ...(recover ? { recover } : {}) },
    });
    const first = settings(start(true));
    await first.windowStatus();
    expect((await first.action(unlock(false))).availability).toBe("available");
    ring.state = "locked";
    expect(await (await saved()).load()).toEqual([allowance]);
    blobs.clear();
    const closed = settings(start(true));
    await closed.windowStatus();
    expect((await closed.action(unlock(true))).availability).toBe("available");
    ring.state = "locked";
    expect(await (await saved()).load()).toEqual([]);
  });

  // Restore's confirmation boundary: the TPM may stop opening between a
  // standby's empty-home check and its attempt to activate a copy.
  it("does not adopt without confirmation over a newly broken seal", async () => {
    const { dir, ring, start, blobs } = fixture();
    ring.lacks = "no-store";
    const custody = start();
    await open(dir, custody, true);
    const owner = await ProtectedSecrets.open({ dir, custody, environment: () => ({}) });
    const copy = await owner.sealForStandbys(({ archive, key }) => ({
      archive: Buffer.from(archive),
      key: Buffer.from(key),
    }));
    if (typeof copy === "string") throw new Error(copy);
    blobs.clear();
    expect(await owner.adoptStandby(copy, async () => () => {})).toBe("unavailable");
    expect(blobs.size).toBe(0);
  });

  it("uses the seal alone without a Secret Service and never substitutes a new key after a clear", async () => {
    const { dir, ring, start, blobs, settings } = fixture();
    ring.lacks = "no-store";
    const { vault } = await open(dir, start(), true);
    await vault.put("calendar", "Calendar", Buffer.from(value));
    expect((await (await open(dir, start())).vault.open("calendar"))?.value.toString()).toBe(value);
    expect(ring.slots.size).toBe(0);
    blobs.clear();
    const failed = settings(start());
    expect((await failed.windowStatus()).restartLock).toMatchObject({
      seal: "no-copy",
      takesPassword: false,
    });
    expect(await failed.view()).toMatchObject({ availability: "unavailable", seal: "no-copy" });
    expect(blobs.size).toBe(0);
    expect((await failed.action({ kind: "start-over" })).availability).toBe("available");
  });
});

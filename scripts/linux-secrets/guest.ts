import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as waitForPoll } from "node:timers/promises";
import { sealedSignInValues, type KeptSignIn } from "@core/forge/signInValues";
import { ProtectedAuthority } from "@core/secrets/authority";
import { RootKeys, type SecretCustody, sha256 } from "@core/secrets/custody";
import { ProtectedSecrets } from "@core/secrets/protected";
import { recoverSeal } from "@core/secrets/recoverSeal";
import { sealRecovery } from "@core/secrets/recoveryArchive";
import { copiedRoot, openSecretHome } from "@core/secrets/recoveryHome";
import { SecretsSettings } from "@core/secrets/settings";
import { SecretVault } from "@core/secrets/vault";
import { readStandbyHalf, readStandbyLock, StandbyLockKeeper } from "@core/standby/lock";
import { probeCredentials } from "../../src/main/host/linuxCredentials";
import { linuxSealedCustody } from "../../src/main/host/linuxSealedCustody";
import { createLinuxSecretCustody, loadLibsecretApi } from "../../src/main/host/linuxSecretCustody";

// Linux restart check. Only the disposable guest has this account,
// marker and private login keyring. No platform operation runs on the runner.
const [phase, expected] = process.argv.slice(2);
assert.equal(homedir(), "/home/sealcheck");
assert.equal((await readFile("/etc/infinitary-guest", "utf8")).trim(), "linux-secrets");
const api = loadLibsecretApi();
assert(api);
const name = "Infinitary Secrets (development)";
const keyring = createLinuxSecretCustody(api, { store: name });
const standbyName = "Infinitary Standby Secrets (development)";
const standbyKeyring = createLinuxSecretCustody(api, { store: standbyName });
const standby = () =>
  linuxSealedCustody({
    name: standbyName,
    standby: true,
    keyring: standbyKeyring,
    screen: async () => false,
  });
const standbySlots = ["root", "post-quantum", "forge-sign-ins"] as const;
type StandbyProof = { lock: string; half: string; signIn: KeptSignIn };
const proof = async (file: string): Promise<StandbyProof> =>
  JSON.parse(await readFile(file, "utf8"));
// Exercise the same confirmation and polling path as Keep Secrets there.
// Only the person answering the system confirmation stands in.
async function requestLock(custody: SecretCustody, confirmed: boolean) {
  const keeper = new StandbyLockKeeper(
    { custody, authentication: { available: async () => true, confirm: async () => confirmed } },
    console.log,
  );
  const request = randomUUID();
  let answer = await keeper.answer([{ request, ask: true, hybrid: true }]);
  while (answer.state === "asking") {
    await waitForPoll(2_000);
    answer = await keeper.answer([{ request, ask: false }]);
  }
  return answer;
}
async function keepStandby(file: string, token: string) {
  const target = standby();
  const lock = await requestLock(target, true);
  const signIn = await sealedSignInValues(target).keep(token, "GitHub");
  assert(lock.state === "kept" && lock.key && lock.pq && signIn);
  const saved = { lock: lock.key, half: lock.pq, signIn };
  await writeFile(file, JSON.stringify(saved), { mode: 0o600 });
  return saved;
}
async function checkStandby(saved: StandbyProof, token: string) {
  const lock = await readStandbyLock(standby());
  const half = await readStandbyHalf(standby());
  assert(lock && lock !== "unavailable" && lock.publicKey === saved.lock);
  assert(half && half !== "unavailable" && half.publicKey === saved.half);
  assert.deepEqual(await useSignIn(saved.signIn, token), { value: true });
}
function useSignIn(kept: KeptSignIn, token: string) {
  return sealedSignInValues(standby()).use({
    host: "github.com",
    name: "GitHub",
    kept,
    use: "read",
    work: async (value) => value === token,
  });
}
const dir = join(homedir(), "app-data", "secrets");
const token = "disposable-staging-calendar-key";
const service = await probeCredentials();
console.log(`Phase ${phase}: ${typeof service === "string" ? service : service.kind}`);
if (phase === "no-chip") assert.equal(typeof service, "string");
else {
  assert(typeof service !== "string");
  assert.equal(service.kind, expected);
}
const store = (screen: boolean) =>
  linuxSealedCustody({ name, standby: false, keyring, screen: async () => screen });
const custody = store(false);
const seal = custody.seal;
assert(seal);
const settings = new SecretsSettings({
  open: (initialize) =>
    ProtectedSecrets.open({ dir, custody, initialize, environment: () => ({}) }),
  keyringPassword: keyring.keyringPassword,
  seal: {
    state: seal.state,
    copyLocked: seal.copyLocked,
    recover: (password) => recoverSeal(dir, seal, password),
  },
  homeName: () => "Build server",
  raise: () => {},
  withdraw: () => {},
  changed: () => {},
});

async function owner(native: SecretCustody, initialize = false) {
  const home = await openSecretHome(dir, native);
  assert(typeof home !== "string");
  const keys = await RootKeys.open(home.custody, { initialize, hasRecords: !initialize });
  assert(typeof keys !== "string");
  const authority = await ProtectedAuthority.load(home.dir, keys, home.custody);
  assert(typeof authority !== "string");
  return { authority, vault: new SecretVault(home.dir, keys) };
}

async function checkValues(reset: boolean) {
  const { authority, vault } = await owner(custody);
  const opened = await vault.open("calendar");
  assert(opened && opened.value.equals(Buffer.from(token)));
  opened.value.fill(0);
  const { rules, alwaysAllowed, devices } = authority.authority;
  assert.equal(rules.length, reset ? 0 : 1);
  assert.equal(devices.length, reset ? 0 : 1);
  assert.deepEqual(alwaysAllowed, reset ? undefined : ["calendar"]);
  console.log(
    `Value intact; saved permissions ${rules.length}, always allowed ${alwaysAllowed?.length ?? 0}, approving devices ${devices.length}.`,
  );
}

if (phase === "no-chip") {
  const { authority, vault } = await owner(custody, true);
  await vault.put("calendar", "Staging calendar", Buffer.from(token));
  const next = authority.proposal({
    rules: [
      { id: randomUUID(), effect: "allow", secret: "calendar", operation: sha256("calendar-sync") },
    ],
    alwaysAllowed: ["calendar"],
    devices: [
      {
        device: randomUUID(),
        generation: 1,
        label: "Office laptop",
        publicKey: generateKeyPairSync("ec", { namedCurve: "prime256v1" })
          .publicKey.export({ type: "spki", format: "der" })
          .toString("base64"),
      },
    ],
  });
  assert.equal(await authority.save(next.authority), "stored");
  assert.equal((await keyring.read("root")).kind, "value");
  assert.equal((await keyring.read("authority-head")).kind, "value");
  console.log("No TPM: headless start kept the keyring.");
} else if (phase === "alone") {
  assert.equal(await standbyKeyring.setup?.(), "no-store");
  const saved = await keepStandby("before-clear.json", "old-work-sign-in");
  await checkStandby(saved, "old-work-sign-in");
  console.log("No session store: the standalone seal reopened all standby slots.");
} else if (phase === "migrate") {
  const desktop = store(true);
  const original = await desktop.read("root");
  assert(original.kind === "value");
  assert.equal(desktop.seal?.state(), undefined);
  console.log("Login-unlocked desktop kept the keyring.");
  await checkValues(false);
  assert.equal(seal.state(), expected);
  assert.equal((await keyring.read("authority-head")).kind, "absent");
  const copy = await keyring.read("root");
  assert(copy.kind === "value" && copiedRoot(dir, copy.bytes)?.root.equals(original.bytes));
  const parent = join(homedir(), ".local", "share", "infinitary-credentials");
  const stores = await readdir(parent);
  const plainKeys = [original.bytes];
  for (const slot of standbySlots) {
    const live = await standby().read(slot);
    assert(live.kind === "value");
    plainKeys.push(live.bytes);
  }
  assert.equal(stores.length, 2);
  for (const store of stores) {
    const active = join(parent, store, "active");
    assert.equal((await stat(active)).mode & 0o777, 0o700);
    for (const file of await readdir(active)) {
      const path = join(active, file);
      assert.equal((await stat(path)).mode & 0o777, 0o600);
      const onDisk = await readFile(path);
      const content = Buffer.from(onDisk.toString(), "base64");
      for (const plain of plainKeys) {
        assert(!onDisk.includes(plain) && !content.includes(plain));
      }
    }
  }
  console.log(
    "Headless start selected private seals for both stores and kept only a root copy for Secrets.",
  );
} else {
  assert.equal((await keyring.read("root")).kind, "locked");
  const previous = await proof("before-clear.json");
  if (phase === "locked") {
    await checkStandby(previous, "old-work-sign-in");
    console.log("Standby reopened without a password.");
  } else if (phase === "recover") {
    assert.equal((await requestLock(standby(), false)).state, "refused");
    for (const slot of standbySlots) {
      const read = await standby().read(slot);
      assert(read.kind === "unavailable" && read.cause === "seal");
    }
    assert.deepEqual(await useSignIn(previous.signIn, "old-work-sign-in"), {
      problem: "unavailable",
    });
    const fresh = await keepStandby("after-clear.json", "new-work-sign-in");
    assert(fresh.lock !== previous.lock && fresh.half !== previous.half);
    console.log(
      "Declining kept no new lock. Failed standby reads stayed unavailable. New lock, hybrid half and work sign-in kept.",
    );
  } else {
    await checkStandby(await proof("after-clear.json"), "new-work-sign-in");
    assert.deepEqual(await useSignIn(previous.signIn, "old-work-sign-in"), { problem: "absent" });
    console.log("New standby keys and only the new sign-in reopened after restart.");
  }
  const { restartLock } = await settings.windowStatus();
  if (phase === "recover") {
    assert.equal(restartLock?.seal, "recover");
    assert.equal(restartLock.takesPassword, true);
    assert.equal((await settings.view()).availability, "unavailable");
    console.log(
      "Cleared TPM: restart card and Settings offer password recovery, never a missing root.",
    );
    const recover = (value: string) =>
      settings.action({ kind: "unlock", password: { value, create: false, recover: true } });
    assert.equal((await recover("wrong")).availability, "unavailable");
    assert.equal((await keyring.read("root")).kind, "locked");
    console.log("Wrong password refused; keyring still locked.");
    assert.equal((await recover(await readFile(".password", "utf8"))).availability, "available");
    assert.equal((await settings.windowStatus()).restartLock, undefined);
    await checkValues(true);
    console.log("Password confirmed; card withdrawn and values resealed.");
  } else {
    assert(phase === "locked" || phase === "recovered");
    assert.equal(restartLock, undefined);
    assert.equal((await settings.view()).availability, "available");
    await checkValues(phase === "recovered");
    assert.equal((await keyring.read("root")).kind, "locked");
    console.log("After reboot Secrets opened and the keyring stayed locked.");
  }
}

if (phase === "recovered") {
  // Local confirmation stands in here; the locked collection and TPM are real.
  const owner = await ProtectedSecrets.open({
    dir,
    custody,
    environment: () => ({}),
    authentication: { available: async () => true, confirm: async () => true },
  });
  const archive = sealRecovery({
    format: 1,
    sourceHome: randomUUID(),
    createdAt: Date.now(),
    history: [],
    values: [
      {
        ref: "calendar",
        label: "Staging calendar",
        value: Buffer.from(token).toString("base64"),
        discoverable: true,
      },
    ],
  });
  const restore = () => owner.restoreRecovery(archive, async () => () => {});
  assert.equal(await restore(), "locked");
  assert(!owner.needsRestart());
  assert((await settings.view()).copyLocked);
  await checkValues(true);
  const unlocked = await settings.action({
    kind: "unlock",
    password: { value: await readFile(".password", "utf8"), create: false },
  });
  assert(!unlocked.copyLocked);
  assert.equal(await restore(), "restored");
  await checkValues(true);
  console.log(
    "Locked copy refused replacement. Unlock and a separate retry worked without restart.",
  );
}

import { generateKeyPairSync, sign } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import { SECRET_DEVICE_WORDS } from "@shared/secrets";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { asAView } from "../askedFromAView";
import { hostEnv } from "../hostEnv";
import { decisionMessage } from "./approvals";
import type { ApprovalDevice, Rule } from "./authority";
import { SIGNED_SECRET_REMOVALS } from "./fromAWindow";
import { ProtectedSecrets } from "./protected";
import { SecretsSettings } from "./settings";

// INF-7970, signed removals: only current, single-use approval of an exact removal may change authority.
async function setup() {
  let now = Date.now();
  let canConfirm = true;
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const device: ApprovalDevice = {
    device: "planning-mac-key",
    label: "Planning Mac",
    paired: "planning-mac-window",
    generation: 2,
    publicKey: keys.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  };
  const rule: Rule = { id: "staging-deploy", effect: "ask", secret: "staging-deploy" };
  const dir = scratchDir("signed-removals-");
  const custody = disposableCustody();
  const backend = await ProtectedSecrets.open({
    dir,
    custody,
    initialize: true,
    environment: hostEnv,
    authentication: { available: async () => canConfirm, confirm: async () => true },
    now: () => now,
  });
  async function localSave(rules: Rule[], devices: ApprovalDevice[], alwaysAllowed: string[] = []) {
    const proposal = backend.proposeAuthority({ rules, devices, alwaysAllowed });
    if (!proposal) throw new Error("No local authority");
    const proof = await backend.confirmAuthority(proposal.digest, now + 1_000, "Save authority");
    expect(await backend.saveAuthority(proposal.authority, proof)).toBe("stored");
  }
  await localSave([rule], [device]);
  const propose = (rules: Rule[], devices: ApprovalDevice[]) =>
    backend.proposeAuthorityRemoval({ rules, devices }, "planning-mac-window", now + 300_000);
  const removeRule = () => {
    const proposal = propose([], [device]);
    if (!proposal) throw new Error("No removal proposal");
    return proposal;
  };
  type Challenge = ReturnType<typeof removeRule>["challenge"];
  function signed(challenge: Challenge, generation = 2) {
    return {
      kind: "remote" as const,
      device: device.device,
      generation,
      nonce: challenge.nonce,
      signature: sign(
        "sha256",
        Buffer.from(decisionMessage({ ...challenge, device: device.device, generation })),
        keys.privateKey,
      ).toString("base64"),
    };
  }
  return {
    backend,
    reopen: () => ProtectedSecrets.open({ dir, custody, environment: hostEnv }),
    device,
    rule,
    localSave,
    propose,
    removeRule,
    signed,
    setTime: (time: number) => {
      now = time;
    },
    now: () => now,
    disableLocalConfirmation: () => {
      canConfirm = false;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("Signed authority removals", () => {
  it("cannot issue a challenge for an added rule or approval device disguised as a removal", async () => {
    const { backend, device, rule, propose } = await setup();
    expect(propose([{ ...rule, id: "different-decision" }], [])).toBeUndefined();
    expect(propose([], [{ ...device, device: "different-device" }])).toBeUndefined();
    expect(backend.authority()).toMatchObject({ rules: [rule], devices: [device] });
  });

  it("rejects unsigned, expired, and old-generation proofs, then saves one exact signed removal", async () => {
    const { backend, device, rule, removeRule, signed, advance } = await setup();
    const expired = removeRule();
    advance(300_000);
    expect(await expired.save(signed(expired.challenge))).toBe(false);
    const current = removeRule();
    expect(await current.save(undefined)).toBe(false);
    expect(await current.save(signed(current.challenge, 1))).toBe(false);
    expect(backend.authority()).toMatchObject({ rules: [rule], devices: [device] });
    const proof = signed(current.challenge);
    expect(await current.save(proof)).toBe(true);
    expect(await current.save(proof)).toBe(false);
    expect(backend.authority()).toMatchObject({ rules: [], devices: [device] });
  });

  it("rejects a current signature from another enrolled pair", async () => {
    const { backend, device, rule, localSave, signed, propose, reopen } = await setup();
    const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const second: ApprovalDevice = {
      device: "travel-mac-key",
      label: "Travel Mac",
      paired: "travel-window",
      generation: 1,
      publicKey: other.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    };
    await localSave([rule], [device, second]);
    const removal = backend.proposeAuthorityRemoval(
      { rules: [], devices: [device, second] },
      "planning-mac-window",
      Date.now() + 300_000,
    );
    if (!removal) throw new Error("No current removal");
    const fields = { ...removal.challenge, device: second.device, generation: second.generation };
    const signature = sign(
      "sha256",
      Buffer.from(decisionMessage(fields)),
      other.privateKey,
    ).toString("base64");
    expect(
      await removal.save({
        kind: "remote",
        device: second.device,
        generation: second.generation,
        nonce: fields.nonce,
        signature,
      }),
    ).toBe(false);
    expect(backend.authority()).toMatchObject({ rules: [rule], devices: [device, second] });
    expect(await removal.save(signed(removal.challenge))).toBe(true);
    expect(backend.authority()).toMatchObject({ rules: [], devices: [device, second] });
    const dropDevice = propose([], [device]);
    if (!dropDevice) throw new Error("No device removal");
    expect(await dropDevice.save(signed(dropDevice.challenge))).toBe(true);
    expect((await reopen()).authority()).toMatchObject({ rules: [], devices: [device] });
  });

  it("rejects a valid signature after its device is removed or authority moves", async () => {
    const { backend, rule, device, removeRule, signed, localSave } = await setup();
    const stale = removeRule();
    await localSave([rule], [device]);
    expect(await stale.save(signed(stale.challenge))).toBe(false);
    const removed = removeRule();
    await localSave([rule], []);
    expect(await removed.save(signed(removed.challenge))).toBe(false);
    expect(backend.authority()).toMatchObject({ rules: [rule], devices: [] });
  });
});

// INF-8072: a dead question must not stop a new home-start removal before the Mac opens Settings.
it("hands off a new removal when the Mac's previous question expired unread", async () => {
  const { backend, device, rule, now, setTime, disableLocalConfirmation } = await setup();
  const settings = new SecretsSettings({
    open: async () => backend,
    approvingMac: (pair) => pair === device.paired,
    now,
    raise: () => {},
    withdraw: () => {},
    changed: () => {},
  });
  const fromMac = <T>(work: () => T) =>
    asAView(work, { view: device.paired, changes: [SIGNED_SECRET_REMOVALS] });
  const occupied = (await fromMac(() => settings.action({ kind: "save-rules", rules: [] })))
    .question;
  if (!occupied?.removal) throw new Error("Expected a signed question on the Mac");
  setTime(occupied.removal.expires);
  disableLocalConfirmation();

  const home = (await settings.action({ kind: "forget-device", device: device.device })).question;
  if (!home) throw new Error("Expected a removal question at home");
  await settings.action({ kind: "answer", pass: home.confirm.pass });

  const delivered = (await fromMac(() => settings.view())).question;
  expect(delivered).toMatchObject({
    about: { kind: "device", device: device.device },
    handedOff: true,
  });
  await fromMac(() => settings.action({ kind: "answer", pass: occupied.confirm.pass }));
  expect((await fromMac(() => settings.view())).question).toEqual(delivered);
  expect(backend.authority()).toMatchObject({ rules: [rule], devices: [device] });
});

/** Stop approvals confirmed in the first mate's own window, which hands its question to the Mac. */
async function handedOffRemoval() {
  const { backend, device, rule, now, setTime, disableLocalConfirmation } = await setup();
  const settings = new SecretsSettings({
    open: async () => backend,
    approvingMac: (pair) => pair === device.paired,
    now,
    raise: () => {},
    withdraw: () => {},
    changed: () => {},
  });
  const fromMac = <T>(work: () => T) =>
    asAView(work, { view: device.paired, changes: [SIGNED_SECRET_REMOVALS] });
  disableLocalConfirmation();
  const home = (await settings.action({ kind: "forget-device", device: device.device })).question;
  if (!home) throw new Error("Expected a removal question at home");
  await settings.action({ kind: "answer", pass: home.confirm.pass });
  const delivered = (await fromMac(() => settings.view())).question;
  if (!delivered?.removal) throw new Error("Expected the handed-off question on the Mac");
  return {
    backend,
    device,
    rule,
    setTime,
    settings,
    fromMac,
    delivered,
    removal: delivered.removal,
  };
}

// docs/secrets.md, "Signed removals": the other window receives the question, and
// the first mate's own window started it, so both hear that nothing was removed.
it("Keep on a handed-off removal removes nothing and says so in both windows", async () => {
  const { backend, device, rule, settings, fromMac, delivered } = await handedOffRemoval();
  const kept = await fromMac(() => settings.action({ kind: "answer", pass: delivered.keep.pass }));
  expect(kept.question).toBeNull();
  expect(kept.message).toBe(SECRET_DEVICE_WORDS.unchanged);
  expect((await settings.view()).message).toBe(SECRET_DEVICE_WORDS.unchanged);
  expect(backend.authority()).toMatchObject({ rules: [rule], devices: [device] });
});

// docs/secrets.md, "Signed removals": the home holds a removal's question for 300
// seconds, and a handed-off one was started in the first mate's own window.
it("shows a handed-off removal only to a window that signs removals, and past its deadline drops it and says so in both windows", async () => {
  const { backend, device, rule, setTime, settings, fromMac, delivered, removal } =
    await handedOffRemoval();
  const older = await asAView(() => settings.view(), { view: device.paired });
  expect(older.question).toBeNull();

  setTime(removal.expires - 1);
  expect((await fromMac(() => settings.view())).question).toEqual(delivered);
  setTime(removal.expires);
  const late = await fromMac(() => settings.view());
  expect(late.question).toBeNull();
  expect(late.message).toBe(m.settingsSecretsRemovalExpired());
  expect((await settings.view()).message).toBe(m.settingsSecretsRemovalExpired());
  await fromMac(() => settings.action({ kind: "answer", pass: delivered.confirm.pass }));
  expect(backend.authority()).toMatchObject({ rules: [rule], devices: [device] });
});

// Headless control: a signed change to a key or decision authorizes one exact revision once.
it("binds additions and removals to the current key, proposed revision, nonce and deadline", async () => {
  for (const operation of ["add", "remove"]) {
    for (const variation of [
      "exact",
      "unsigned",
      "other revision",
      "other nonce",
      "old generation",
      "expired",
      "superseded",
    ]) {
      const f = await setup();
      const add = () =>
        f.backend.proposeAuthorityAddition(
          f.rule.secret,
          f.device.paired ?? "",
          f.now() + 300_000,
          () => true,
          [{ ref: f.rule.secret, discoverable: true }],
        );
      const change = operation === "add" ? add() : f.removeRule();
      if (!change) throw new Error("No challenge for the enrolled window");
      const other = operation === "add" ? f.removeRule() : add();
      if (!other) throw new Error("No second challenge");
      const challenge = { ...change.challenge };
      if (variation === "other revision") challenge.digest = other.challenge.digest;
      if (variation === "other nonce") challenge.nonce = other.challenge.nonce;
      if (variation === "expired") f.advance(300_000);
      if (variation === "superseded") await f.localSave([f.rule], [f.device]);
      const before = f.backend.authority();
      const proof =
        variation === "unsigned"
          ? undefined
          : f.signed(
              challenge,
              variation === "old generation" ? f.device.generation - 1 : f.device.generation,
            );
      const label = `${operation}: ${variation}`;
      expect(await change.save(proof), label).toBe(variation === "exact");
      expect(await change.save(proof), label).toBe(false);
      expect(f.backend.authority(), label).toEqual(
        variation !== "exact"
          ? before
          : {
              ...before,
              revision: (before?.revision ?? 0) + 1,
              confirmedOn: f.device.paired,
              rules: [],
              ...(operation === "add" ? { alwaysAllowed: [f.rule.secret] } : {}),
            },
      );
    }
  }
});

// A signed key switch prunes hidden sign-in decisions just like a local confirmation.
it("drops a hidden key and its rules when another key becomes Always allowed", async () => {
  const f = await setup();
  const hidden = "calendar-sign-in";
  await f.localSave(
    [f.rule, { ...f.rule, id: "calendar-rule", secret: hidden }],
    [f.device],
    [hidden],
  );
  const change = f.backend.proposeAuthorityAddition(
    f.rule.secret,
    f.device.paired ?? "",
    f.now() + 300_000,
    () => true,
    [
      { ref: hidden, discoverable: false },
      { ref: f.rule.secret, discoverable: true },
    ],
  );
  if (!change) throw new Error("Missing key switch challenge");
  expect(await change.save(f.signed(change.challenge))).toBe(true);
  expect(f.backend.authority()).toMatchObject({ rules: [], alwaysAllowed: [f.rule.secret] });
});

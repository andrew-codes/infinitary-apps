import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { join } from "node:path";
import { asAView } from "@core/askedFromAView";
import { decisionMessage, type RemoteDecision } from "@core/secrets/approvals";
import {
  SECRET_APPROVER_FROM_CONTROLLER,
  type SecretChangeElsewhere,
  SIGNED_SECRET_UPKEEP,
} from "@core/secrets/fromAWindow";
import { ProtectedSecrets } from "@core/secrets/protected";
import { openRecovery, type RecoveryFiles } from "@core/secrets/recoveryArchive";
import { SecretsSettings } from "@core/secrets/settings";
import { CARD_FILE_PIECE_BYTES } from "@shared/cardFiles";
import type { Card } from "@shared/cards";
import { HOME } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import {
  type RecoveryAnswer,
  type RecoveryAsk,
  type RecoveryOperation,
  recoveryAnswerSchema,
  recoveryAskSchema,
} from "@shared/recoveryWindow";
import {
  SECRET_DEVICE_WORDS,
  SECRETS_RECOVERY_WORDS,
  type SecretEnrollConfirmInput,
} from "@shared/secrets";
import { expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { checkoutScratchDir } from "../../../tests/helpers/scratchDirs";
import { readSecretRecoveryFiles, saveSecretRecoveryFiles } from "../host/secretRecoveryFiles";
import { MacApprover } from "./macApprover";
import { PairedRecovery } from "./pairedRecovery";

const air = "studio-air";
const pc = "travel-pc";
const phone = "work-phone";
const changes = [SECRET_APPROVER_FROM_CONTROLLER, SIGNED_SECRET_UPKEEP];
const from = <T>(view: string, work: () => T) => asAView(work, { view, changes });
const keyPair = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const publicKey = (key: ReturnType<typeof keyPair>) =>
  key.publicKey.export({ format: "der", type: "spki" }).toString("base64");
const entry = {
  ref: "staging",
  label: "Staging deployment",
  value: "disposable-deploy-token",
  expectedVersion: 0,
  expectedRevision: null,
  environment: "Staging",
};

type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;
async function fixture(canConfirm = true, linux = false) {
  const custody = disposableCustody();
  const dir = checkoutScratchDir("remote-upkeep-");
  const cards: Raised[] = [];
  const feed: SecretChangeElsewhere[] = [];
  const state = {
    canConfirm,
    pcControls: true,
    active: true,
    confirmed: true,
    homePrompts: 0,
    localPrompts: 0,
    now: Date.now(),
  };
  const options = {
    open: (initialize: boolean) =>
      ProtectedSecrets.open({
        dir,
        custody,
        initialize,
        now: () => state.now,
        environment: () => ({}),
        authentication: {
          available: async () => state.canConfirm,
          confirm: async () => {
            state.homePrompts++;
            return state.canConfirm;
          },
        },
      }),
    now: () => state.now,
    changed: () => {},
    withdraw: () => {},
    raise: (card: Raised) => {
      cards.push(card);
    },
    controller: (id: string) => state.active && (id === air || (id === pc && state.pcControls)),
    approvingComputer: (id: string) =>
      state.active && ((id === air && !linux) || (id === pc && state.pcControls)),
    changedElsewhere: (event: SecretChangeElsewhere) => {
      feed.push(event);
    },
  };
  const settings = new SecretsSettings(options);
  await settings.put(entry);
  const fromAir = <T>(work: () => T) => from(air, work);
  const auth = {
    available: async () => true,
    confirm: async () => {
      state.localPrompts++;
      return state.confirmed;
    },
  };
  const local = disposableCustody();
  const approver = new MacApprover({
    host: () => (linux ? undefined : { custody: local, authentication: auth }),
    authentication: () => auth,
    label: () => "Studio Air",
    home: () => "Office computer",
    invoke: (channel, args) =>
      fromAir(async () => {
        if (channel === "inf:secrets:approvals")
          return settings.approvals((args[0] as { device: string }).device);
        if (channel === "inf:secrets:enroll") return settings.enroll(args[0] as never);
        if (channel === "inf:secrets:enroll-confirm")
          return settings.confirmEnrollment(args[0] as SecretEnrollConfirmInput);
        throw new Error(`Unexpected request ${channel}`);
      }),
  });
  async function ask(paired: string, controller = air) {
    await from(controller, () => settings.action({ kind: "ask-phone", paired }));
    if (paired === air) await approver.refresh();
    else
      await from(paired, () =>
        settings.enroll({
          device: `${paired}-key`,
          key: publicKey(keyPair()),
          label: paired === phone ? "Work phone" : "Travel PC",
        }),
      );
    await approver.refresh();
    const [shown] = approver.shown([cards.at(-1)]) as [Raised];
    const action = shown.actions.find((a) => a.label === SECRET_DEVICE_WORDS.confirm);
    return async () => approver.act(shown.id, action?.id ?? "");
  }
  async function enroll() {
    const press = await ask(air);
    expect(await press()).toEqual({});
    await approver.refresh();
    expect((await settings.view()).devices.map((d) => d.paired)).toEqual([air]);
  }
  const window = new PairedRecovery(approver, () => "Office computer");
  let backup: RecoveryFiles | undefined;
  let selected: { archive: string; key: string } | undefined;
  const pickers = {
    chooseSave: async () => {
      const dir = checkoutScratchDir("upkeep-picker-");
      const paths = { archive: join(dir, "backup"), key: join(dir, "key") };
      return async (files: RecoveryFiles) => {
        const result = await saveSecretRecoveryFiles(paths, files);
        if (result === "saved") {
          selected = paths;
          backup = await readSecretRecoveryFiles(paths);
        }
        return result;
      };
    },
    chooseRestore: async () => selected && readSecretRecoveryFiles(selected),
  };
  const action = async (
    kind: RecoveryOperation,
    exchange: (ask: RecoveryAsk, answer: RecoveryAnswer) => RecoveryAnswer = (_, answer) => answer,
    afterRead?: () => void,
  ) => {
    const view = await fromAir(() => settings.view());
    afterRead?.();
    return window.start(kind, view, air, pickers, () =>
      fromAir(() =>
        settings.action({ kind }, async (id, ask) => {
          expect(id).toBe(air);
          return recoveryAnswerSchema.parse(
            exchange(ask, await window.answer(recoveryAskSchema.parse(ask))),
          );
        }),
      ),
    );
  };
  return {
    settings,
    state,
    fromAir,
    approver,
    ask,
    enroll,
    action,
    custody,
    feed,
    window,
    backup: () => backup,
    reopen: () => new SecretsSettings(options),
  };
}

// Headless control: the first remote approver needs fresh local confirmation on
// a controlling computer. Once that computer approves, it must sign each new enrollment.
it("binds the first confirmation and the next signature on both kinds of home", async () => {
  for (const available of [true, false]) {
    const f = await fixture(available);
    const first = await f.ask(air);
    f.state.confirmed = false;
    expect(await first()).toEqual({ refusal: SECRET_DEVICE_WORDS.unchanged });
    expect((await f.settings.view()).devices).toEqual([]);
    f.state.confirmed = true;
    expect(await first()).toEqual({});
    expect(await first()).toEqual({ refusal: SECRET_DEVICE_WORDS.unchanged });
    const next = await f.ask(pc);
    expect(await next()).toEqual({});
    expect(await next()).toEqual({ refusal: SECRET_DEVICE_WORDS.unchanged });
    expect((await f.settings.view()).devices.map((d) => d.paired)).toEqual([air, pc]);
    expect(f.feed).toEqual([
      { kind: "approver", window: air, device: "Studio Air" },
      { kind: "approver", window: air, device: "Travel PC" },
    ]);
    expect(f.state.homePrompts).toBe(0);
  }
});

// Headless setup: a Linux controller can confirm the first phone without an
// approval key. It cannot sign a use or confirm another enrollment.
it("offers first setup with a system confirmation alone on either kind of home", async () => {
  for (const available of [false, true]) {
    const f = await fixture(available, true);
    const here = async () =>
      f.approver.upkeepHere(await f.fromAir(() => f.settings.view()), air, true, true, true);
    expect((await here()).setUpHere).toBe(true);
    const press = await f.ask(phone);
    expect(await press()).toEqual({});
    expect(f.state.localPrompts).toBe(1);
    expect((await f.settings.view()).devices.map((d) => d.paired)).toEqual([phone]);
    expect((await here()).setUpHere).toBeUndefined();
    const denied = await f.fromAir(() => f.settings.action({ kind: "ask-phone", paired: pc }));
    expect(denied.phones).toEqual([]);
    expect(f.state.homePrompts).toBe(0);
  }
});

// The phone-only fallback depends on both computers' capabilities, not
// connectivity. Either capability can return without changing the saved keys.
it("allows a controlling Mac to confirm only while neither home nor an enrolled computer can", async () => {
  for (const first of [phone, pc]) {
    for (const change of ["none", "home", "computer"]) {
      const f = await fixture(false);
      const confirmFirst = await f.ask(first);
      expect(await confirmFirst()).toEqual({});
      f.state.pcControls = false;
      const before = await f.fromAir(() => f.settings.view());
      expect((await f.approver.upkeepHere(before, air, true, true, true)).setUpHere).toBe(true);
      const press = await f.ask(air);
      if (change === "home") f.state.canConfirm = true;
      if (change === "computer") f.state.pcControls = true;
      const saved = change === "none" || (change === "computer" && first === phone);
      expect(await press(), `${first}: ${change}`).toEqual(
        saved ? {} : { refusal: SECRET_DEVICE_WORDS.unchanged },
      );
      expect((await f.settings.view()).devices.map((d) => d.paired)).toEqual(
        saved ? [first, air] : [first],
      );
      expect(f.state.homePrompts).toBe(0);
      const next = await f.fromAir(() =>
        f.settings.action({ kind: "ask-phone", paired: "second-phone" }),
      );
      expect(next.phones).toEqual(saved ? [{ paired: "second-phone", state: "waiting" }] : []);
      expect(next.setupConfirmation).toBe(saved ? "signed" : undefined);
    }
  }
});

// The approved bootstrap exception belongs to this program's current code,
// not to the card id, an older program, a caller after restart or a sibling.
it("rejects a replaced code, ended setup, other window or stale controller", async () => {
  for (const variant of [
    "replaced",
    "cancelled",
    "revoked",
    "expired",
    "other",
    "old",
    "restart",
  ]) {
    const f = await fixture();
    const press = await f.ask(air);
    const offer = (await f.fromAir(() => f.settings.approvals("unenrolled"))).confirmHere?.[0];
    if (!offer) throw new Error("No first-device offer");
    const { pass, card } = offer;
    const device = card.slice("card-secrets-enroll-".length);
    if (variant === "replaced") {
      await f.fromAir(() =>
        f.settings.enroll({ device, label: "Studio Air", key: publicKey(keyPair()) }),
      );
      await f.approver.refresh();
      expect(await press()).toEqual({ refusal: SECRET_DEVICE_WORDS.unchanged });
      expect(f.state.localPrompts).toBe(0);
    }
    if (variant === "cancelled")
      await f.fromAir(() => f.settings.action({ kind: "cancel-phone", paired: air }));
    if (variant === "revoked") f.state.active = false;
    if (variant === "expired") f.state.now += 6 * 60_000;
    const owner = variant === "restart" ? f.reopen() : f.settings;
    const result = await asAView(() => owner.confirmEnrollment({ pass }), {
      view: variant === "other" ? pc : air,
      changes: variant === "old" ? [SECRET_APPROVER_FROM_CONTROLLER] : changes,
    });
    expect(result.saved, variant).toBe(false);
    expect((await owner.view()).devices, variant).toEqual([]);
  }
});

it("admits only one of two concurrent first confirmations or a replay", async () => {
  const f = await fixture();
  await f.ask(air);
  await f.ask(pc, pc);
  const submit = async (view: string) => {
    const pass = (await from(view, () => f.settings.approvals("unenrolled"))).confirmHere?.[0]
      ?.pass;
    if (!pass) throw new Error("No first offer");
    return () => from(view, () => f.settings.confirmEnrollment({ pass }));
  };
  const a = await submit(air),
    b = await submit(pc);
  const results = await Promise.all([a(), a(), b(), b()]);
  expect(results.filter((one) => one.saved)).toHaveLength(1);
  expect((await f.settings.view()).devices).toHaveLength(1);
});

// Bounded authorization check: an active controller's current approval key
// must sign this exact one-use enrollment at this home, even with a valid pass.
it.each([
  "missing",
  "pair",
  "key",
  "generation",
  "home",
  "digest",
  "nonce",
  "request",
  "expiry",
  "expired",
  "revoked",
  "revised",
  "matching",
])("rejects each altered enrollment binding and spent pass: %s", async (variant) => {
  const signer = keyPair();
  const wrong = keyPair();
  const f = await fixture();
  const enroll = async (device: string, paired: string, key: string) => {
    await f.fromAir(() => f.settings.action({ kind: "ask-phone", paired }));
    await from(paired, () => f.settings.enroll({ device, label: device, key }));
    const offer = (await f.fromAir(() => f.settings.approvals("office"))).confirmHere?.[0];
    if (!offer) throw new Error("No confirmation");
    return offer;
  };
  const first = await enroll("office", air, publicKey(signer));
  await f.fromAir(() => f.settings.confirmEnrollment({ pass: first.pass }));
  const { pass, challenge } = await enroll("travel", pc, publicKey(wrong));
  if (!challenge) throw new Error("No signature requested");
  if (variant === "revised") {
    const owner = (await f.settings.ready())?.protected;
    const authority = owner?.authority();
    if (!owner || !authority) throw new Error("No authority");
    const next = owner.proposeAuthority(authority);
    if (!next) throw new Error("No next revision");
    const allowed = await owner.confirmAuthority(
      next.digest,
      f.state.now + 60_000,
      "Save approvals",
    );
    expect(await owner.saveAuthority(next.authority, allowed)).toBe("stored");
  }
  const fields = { ...challenge, device: "office", generation: 1 };
  if (variant === "generation") fields.generation++;
  if (variant === "expiry") fields.expires++;
  if (variant === "expired") f.state.now = fields.expires;
  if (variant === "revoked") f.state.active = false;
  if (variant === "home" || variant === "digest" || variant === "nonce" || variant === "request")
    fields[variant] += "x";
  const signature = sign(
    "sha256",
    Buffer.from(decisionMessage(fields)),
    (variant === "key" ? wrong : signer).privateKey,
  ).toString("base64");
  const proof: RemoteDecision = {
    kind: "remote",
    device: fields.device,
    generation: fields.generation,
    nonce: fields.nonce,
    signature,
  };
  const submit = () =>
    from(variant === "pair" ? pc : air, () =>
      f.settings.confirmEnrollment({ pass, ...(variant === "missing" ? {} : { proof }) }),
    );
  expect((await submit()).saved, variant).toBe(variant === "matching");
  expect((await submit()).saved, variant).toBe(false);
  expect(
    (await f.settings.view()).devices.map((d) => d.paired),
    variant,
  ).toEqual(variant === "matching" ? [air, pc] : [air]);
});

// The approved recovery boundary: which computer signs, which files travel,
// and which protected home actually becomes current, not just the status text.
it("round trips a multi-piece backup and resets approvals without a home prompt", async () => {
  const f = await fixture();
  await f.enroll();
  await f.settings.put({
    ...entry,
    ref: "bundle",
    label: "Private deployment bundle",
    value: randomBytes(CARD_FILE_PIECE_BYTES).toString("base64"),
  });
  const written: number[] = [],
    read: number[] = [];
  const observe = (ask: RecoveryAsk, answer: RecoveryAnswer) => {
    if (ask.step === "write") written.push(Buffer.byteLength(ask.piece.data, "base64"));
    if (answer.step === "read") read.push(Buffer.byteLength(answer.piece.data, "base64"));
    return answer;
  };
  expect((await f.action("backup-recovery", observe)).message).toBe(
    SECRETS_RECOVERY_WORDS.save.saved,
  );
  expect(written.length).toBeGreaterThan(1);
  expect(written.slice(0, -1).every((size) => size === CARD_FILE_PIECE_BYTES)).toBe(true);
  const pair = f.backup();
  if (!pair) throw new Error("No backup written");
  expect(
    openRecovery(pair.archive, pair.key)
      ?.values.map((v) => v.ref)
      .sort(),
  ).toEqual(["bundle", "staging"]);
  await f.settings.put({ ...entry, ref: "later", label: "Added after backup" });
  expect((await f.action("restore-recovery", observe)).message).toBe(
    SECRETS_RECOVERY_WORDS.restore.restored,
  );
  const reopened = await f.reopen().view();
  expect(reopened.entries.map((row) => row.ref).sort()).toEqual(["bundle", "staging"]);
  expect(reopened.devices).toEqual([]);
  expect(read).toEqual(written);
  expect(f.state.homePrompts).toBe(0);
  expect(f.feed.slice(-2)).toEqual([
    { kind: "backup-recovery", window: air },
    { kind: "restore-recovery", window: air },
  ]);
});

// A pairing by itself is not trusted recovery authority. A running owner may
// retain verified keys after a loss; a cold start with no root cannot.
it("refuses a usable reset and never recovers from pairing alone after a cold start", async () => {
  const f = await fixture();
  await f.enroll();
  const before = await f.settings.view();
  const confirmed = f.state.localPrompts;
  const intact = await f.action("start-over");
  expect(intact.message).toBe(SECRETS_RECOVERY_WORDS.startOver.unneeded);
  expect(intact.home).toBe(before.home);
  expect(f.state.localPrompts).toBe(confirmed);
  f.custody.slots.delete("root");
  const cold = f.reopen();
  for (const kind of ["restore-recovery", "start-over"] as const) {
    let asks = 0;
    const result = await f.fromAir(() =>
      cold.action({ kind }, async () => {
        asks++;
        return { step: "refused" };
      }),
    );
    expect(asks, kind).toBe(0);
    // An inner refusal also leaves custody unchanged. Only the controller's
    // enrollment check rejects the action before it enters recovery.
    expect(result.message, kind).toBe(m.settingsSecretsOnlyThere({ mac: HOME.the }));
    expect(result.availability).toBe("lost");
    expect(result.devices).toEqual([]);
    expect(f.custody.slots.has("root")).toBe(false);
  }
});

// Bounded check of each recovery operation under a decline, wrong generation,
// revoked control, replay of a previous signature, expiry, or the exact answer.
it("commits only a current signed recovery, never a different file pair", async () => {
  for (const kind of ["restore-recovery", "start-over", "backup-recovery"] as const) {
    for (const variant of [
      "decline",
      "generation",
      "revoked",
      "replay",
      "expired",
      ...(kind === "restore-recovery"
        ? ["archive", "key", "offset", "interrupted", "lost-control", "replaced-root"]
        : []),
      "matching",
    ]) {
      const f = await fixture();
      await f.enroll();
      let earlier: RecoveryAnswer | undefined;
      await f.action("backup-recovery", (_, answer) => {
        if (answer.step === "confirmed") earlier = answer;
        return answer;
      });
      if (!earlier) throw new Error("Backup not signed");
      const before = f.backup();
      if (kind === "start-over") f.custody.slots.delete("root");
      const prior = await f.settings.view();
      f.state.confirmed = variant !== "decline";
      const prompts = f.state.localPrompts;
      const after = await f.action(
        kind,
        (ask, answer) => {
          if (answer.step === "confirmed" && ask.step === "confirm") {
            if (variant === "revoked") f.state.active = false;
            if (variant === "expired") f.state.now = ask.expires;
            if (variant === "generation") answer.proof.generation++;
            if (variant === "replay" && earlier) return earlier;
          }
          if (answer.step === "read") {
            if (variant === "interrupted") return { step: "refused" };
            if (variant === "lost-control") f.state.active = false;
            if (variant === "offset") answer.piece.offset++;
            if (variant === "archive")
              answer.piece.data = Buffer.from("wrong backup").toString("base64");
            if (variant === "key") answer.piece.key = randomBytes(32).toString("base64");
          }
          return answer;
        },
        () => {
          // A paired window may still show the previous home when custody changes.
          if (variant === "replaced-root") f.custody.slots.set("root", randomBytes(32));
        },
      );
      if (variant === "replaced-root") expect(f.state.localPrompts).toBe(prompts);
      const scope = `${kind} ${variant}`;
      const replaced = kind !== "backup-recovery" && variant === "matching";
      expect(after.home !== prior.home, scope).toBe(replaced);
      expect(after.devices.length, scope).toBe(replaced ? 0 : 1);
      expect(f.backup() !== before, scope).toBe(
        kind === "backup-recovery" && variant === "matching",
      );
      if (replaced && kind === "start-over") {
        expect(after.availability).toBe("available");
        expect(after.entries).toEqual([]);
      }
      expect(f.state.homePrompts, scope).toBe(0);
    }
  }
}, 30000);

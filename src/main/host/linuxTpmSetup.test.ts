import { constants } from "node:fs";
import { join } from "node:path";
import { asAView } from "@core/askedFromAView";
import * as hostKey from "@core/devices/hostKey";
import { preferHostKey } from "@core/devices/hostTrust";
import { LINUX_SEALED_SECRETS, LINUX_TPM_ACCESS } from "@core/secrets/fromAWindow";
import { ProtectedSecrets } from "@core/secrets/protected";
import { SecretsSettings } from "@core/secrets/settings";
import { HomeAdminSteps } from "@core/terminalStep/homeAdminSteps";
import type { AdminRequest } from "@shared/adminStep";
import { afterEach, expect, it, vi } from "vitest";
import { disposableCustody, standInKeyring } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { TpmProbe } from "./linuxCredentials";
import { linuxSealedCustody } from "./linuxSealedCustody";
import * as setup from "./linuxTpmSetup";

// docs/secrets.md, Linux TPM custody: only the locked computer's own account and
// an inaccessible device writable through tss justify granting whole-chip access.
const account = { username: "ubuntu", uid: 1000, gid: 1000 };
const passwd = "ubuntu:x:1000:1000:Ubuntu:/home/ubuntu:/bin/bash\n";
const node = { gid: 108, mode: constants.S_IFCHR | 0o660 };
const group = "tss:x:108:";

it("offers membership only where the local account and group can fix device access", () => {
  for (const user of [account, { ...account, uid: 1001 }, { ...account, gid: 108 }]) {
    for (const type of [constants.S_IFCHR, constants.S_IFREG]) {
      for (const gid of [108, 0]) {
        for (const access of [0, 0o020, 0o040, 0o060]) {
          for (const members of ["", "ubuntu", "build,ubuntu", "ubuntu2"]) {
            const result = setup.tpmGroupStep(
              user,
              { gid, mode: type | 0o600 | access },
              passwd,
              group + members,
            );
            const eligible =
              user.uid === 1000 && type === constants.S_IFCHR && gid === 108 && access === 0o060;
            const enrolled = user.gid === 108 || members === "ubuntu" || members === "build,ubuntu";
            expect(result).toEqual(
              !eligible
                ? undefined
                : enrolled
                  ? { kind: "restart" }
                  : { kind: "tss", user: "ubuntu" },
            );
          }
        }
      }
    }
  }
  for (const username of ["-help", "ubuntu;id", "$(id)", "ubuntu\nroot"]) {
    expect(
      setup.tpmGroupStep({ ...account, username }, node, passwd.replace("ubuntu", username), group),
    ).toBeUndefined();
  }
});

it("names packages from the distribution release rather than prescribing a group change for missing libraries", () => {
  for (const [release, packages] of [
    ['ID=ubuntu\nVERSION_ID="24.04"', "libtss2-esys-3.0.2-0t64 libtss2-rc0t64"],
    ['VERSION_ID="12"\nID=debian', "libtss2-esys-3.0.2-0 libtss2-rc0"],
    ["ID=fedora\nVERSION_ID=41", "tpm2-tss"],
    ["ID=arch", "tpm2-tss"],
  ] as const)
    expect(setup.tpmLibraries(release)).toEqual({ kind: "libraries", packages });
  expect(setup.tpmLibraries("ID=nixos")).toBeUndefined();
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("grants only the unchanged step on the current lock to a controlling window, once at a time", async () => {
  const home = scratchDir("tpm-access-");
  const ring = disposableCustody();
  if (!ring.remove) throw new Error("No disposable reset");
  const keyringPassword = standInKeyring(ring, "keyring-test");
  ring.state = "locked";
  let probe: TpmProbe = "access";
  let members = "";
  let controls = true;
  vi.spyOn(setup, "linuxTpmSetup").mockImplementation(async () =>
    setup.tpmGroupStep(account, node, passwd, group + members),
  );
  const custody = linuxSealedCustody({
    home,
    name: "Infinitary Secrets",
    standby: false,
    screen: async () => false,
    keyring: { ...ring, remove: ring.remove, unlock: async () => false, keyringPassword },
    probe: async () => probe,
  });
  if (!custody.seal) throw new Error("Missing Linux seal");
  const secrets = new SecretsSettings({
    open: (initialize) =>
      ProtectedSecrets.open({
        dir: join(home, "secrets"),
        custody,
        initialize,
        environment: () => ({}),
      }),
    seal: { ...custody.seal, recover: async () => "unavailable" },
    keyringPassword,
    controller: () => controls,
    raise: () => {},
    withdraw: () => {},
    changed: () => {},
  });
  const key = preferHostKey([
    {
      type: "ssh-ed25519",
      publicKey: "AAAAC3NzaC1lZDI1NTE5AAAAIK0e7+7n5s0Q3m3v7wq1s9k1o3Yd0V5lqS0nq8o0k0aQ",
    },
  ]);
  if (!key) throw new Error("Missing SSH key");
  vi.spyOn(hostKey, "readOwnHostKey").mockResolvedValue(key);
  const admin = new HomeAdminSteps({
    host: { app: { platform: "linux" } },
    devices: () => (controls ? [{ id: "laptop", kind: "view", system: "macos" }] : []),
    standIns: { user: "ubuntu" },
    showing: () => false,
    secrets,
    terminalSteps: { remote: () => undefined },
    fileEvents: { remote: () => undefined },
    updateChecker: {},
  });
  const view = "laptop";
  const changes = [LINUX_SEALED_SECRETS, LINUX_TPM_ACCESS];
  const lock = async (listed = changes) =>
    (await asAView(() => secrets.windowStatus(), { view, changes: listed })).restartLock;
  const ask = (request: AdminRequest) => asAView(() => admin.ask(request), { view, changes });
  const current = await lock();
  expect(current).toMatchObject({
    takesPassword: true,
    seal: "access",
    setup: { kind: "tss", user: "ubuntu" },
  });
  if (!current) throw new Error("Missing restart card");
  expect((await lock([LINUX_SEALED_SECRETS]))?.setup).toBeUndefined();
  const source = { kind: "restart", card: current.id, tpmUser: "ubuntu" } as const;
  const offer = await ask({ kind: "read", source });
  if (offer.kind !== "read") throw new Error("Missing group offer");
  expect(offer.step.terminal.command).toBe("sudo usermod -aG tss ubuntu");
  const request = { kind: "start", step: offer.step } as const;
  const changed = { kind: "changed" };
  expect(await ask({ kind: "read", source: { ...source, tpmUser: "builder" } })).toEqual(changed);
  expect(await ask({ kind: "read", source: { ...source, card: "previous-start" } })).toEqual(
    changed,
  );
  controls = false;
  expect((await lock())?.setup).toBeUndefined();
  controls = true;
  members = "ubuntu";
  expect((await lock())?.setup).toEqual({ kind: "restart" });

  // Every combination of lost control, membership, stale card, changed account
  // and edited command must fail closed, including after a device change.
  for (const reading of ["access", "no-tpm", "libraries", "unsupported"] as const) {
    probe = reading;
    for (let changedFacts = 0; changedFacts < 32; changedFacts++) {
      if (reading === "access" && changedFacts === 0) continue;
      const altered = structuredClone(request);
      controls = !(changedFacts & 1);
      members = changedFacts & 2 ? "ubuntu" : "";
      altered.step.source = {
        kind: "restart",
        card: changedFacts & 4 ? "previous-start" : current.id,
        tpmUser: changedFacts & 8 ? "builder" : "ubuntu",
      };
      if (changedFacts & 16) altered.step.terminal.command = "sudo usermod -aG tss builder";
      expect(await ask(altered), `${reading}: ${changedFacts}`).toEqual(changed);
    }
  }
  controls = true;
  probe = "access";
  members = "";
  const answers = await Promise.all([ask(request), ask(request)]);
  const grant = answers.find((answer) => answer.kind === "started");
  expect(answers).toContainEqual(changed);
  if (!grant) throw new Error("Neither window received a grant");
  expect(await ask({ kind: "finish", runId: grant.runId, exit: 1 })).toEqual({ kind: "finished" });
  ring.state = "open";
  expect(await ask(request)).toEqual(changed);
  expect(await lock()).toBeUndefined();
});

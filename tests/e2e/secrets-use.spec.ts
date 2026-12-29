import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claimLink } from "@core/devices/dial";
import { expect, test } from "@playwright/test";
import { SECRETS_USE_ENDED_LEAD, SECRETS_USE_RESTARTED } from "../../src/core/orchestrator/wakes";
import { approvalCode } from "../../src/core/secrets/approvals";
import { SECRETS_FAILURE_WORDS } from "../../src/core/secrets/commandWords";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_DEVICE_WORDS,
  SECRET_STATE_WORDS,
  SECRETS_WORDS,
} from "../../src/shared/secrets";
import { secretFailureWords } from "../../src/shared/secretUseFailure";
import { connectClient } from "../helpers/connectionClient";
import { scratchDir } from "../helpers/scratchDirs";
import { selectDevice } from "./deviceFixtures";
import { cardBody } from "./frames";
import { askFirstmate } from "./lastTurn";
import type { LaunchedApp } from "./launch";
import { startMockProvider } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { readSavedData } from "./savedData";
import { savedText } from "./savedText";
import {
  PROTECTED_USE_DONE,
  PROTECTED_USE_PROMPT,
  PROTECTED_USE_REPORT,
  PROTECTED_USE_TITLE,
  protectedSecretUse,
} from "./scenarios/protectedSecretUse";
import { LABEL, PAIRED_FROM_HERE, programTitle, REFERENCE, SH, TOKEN } from "./secretsFixtures";
import { launchSecrets, type SecretsJourneyGlobal, secretsArea } from "./secretsHarness";
import { settingsSection } from "./settings";
import { cardMeta, shownCard } from "./stack";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

// Intent: INF-1109's device enrollment, built by INF-1202, set up where INF-1690
// piece 4 put it, the captain's pick: "In Devices, as a switch on the paired
// iPhone: Approves key uses. The code comparison stays as the one confirmation,
// with the same key underneath." A paired phone's row in Settings -> Devices
// carries the switch; turning it on asks that phone for its key, whose card the
// captain compares and confirms here, and turning it off asks once more on the
// card that stops it. The phone is a stand-in on the real connection, asking
// `inf:secrets:approvals` and `inf:secrets:enroll` with a real P-256 key as the
// phone does; the phone's screens are the phone check's (PhoneJourney's
// testSecretsApprovals). Completion: the switch reads off again and the Secrets
// list empties. Prerequisites: Electron and the built renderer. No phone, native
// store or network.
test("a paired phone's switch in Devices enrolls its key only through the code card on this computer", async () => {
  const PHONE = { device: "8F3C2A1E-5B7D-4C9A-9E21-0D4B6F8A7C35", label: "Kun’s iPhone" };
  const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64");
  const launched = await launchSecrets();
  const { app, page } = launched;
  const section = settingsSection(page, "secrets");
  let phone: Awaited<ReturnType<typeof connectClient>> | undefined;
  try {
    await app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
        const services = core.services;
        await services.secrets.put({
          ref: "calendar",
          label: "Planning calendar",
          value: "invented-planning-calendar-token",
          expectedVersion: 0,
          expectedRevision: null,
          environment: "Personal",
        });
      }),
    );
    const { link } = await page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    const grant = await claimLink(link, { ...PAIRED_FROM_HERE, name: PHONE.label });
    phone = await connectClient(grant, { system: { system: "ios", chip: "arm64" } });
    const asked = async () =>
      (await phone?.invoke("inf:secrets:approvals", [{ device: PHONE.device }]))?.asked;
    const toDevices = async () => {
      await runFromSearch(app, page, "settings.secrets");
      await page.getByRole("tab", { name: "Devices", exact: true }).click();
      await expect(page.locator("[data-devices]")).toBeVisible();
    };
    expect(await asked()).toBe(false);

    await toDevices();
    await selectDevice(page, grant.deviceId);
    const row = page.locator(`[data-device-row="${grant.deviceId}"]`);
    const approves = row.getByRole("switch", {
      name: `${PHONE.label} ${SECRET_DEVICE_WORDS.approves.toLowerCase()}`,
      exact: true,
    });
    await expect(approves).toHaveAttribute("aria-checked", "false");
    await focusOn(approves);
    await pressKey(approves, "Space");
    await expect(approves).toHaveAttribute("aria-checked", "true");
    await expect(row).toContainText(SECRET_DEVICE_WORDS.waiting(PHONE.label));
    await expect.poll(asked).toBe(true);

    // The phone offers its key, as it does once it reads that it was asked.
    await phone.invoke("inf:secrets:enroll", [{ ...PHONE, key }]);
    await expect(row).toContainText(SECRET_DEVICE_WORDS.comparing(PHONE.label));
    const compare = row.getByRole("button", { name: SECRET_DEVICE_WORDS.compare, exact: true });
    await focusOn(compare);
    await pressKey(compare, "Enter");
    const enrollment = shownCard(page, SECRET_DEVICE_WORDS.enrollTitle(PHONE.label));
    await expect(enrollment).toBeVisible();
    await expect(
      cardBody(page, SECRET_DEVICE_WORDS.enrollTitle(PHONE.label)).locator("code"),
    ).toHaveText(approvalCode(key));
    await pressKey(
      enrollment.getByRole("button", { name: SECRET_DEVICE_WORDS.confirm, exact: true }),
      "Enter",
    );
    await expect(enrollment).toHaveCount(0);
    await expect.poll(asked).toBe(false);

    await toDevices();
    await selectDevice(page, grant.deviceId);
    await expect(approves).toHaveAttribute("aria-checked", "true");
    await expect(row).toContainText(SECRET_DEVICE_WORDS.on(approvalCode(key)));
    await runFromSearch(app, page, "settings.secrets");
    await secretsArea(page, "phone");
    const devices = section.getByRole("region", { name: SECRETS_WORDS.devicesRegion });
    await expect(devices.getByText(PHONE.label, { exact: true })).toBeVisible();
    await expect(devices.getByText(`Code ${approvalCode(key)}`, { exact: true })).toBeVisible();

    // Turning the switch off asks under the switch (INF-4090), never on a card; Keep approvals
    // leaves the phone approving and hands focus back to the switch.
    await toDevices();
    await selectDevice(page, grant.deviceId);
    await focusOn(approves);
    await pressKey(approves, "Space");
    const stopTitle = SECRET_DEVICE_WORDS.stopTitle(PHONE.label);
    await expect(row).toContainText(stopTitle);
    await expect(shownCard(page, stopTitle)).toHaveCount(0);
    const keepApprovals = row.getByRole("button", { name: SECRET_DEVICE_WORDS.keep, exact: true });
    await expect(keepApprovals).toBeFocused();
    await pressKey(keepApprovals, "Enter");
    await expect(row).not.toContainText(stopTitle);
    await expect(approves).toBeFocused();
    await expect(approves).toHaveAttribute("aria-checked", "true");
    await expect(row).toContainText(SECRET_DEVICE_WORDS.on(approvalCode(key)));

    await runFromSearch(app, page, "settings.secrets");
    await secretsArea(page, "phone");
    const stop = devices.getByRole("button", { name: SECRETS_WORDS.stopApprovals, exact: true });
    await focusOn(stop);
    await pressKey(stop, "Enter");
    await expect(devices).toContainText(stopTitle);
    const confirmStop = devices.getByRole("button", {
      name: SECRETS_WORDS.stopApprovals,
      exact: true,
    });
    await focusOn(confirmStop);
    await pressKey(confirmStop, "Enter");
    await expect(shownCard(page, stopTitle)).toHaveCount(0);
    await expect(section.getByRole("region", { name: SECRETS_WORDS.devicesRegion })).toContainText(
      SECRETS_WORDS.noDevices,
    );
    await toDevices();
    await selectDevice(page, grant.deviceId);
    await expect(approves).toHaveAttribute("aria-checked", "false");
    // The enrollment and the stop each asked for this computer's own confirmation once.
    expect(
      await app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations),
    ).toBe(2);
  } finally {
    await phone?.close();
    await launched.close();
  }
});

// INF-1109's actual task path: the first mate starts the crewmate, its supervisor
// grants the command, and a terminal use resumes that same task through the inbox.
// Completion: one checked recipient run and a saved report, with no value in the
// model traffic. Data: a disposable credential and shell recipient. Prerequisites:
// built Electron and /bin/sh; model, native custody and confirmation stand in.
// No shared credentials, accounts, native stores or external requests are used.
test("a dispatched crewmate requests once and resumes after the protected use", async () => {
  const cwd = realpathSync(scratchDir("secrets-dispatched-recipient-"));
  const marker = join(cwd, "executions");
  writeFileSync(
    join(cwd, "check.sh"),
    `#!/bin/sh
[ "$SERVICE_TOKEN" = '${TOKEN}' ] || exit 1
printf 'ran\n' >> "$PWD/executions"
printf '%s' "$SERVICE_TOKEN"
`,
  );
  const launched = await launchSecrets({ scenarios: [protectedSecretUse(cwd, REFERENCE)] });
  const { app, page, userDataDir } = launched;
  try {
    // Trusted fixture entry only; the supervisor, task shell, approval and wake stay real.
    await app.evaluate(
      (_electron, input) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
          await core.services.secrets.put(input);
        }),
      {
        ref: REFERENCE,
        label: LABEL,
        value: TOKEN,
        expectedVersion: 0,
        expectedRevision: null,
        environment: "Disposable",
      },
    );
    await askFirstmate(page, PROTECTED_USE_PROMPT);
    // INF-1690's card names the secret and the task that asked, and says who asks:
    // since INF-7339's plan, piece 4, the task sits in the line above the title
    // and the reason's label names the crewmate.
    const title = programTitle([{ ref: REFERENCE, label: LABEL, environment: "Disposable" }], SH);
    const approval = shownCard(page, title);
    await expect(approval).toBeVisible();
    await expect(cardMeta(page, title)).toContainText(PROTECTED_USE_TITLE);
    await expect(cardBody(page, title).locator("body")).toContainText(
      SECRET_APPROVAL_CARD_WORDS.reason(PROTECTED_USE_TITLE),
    );
    await pressKey(
      approval.getByRole("button", { name: SECRETS_WORDS.once, exact: true }),
      "Enter",
    );
    await expect(shownCard(page, PROTECTED_USE_DONE)).toBeVisible();
    await expect
      .poll(() =>
        readSavedData(
          userDataDir,
          (db) =>
            (
              db.prepare("SELECT outcome FROM tasks WHERE title = ?").get(PROTECTED_USE_TITLE) as
                | { outcome: string | null }
                | undefined
            )?.outcome,
        ),
      )
      .toBe(PROTECTED_USE_REPORT);
    expect(readFileSync(marker, "utf8")).toBe("ran\n");
    const traffic = (launched.mockProvider?.requestBodies() ?? []).join("\n");
    expect(traffic).not.toContain(TOKEN);
    expect(traffic).not.toContain(Buffer.from(TOKEN).toString("base64"));
    for (const { file, text } of savedText(userDataDir)) {
      expect(text, file).not.toContain(TOKEN);
      expect(text, file).not.toContain(Buffer.from(TOKEN).toString("base64"));
    }
    expect(
      await app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations),
    ).toBe(1);
  } finally {
    await launched.close();
  }
});

// Intent: INF-7917's approved plan, part 2, the captain's choice "A reason
// from the fixed list only; the output stays private": a crewmate's run that
// fails because its private copy left out a file beside it (#505's script
// that loads a helper beside it, under Only this time) tells the crewmate why
// when it ends and in status, and its Use history row says so, while nothing
// the run printed reaches the model, the record or Settings. Data: a
// disposable credential and shell recipient; model, native custody and
// confirmation stand in, and no shared account is used.
test("a crewmate hears why its approved run failed, and Use history shows the reason", async () => {
  const cwd = realpathSync(scratchDir("secrets-failed-recipient-"));
  const printed = "private-output-line-6c2e";
  mkdirSync(join(cwd, "lib"));
  writeFileSync(join(cwd, "lib", "helpers.sh"), "check_token() { :; }\n");
  writeFileSync(
    join(cwd, "check.sh"),
    `#!/bin/sh
printf '%s\\n' '${printed}'
printf '%s\\n' '${printed}' >&2
. "$(dirname "$0")/lib/helpers.sh"
check_token
`,
  );
  const launched = await launchSecrets({ scenarios: [protectedSecretUse(cwd, REFERENCE)] });
  const { app, page, userDataDir } = launched;
  try {
    await app.evaluate(
      (_electron, input) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
          await core.services.secrets.put(input);
        }),
      {
        ref: REFERENCE,
        label: LABEL,
        value: TOKEN,
        expectedVersion: 0,
        expectedRevision: null,
        environment: "Disposable",
      },
    );
    await askFirstmate(page, PROTECTED_USE_PROMPT);
    const title = programTitle([{ ref: REFERENCE, label: LABEL, environment: "Disposable" }], SH);
    const approval = shownCard(page, title);
    await expect(approval).toBeVisible();
    await pressKey(
      approval.getByRole("button", { name: SECRETS_WORDS.once, exact: true }),
      "Enter",
    );
    await expect(shownCard(page, PROTECTED_USE_DONE)).toBeVisible();
    // The end notice and the status the crewmate read both say why.
    const traffic = (launched.mockProvider?.requestBodies() ?? []).join("\n");
    const notice = new RegExp(
      `${SECRETS_USE_ENDED_LEAD} [\\w-]+: completed\\. The recipient exited with status [1-9]\\d*\\. ${SECRETS_FAILURE_WORDS["missing-beside"].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
    );
    expect(traffic).toMatch(notice);
    // The crewmate's last request holds the end notice and the status it read
    // after it, each once: every later request repeats both.
    const last =
      (launched.mockProvider?.requestBodies() ?? [])
        .filter((body) => body.includes(SECRETS_USE_ENDED_LEAD))
        .at(-1) ?? "";
    expect(last.split(SECRETS_FAILURE_WORDS["missing-beside"]).length - 1).toBe(2);
    expect(traffic).not.toContain(printed);
    expect(traffic).not.toContain(TOKEN);
    for (const { file, text } of savedText(userDataDir)) expect(text, file).not.toContain(printed);

    await runFromSearch(app, page, "settings.secrets");
    await secretsArea(page, "history");
    const section = settingsSection(page, "secrets");
    const history = section.getByRole("region", { name: SECRETS_WORDS.historyRegion });
    const row = history.locator("[data-secret-history-item]").first();
    const reason = row.locator('[data-secret-history-failure="missing-beside"]');
    await expect(reason).toContainText(secretFailureWords({ reason: "missing-beside" }));
    await expect(row).toContainText(SECRET_STATE_WORDS.completed);
    await expect(history).not.toContainText(printed);
    const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
    if (evidence && test.info().repeatEachIndex === 0) {
      await regionShot(row, join(evidence, "use-history-failed-run-after.png"));
      await heroShot(app, page, {
        region: row,
        anchors: [section.locator('details[data-secrets-area="history"]')],
        name: "protected-run-failure-reason",
      });
    }
  } finally {
    await launched.close();
  }
});

// INF-7106 (INF-7080's session audit, finding 1): a crewmate told its run
// waits on the captain heard nothing more until the program ended. Here the
// approved program waits for a file only the crewmate's next step creates,
// so the check completes only when the crewmate hears the run started while
// it runs. Data: a disposable credential and shell recipient; model, native
// custody and confirmation stand in, and no shared account is used.
test("a dispatched crewmate hears its approved run start and acts while it runs", async () => {
  const cwd = realpathSync(scratchDir("secrets-started-recipient-"));
  const release = join(cwd, "go");
  writeFileSync(
    join(cwd, "check.sh"),
    `#!/bin/sh
[ "$SERVICE_TOKEN" = '${TOKEN}' ] || exit 1
waited=0
while [ ! -e "$PWD/go" ]; do
  waited=$((waited + 1))
  [ "$waited" -gt 300 ] && exit 2
  sleep 0.1
done
printf 'ran\n' >> "$PWD/executions"
`,
  );
  const launched = await launchSecrets({
    scenarios: [protectedSecretUse(cwd, REFERENCE, release)],
  });
  const { app, page } = launched;
  try {
    await app.evaluate(
      (_electron, input) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
          await core.services.secrets.put(input);
        }),
      {
        ref: REFERENCE,
        label: LABEL,
        value: TOKEN,
        expectedVersion: 0,
        expectedRevision: null,
        environment: "Disposable",
      },
    );
    await askFirstmate(page, PROTECTED_USE_PROMPT);
    const title = programTitle([{ ref: REFERENCE, label: LABEL, environment: "Disposable" }], SH);
    const approval = shownCard(page, title);
    await expect(approval).toBeVisible();
    await pressKey(
      approval.getByRole("button", { name: SECRETS_WORDS.once, exact: true }),
      "Enter",
    );
    await expect(shownCard(page, PROTECTED_USE_DONE)).toBeVisible();
    expect(readFileSync(join(cwd, "executions"), "utf8")).toBe("ran\n");
    const traffic = launched.mockProvider?.requestBodies() ?? [];
    const heard = (state: string) =>
      traffic.findIndex((body) =>
        new RegExp(`${SECRETS_USE_ENDED_LEAD} [\\w-]+: ${state}\\.`).test(body),
      );
    const heardStart = heard("started");
    const heardEnd = heard("completed");
    expect(heardStart).toBeGreaterThanOrEqual(0);
    expect(heardEnd).toBeGreaterThan(heardStart);
    expect(traffic.join("\n")).not.toContain(TOKEN);
  } finally {
    // The program ends by itself; this ends it at once whatever happened.
    writeFileSync(release, "");
    await launched.close();
  }
});

// INF-7106 (the approved plan's second part): a crewmate whose approved run
// the app's close cut off heard how it ended only at its own next status
// read. Here the app quits while the approved program runs, and the relaunch
// on the same data folder tells the crewmate, with no read of its own, that
// the run's outcome is unknown. Data: a disposable credential, a shell
// recipient and one stand-in model kept across the relaunch; custody and
// confirmation stand in, and no shared account is used.
test("a crewmate hears how its approved run ended when the app closed while it ran", async () => {
  const cwd = realpathSync(scratchDir("secrets-cut-off-recipient-"));
  const release = join(cwd, "go");
  writeFileSync(
    join(cwd, "check.sh"),
    `#!/bin/sh
[ "$SERVICE_TOKEN" = '${TOKEN}' ] || exit 1
: > "$PWD/running"
waited=0
while [ ! -e "$PWD/go" ]; do
  waited=$((waited + 1))
  [ "$waited" -gt 300 ] && exit 2
  sleep 0.1
done
`,
  );
  const provider = await startMockProvider({ scenarios: [protectedSecretUse(cwd, REFERENCE)] });
  let launched: LaunchedApp | undefined;
  try {
    launched = await launchSecrets({ reuseMockProvider: provider });
    const { app, page, userDataDir, homeDir } = launched;
    await app.evaluate(
      (_electron, input) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
          await core.services.secrets.put(input);
        }),
      {
        ref: REFERENCE,
        label: LABEL,
        value: TOKEN,
        expectedVersion: 0,
        expectedRevision: null,
        environment: "Disposable",
      },
    );
    await askFirstmate(page, PROTECTED_USE_PROMPT);
    const title = programTitle([{ ref: REFERENCE, label: LABEL, environment: "Disposable" }], SH);
    const approval = shownCard(page, title);
    await expect(approval).toBeVisible();
    await pressKey(
      approval.getByRole("button", { name: SECRETS_WORDS.once, exact: true }),
      "Enter",
    );
    await expect.poll(() => existsSync(join(cwd, "running"))).toBe(true);
    // The computer's custody outlives the app, so the relaunch opens the same Secrets.
    const slots = await app.evaluate(() =>
      [...(globalThis as SecretsJourneyGlobal).secretsJourney.custody.slots].map(
        ([slot, bytes]) => [slot, bytes.toString("base64")] as const,
      ),
    );
    // INF-7169: quitting while the approved program runs ends promptly. The
    // quit neither waits for the program nor stops it, so the launcher never
    // has to kill the app (docs/secrets.md, "Journal and reconciliation").
    expect(await launched.close()).toBe("quit");
    launched = undefined;
    const before = provider.requestBodies().length;
    launched = await launchSecrets({
      reuseMockProvider: provider,
      userDataDir,
      homeDir,
      leftCustody: new Map(slots.map(([slot, bytes]) => [slot, Buffer.from(bytes, "base64")])),
    });
    // The restart sentence tells this notice from an ordinary unknown end, which
    // a program dying while the app quit would also produce.
    const restarted = SECRETS_USE_RESTARTED.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const cutOff = new RegExp(`${SECRETS_USE_ENDED_LEAD} [\\w-]+: unknown\\. ${restarted}`);
    // The crewmate's conversation is opened again from disk before it hears.
    await expect
      .poll(
        () =>
          provider
            .requestBodies()
            .slice(before)
            .some((body) => cutOff.test(body)),
        {
          timeout: 30_000,
        },
      )
      .toBe(true);
    expect(provider.requestBodies().join("\n")).not.toContain(TOKEN);
  } finally {
    // The orphaned program ends by itself; this ends it at once whatever happened.
    writeFileSync(release, "");
    await launched?.close();
    await provider.close();
  }
});

import { execFile } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { decode } from "@toon-format/toon";
import { hostEnv } from "../../src/core/hostEnv";
import { runWords } from "../../src/core/secrets/approvalCard";
import {
  refusedWords,
  SECRETS_CHECK_WORDS,
  SECRETS_COPY_WORDS,
  SECRETS_FILES_WORDS,
} from "../../src/core/secrets/commandWords";
import { ProtectedSecrets } from "../../src/core/secrets/protected";
import {
  SECRET_REQUEST_LIFETIME_MS,
  SECRETS_COMMAND,
  type UseCheck,
  type UseReceipt,
} from "../../src/core/secrets/requests";
import * as m from "../../src/shared/i18n/messages.generated";
import { secretName } from "../../src/shared/secretNames";
import {
  decisionWords,
  SAVED_DECISION_WORDS,
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_CHECKED_WORDS,
  SECRET_QUESTION_WORDS,
  SECRET_STATE_WORDS,
  SECRETS_RECOVERY_WORDS,
  SECRETS_WORDS,
} from "../../src/shared/secrets";
import { disposableCustody } from "../helpers/disposableCustody";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { regionShot } from "./pictures";
import { savedText } from "./savedText";
import {
  approvalTitle,
  ENTERED,
  LABEL,
  programTitle,
  REASON,
  REFERENCE,
  SH,
  TOKEN,
} from "./secretsFixtures";
import { launchSecrets, type SecretsJourneyGlobal, secretsArea } from "./secretsHarness";
import { settingsSection } from "./settings";
import { cardMeta, shownCard } from "./stack";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

// Intent: INF-1109's Settings secure entry and trusted exact-use approval, and
// the captain's keyboard ruling. Real renderer, IPC, AXI, sealed files and
// recipient process; only platform custody and human confirmation stand in.
// Completion: the recipient runs once, its output never reaches AXI, and the
// saved card contains metadata rather than the value, and the secret's row names
// the task that used it (INF-1690 piece 1). The crew's check names a failed
// check before any card, and the card lists what was checked (piece 3).
// Prerequisites: Electron,
// the built renderer and /bin/sh. No shared account, native store or network.
const USING_TASK = { id: "secrets-ui-proof-task", title: REASON };
test("secure entry and an exact command meet at the app's trusted approval", async () => {
  const cwd = realpathSync(scratchDir("secrets-journey-recipient-"));
  const marker = join(cwd, "executions");
  writeFileSync(
    join(cwd, "check.sh"),
    '#!/bin/sh\nprintf "ran\\n" >> "$PWD/executions"\nprintf "%s" "$SERVICE_TOKEN"\n',
  );
  const launched = await launchSecrets();
  const { app, page, userDataDir } = launched;
  const section = settingsSection(page, "secrets");
  try {
    await runFromSearch(app, page, "settings.secrets");
    const add = section.getByRole("button", { name: SECRETS_WORDS.add, exact: true });
    await focusOn(add);
    await pressKey(add, "Enter");
    const name = section.getByLabel(SECRETS_WORDS.name, { exact: true });
    await expect(name).toBeFocused();
    await name.fill(LABEL);
    await pressKey(name, "Tab");
    const value = section.getByLabel(SECRETS_WORDS.value, { exact: true });
    await expect(value).toBeFocused();
    await expect(value).toHaveAttribute("type", "password");
    await value.fill(TOKEN);
    // The captain's simpler entry flow: name then value; saving makes the reference.
    const save = section.getByRole("button", { name: SECRETS_WORDS.save, exact: true });
    await pressKey(save, "Enter");
    await expect(section.getByRole("status")).toHaveText(SECRETS_WORDS.saved);
    await expect(value).toHaveCount(0);
    await expect(add).toBeFocused();

    // Grant only the closed facade, just as the local task channel does.
    // A task name is not authority; listing names does not approve a use.
    const shell = await app.evaluate(
      (_electron, task) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn((core) => {
          const services = core.services;
          if (!services.taskCommands) throw new Error("No task channel in the isolated app.");
          services.tasks.create({ ...task, prompt: task.title, repoId: null });
          return services.taskCommands.grant("secrets-ui-proof", {
            secrets: services.secrets.commandFor({ task: task.id }),
          });
        }),
      USING_TASK,
    );
    const [bin] = shell.path;
    if (!bin) throw new Error("The task channel supplied no command folder.");
    const axi = async (args: string[]) => {
      const result = await promisify(execFile)(join(bin, SECRETS_COMMAND), args, {
        cwd,
        env: { ...hostEnv(), ...shell.env, PATH: [...shell.path, hostEnv().PATH].join(delimiter) },
        encoding: "utf8",
      });
      expect(result.stdout).not.toContain(TOKEN);
      expect(result.stderr).not.toContain(TOKEN);
      return decode(result.stdout) as { receipt: UseReceipt; check: UseCheck; help?: string };
    };
    const run = async (args: string[]) => (await axi(args)).receipt;
    // INF-1690's plan, piece 3: the crew checks the exact run before asking.
    // A run that fails a check is named, and asking for it raises no card.
    const mapping = JSON.stringify({ SERVICE_TOKEN: ENTERED });
    expect(await axi(["check", "--env", mapping, "--", "./missing.sh"])).toEqual({
      check: { problem: "program" },
      help: SECRETS_CHECK_WORDS.problem.program,
    });
    const refused = await axi([
      "inject",
      "--env",
      mapping,
      "--reason",
      REASON,
      "--id",
      "missing-proof",
      "--",
      "./missing.sh",
    ]);
    expect(refused).toMatchObject({
      receipt: { state: "unavailable" },
      check: { problem: "program" },
      help: refusedWords("program"),
    });
    // The check names the program by its real path: on Linux /bin/sh is a link to dash.
    const shPath = realpathSync("/bin/sh");
    expect(await axi(["check", "--env", mapping, "--", "/bin/sh", "check.sh"])).toEqual({
      check: {
        decision: "ask",
        program: shPath,
        files: [join(cwd, "check.sh")],
        folder: cwd,
        privateCopy: true,
        copies: ["files"],
        firstInPlace: true,
      },
      // INF-7917's plan, part 1: the check says what the copy and the short environment leave out.
      help: [
        SECRETS_CHECK_WORDS.decision.ask,
        SECRETS_COPY_WORDS.slot.files,
        SECRETS_COPY_WORDS.firstInPlace,
        SECRETS_FILES_WORDS.check,
        SECRETS_COPY_WORDS.environment,
      ].join(" "),
    });
    const args = [
      "inject",
      "--env",
      JSON.stringify({ SERVICE_TOKEN: ENTERED }),
      "--reason",
      REASON,
      "--id",
      "staging-proof",
      "--",
      "/bin/sh",
      "check.sh",
    ];
    const requested = await run(args);
    expect(requested.state).toBe("waiting");
    await pressKey(
      section.getByRole("button", { name: SECRETS_WORDS.waiting, exact: true }),
      "Enter",
    );
    const title = programTitle([{ ref: ENTERED, label: LABEL }], SH);
    const card = shownCard(page, title);
    await expect(card).toBeVisible();
    // Since INF-7339's plan, piece 4, the task that asked sits in the line above the title.
    await expect(cardMeta(page, title)).toContainText(USING_TASK.title);
    const body = cardBody(page, title);
    await expect(body.locator("body")).toContainText(REASON);
    await expect(body.locator("body")).not.toContainText(TOKEN);
    const checked = body.locator("details");
    await expect(checked.locator("summary")).toHaveText(SECRET_APPROVAL_CARD_WORDS.checked);
    // A line is found by its exact name: the Not checked line mentions the program too.
    const line = (name: string) =>
      checked
        .locator("dl > div")
        .filter({ has: page.locator("dt").getByText(name, { exact: true }) });
    await expect(line(SECRET_CHECKED_WORDS.program)).toContainText(
      `${shPath} · ${SECRET_CHECKED_WORDS.inPlace}`,
    );
    await expect(line(SECRET_CHECKED_WORDS.file)).toContainText(
      `${join(cwd, "check.sh")} · ${SECRET_CHECKED_WORDS.input}`,
    );
    await expect(line(SECRET_CHECKED_WORDS.secrets)).toContainText(
      `SERVICE_TOKEN ${SECRET_CHECKED_WORDS.gets} ${LABEL}`,
    );
    await expect(body.locator("input, textarea, select")).toHaveCount(0);
    // INF-4087's rows: one labelled row per fact in the open, the secret with the
    // variable it goes in as, and the command as a shell reads it.
    // e2e-typed-words: the open rows' region is named for the request the captain reads.
    const open = (name: string) =>
      body
        .locator('dl[aria-label="The request"] > div')
        .filter({ has: page.locator("dt").getByText(name, { exact: true }) })
        .locator("dd");
    await expect(open(SECRET_APPROVAL_CARD_WORDS.secret)).toHaveText(
      `${LABEL} ${SECRET_APPROVAL_CARD_WORDS.goesIn} SERVICE_TOKEN`,
    );
    await expect(open(SECRET_APPROVAL_CARD_WORDS.runs)).toHaveText(`${shPath} check.sh`);
    // INF-7339's plan, piece 4: the folder left the open rows, and the reason is the crewmate's.
    await expect(body.locator('dl[aria-label="The request"] > div > dt')).toHaveText([
      SECRET_APPROVAL_CARD_WORDS.secret,
      SECRET_APPROVAL_CARD_WORDS.runs,
      SECRET_APPROVAL_CARD_WORDS.reason(USING_TASK.title),
    ]);
    await expect(open(SECRET_APPROVAL_CARD_WORDS.reason(USING_TASK.title))).toContainText(REASON);
    // Answer 5: Don't allow stands apart, left of the two allows.
    const left = async (name: string) =>
      (await card.getByRole("button", { name, exact: true }).boundingBox())?.x ?? Number.NaN;
    const [deny, always, once] = [
      await left(SECRETS_WORDS.deny),
      await left(SECRETS_WORDS.always),
      await left(SECRETS_WORDS.once),
    ];
    expect(deny).toBeLessThan(always);
    expect(always).toBeLessThan(once);

    await app.evaluate(() => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = false;
    });
    await pressKey(card.getByRole("button", { name: SECRETS_WORDS.once, exact: true }), "Enter");
    await expect(cardBody(page, title).getByRole("status")).toBeVisible();
    expect((await run(["status", requested.request])).state).toBe("waiting");
    await app.evaluate(() => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = true;
    });
    await pressKey(card.getByRole("button", { name: SECRETS_WORDS.once, exact: true }), "Enter");
    await expect
      .poll(async () => (await run(["status", requested.request])).state)
      .toBe("completed");
    expect(readFileSync(marker, "utf8")).toBe("ran\n");
    expect((await run(args)).state).toBe("completed");
    expect(readFileSync(marker, "utf8")).toBe("ran\n");
    expect(
      await app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations),
    ).toBe(2);
    // INF-3042: the boundary is every saved file, not only the sealed values folder.
    const saved = savedText(userDataDir);
    expect(
      saved.filter(({ file }) => file.startsWith(join(userDataDir, "secrets", "values"))),
    ).toHaveLength(1);
    for (const { file, text } of saved) {
      expect(text, file).not.toContain(TOKEN);
      expect(text, file).not.toContain(Buffer.from(TOKEN).toString("base64"));
    }
    await runFromSearch(app, page, "settings.secrets");
    await expect(
      section.getByRole("listitem").filter({ hasText: LABEL }).locator("summary"),
    ).toContainText(USING_TASK.title);
    await secretsArea(page, "history");
    const history = section.getByRole("region", { name: SECRETS_WORDS.historyRegion });
    await expect(history).toContainText(SECRET_STATE_WORDS.completed);
    await expect(history).not.toContainText(TOKEN);
  } finally {
    await launched.close();
  }
});

// INF-1109's bounded reads and End access, through the real Settings controls.
// Fixture: an invented calendar credential and a broker whose transport records
// delivery instead of reaching Google. Native custody and confirmation stand in.
// Completion: the keyboard-approved permission serves the next exact read, then
// End access makes another read wait without sending. Electron only; no account,
// native store, signing resource or external network is used.
test("ending bounded access makes the next exact read ask again", async () => {
  const testInfo = test.info();
  const launched = await launchSecrets();
  const { app, page } = launched;
  const section = settingsSection(page, "secrets");
  try {
    await app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
        const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
        const token = "ya29.invented-calendar-read-proof";
        fixture.readProbe = { deliveries: 0, credentialMatched: true };
        core.services.secrets.registerBroker(
          fixture.httpBroker({
            id: "calendar-read-proof",
            label: "Planning calendar",
            resolve: () => ({
              url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
              method: "GET",
              credentials: {
                access: {
                  ref: "planning-calendar",
                  delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
                },
              },
              operation: "Read planning meetings",
              read: true,
              result: "Calendar response to the trusted owner only",
            }),
            send: async (_url, options) => {
              const probe = fixture.readProbe;
              if (!probe) throw new Error("No calendar proof was prepared.");
              probe.deliveries += 1;
              probe.credentialMatched &&=
                new Headers(options?.headers).get("authorization") === `Bearer ${token}`;
              return new Response(
                JSON.stringify({ items: [{ id: "planning", summary: "Planning meeting" }] }),
              );
            },
          }),
        );
        await core.services.secrets.put({
          ref: "planning-calendar",
          label: "Planning calendar",
          value: token,
          expectedVersion: 0,
          expectedRevision: null,
          environment: "Personal",
        });
      }),
    );
    const request = (id: string) =>
      app.evaluate(
        (_electron, id) =>
          (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) =>
            core.services.secrets.broker(
              {
                id,
                reason: "Read the next planning meeting",
                broker: "calendar-read-proof",
                input: { calendar: "primary" },
              },
              "",
            ),
          ),
        id,
      );
    const completed = (request: string) =>
      expect
        .poll(() =>
          app.evaluate(
            (_electron, request) =>
              (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
                const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
                const view = await core.services.secrets.view();
                return {
                  state: view.uses.find((use) => use.request === request)?.state,
                  confirmations: fixture.confirmations,
                  message: view.message,
                };
              }),
            request,
          ),
        )
        .toMatchObject({ state: "completed" });
    const first = await request("first-calendar-read");
    expect(first.state).toBe("waiting");
    await runFromSearch(app, page, "settings.secrets");
    await pressKey(
      section.getByRole("button", { name: SECRETS_WORDS.waiting, exact: true }),
      "Enter",
    );
    const title = approvalTitle([
      { ref: "planning-calendar", label: "Planning calendar", environment: "Personal" },
    ]);
    const card = shownCard(page, title);
    // This is a lone card, not a stack with a warmed successor. Read its
    // drawn frame, then enter chrome through its own keyboard command.
    await expect(cardBody(page, title).locator("body")).toBeVisible();
    await runFromSearch(app, page, "focus.card-actions");
    await pressKey(card.getByRole("button", { name: SECRETS_WORDS.short, exact: true }), "Enter");
    await completed(first.request);
    await completed((await request("second-calendar-read")).request);
    await runFromSearch(app, page, "settings.secrets");
    const end = section.getByRole("button", { name: SECRETS_WORDS.end, exact: true });
    await expect(end).toBeVisible();
    await regionShot(section, testInfo.outputPath("bounded-read-active.png"));
    await pressKey(end, "Enter");
    await expect(end).toHaveCount(0);
    await regionShot(section, testInfo.outputPath("bounded-read-ended.png"));
    expect((await request("after-ending-access")).state).toBe("waiting");
    expect(
      await app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.readProbe),
    ).toEqual({ deliveries: 2, credentialMatched: true });
    expect(
      await app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations),
    ).toBe(1);
  } finally {
    await launched.close();
  }
});

// Intent: INF-15946's plan, part 1, from the captain's ask for "a setting that
// makes a secret never ask the user for approval (always allow for any usage
// from within infinitary)": Always allow on the approval card runs the shown
// use and sets the key to Always allowed, so any later run of it needs no card;
// decisions saved earlier keep matching, stay listed and stay removable.
// Kept from INF-1690's accepted plan: "The page lists saved decisions with
// Remove and has no editor."; and INF-4088's, where the captain found the Stop
// asking card after Don't allow "totally unnecessary".
// Data: disposable credentials and a real shell recipient in a scratch folder.
// Completion: Always allow sets the key and other arguments then need no card;
// a failed confirmation on Always allow runs and sets nothing; Don't allow
// raises no other card and saves nothing, so the next run asks again; the
// window cannot add a decision; a decision an earlier build saved matches its
// run, Keep it leaves it and Remove makes the run ask again, both asked on the
// decision's own row in Settings (INF-4090); Always allow on a run that holds
// sets the key while it runs.
// Every card and question is answered by keys. Native custody and confirmation stand in; no
// account, native store or network.
test("Always allow on the approval card sets the key, and decisions saved earlier are removed from Settings", async () => {
  const cwd = realpathSync(scratchDir("secrets-decisions-recipient-"));
  const marker = join(cwd, "executions");
  const script = join(cwd, "deploy.sh");
  writeFileSync(script, '#!/bin/sh\nprintf "ran\\n" >> "$PWD/executions"\n');
  const entry = { ref: "website-staging", label: "Website deployment", environment: "Staging" };
  const preview = { ref: "website-preview", label: "Website preview", environment: "Preview" };
  /** The held run below loops until this file exists; the finally writes it on any failure. */
  const release = join(cwd, "release");
  const launched = await launchSecrets();
  const { app, page } = launched;
  const section = settingsSection(page, "secrets");
  const argv = ["/bin/sh", script, "--staging"];
  const previewArgv = ["/bin/sh", script, "--preview"];
  const inject = (use: {
    id: string;
    reason: string;
    env: Record<string, string>;
    argv: readonly string[];
  }) =>
    app.evaluate(
      (_electron, use) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) =>
          core.services.secrets.commandFor({ task: "" }).inject(use),
        ),
      { ...use, argv: [...use.argv], cwd },
    );
  const run = (id: string, args: readonly string[] = argv) =>
    inject({
      id,
      reason: "Deploy the website to staging and check it",
      env: { DEPLOY_TOKEN: entry.ref },
      argv: args,
    });
  const previewRun = (id: string, args: readonly string[] = previewArgv) =>
    inject({
      id,
      reason: "Publish the website preview",
      env: { PREVIEW_TOKEN: preview.ref },
      argv: args,
    });
  const confirming = (ok: boolean) =>
    app.evaluate((_electron, ok) => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = ok;
    }, ok);
  const state = (request: string) =>
    app.evaluate(
      (_electron, request) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
          const f = (globalThis as SecretsJourneyGlobal).secretsJourney;
          const view = await core.services.secrets.view();
          return {
            state:
              view.uses.find((use) => use.request === request)?.state ??
              view.history.find((item) => item.request === request)?.state,
            confirmations: f.confirmations,
          };
        }),
      request,
    );
  const kept = () =>
    app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
        const view = await core.services.secrets.view();
        return { always: [...(view.alwaysAllowed ?? [])].sort(), rules: view.rules.length };
      }),
    );
  const title = programTitle([entry], SH);
  const answer = async (card: string, label: string) => {
    // The shown card's frame, never one page-wide: the card answered just
    // before, with the same title, keeps its frame drawn while it leaves, and
    // command search refuses Go to the card's buttons until a card is shown.
    await expect(cardBody(shownCard(page, card), card).locator("body")).toBeVisible();
    await runFromSearch(app, page, "focus.card-actions");
    await pressKey(
      shownCard(page, card).getByRole("button", { name: label, exact: true }),
      "Enter",
    );
  };
  const decisions = () =>
    section.getByRole("region", { name: SECRETS_WORDS.decisionsRegion, exact: true });
  try {
    for (const one of [entry, preview])
      await app.evaluate(
        (_electron, one) =>
          (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
            await core.services.secrets.put({
              ...one,
              value: `invented-${one.ref}-proof-token`,
              expectedVersion: 0,
              expectedRevision: null,
            });
          }),
        one,
      );

    const first = await run("deploy-1");
    expect(first.state).toBe("waiting");
    await expect(shownCard(page, title)).toBeVisible();
    await answer(title, SECRETS_WORDS.always);
    await expect.poll(() => state(first.request)).toEqual({ state: "completed", confirmations: 1 });
    await expect.poll(kept).toEqual({ always: [entry.ref], rules: 0 });
    // Any run of a key set to Always allowed needs no card: the same run and other arguments.
    const again = await run("deploy-2");
    await expect.poll(() => state(again.request)).toEqual({ state: "completed", confirmations: 1 });
    const other = await run("deploy-other", ["/bin/sh", script, "--production"]);
    await expect.poll(() => state(other.request)).toEqual({ state: "completed", confirmations: 1 });
    expect(readFileSync(marker, "utf8")).toBe("ran\nran\nran\n");

    // A failed confirmation on Always allow runs nothing and sets nothing.
    const previewTitle = SECRET_APPROVAL_CARD_WORDS.titleProgram(
      [secretName([entry, preview], preview.ref)],
      SH,
    );
    const asksPreview = await previewRun("preview-1");
    expect(asksPreview.state).toBe("waiting");
    await expect(shownCard(page, previewTitle)).toBeVisible();
    await confirming(false);
    await answer(previewTitle, SECRETS_WORDS.always);
    await expect
      .poll(() => state(asksPreview.request))
      .toEqual({ state: "waiting", confirmations: 2 });
    // The card comes back drawn anew with its notice; answer it only once that
    // card is the one shown, or the keys reach the card being replaced.
    await expect(cardBody(page, previewTitle).getByRole("status")).toBeVisible();
    await confirming(true);
    expect(await kept()).toEqual({ always: [entry.ref], rules: 0 });
    await answer(previewTitle, SECRETS_WORDS.deny);
    await expect
      .poll(() => state(asksPreview.request))
      .toEqual({ state: "denied", confirmations: 2 });
    await expect(shownCard(page, previewTitle)).toHaveCount(0);
    const previewAgain = await previewRun("preview-2");
    expect(previewAgain.state).toBe("waiting");
    await answer(previewTitle, SECRETS_WORDS.deny);
    await expect
      .poll(() => state(previewAgain.request))
      .toEqual({ state: "denied", confirmations: 2 });
    expect(await kept()).toEqual({ always: [entry.ref], rules: 0 });
    expect(readFileSync(marker, "utf8")).toBe("ran\nran\nran\n");

    // The window cannot add a decision: a save that adds one changes nothing.
    const added = await page.evaluate(async () => {
      const view = await window.infinitary.secrets.view();
      return window.infinitary.secrets.action({
        kind: "save-rules",
        rules: [...view.rules, { id: "added", effect: "never", secret: "website-preview" }],
      });
    });
    expect(added.message).toBe(SAVED_DECISION_WORDS.onlyRemove);
    expect(added.rules).toHaveLength(0);

    // The decision a build from before Always allowed saved for the preview
    // run, under the stand-in confirmation, as its Always allow saved it.
    const note = runWords({
      kind: "program",
      program: realpathSync("/bin/sh"),
      argv: previewArgv,
      cwd,
    });
    const earlier = await previewRun("preview-earlier");
    expect(earlier.state).toBe("waiting");
    expect(
      await app.evaluate(
        (_electron, { request, note, lifetime }) =>
          (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
            const owner = await core.services.secrets.ready();
            const described = owner?.protected.describe(request);
            const authority = owner?.protected.authority();
            if (!owner || !described || !authority) return "no use";
            const proposal = owner.protected.proposeAuthority({
              rules: described.secrets.map(({ ref }) => ({
                id: "earlier",
                effect: "allow" as const,
                secret: ref,
                operation: described.operation,
                note,
              })),
              devices: authority.devices,
            });
            if (!proposal) return "no proposal";
            const proof = await owner.protected.confirmAuthority(
              proposal.digest,
              Date.now() + lifetime,
              "Save the earlier decision",
            );
            return owner.protected.saveAuthority(proposal.authority, proof);
          }),
        { request: earlier.request, note, lifetime: SECRET_REQUEST_LIFETIME_MS },
      ),
    ).toBe("stored");
    await answer(previewTitle, SECRETS_WORDS.deny);
    await expect.poll(() => state(earlier.request)).toEqual({ state: "denied", confirmations: 3 });
    // It keeps matching the same run, with no card.
    const matched = await previewRun("preview-3");
    await expect
      .poll(() => state(matched.request))
      .toEqual({ state: "completed", confirmations: 3 });
    expect(await kept()).toEqual({ always: [entry.ref], rules: 1 });

    // The page lists it as one sentence; Remove asks on its row, and the run asks again.
    const sentence = decisionWords(
      { id: "shown", effect: "allow", secret: preview.ref, note },
      secretName([entry, preview], preview.ref),
    );
    await runFromSearch(app, page, "settings.secrets");
    await secretsArea(page, "decisions");
    await expect(decisions()).toContainText(sentence);
    await regionShot(decisions(), test.info().outputPath("saved-decision-allow.png"));
    // There is no editor: the only control a saved decision has is Remove.
    await expect(decisions().getByRole("combobox")).toHaveCount(0);
    await expect(decisions().getByRole("textbox")).toHaveCount(0);
    const remove = decisions().getByRole("button", {
      name: SECRETS_WORDS.remove,
      exact: true,
    });
    const keepIt = decisions().getByRole("button", {
      name: SAVED_DECISION_WORDS.keep,
      exact: true,
    });
    await focusOn(remove);
    await pressKey(remove, "Enter");
    await expect(decisions()).toContainText(SAVED_DECISION_WORDS.removeTitle);
    await expect(keepIt).toBeFocused();
    await pressKey(keepIt, "Enter");
    await expect(remove).toBeFocused();
    await expect(shownCard(page, SAVED_DECISION_WORDS.removeTitle)).toHaveCount(0);
    expect((await kept()).rules).toBe(1);
    const stillMatched = await previewRun("preview-kept");
    await expect
      .poll(() => state(stillMatched.request))
      .toEqual({ state: "completed", confirmations: 3 });
    await focusOn(remove);
    await pressKey(remove, "Enter");
    await expect(decisions()).toContainText(SAVED_DECISION_WORDS.removeBody);
    await expect(decisions()).toContainText(sentence);
    const confirmRemove = decisions().getByRole("button", {
      name: SAVED_DECISION_WORDS.removeConfirm,
      exact: true,
    });
    await focusOn(confirmRemove);
    await pressKey(confirmRemove, "Enter");
    await expect.poll(() => state(again.request)).toMatchObject({ confirmations: 4 });
    // The confirmation comes before the save, so wait for the decision itself to go.
    await expect.poll(async () => (await kept()).rules).toBe(0);
    await expect(section).toContainText(SAVED_DECISION_WORDS.saved);
    // A request's card shows beside the first mate, not over Settings, so go back.
    const leave = page.getByRole("button", { name: "Back", exact: true });
    await focusOn(leave);
    await pressKey(leave, "Enter");
    await expect(section).toBeHidden();
    const asks = await previewRun("preview-4");
    expect(asks.state).toBe("waiting");
    await answer(previewTitle, SECRETS_WORDS.deny);
    await expect.poll(() => state(asks.request)).toEqual({ state: "denied", confirmations: 4 });
    expect(await kept()).toEqual({ always: [entry.ref], rules: 0 });

    // A replacement saved while a use waits does not rename it: the card offered
    // again from Settings still names the secret the use prepared.
    const previewRevision = await app.evaluate(
      (_electron, ref) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(
          async (core) =>
            (await core.services.secrets.view()).entries.find((one) => one.ref === ref)?.revision ??
            null,
        ),
      preview.ref,
    );
    const held = join(cwd, "held.sh");
    writeFileSync(held, '#!/bin/sh\nwhile [ ! -e "$PWD/release" ]; do sleep 0.05; done\n');
    const renamed = await previewRun("preview-renamed", ["/bin/sh", held, "--again"]);
    expect(renamed.state).toBe("waiting");
    await expect(shownCard(page, previewTitle)).toBeVisible();
    await app.evaluate(
      (_electron, { preview, revision }) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
          await core.services.secrets.put({
            ...preview,
            label: "Old website preview",
            value: "invented-preview-proof-token-2",
            expectedVersion: 1,
            expectedRevision: revision,
          });
        }),
      { preview, revision: previewRevision },
    );
    const renamedTitle = SECRET_APPROVAL_CARD_WORDS.titleProgram(["Old website preview"], SH);
    await runFromSearch(app, page, "settings.secrets");
    const review = section.getByRole("button", { name: SECRETS_WORDS.waiting, exact: true });
    await focusOn(review);
    await pressKey(review, "Enter");
    await expect(cardBody(page, previewTitle).locator("body")).toBeVisible();
    await expect(shownCard(page, renamedTitle)).toHaveCount(0);
    await answer(previewTitle, SECRETS_WORDS.deny);
    await expect.poll(() => state(renamed.request)).toEqual({ state: "denied", confirmations: 4 });

    // Always allow on a run that holds sets the key once the run starts, while it still runs.
    const long = await previewRun("preview-held", ["/bin/sh", held]);
    expect(long.state).toBe("waiting");
    await answer(renamedTitle, SECRETS_WORDS.always);
    await expect.poll(kept).toEqual({ always: [preview.ref, entry.ref].sort(), rules: 0 });
    expect(await state(long.request)).toEqual({ state: "executing", confirmations: 5 });
    writeFileSync(release, "");
    await expect.poll(() => state(long.request)).toEqual({ state: "completed", confirmations: 5 });
  } finally {
    // The held script loops until this file exists, so write it whatever happened.
    writeFileSync(release, "");
    await launched.close();
  }
});

// INF-1109 recovery and the keyboard ruling: one disposable saved entry and a
// pending real command become a private backup, then a new protected home.
// Completion: keys activate both controls, refused confirmation keeps the home,
// accepted restore changes it, and imported history is labeled, never replayed.
// INF-14407: a restore on this computer lists the backup's use once, as this
// home's own; once Delete history removes it, a restore imports it, labeled.
// Prerequisites: built Electron renderer and /bin/sh. Native custody, file choices
// and confirmation stand in; no personal files, accounts, native store or network.
test("recovery controls keep files private and restore without replaying history", async () => {
  const cwd = realpathSync(scratchDir("secrets-recovery-journey-"));
  const launched = await launchSecrets();
  const { app, page } = launched;
  const section = settingsSection(page, "secrets");
  try {
    await runFromSearch(app, page, "settings.secrets");
    await pressKey(section.getByRole("button", { name: SECRETS_WORDS.add, exact: true }), "Enter");
    await section.getByLabel(SECRETS_WORDS.name, { exact: true }).fill(LABEL);
    await section.getByLabel(SECRETS_WORDS.value, { exact: true }).fill(TOKEN);
    await pressKey(section.getByRole("button", { name: SECRETS_WORDS.save, exact: true }), "Enter");
    await expect(section.getByRole("status")).toHaveText(SECRETS_WORDS.saved);
    const original = await app.evaluate(
      (_electron, { cwd, ref, reason }) =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) => {
          const settings = core.services.secrets;
          const receipt = await settings.commandFor({ task: "" }).inject({
            id: "pending-before-recovery",
            reason,
            argv: ["/bin/sh", "-c", "exit 0"],
            cwd,
            env: { SERVICE_TOKEN: ref },
          });
          return { home: (await settings.view()).home, request: receipt.request };
        }),
      { cwd, ref: ENTERED, reason: REASON },
    );
    const area = await secretsArea(page, "copy");
    const recovery = section.getByRole("region", {
      name: SECRETS_RECOVERY_WORDS.region,
      exact: true,
    });
    const backup = recovery.getByRole("button", {
      name: SECRETS_RECOVERY_WORDS.saveButton,
      exact: true,
    });
    const restore = recovery.getByRole("button", {
      name: SECRETS_RECOVERY_WORDS.restoreButton,
      exact: true,
    });
    await pressKey(area, "Tab");
    await expect(backup).toBeFocused();
    await pressKey(backup, "Enter");
    await expect(section.getByRole("status")).toHaveText(SECRETS_RECOVERY_WORDS.save.saved);
    await pressKey(backup, "Tab");
    await expect(restore).toBeFocused();
    await app.evaluate(() => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = false;
    });
    await pressKey(restore, "Enter");
    await expect(section.getByRole("status")).toHaveText(SECRETS_RECOVERY_WORDS.restore.refused);
    expect(
      await app.evaluate(() =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) =>
          core.services.secrets.view().then((view) => view.home),
        ),
      ),
    ).toBe(original.home);
    await app.evaluate(() => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = true;
    });
    await pressKey(restore, "Enter");
    await expect(section.getByRole("status")).toHaveText(SECRETS_RECOVERY_WORDS.restore.restored);
    const current = await app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) =>
        core.services.secrets.view(),
      ),
    );
    expect(current.home).not.toBe(original.home);
    expect(current.rules).toEqual([]);
    expect(current.uses.find((use) => use.request === original.request)?.state).toBe("invalidated");
    expect(JSON.stringify(current)).not.toContain(TOKEN);
    expect(current.history.map((item) => [item.request, !!item.recoveredFrom])).toEqual([
      [original.request, false],
    ]);
    await secretsArea(page, "history");
    const history = section.getByRole("region", { name: SECRETS_WORDS.historyRegion });
    await expect(history).not.toContainText(SECRETS_RECOVERY_WORDS.recoveredHistory);
    await pressKey(
      history.getByRole("button", { name: m.settingsSecretsDeleteHistory(), exact: true }),
      "Enter",
    );
    await expect(
      history.getByRole("button", { name: SECRET_QUESTION_WORDS.keepHistory, exact: true }),
    ).toBeFocused();
    await pressKey(
      history.getByRole("button", { name: SECRET_QUESTION_WORDS.deleteHistory, exact: true }),
      "Enter",
    );
    await expect(section).toContainText(SECRET_QUESTION_WORDS.historyDeleted);
    await secretsArea(page, "copy");
    await pressKey(restore, "Enter");
    await expect(section.getByRole("status")).toHaveText(SECRETS_RECOVERY_WORDS.restore.restored);
    await secretsArea(page, "history");
    await expect(history).toContainText(SECRETS_RECOVERY_WORDS.recoveredHistory);
  } finally {
    await launched.close();
  }
});

// Intent: INF-3865, filed from INF-1659's live Linux check. A data folder
// removed while the computer's Keychain or Secret Service still held that
// flavor's items opened Secrets as needing recovery, offering only a restore
// from recovery files. Promised result: the notice offers Recovery options and
// Start over by keys; a refused confirmation changes nothing, and an accepted
// one leaves an empty list that takes a new secret. Data: a first life saves
// one secret under its own disposable custody in this process, and the app
// starts with that custody's items beside a fresh data folder. Completion: the
// status says Secrets started over and Add saves. Prerequisites: Electron and
// the built renderer. Native custody and confirmation stand in; no native
// store, account or network is shared.
test("items a removed data folder left in custody start Secrets over by keys after one confirmation", async () => {
  const custody = disposableCustody();
  const first = await ProtectedSecrets.open({
    dir: join(scratchDir("secrets-first-life-"), "secrets"),
    custody,
    environment: () => ({}),
    initialize: true,
  });
  await first.putSecret(REFERENCE, LABEL, Buffer.from(TOKEN));
  const launched = await launchSecrets({ leftCustody: custody.slots });
  const { app, page } = launched;
  const section = settingsSection(page, "secrets");
  const confirm = (value: boolean) =>
    app.evaluate((_electron, value) => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = value;
    }, value);
  const confirmations = () =>
    app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations);
  try {
    await runFromSearch(app, page, "settings.secrets");
    await expect(section.getByText(SECRETS_RECOVERY_WORDS.needed(), { exact: true })).toBeVisible();
    const options = section.getByRole("button", {
      name: SECRETS_RECOVERY_WORDS.options,
      exact: true,
    });
    const startOver = section.getByRole("button", {
      name: SECRETS_RECOVERY_WORDS.startOverButton,
      exact: true,
    });
    await pressKey(options, "Enter");
    await expect(
      section.getByRole("region", { name: SECRETS_RECOVERY_WORDS.region, exact: true }),
    ).toBeVisible();
    const overview = section.locator("[data-secrets-management-back]");
    await expect(overview).toBeFocused();
    await pressKey(overview, "Enter");
    await expect(options).toBeFocused();
    await pressKey(options, "Tab");
    await expect(startOver).toBeFocused();
    // The captain's answer on the review: one sentence beside Start over says
    // what it clears and that it cannot be undone.
    await expect(startOver).toHaveAccessibleDescription(SECRETS_RECOVERY_WORDS.startOverNote);

    await confirm(false);
    await pressKey(startOver, "Enter");
    await expect(section.getByRole("status")).toHaveText(SECRETS_RECOVERY_WORDS.startOver.refused);
    await expect(section.getByText(SECRETS_RECOVERY_WORDS.needed(), { exact: true })).toBeVisible();
    expect(await confirmations()).toBe(1);

    await confirm(true);
    await pressKey(startOver, "Enter");
    await expect(section.getByRole("status")).toHaveText(SECRETS_RECOVERY_WORDS.startOver.started);
    await expect(startOver).toHaveCount(0);
    expect(await confirmations()).toBe(2);
    expect(
      await app.evaluate(() =>
        (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(async (core) =>
          core.services.secrets.view(),
        ),
      ),
    ).toMatchObject({ availability: "available", entries: [], rules: [], devices: [] });

    await pressKey(section.getByRole("button", { name: SECRETS_WORDS.add, exact: true }), "Enter");
    await section.getByLabel(SECRETS_WORDS.name, { exact: true }).fill(LABEL);
    await section.getByLabel(SECRETS_WORDS.value, { exact: true }).fill(TOKEN);
    await pressKey(section.getByRole("button", { name: SECRETS_WORDS.save, exact: true }), "Enter");
    await expect(section.getByRole("status")).toHaveText(SECRETS_WORDS.saved);
  } finally {
    await launched.close();
  }
});

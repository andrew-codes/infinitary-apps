import { execFile } from "node:child_process";
import { chmodSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { secretBringRows } from "@shared/secretBring";
import { SECRETS_WORDS } from "@shared/secrets";
import { decode } from "@toon-format/toon";
import { describe, expect, it, vi } from "vitest";
import { channelFixture, shell } from "../../../tests/helpers/axiChannelFixture";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import type { SecretAskInput } from "../secrets/asks";
import { SecretBrings } from "../secrets/bring";
import {
  SECRET_ASK_WORDS,
  SECRET_BRING_WORDS,
  SECRETS_CHECK_WORDS,
  SECRETS_COPY_WORDS,
  SECRETS_ELSEWHERE_HELP,
} from "../secrets/commandWords";
import { ProtectedSecrets } from "../secrets/protected";
import {
  type EndedUseReceipt,
  type Injection,
  SECRETS_COMMAND,
  SecretRequests,
} from "../secrets/requests";
import { SecretsSettings } from "../secrets/settings";

const { openChannel } = channelFixture(bundleAxiProcess);

// Intent: INF-1085 piece 1 and INF-1093's accepted exact-operation boundary.
// Disposable adapters prove orchestration, NOT native custody or authentication.
describe("the Secrets command's disposable operation proof", () => {
  it("discovers, waits, executes once, withholds raw recipient output, reads status and cancels", async () => {
    const channel = await openChannel();
    const value = "invented-disposable-service-token";
    let received: Injection | undefined;
    let executions = 0;
    let captured = "";
    const owner = new SecretRequests({
      list: async () => [{ ref: "s1", label: "Disposable staging", version: "1" }],
      authenticate: async (_id, _digest, _expires, proof) => proof === "fixture-fresh-auth",
      prepare: async (input) => {
        received = input;
        if (input.env.SERVICE_TOKEN !== "s1" || input.argv[0] !== "disposable-recipient")
          return undefined;
        return {
          digest: "fixture-checked-recipient-and-version",
          rule: "ask",
          current: async () => true,
          execute: async () => {
            executions++;
            // The actual recipient receives the invented value; its raw output stays private.
            const base = hostEnv();
            const result = await new Promise<{ exitCode: number }>((resolve, reject) => {
              execFile(
                process.execPath,
                [
                  "-e",
                  "process.stdout.write(process.env.SERVICE_TOKEN); process.stderr.write(Buffer.from(process.env.SERVICE_TOKEN).toString('base64')); process.exitCode=7",
                ],
                {
                  env: { PATH: base.PATH, SERVICE_TOKEN: value },
                },
                (error, stdout, stderr) => {
                  captured = stdout + stderr;
                  expect(stdout === value).toBe(true);
                  expect(stderr === Buffer.from(value).toString("base64")).toBe(true);
                  if (error && typeof error.code !== "number") reject(error);
                  else resolve({ exitCode: error ? Number(error.code) : 0 });
                },
              );
            });
            return result;
          },
          dispose: async () => {
            captured = "";
          },
        };
      },
    });
    const grant = channel.grant("disposable-secrets", { secrets: owner });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    const outputs: string[] = [];
    outputs.push((await run([])).stdout);
    expect(outputs[0]).toContain("Disposable staging");
    expect(decode((await run(["show", "s1"])).stdout)).toMatchObject({
      secret: { ref: "s1", label: "Disposable staging" },
    });
    expect(decode((await run(["show", "not-linked"])).stdout)).toEqual({ unavailable: true });
    const args = [
      "inject",
      "--env",
      '{"SERVICE_TOKEN":"s1"}',
      "--reason",
      "Check staging",
      "--id",
      "staging-1",
      "--",
      "disposable-recipient",
    ];
    const waiting = await run(args);
    expect(waiting.exitCode).toBe(0);
    const receipt = (decode(waiting.stdout) as { receipt: { request: string; state: string } })
      .receipt;
    expect(receipt.state).toBe("waiting");
    expect(executions).toBe(0);
    outputs.push(waiting.stdout);
    // The command process has exited, so another command can run while approval waits.
    outputs.push((await run(["status", receipt.request])).stdout);
    expect(received?.env).toEqual({ SERVICE_TOKEN: "s1" });
    // Relative arguments resolve from the folder the crewmate's shell ran the command in.
    expect(received?.cwd).toBe(process.cwd());
    await owner.approve(receipt.request, "fixture-fresh-auth");
    const completed = await run(["status", receipt.request]);
    expect(decode(completed.stdout)).toMatchObject({
      receipt: { state: "completed", exitCode: 7 },
    });
    outputs.push(completed.stdout, (await run(args)).stdout);
    expect(executions).toBe(1);
    expect(captured).toBe("");
    const next = await run(args.map((arg) => (arg === "staging-1" ? "staging-2" : arg)));
    const cancelled = (decode(next.stdout) as { receipt: { request: string } }).receipt;
    outputs.push((await run(["cancel", cancelled.request])).stdout);
    await owner.approve(cancelled.request, "fixture-fresh-auth");
    expect(owner.status(cancelled.request)?.state).toBe("cancelled");
    expect(executions).toBe(1);
    expect(outputs.join("\n")).not.toContain(value);
    expect(outputs.join("\n")).not.toContain(Buffer.from(value).toString("base64"));
    for (const op of ["get", "approve", "export"]) expect((await run([op])).exitCode).not.toBe(0);
    expect((await run(["inject", "--unexpected"])).exitCode).toBe(2);
    for (const mapping of [
      '{"SERVICE_TOKEN":"s1","SERVICE_TOKEN":"s2"}',
      '{"SERVICE_TOKEN":"s1","SERVICE_\\u0054OKEN":"s2"}',
      '{"NODE_OPTIONS":"s1"}',
      '{"SERVICE_TOKEN":null}',
    ]) {
      const malformed = await run(args.map((arg, i) => (i === 2 ? mapping : arg)));
      expect(malformed.exitCode).toBe(2);
    }

    const unavailable = channel.grant("ordinary-unmigrated-task", {});
    expect((await shell(unavailable, [], {}, SECRETS_COMMAND)).stdout).toContain("NO_TOOL");
  });

  // Intent: INF-1690's plan, piece 3, the captain's answer "With the crew. Every
  // request is already checked before its card": the crew checks the exact run
  // from its own shell's folder, hears which check failed in the host's words,
  // and an inject that failed its checks says so instead of a bare refusal.
  it("pre-checks the exact run from the shell's folder and names the failed check", async () => {
    const channel = await openChannel();
    const checked: unknown[] = [];
    const owner = new SecretRequests({
      list: async () => [{ ref: "s1", label: "Disposable staging", version: "1" }],
      authenticate: async () => false,
      check: async (input) => {
        checked.push(input);
        return input.argv[0] === "./missing.sh"
          ? { problem: "program" }
          : { decision: "ask", program: "/bin/sh", files: [], folder: input.cwd ?? "" };
      },
      prepare: async () => undefined,
    });
    const grant = channel.grant("checked-secrets", { secrets: owner });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    const check = (program: string) =>
      run(["check", "--env", '{"SERVICE_TOKEN":"s1"}', "--", program]);
    const missing = await check("./missing.sh");
    expect(missing.exitCode).toBe(0);
    expect(decode(missing.stdout)).toEqual({
      check: { problem: "program" },
      help: SECRETS_CHECK_WORDS.problem.program,
    });
    expect(decode((await check("/bin/sh")).stdout)).toEqual({
      check: { decision: "ask", program: "/bin/sh", files: [], folder: process.cwd() },
      help: `${SECRETS_CHECK_WORDS.decision.ask} ${SECRETS_COPY_WORDS.environment}`,
    });
    expect(checked).toEqual([
      { env: { SERVICE_TOKEN: "s1" }, argv: ["./missing.sh"], cwd: process.cwd() },
      { env: { SERVICE_TOKEN: "s1" }, argv: ["/bin/sh"], cwd: process.cwd() },
    ]);
    // A check asks no one and keeps nothing: no request exists afterwards.
    expect(owner.receipts()).toEqual([]);
    expect((await run(["check", "--env", '{"NODE_OPTIONS":"s1"}', "--", "/bin/sh"])).exitCode).toBe(
      2,
    );
    // #791: an inject that failed its checks names the failed one itself, by
    // the same run's check, instead of sending the crew to run check.
    const inject = (id: string, program: string) =>
      run([
        "inject",
        "--env",
        '{"SERVICE_TOKEN":"s1"}',
        "--reason",
        "Check staging",
        "--id",
        id,
        "--",
        program,
      ]);
    const refused = await inject("staging-1", "./missing.sh");
    expect(refused.exitCode).toBe(0);
    expect(decode(refused.stdout)).toEqual({
      receipt: { request: expect.any(String), state: "unavailable" },
      check: { problem: "program" },
      help: `Nothing was asked: this request did not pass its checks. ${SECRETS_CHECK_WORDS.problem.program} Then inject again with a new --id.`,
    });
    // This owner's prepare refuses every request naming nothing, so a run that
    // passes its check now still answered unavailable when it was asked.
    expect(decode((await inject("staging-2", "/bin/sh")).stdout)).toEqual({
      receipt: { request: expect.any(String), state: "unavailable" },
      help: SECRETS_CHECK_WORDS.passesNow,
    });
    expect(checked.slice(2)).toEqual([
      { env: { SERVICE_TOKEN: "s1" }, argv: ["./missing.sh"], cwd: process.cwd() },
      { env: { SERVICE_TOKEN: "s1" }, argv: ["/bin/sh"], cwd: process.cwd() },
    ]);
  });

  // Intent: outside report #791: a multi-word --reason that lost its quotes, in
  // Git Bash or through Windows PowerShell 5.1's .cmd launcher, left a word as
  // the program and inject answered a bare unavailable. Words before --, and a
  // missing --, refuse naming the first stray word, and nothing reaches Secrets.
  it("refuses a word before -- or a missing --, naming it, before Secrets hears anything", async () => {
    const channel = await openChannel();
    const reached: string[][] = [];
    const owner = new SecretRequests({
      list: async () => [{ ref: "s1", label: "Disposable staging", version: "1" }],
      authenticate: async () => false,
      check: async (input) => {
        reached.push(input.argv);
        return { decision: "ask", program: "/bin/sh", files: [], folder: input.cwd ?? "" };
      },
      prepare: async (input) => {
        reached.push(input.argv);
        return undefined;
      },
    });
    const grant = channel.grant("stray-words", { secrets: owner });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    const env = '{"SERVICE_TOKEN":"s1"}';
    const refusal = async (args: string[]) => {
      const answer = await run(args);
      expect(answer.exitCode).toBe(2);
      return decode(answer.stdout) as { error: string; code: string; help: string[] };
    };
    const lostQuotes = await refusal([
      "inject",
      "--env",
      env,
      "--reason",
      "Deploy",
      "the",
      "website",
      "--id",
      "deploy-2",
      "--",
      "/bin/sh",
      "deploy.sh",
    ]);
    expect(lostQuotes.code).toBe("VALIDATION_ERROR");
    expect(lostQuotes.error).toBe(
      'Stray word before --: "the". Only flags and their values go before --.',
    );
    expect(lostQuotes.help[0]).toContain("'Deploy the website'");
    // Windows PowerShell 5.1 hands 'Deploy "the website" now' to the .cmd
    // launcher as two words (src/core/axi/windowsLauncher.integration.test.ts).
    expect(
      (
        await refusal([
          "inject",
          "--env",
          env,
          "--reason",
          "Deploy the",
          "website now",
          "--id",
          "deploy-9",
          "--",
          "/bin/sh",
          "deploy.sh",
        ])
      ).error,
    ).toBe('Stray word before --: "website now". Only flags and their values go before --.');
    expect(
      (await refusal(["check", "--env", env, "the", "website", "--", "/bin/sh", "deploy.sh"]))
        .error,
    ).toBe('Stray word before --: "the". Only flags and their values go before --.');
    const noDash = [
      "--env",
      env,
      "--reason",
      "Deploy the website",
      "--id",
      "deploy-4",
      "/bin/sh",
      "deploy.sh",
    ];
    expect((await refusal(["inject", ...noDash])).error).toBe(
      'Missing -- before "/bin/sh": the program and its arguments go after --.',
    );
    expect((await refusal(["check", "--env", env, "/bin/sh", "deploy.sh"])).error).toBe(
      'Missing -- before "/bin/sh": the program and its arguments go after --.',
    );
    expect((await refusal(["check", "--env", env, "--"])).error).toBe(
      "No program: name the program and its arguments after --.",
    );
    expect(reached).toEqual([]);
    expect(owner.receipts()).toEqual([]);
  });

  // Intent: INF-4239, direction A: a crewmate asks by name, place and reason,
  // never a value, and hears at once that the card waits; several secrets ask
  // on one card; cancel withdraws the ask by the id it asked with.
  it("asks to keep secrets by name and place, and cancels the ask by its id", async () => {
    const channel = await openChannel();
    const owner = new SecretRequests({
      list: async () => [],
      authenticate: async () => false,
      prepare: async () => undefined,
    });
    const asked: SecretAskInput[] = [];
    const waiting = new Set<string>();
    const grant = channel.grant("asking-secrets", {
      secrets: {
        list: owner.list.bind(owner),
        receipts: owner.receipts.bind(owner),
        check: owner.check.bind(owner),
        inject: owner.inject.bind(owner),
        cancel: owner.cancel.bind(owner),
        status: owner.status.bind(owner),
        ask: async (input) => {
          asked.push(input);
          waiting.add(input.id);
          return { ask: input.id, state: "waiting" };
        },
        cancelAsk: (id) => waiting.delete(id),
      },
    });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    const one = await run([
      "ask",
      "--name",
      "Stripe test key",
      "--place",
      "Test",
      "--reason",
      "Charge the test card",
      "--id",
      "stripe",
    ]);
    expect(one.exitCode).toBe(0);
    expect(decode(one.stdout)).toEqual({
      ask: { ask: "stripe", state: "waiting" },
      help: SECRET_ASK_WORDS.waiting,
    });
    const many = await run([
      "ask",
      "--secrets",
      '[{"name":"Webhook secret"},{"replace":"stripe-old"}]',
      "--reason",
      "Rotate the webhook",
      "--id",
      "rotate",
    ]);
    expect(many.exitCode).toBe(0);
    expect(asked).toEqual([
      {
        id: "stripe",
        reason: "Charge the test card",
        secrets: [{ name: "Stripe test key", place: "Test" }],
      },
      {
        id: "rotate",
        reason: "Rotate the webhook",
        secrets: [{ name: "Webhook secret" }, { replace: "stripe-old" }],
      },
    ]);
    for (const args of [
      ["ask", "--name", "Key", "--id", "a"],
      ["ask", "--name", "Key", "--replace", "stripe-old", "--reason", "r", "--id", "a"],
      ["ask", "--secrets", '[{"name":"Key","value":"sk_test_x"}]', "--reason", "r", "--id", "a"],
    ])
      expect((await run(args)).exitCode).toBe(2);
    expect(asked).toHaveLength(2);
    expect(decode((await run(["cancel", "stripe"])).stdout)).toEqual({
      ask: { ask: "stripe", state: "withdrawn" },
    });
    expect(waiting.has("stripe")).toBe(false);
  });

  // Intent: INF-4718's plan, piece 1, approved by the captain: a crewmate
  // brings secrets from another tool through its own shell and never sees a
  // value - not in the bring's answer, its status or its cancel.
  it("brings secrets from another tool by name, and the shell never receives a value", async () => {
    const marker = "av_invented_channel_marker_4718";
    const project = realpathSync(scratchDir("infinitary-axi-bring-"));
    const av = join(project, "av");
    writeFileSync(av, `#!/bin/sh\nprintf 'TOKEN=${marker}\\0'\necho '${marker}' >&2\n`);
    chmodSync(av, 0o755);
    const store = await ProtectedSecrets.open({
      dir: scratchDir("infinitary-axi-bring-store-"),
      custody: disposableCustody(),
      initialize: true,
      environment: () => hostEnv(),
      authentication: { available: async () => true, confirm: async () => true },
    });
    const owner = new SecretRequests(store);
    const cards: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
    const brings = new SecretBrings({
      owner: async () => store,
      offered: true,
      environment: () => hostEnv(),
      raise: (card) => {
        cards.push(card);
      },
      withdraw: () => {},
      changed: () => {},
      brought: () => {},
    });
    const channel = await openChannel();
    const grant = channel.grant("bringing-secrets", {
      secrets: {
        list: owner.list.bind(owner),
        receipts: owner.receipts.bind(owner),
        check: owner.check.bind(owner),
        inject: owner.inject.bind(owner),
        cancel: owner.cancel.bind(owner),
        status: owner.status.bind(owner),
        ...brings.commandFor("bringing-secrets"),
      },
    });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    const from = (secrets: string) =>
      `{"tool":"Automic Vault","source":{"run":["${av}","inject"]},"reads":"env0","secrets":${secrets}}`;
    const outputs: string[] = [];
    const asked = await run([
      "bring",
      "--from",
      from('[{"name":"TOKEN","as":"Vault token"}]'),
      "--reason",
      "Move the vault token",
      "--id",
      "vault",
    ]);
    outputs.push(asked.stdout);
    expect(asked.exitCode).toBe(0);
    expect(decode(asked.stdout)).toEqual({
      bring: { bring: "vault", state: "waiting" },
      help: SECRET_BRING_WORDS.waiting,
    });
    const refused = await run([
      "bring",
      "--from",
      from('[{"name":"TOKEN","value":"x"}]'),
      "--reason",
      "r",
      "--id",
      "other",
    ]);
    expect(refused.exitCode).toBe(2);
    expect(cards).toHaveLength(1);
    const card = cards[0];
    const offer = card && secretBringRows({ ...card, author: "host" });
    if (!offer) throw new Error("No rows on the card.");
    expect(
      await brings.bringInto({ pass: offer.pass, picked: offer.rows.map((row) => row.id) }),
    ).toEqual({
      brought: true,
    });
    const status = await run(["status", "vault"]);
    outputs.push(status.stdout);
    expect(decode(status.stdout)).toMatchObject({
      bring: {
        bring: "vault",
        state: "kept",
        secrets: [{ name: "Vault token", outcome: "kept", version: 1 }],
      },
    });
    outputs.push((await run(["list"])).stdout);
    outputs.push((await run(["cancel", "vault"])).stdout);
    const said = outputs.join("\n");
    expect(said).not.toContain(marker);
    expect(said).not.toContain(Buffer.from(marker).toString("base64"));
  });

  // Intent: INF-13729's finding 3, which the captain chose to build: "The
  // crew's check and its answer to inject say the script runs from a private
  // copy, and files saved beside it are removed. Those answers say how to keep
  // them: name an absolute output folder as an argument. The receipt says how
  // many files the run left in its private folder, and that they were
  // removed." The Secrets owner and controller are the real ones and the
  // script is a real /bin/sh run; custody and the confirmation are stand-ins.
  it("says where a run's files go before it runs, counts the removed ones after, across a restart, and stays silent for a run in place", {
    timeout: 30_000,
  }, async () => {
    const project = realpathSync(scratchDir("infinitary-axi-files-"));
    const script = join(project, "stills.sh");
    writeFileSync(
      script,
      'out="${1:-$(dirname "$0")}"\nfor n in 1 2 3; do echo "$IMAGE_KEY" > "$out/still-$n.png"; done\n',
    );
    const output = realpathSync(scratchDir("infinitary-axi-files-kept-"));
    const custody = disposableCustody();
    const dir = scratchDir("infinitary-axi-files-store-");
    const cards: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
    const ended = new Map<string, EndedUseReceipt>();
    const open = () =>
      new SecretsSettings({
        open: (initialize) =>
          ProtectedSecrets.open({
            dir,
            custody,
            initialize,
            environment: () => ({ PATH: "/usr/bin:/bin" }),
            authentication: { available: async () => true, confirm: async () => true },
          }),
        raise: (card) => {
          cards.push(card);
        },
        withdraw: () => {},
        settled: (_task, receipt) => {
          ended.set(receipt.request, receipt);
        },
        changed: () => {},
        taskTitle: () => "Make the stills",
      });
    const settings = open();
    await settings.put({
      ref: "image-key",
      label: "Image key",
      value: "invented-image-key",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "",
    });
    const channel = await openChannel();
    const grant = channel.grant("stills", { secrets: settings.commandFor({ task: "stills" }) });
    const run = async (args: string[], at = grant) =>
      decode((await shell(at, args, {}, SECRETS_COMMAND)).stdout) as {
        check?: { decision: string };
        receipt?: { request: string; state: string; filesRemoved?: number };
        help?: string;
      };
    const env = ["--env", '{"IMAGE_KEY":"image-key"}'];
    const inject = (id: string, ...argv: string[]) =>
      run(["inject", ...env, "--reason", "Make the stills", "--id", id, "--", ...argv]);
    const press = async (label: string) => {
      const effect = cards.at(-1)?.actions.find((action) => action.label === label)?.effect;
      if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
        throw new Error(`No trusted action labelled ${label}.`);
      await settings.decide(effect.arg);
    };
    const settle = (request = "") =>
      vi.waitFor(() => expect(ended.has(request)).toBe(true), { timeout: 10_000 });
    const before =
      "The script and file arguments run from private copies, and their folder is removed when the run ends, with every file saved beside them. To keep files, name an absolute output folder as an argument and have the script write its files there.";

    const checked = await run(["check", ...env, "--", "/bin/sh", script]);
    expect(checked.check?.decision).toBe("ask");
    expect(checked.help).toContain(before);
    const lost = await inject("lost", "/bin/sh", script);
    expect(lost.receipt?.state).toBe("waiting");
    expect(lost.help).toContain(before);
    expect(lost.help).toContain("cancel it and inject it again");
    await press(SECRETS_WORDS.once);
    await settle(lost.receipt?.request);
    const counted = {
      receipt: { state: "completed", exitCode: 0, filesRemoved: 3 },
      help: "3 files the run left in its private folder were removed when it ended. To keep files, name an absolute output folder as an argument and have the script write its files there.",
    };
    expect(await run(["status", lost.receipt?.request ?? ""])).toMatchObject(counted);
    expect(ended.get(lost.receipt?.request ?? "")).toMatchObject({ filesRemoved: 3 });
    // The app starts again: the durable receipt still says what went.
    const restarted = channel.grant("stills-again", {
      secrets: open().commandFor({ task: "stills" }),
    });
    expect(await run(["status", lost.receipt?.request ?? ""], restarted)).toMatchObject(counted);

    // As the words say: an absolute output folder keeps the files, and nothing is counted.
    const kept = await inject("kept", "/bin/sh", script, output);
    await press(SECRETS_WORDS.task);
    await settle(kept.receipt?.request);
    expect(readdirSync(output).sort()).toEqual(["still-1.png", "still-2.png", "still-3.png"]);
    const after = await run(["status", kept.receipt?.request ?? ""]);
    expect(after).toEqual({
      receipt: { request: kept.receipt?.request, state: "completed", exitCode: 0 },
    });

    // The task's allowance runs the script where it is, so its files stay and neither answer warns.
    const covered = await run(["check", ...env, "--", "/bin/sh", script]);
    expect(covered.check?.decision).toBe("allow");
    expect(covered.help).not.toContain("private copies");
    const inPlace = await inject("in-place", "/bin/sh", script);
    expect(inPlace).not.toHaveProperty("help");
    await settle(inPlace.receipt?.request);
    expect(ended.get(inPlace.receipt?.request ?? "")).not.toHaveProperty("filesRemoved");
    expect(readdirSync(project).sort()).toEqual([
      "still-1.png",
      "still-2.png",
      "still-3.png",
      "stills.sh",
    ]);
  });

  // Intent: outside report #505, as INF-11744 reproduced it (symptom 3): after
  // Not now, the same --id answered denied with no words, so a crewmate the
  // captain asked to run it again could not bring the approval card back. The
  // denied receipt now says it was refused and that, once the captain asks, a
  // new --id raises a new card; it still raises none itself and runs nothing.
  // The Secrets owner and controller are the real ones and the script is a
  // real /bin/sh run; custody and the confirmation are stand-ins.
  it("answers a repeat of a refused use with words that a new --id asks again, and raises no card itself", {
    timeout: 30_000,
  }, async () => {
    const project = realpathSync(scratchDir("infinitary-axi-refused-"));
    const script = join(project, "smoke.sh");
    writeFileSync(script, 'echo "ran" >> "$1/runs.txt"\n');
    const output = realpathSync(scratchDir("infinitary-axi-refused-out-"));
    const cards: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
    const ended = new Map<string, EndedUseReceipt>();
    const settings = new SecretsSettings({
      open: (initialize) =>
        ProtectedSecrets.open({
          dir: scratchDir("infinitary-axi-refused-store-"),
          custody: disposableCustody(),
          initialize,
          environment: () => ({ PATH: "/usr/bin:/bin" }),
          authentication: { available: async () => true, confirm: async () => true },
        }),
      raise: (card) => {
        cards.push(card);
      },
      withdraw: () => {},
      settled: (_task, receipt) => {
        ended.set(receipt.request, receipt);
      },
      changed: () => {},
      taskTitle: () => "Run the smoke test",
    });
    await settings.put({
      ref: "staging-token",
      label: "Staging token",
      value: "invented-staging-token",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "",
    });
    const channel = await openChannel();
    const grant = channel.grant("smoke", { secrets: settings.commandFor({ task: "smoke" }) });
    const inject = async (id: string) =>
      decode(
        (
          await shell(
            grant,
            [
              "inject",
              "--env",
              '{"STAGING_TOKEN":"staging-token"}',
              "--reason",
              "Run the smoke test",
              "--id",
              id,
              "--",
              "/bin/sh",
              script,
              output,
            ],
            {},
            SECRETS_COMMAND,
          )
        ).stdout,
      ) as { receipt?: { request: string; state: string }; help?: string };
    const press = async (label: string) => {
      const effect = cards.at(-1)?.actions.find((action) => action.label === label)?.effect;
      if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
        throw new Error(`No trusted action labelled ${label}.`);
      await settings.decide(effect.arg);
    };
    const settle = (request = "") =>
      vi.waitFor(() => expect(ended.has(request)).toBe(true), { timeout: 10_000 });

    const first = await inject("smoke-1");
    expect(first.receipt?.state).toBe("waiting");
    expect(cards).toHaveLength(1);
    await press(SECRETS_WORDS.deny);
    await settle(first.receipt?.request);

    const repeated = await inject("smoke-1");
    expect(repeated).toEqual({
      receipt: { request: first.receipt?.request, state: "denied" },
      help: "The captain refused this use, so this --id answers with that refusal again: it raised no card and allows nothing. Once the captain asks you to run it, inject it again with a new --id to raise a new approval card.",
    });
    expect(cards).toHaveLength(1);
    expect(readdirSync(output)).toEqual([]);

    // As the words say: a new --id raises a new card, and its Allow runs it.
    const asked = await inject("smoke-2");
    expect(asked.receipt?.state).toBe("waiting");
    expect(asked.receipt?.request).not.toBe(first.receipt?.request);
    expect(cards).toHaveLength(2);
    await press(SECRETS_WORDS.task);
    await settle(asked.receipt?.request);
    expect(readdirSync(output)).toEqual(["runs.txt"]);
    // The press draws its card again while its confirmation is open (docs/secrets.md, "Trusted approvals").
    const drawn = cards.length;

    // The task's allowance now covers the run, so a new --id would raise no
    // card: the refused --id answers its refusal without those words.
    expect(await inject("smoke-1")).toEqual({
      receipt: { request: first.receipt?.request, state: "denied" },
    });
    expect(cards).toHaveLength(drawn);
  });

  it("gives a task on another computer the catalog alone: list and show answer, every use is unavailable", async () => {
    // INF-1109's revision spec: "Treat all crewmates consistently ... send metadata only. Do not
    // move values, grant remote execution or construct production custody as a shortcut."
    const channel = await openChannel();
    const staging = {
      ref: "staging-db",
      label: "Staging database password",
      version: "2",
      environment: "Staging",
    };
    let lists = 0;
    const grant = channel.grant("placed-secrets", {
      secretsCatalog: {
        list: async () => {
          lists++;
          return [staging];
        },
      },
    });
    const run = (args: string[]) => shell(grant, args, {}, SECRETS_COMMAND);
    expect(decode((await run(["list"])).stdout)).toEqual({ secrets: [staging], requests: [] });
    expect(decode((await run(["show", "staging-db"])).stdout)).toEqual({ secret: staging });
    expect(lists).toBe(2);
    const inject = await run([
      "inject",
      "--env",
      '{"DATABASE_PASSWORD":"staging-db"}',
      "--reason",
      "Run the staging migration",
      "--id",
      "migrate-staging",
      "--",
      "/bin/sh",
      "./scripts/migrate.sh",
    ]);
    expect(decode(inject.stdout)).toEqual({ unavailable: true, help: SECRETS_ELSEWHERE_HELP });
    for (const op of ["status", "cancel"]) {
      expect(decode((await run([op, "migrate-staging"])).stdout)).toEqual({
        unavailable: true,
        help: SECRETS_ELSEWHERE_HELP,
      });
    }
    // A use never even read the catalog: nothing past the list is reachable from there.
    expect(lists).toBe(2);
  });
});

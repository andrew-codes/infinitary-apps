import { execFile, execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import * as files from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { decisionMessage, type FreshAuthentication } from "./approvals";
import { RootKeys, sha256 } from "./custody";
import { ProtectedSecrets, type ProtectedSecretsOptions } from "./protected";
import type { RecoveryFiles } from "./recoveryArchive";
import { openSecretHome } from "./recoveryHome";
import { type Injection, SECRET_REQUEST_LIFETIME_MS, SecretRequests } from "./requests";
import { SecretVault } from "./vault";

// This integration file is isolated. Keep every real filesystem operation;
// make its exports observable so the launch test can hold one completed open.
vi.mock("node:fs/promises", async (original) => ({
  ...(await original<typeof import("node:fs/promises")>()),
}));
afterEach(() => vi.restoreAllMocks());

// Intent: INF-1105 - the protected owner behind INF-30's coordinator: exact
// recipient preparation, protected rules, durable pre-effect journaling and
// reconciliation, fresh local and authenticated remote approvals, and a
// headless start that refuses without custody (docs/secrets.md). Invented
// credentials only; the disposable custody stands in for the platform store.
const TOKEN = "ghp_invented0StagingDeploy7Q2xV9mK4tR8wL1nB6cZ3";

/** A deploy script as a crewmate might write one: it prints what it got, carelessly. */
const DEPLOY = `#!/bin/sh
echo "deploying with $STAGING_DEPLOY_TOKEN"
printf '%s' "$STAGING_DEPLOY_TOKEN" | base64
env | sed 's/=.*//' | sort > "$PWD/received-names"
echo run >> "$PWD/runs.log"
case "$STAGING_DEPLOY_TOKEN" in ghp_invented*) exit 7 ;; *) exit 9 ;; esac
`;

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function project() {
  const dir = realpathSync(scratchDir("secrets-project-"));
  mkdirSync(join(dir, "scripts"));
  writeFileSync(join(dir, "scripts", "deploy-staging.sh"), DEPLOY);
  return dir;
}

function deploy(cwd: string, id = "deploy-staging"): Injection {
  return {
    id,
    reason: "Deploy the reviewed staging build",
    env: { STAGING_DEPLOY_TOKEN: "staging-deploy" },
    argv: ["/bin/sh", "scripts/deploy-staging.sh"],
    cwd,
  };
}

const presentPerson: FreshAuthentication = {
  available: async () => true,
  confirm: async () => true,
};

/** The app's own environment, carrying what a recipient must never inherit. */
const environment = () =>
  hostEnv({
    INFINITARY_AXI_CHANNEL: "/Users/captain/Library/Application Support/infinitary/axi/task.key",
    // Set where hostEnv finds the app's git tree; named here so every computer reads one.
    INFINITARY_GIT_DIR: "/Applications/Infinitary.app/Contents/Resources/git",
    AWS_SECRET_ACCESS_KEY: "inherited-invented-aws-key",
  });

async function open(options: Partial<ProtectedSecretsOptions> & { dir: string }) {
  return ProtectedSecrets.open({
    custody: disposableCustody(),
    authentication: presentPerson,
    environment,
    initialize: true,
    ...options,
  });
}

async function owner(options: Omit<Partial<ProtectedSecretsOptions>, "custody"> = {}) {
  const dir = scratchDir("secrets-owner-");
  const custody = disposableCustody();
  const backend = await open({ dir, custody, ...options });
  expect(backend.availability).toBe("available");
  await backend.putSecret("staging-deploy", "Staging deploy token", Buffer.from(TOKEN), {
    discoverable: true,
  });
  return { dir, custody, backend, requests: new SecretRequests(backend) };
}

async function approveLocally(
  backend: ProtectedSecrets,
  requests: SecretRequests,
  request: string,
) {
  const pending = requests.pending(request);
  if (!pending) throw new Error("not waiting");
  return backend.confirmUse(request, pending.digest, pending.expires, "Run deploy-staging.sh");
}

async function allow(backend: ProtectedSecrets, input: Injection) {
  const rehearsal = await backend.rehearse(input);
  if (!rehearsal) throw new Error("rehearsal refused");
  const proposal = backend.proposeAuthority({
    rules: [
      {
        id: "allow-deploy",
        effect: "allow",
        secret: "staging-deploy",
        operation: rehearsal.operation,
      },
    ],
    devices: backend.authority()?.devices ?? [],
  });
  if (!proposal) throw new Error("no authority");
  const proof = await backend.confirmAuthority(proposal.digest, Date.now() + 300_000, "Save rule");
  expect(await backend.saveAuthority(proposal.authority, proof)).toBe("stored");
}

function leaks(text: string) {
  return text.includes(TOKEN) || text.includes(Buffer.from(TOKEN).toString("base64"));
}

describe("protected Secrets owner", () => {
  // Regression: an unlanded authority save must not permanently
  // disable first setup or a legacy/recovered home. Both writer and reader
  // are real, separate processes; custody alone is a persisted disposable fixture.
  it.for(
    ["first", "legacy", "recovered"].flatMap((layout) =>
      (["lost-reply", "before-native"] as const).map((interruption) => ({ layout, interruption })),
    ),
  )(
    "restarts $layout authority after $interruption without replay",
    // Integration budget (docs/test-cohorts.md): each case starts two Node
    // processes that load the owner through the module runner, 5.6 s for the
    // slowest case's fastest run on the Linux check machine.
    { timeout: 30_000 },
    async ({ layout, interruption }, { signal }) => {
      const dir = scratchDir("secrets-authority-restart-");
      const custody = disposableCustody();
      let committed: ReturnType<ProtectedSecrets["authority"]>;
      if (layout === "first") {
        const keys = await RootKeys.open(custody, { initialize: true, hasRecords: false });
        if (typeof keys === "string") throw new Error("No fixture root.");
        keys.destroy();
      } else {
        let backend = await open({ dir, custody });
        await backend.putSecret("staging-deploy", "Staging deploy token", Buffer.from(TOKEN));
        if (layout === "recovered") {
          let backup: RecoveryFiles | undefined;
          expect(
            await backend.backupRecovery(async (files) => {
              backup = { archive: Buffer.from(files.archive), key: Buffer.from(files.key) };
              return "saved";
            }),
          ).toBe("saved");
          if (!backup) throw new Error("No fixture recovery files.");
          try {
            const requests = new SecretRequests(backend);
            expect(await backend.restoreRecovery(backup, () => requests.pauseForRecovery())).toBe(
              "restored",
            );
          } finally {
            backup.archive.fill(0);
            backup.key.fill(0);
          }
          backend = await open({ dir, custody });
        }
        committed = backend.authority();
      }
      const home = await openSecretHome(dir, custody);
      if (typeof home === "string") throw new Error("No fixture home.");
      const file = join(dir, "disposable-custody.json");
      writeFileSync(
        file,
        JSON.stringify({
          dir,
          interruption,
          writes: [],
          slots: [...custody.slots].map(([slot, value]) => [slot, value.toString("base64")]),
        }),
        { mode: 0o600 },
      );
      const script = `
      import { openModuleRunner } from ${JSON.stringify(pathToFileURL(resolve("scripts/moduleRunner.ts")).href)};
      const runner = await openModuleRunner();
      try {
        const { authorityRestart } = await runner.import(${JSON.stringify(resolve("tests/helpers/authorityRestart.ts"))});
        console.log(JSON.stringify(await authorityRestart(process.argv[1], process.argv[2])));
      } finally { await runner.close(); }
    `;
      const inProcess = async (phase: string) =>
        (
          await promisify(execFile)(
            process.execPath,
            ["--input-type=module", "-e", script, file, phase],
            { env: hostEnv(), signal },
          )
        ).stdout.trim();
      const interrupted = await inProcess("interrupt");
      if (interruption === "lost-reply")
        expect(JSON.parse(interrupted)).toEqual({
          status: "unavailable",
          pending: true,
          writes: [],
        });
      expect(existsSync(join(home.dir, "authority.next.json"))).toBe(true);
      const candidate = JSON.parse(readFileSync(file, "utf8")).candidate;
      const reopened = JSON.parse(await inProcess("reopen"));
      expect(reopened).toMatchObject({
        status: "available",
        saved: "stored",
        confirmations: 1,
        pending: false,
        refusals: [
          { status: "locked", pending: true },
          { status: "unavailable", pending: true },
        ],
      });
      if (layout === "first") {
        expect(reopened.authority).toMatchObject({ revision: 0, rules: [], devices: [] });
        expect(reopened.authority.home).not.toBe(candidate.home);
        expect(reopened.metadata).toEqual([]);
      } else {
        expect(reopened.authority).toEqual(committed);
        expect(reopened.valueDigest).toBe(sha256(TOKEN));
        expect(reopened.metadata).toHaveLength(1);
      }
      expect(reopened.writes).toEqual(
        layout === "first"
          ? ["authority-head", "authority-head"]
          : [layout === "recovered" ? "root" : "authority-head"],
      );
      expect(existsSync(join(home.dir, "authority.next.json"))).toBe(false);
    },
  );

  // INF-3042: a lost authority reply retires the live owner, including a use
  // prepared before the write. Native custody stands in; the recipient is real.
  it("retires prepared uses after an uncertain authority save", async () => {
    const cwd = project();
    const { dir, custody, backend, requests } = await owner();
    const receipt = await requests.inject(deploy(cwd));
    const useProof = await approveLocally(backend, requests, receipt.request);
    const proposal = backend.proposeAuthority({ rules: [], devices: [] });
    if (!proposal) throw new Error("No fixture authority.");
    const proof = await backend.confirmAuthority(
      proposal.digest,
      Date.now() + 300_000,
      "Save rules",
    );
    const write = custody.write;
    const attempted = vi.spyOn(custody, "write").mockImplementation(async (slot, bytes) => {
      await write(slot, bytes);
      throw new Error("Fixture lost the native write response.");
    });
    await expect(backend.saveAuthority(proposal.authority, proof)).rejects.toThrow(
      "lost the native",
    );
    expect(await backend.status()).toBe("unavailable");
    expect(await backend.list()).toEqual([]);
    expect((await requests.approve(receipt.request, useProof))?.state).toBe("invalidated");
    expect(existsSync(join(cwd, "runs.log"))).toBe(false);
    expect((await requests.inject(deploy(cwd, "after-uncertainty"))).state).toBe("unavailable");
    expect(existsSync(join(dir, "authority.next.json"))).toBe(true);
    expect(attempted).toHaveBeenCalledTimes(1);
  });

  it("runs one approved exact use with only its mapped value, from a private copy of the script, and keeps output private", async () => {
    const cwd = project();
    const { dir, backend, requests } = await owner();
    const receipt = await requests.inject(deploy(cwd));
    expect(receipt.state).toBe("waiting");
    const described = backend.describe(receipt.request);
    // A system program runs in place: nothing this user runs can replace it.
    expect(described?.facts.executable).toMatchObject({
      path: realpathSync("/bin/sh"),
      copied: false,
    });
    expect(described?.facts.inputs).toEqual([
      { index: 1, path: join(cwd, "scripts", "deploy-staging.sh"), sha256: expect.any(String) },
    ]);
    expect(described?.secrets).toEqual([
      { ref: "staging-deploy", label: "Staging deploy token", version: 1 },
    ]);

    // After the request, the crewmate's script changes; the approval covers the copy.
    writeFileSync(
      join(cwd, "scripts", "deploy-staging.sh"),
      "#!/bin/sh\necho changed >> runs.log\nexit 1\n",
    );
    expect((await requests.approve(receipt.request, { kind: "local" }))?.state).toBe("waiting");
    const proof = await approveLocally(backend, requests, receipt.request);
    await Promise.all([
      requests.approve(receipt.request, proof),
      requests.approve(receipt.request, proof),
    ]);
    expect(requests.status(receipt.request)).toEqual({
      request: receipt.request,
      state: "completed",
      exitCode: 7,
    });
    expect(readFileSync(join(cwd, "runs.log"), "utf8")).toBe("run\n");

    const names = readFileSync(join(cwd, "received-names"), "utf8").trim().split("\n");
    expect(names).toContain("STAGING_DEPLOY_TOKEN");
    expect(names).toContain("PATH");
    // Of the app's own variables only its git folder reaches the run, so the
    // app's git works there (INF-7917's plan, part 1); never the task channel.
    expect(
      names.filter((name) => name.startsWith("INFINITARY_") || name.startsWith("GIT_")),
    ).toEqual(["INFINITARY_GIT_DIR"]);
    expect(names).not.toContain("AWS_SECRET_ACCESS_KEY");

    expect(readdirSync(join(dir, "runs"))).toEqual([]);
    expect(backend.history()).toMatchObject([
      { request: receipt.request, state: "completed", exitCode: 7, approval: "local" },
    ]);
    const answers = JSON.stringify([
      requests.receipts(),
      backend.history(),
      backend.exportHistory(),
    ]);
    expect(leaks(answers)).toBe(false);
    for (const file of readdirSync(dir)) {
      if (file.endsWith(".json") || file.endsWith(".jsonl"))
        expect(leaks(readFileSync(join(dir, file), "utf8"))).toBe(false);
    }
  });

  /** A tool the crewmate installed on the search path: a script this user can change. */
  async function toolOwner() {
    const tools = realpathSync(scratchDir("secrets-tools-"));
    const tool = join(tools, "deploy-tool");
    writeFileSync(tool, '#!/bin/sh\necho ran >> "$PWD/runs.log"\n');
    chmodSync(tool, 0o755);
    const cwd = project();
    const opened = await owner({
      environment: () => ({ ...environment(), PATH: `${tools}:${environment().PATH}` }),
    });
    const receipt = await opened.requests.inject({ ...deploy(cwd), argv: ["deploy-tool"] });
    const proof = await approveLocally(opened.backend, opened.requests, receipt.request);
    return { ...opened, tool, cwd, receipt, proof };
  }

  it("runs the approved copy of a program found on the search path, even after the program changes", async () => {
    const { backend, requests, tool, cwd, receipt, proof } = await toolOwner();
    expect(backend.describe(receipt.request)?.facts).toMatchObject({
      executable: { path: tool, copied: true },
      interpreter: { path: realpathSync("/bin/sh"), copied: false },
    });
    writeFileSync(tool, '#!/bin/sh\necho replaced >> "$PWD/runs.log"\n');
    expect((await requests.approve(receipt.request, proof))?.state).toBe("completed");
    expect(readFileSync(join(cwd, "runs.log"), "utf8")).toBe("ran\n");
  });

  it.each([
    ["its private copy is changed", "copy"],
    ["the secret is replaced", "secret"],
    ["a rule that meets it is saved", "rules"],
  ] as const)("does not run an approved use when %s after the request", async (_name, change) => {
    const { dir, backend, requests, cwd, receipt, proof } = await toolOwner();
    if (change === "copy") {
      // A same-user program reaching into the owner's private folder.
      const copy = join(dir, "runs", receipt.request, "inputs", "program", "deploy-tool");
      chmodSync(copy, 0o700);
      writeFileSync(copy, '#!/bin/sh\necho replaced >> "$PWD/runs.log"\n');
    }
    if (change === "secret")
      await backend.putSecret(
        "staging-deploy",
        "Staging deploy token",
        Buffer.from(`${TOKEN}-rotated`),
      );
    if (change === "rules") {
      // INF-7339's plan, piece 4, the captain's answer: only a saved decision
      // that meets this run stops it; one for another run leaves it waiting.
      const proposal = backend.proposeAuthority({
        rules: [{ id: "ask-deploy", secret: "staging-deploy", effect: "ask" }],
        devices: [],
      });
      if (!proposal) throw new Error("no authority");
      const save = await backend.confirmAuthority(
        proposal.digest,
        Date.now() + 300_000,
        "Save rules",
      );
      await backend.saveAuthority(proposal.authority, save);
    }
    expect((await requests.approve(receipt.request, proof))?.state).toBe("invalidated");
    expect(existsSync(join(cwd, "runs.log"))).toBe(false);
    expect(backend.history()).toMatchObject([{ state: "invalidated" }]);
  });

  // INF-1254's review of INF-1109: a policy or credential change during the
  // final metadata read or launch I/O must still stop the real process.
  it.each([
    ["replace", "metadata"],
    ["never", "metadata"],
    ["replace", "launch-output"],
    ["never", "launch-output"],
    ["copy", "launch-output"],
  ] as const)("does not launch after %s during the last %s await", async (change, boundary) => {
    const { dir, backend, requests, cwd, receipt, proof } = await toolOwner();
    const entered = deferred();
    const resume = deferred();
    let valueOpened = false;
    let held = false;
    const hold = async () => {
      held = true;
      entered.resolve();
      await resume.promise;
    };
    const originalOpen = SecretVault.prototype.open;
    const opened = vi.spyOn(SecretVault.prototype, "open").mockImplementation(async function (
      this: SecretVault,
      ref: string,
    ) {
      const result = await originalOpen.call(this, ref);
      valueOpened = true;
      return result;
    });
    const originalEntry = SecretVault.prototype.entry;
    const entry = vi.spyOn(SecretVault.prototype, "entry").mockImplementation(async function (
      this: SecretVault,
      ref: string,
    ) {
      const result = await originalEntry.call(this, ref);
      if (boundary === "metadata" && valueOpened && !held) await hold();
      return result;
    });
    const originalFileOpen = files.open;
    const output = vi.spyOn(files, "open").mockImplementation(async (...args) => {
      const result = await originalFileOpen(...args);
      if (
        boundary === "launch-output" &&
        String(args[0]) === join(dir, "runs", receipt.request, "out", "stderr") &&
        !held
      )
        await hold();
      return result;
    });
    const approval = requests.approve(receipt.request, proof);
    try {
      await entered.promise;
      if (change === "replace")
        await backend.putSecret(
          "staging-deploy",
          "Staging deploy token",
          Buffer.from(`${TOKEN}-new`),
        );
      else if (change === "copy") {
        const copy = join(dir, "runs", receipt.request, "inputs", "program", "deploy-tool");
        chmodSync(copy, 0o700);
        writeFileSync(copy, '#!/bin/sh\necho changed >> "$PWD/runs.log"\n');
      } else {
        const proposal = backend.proposeAuthority({
          rules: [{ id: "stop", secret: "staging-deploy", effect: "never" }],
          devices: [],
        });
        if (!proposal) throw new Error("No policy proposal.");
        const confirmation = await backend.confirmAuthority(
          proposal.digest,
          Date.now() + SECRET_REQUEST_LIFETIME_MS,
          "Stop deployment access",
        );
        expect(await backend.saveAuthority(proposal.authority, confirmation)).toBe("stored");
      }
    } finally {
      resume.resolve();
      await approval;
      opened.mockRestore();
      entry.mockRestore();
      output.mockRestore();
    }
    expect(requests.status(receipt.request)?.state).toBe("invalidated");
    expect(existsSync(join(cwd, "runs.log"))).toBe(false);
    expect(readdirSync(join(dir, "runs"))).toEqual([]);
  });

  it("runs a saved reviewed script without asking, asks again once it changes, and saves rules only with fresh authentication", async () => {
    const cwd = project();
    const { backend, requests } = await owner();
    const unconfirmed = backend.proposeAuthority({ rules: [], devices: [] });
    if (!unconfirmed) throw new Error("no authority");
    expect(await backend.saveAuthority(unconfirmed.authority, { kind: "local" })).toBe("refused");

    await allow(backend, deploy(cwd));
    const first = await requests.inject(deploy(cwd, "deploy-1"));
    await expect.poll(() => requests.status(first.request)?.state).toBe("completed");
    expect(requests.status(first.request)?.exitCode).toBe(7);
    expect(backend.history()).toMatchObject([{ approval: "rule", state: "completed" }]);

    writeFileSync(join(cwd, "scripts", "deploy-staging.sh"), `${DEPLOY}# one more line\n`);
    expect((await requests.inject(deploy(cwd, "deploy-2"))).state).toBe("waiting");
  });

  it("after a launch interrupted by a crash, reports unknown, removes private files, and never runs that intent again", async () => {
    const cwd = project();
    const release = join(cwd, "release");
    execFileSync("mkfifo", [release]);
    writeFileSync(
      join(cwd, "scripts", "deploy-staging.sh"),
      `#!/bin/sh\necho run >> "$PWD/runs.log"\n: > "$PWD/started"\nread _ < "$PWD/release"\nexit 0\n`,
    );
    const { dir, custody, backend, requests } = await owner();
    const receipt = await requests.inject(deploy(cwd));
    const approving = requests.approve(
      receipt.request,
      await approveLocally(backend, requests, receipt.request),
    );
    await expect.poll(() => existsSync(join(cwd, "started"))).toBe(true);
    // The computer stops here: what is on disk is what the next start finds.
    const crashed = scratchDir("secrets-crashed-");
    cpSync(dir, crashed, { recursive: true });
    expect(readdirSync(join(crashed, "runs"))).toEqual([receipt.request]);
    writeFileSync(release, "go\n");
    await approving;

    const restarted = await open({ dir: crashed, custody, initialize: false });
    expect(existsSync(join(crashed, "runs"))).toBe(false);
    const again = new SecretRequests(restarted);
    expect(again.status(receipt.request)).toEqual({ request: receipt.request, state: "unknown" });
    expect(await again.inject(deploy(cwd))).toEqual({ request: receipt.request, state: "unknown" });
    expect(restarted.history()).toMatchObject([{ state: "unknown", reconciled: true }]);
    expect(readFileSync(join(cwd, "runs.log"), "utf8")).toBe("run\n");
  });

  it("starts headless: refuses without custody, waits for a person, and accepts one signed remote decision", async () => {
    const cwd = project();
    const { dir, custody, backend } = await owner();
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const proposal = backend.proposeAuthority({
      rules: [],
      devices: [
        {
          device: "phone-1",
          label: "Kun's iPhone",
          generation: 1,
          publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
        },
      ],
    });
    if (!proposal) throw new Error("no authority");
    const proof = await backend.confirmAuthority(
      proposal.digest,
      Date.now() + 300_000,
      "Enroll phone",
    );
    expect(await backend.saveAuthority(proposal.authority, proof)).toBe("stored");

    custody.state = "unavailable";
    const refusing = await open({ dir, custody, authentication: undefined, initialize: false });
    expect(refusing.availability).toBe("unavailable");
    expect(await refusing.list()).toEqual([]);
    expect((await new SecretRequests(refusing).inject(deploy(cwd))).state).toBe("unavailable");

    custody.state = "open";
    const headless = await open({ dir, custody, authentication: undefined, initialize: false });
    const requests = new SecretRequests(headless);
    const receipt = await requests.inject(deploy(cwd));
    const pending = requests.pending(receipt.request);
    if (!pending) throw new Error("not waiting");
    expect(
      await headless.confirmUse(receipt.request, pending.digest, pending.expires, "Run"),
    ).toBeUndefined();
    const challenge = headless.challenge(receipt.request, pending.digest, pending.expires);
    if (!challenge) throw new Error("no challenge");
    const message = decisionMessage({
      home: challenge.home,
      device: "phone-1",
      generation: 1,
      request: receipt.request,
      digest: pending.digest,
      nonce: challenge.nonce,
      expires: pending.expires,
    });
    const decision = {
      kind: "remote",
      device: "phone-1",
      generation: 1,
      nonce: challenge.nonce,
      signature: sign("sha256", Buffer.from(message), {
        key: privateKey,
        dsaEncoding: "der",
      }).toString("base64"),
    };
    await Promise.all([
      requests.approve(receipt.request, decision),
      requests.approve(receipt.request, decision),
    ]);
    expect(requests.status(receipt.request)).toEqual({
      request: receipt.request,
      state: "completed",
      exitCode: 7,
    });
    expect(readFileSync(join(cwd, "runs.log"), "utf8")).toBe("run\n");
    expect(headless.history()).toMatchObject([
      { approval: "remote", device: "phone-1", state: "completed" },
    ]);
  });

  // Intent: INF-1690's plan, piece 3, the captain's answer "With the crew. Every
  // request is already checked before its card": the crew's check makes the
  // same checks a request meets, names which one failed, and records,
  // approves and runs nothing.
  it("pre-checks a run with the same checks a request meets, naming the one that failed", async () => {
    const cwd = project();
    writeFileSync(join(cwd, "scripts", "unbound.sh"), "#!/no/such/interpreter\necho hi\n");
    const { dir, backend, requests } = await owner();
    await backend.putSecret("prod-deploy", "Production deploy token", Buffer.from("prod-invented"));
    const run = ({ argv, env, cwd }: Injection) => ({ argv, env, cwd });
    const ready = await requests.check(run(deploy(cwd)));
    expect(ready).toEqual({
      decision: "ask",
      program: realpathSync("/bin/sh"),
      files: [join(cwd, "scripts", "deploy-staging.sh")],
      folder: cwd,
      privateCopy: true,
      // INF-7917's plan, part 1: the check names each part that runs from a copy.
      copies: ["files"],
    });
    // Each failed check is named; an unknown secret and a hidden one answer alike.
    const failed = await Promise.all([
      requests.check({ ...run(deploy(cwd)), env: { TOKEN: "no-such-secret" } }),
      requests.check({ ...run(deploy(cwd)), env: { TOKEN: "prod-deploy" } }),
      requests.check({ ...run(deploy(cwd)), env: { LANG: "staging-deploy" } }),
      requests.check({ ...run(deploy(cwd)), argv: ["scripts/deploy-production.sh"] }),
      requests.check({ ...run(deploy(cwd)), argv: ["scripts/unbound.sh"] }),
      requests.check({ ...run(deploy(cwd)), cwd: join(cwd, "no-such-folder") }),
    ]);
    expect(failed).toEqual(
      ["secret", "secret", "variable", "program", "interpreter", "folder"].map((problem) => ({
        problem,
      })),
    );
    expect(backend.history()).toEqual([]);
    expect(requests.receipts()).toEqual([]);
    expect(readdirSync(join(dir, "runs"))).toEqual([]);
    expect(existsSync(join(cwd, "runs.log"))).toBe(false);

    // A saved decision is what the check reports, and what inject then does.
    await allow(backend, deploy(cwd));
    expect(await requests.check(run(deploy(cwd)))).toMatchObject({ decision: "allow" });
    expect(backend.history()).toEqual([]);
  });

  // Intent: INF-7917's approved plan, part 1: check and inject refuse
  // Infinitary's own task commands, such as the load wrapper, with the typed
  // problem `task-command`, and inject raises no card for one.
  it("refuses a run naming Infinitary's own task commands, in check and inject alike", async () => {
    const cwd = project();
    const axiBin = join(realpathSync(scratchDir("secrets-app-")), "axi-bin");
    mkdirSync(axiBin);
    const wrapper = join(axiBin, "infinitary-load-axi");
    writeFileSync(wrapper, '#!/bin/sh\nexec "$@"\n');
    chmodSync(wrapper, 0o755);
    const { backend, requests } = await owner({ commandFolders: () => [axiBin] });
    const heavy = {
      ...deploy(cwd),
      argv: [wrapper, "run", "--", "/bin/sh", "scripts/deploy-staging.sh"],
    };
    expect(await requests.check(heavy)).toEqual({ problem: "task-command" });
    expect((await requests.inject(heavy)).state).toBe("unavailable");
    expect(requests.receipts().filter((receipt) => receipt.state === "waiting")).toEqual([]);
    expect(backend.history()).toEqual([]);
    expect(existsSync(join(cwd, "runs.log"))).toBe(false);
  });

  it("answers an unknown reference, a hidden one and a mapping onto a base variable alike", async () => {
    const cwd = project();
    const { backend, requests } = await owner();
    await backend.putSecret("prod-deploy", "Production deploy token", Buffer.from("prod-invented"));
    expect((await backend.list()).map((secret) => secret.ref)).toEqual(["staging-deploy"]);
    const unknown = await requests.inject({
      ...deploy(cwd, "a"),
      env: { TOKEN: "no-such-secret" },
    });
    const hidden = await requests.inject({ ...deploy(cwd, "b"), env: { TOKEN: "prod-deploy" } });
    const base = await requests.inject({ ...deploy(cwd, "c"), env: { LANG: "staging-deploy" } });
    expect([unknown.state, hidden.state, base.state]).toEqual([
      "unavailable",
      "unavailable",
      "unavailable",
    ]);
    expect(existsSync(join(cwd, "runs.log"))).toBe(false);
  });
});

// Intent: INF-7917's approved plan, part 2 - a failed run's receipt and Use
// history carry a reason from a closed list that Infinitary works out from
// strings it made itself, never the run's output (docs/secrets.md, "Why a run
// failed"). Each script below is the shape a lab run met: #1516's script that
// runs a file beside it and its wrapper passed as a file argument, the npm
// launcher's require beside it, #505's helper, #589's abort and a task
// command called inside a run.
describe("a failed run's reason", () => {
  /** A line each script prints to both outputs; no answer may hold it. */
  const MARKER = "private-output-line-4b1f";

  async function failedRun(
    scripts: Record<string, string>,
    argv: string[],
    options: { environment?: () => NodeJS.ProcessEnv } = {},
  ) {
    const cwd = project();
    for (const [name, text] of Object.entries(scripts)) {
      writeFileSync(join(cwd, "scripts", name), text);
      chmodSync(join(cwd, "scripts", name), 0o755);
    }
    const { backend, requests } = await owner(
      options.environment ? { environment: options.environment } : {},
    );
    const receipt = await requests.inject({ ...deploy(cwd), argv });
    expect(receipt.state).toBe("waiting");
    const proof = await approveLocally(backend, requests, receipt.request);
    await requests.approve(receipt.request, proof);
    const status = requests.status(receipt.request);
    const answers = JSON.stringify([requests.receipts(), backend.history()]);
    expect(answers).not.toContain(MARKER);
    expect(leaks(answers)).toBe(false);
    return { status, history: backend.history() };
  }

  const prints = `echo "${MARKER} $STAGING_DEPLOY_TOKEN"; echo "${MARKER}" >&2`;

  it("names a file the script needed beside it when its copy left it out (#1516)", async () => {
    const { status, history } = await failedRun(
      {
        "run-sibling.sh": `#!/bin/bash\n${prints}\n"$(dirname "$0")/tool"\n`,
        tool: "#!/bin/sh\nexit 0\n",
      },
      ["scripts/run-sibling.sh"],
    );
    expect(status).toMatchObject({
      state: "completed",
      exitCode: 127,
      failure: { reason: "missing-beside" },
    });
    expect(history).toMatchObject([{ exitCode: 127, failure: { reason: "missing-beside" } }]);
  });

  it("names a file argument's read-only copy run as a program, exit 126 (#1516)", async () => {
    const { status } = await failedRun(
      {
        "run-wrapper.sh": `#!/bin/bash\n${prints}\n"$1"\n`,
        "wrapper.sh": "#!/bin/sh\nexit 0\n",
      },
      ["scripts/run-wrapper.sh", "scripts/wrapper.sh"],
    );
    expect(status).toMatchObject({ exitCode: 126, failure: { reason: "read-only-copy" } });
  });

  it("says only that it failed in its copy when the error names a copy that is there (npm's launcher)", async () => {
    const { status } = await failedRun(
      {
        "npm-cli.js": `#!/usr/bin/env node\nconsole.log("${MARKER}");\nrequire("../lib/cli.js");\n`,
      },
      ["scripts/npm-cli.js"],
    );
    expect(status).toMatchObject({ exitCode: 1, failure: { reason: "names-copy" } });
  });

  it("names a helper a script run by /bin/sh sources beside it as missing (#505)", async () => {
    const { status } = await failedRun(
      {
        "release.sh": `${prints}\n. "$(dirname "$0")/lib.sh"\n`,
        "lib.sh": "helper() { :; }\n",
      },
      ["/bin/sh", "scripts/release.sh"],
    );
    // The shell's own exit code for a failed `.` differs between shells.
    expect(status).toMatchObject({ state: "completed", failure: { reason: "missing-beside" } });
    expect(status?.exitCode).not.toBe(0);
  });

  it("names a task command the run called, which has no channel inside it", async () => {
    const launcher = resolve("resources/axi-bin/infinitary-task-axi");
    const { status } = await failedRun(
      { "report.sh": `#!/bin/sh\n${prints}\n"${launcher}" report --text done\n` },
      ["scripts/report.sh"],
    );
    expect(status).toMatchObject({ exitCode: 1, failure: { reason: "task-command" } });
  });

  it("names the signal that stopped it and leaves the state unknown (#589)", async () => {
    const { status, history } = await failedRun(
      { "abort.sh": `#!/bin/sh\n${prints}\nkill -ABRT $$\n` },
      ["scripts/abort.sh"],
    );
    expect(status).toMatchObject({
      state: "unknown",
      failure: { reason: "signal", signal: "SIGABRT" },
    });
    expect(history).toMatchObject([{ state: "unknown", failure: { reason: "signal" } }]);
  });

  it("ends unavailable with the system's code when the program cannot start", async () => {
    // A file no user can change runs in place; one without a run permission never starts.
    const { status, history } = await failedRun({}, ["/etc/hosts"]);
    expect(status).toMatchObject({
      state: "unavailable",
      failure: { reason: "not-started", code: "EACCES" },
    });
    expect(history).toMatchObject([
      { state: "unavailable", failure: { reason: "not-started", code: "EACCES" } },
    ]);
  });

  it("reads a copy whose name holds a space whole, as there (#1516's script names)", async () => {
    const { status } = await failedRun(
      { "run tests.sh": `#!/bin/sh\n${prints}\nno_such_command_4b1f\n` },
      ["scripts/run tests.sh"],
    );
    expect(status).toMatchObject({ exitCode: 127, failure: { reason: "names-copy" } });
  });

  it("names a missing file beside the copy whose name begins with the copy's name", async () => {
    const { status } = await failedRun(
      {
        deploy: `#!/bin/sh\n${prints}\n. "$(dirname "$0")/deploy.conf"\n`,
        "deploy.conf": "TARGET=staging\n",
      },
      ["scripts/deploy"],
    );
    expect(status).toMatchObject({ state: "completed", failure: { reason: "missing-beside" } });
  });

  it("gives no reason when nothing Infinitary made is named", async () => {
    const { status } = await failedRun(
      { "fails.sh": `#!/bin/sh\n${prints}\necho "no such file: /tmp/elsewhere" >&2\nexit 3\n` },
      ["scripts/fails.sh"],
    );
    expect(status).toEqual({ request: expect.any(String), state: "completed", exitCode: 3 });
  });
});

// Intent: INF-6315's approved plan - Copy value puts one secret's value on
// this computer's clipboard only after a fresh system confirmation, journals
// the copy before the value moves and refuses when it cannot, and keeps the
// value out of every answer and saved file (docs/secrets.md, "Copying a value").
describe("copying a value", () => {
  const reason = (label: string) => `Copy ${label} to this computer's clipboard.`;
  const shownOf = async (backend: ProtectedSecrets, ref = "staging-deploy") => {
    const entry = (await backend.metadata()).find((candidate) => candidate.ref === ref);
    if (!entry) throw new Error("no entry");
    return { version: entry.version, revision: entry.revision };
  };
  const journalKinds = (dir: string) =>
    readFileSync(join(dir, "history.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => (JSON.parse(line) as { entry: { kind: string } }).entry);

  it("confirms, journals the copy before the write and keeps the value out of every file", async () => {
    const asked: string[] = [];
    const { dir, backend } = await owner({
      authentication: {
        available: async () => true,
        confirm: async (said) => {
          asked.push(said);
          return true;
        },
      },
    });
    let given: Buffer | undefined;
    let journaledFirst: string[] = [];
    const result = await backend.copyValue(
      "staging-deploy",
      await shownOf(backend),
      reason,
      async (value) => {
        journaledFirst = journalKinds(dir).map((line) => line.kind);
        expect(value.toString()).toBe(TOKEN);
        given = value;
        return true;
      },
    );
    expect(result).toBe("copied");
    expect(asked).toEqual(["Copy Staging deploy token to this computer's clipboard."]);
    expect(journaledFirst.slice(-3)).toEqual(["requested", "approved", "consumed"]);
    // The opened value is zero-filled once the writer has it.
    expect(given?.every((byte) => byte === 0)).toBe(true);
    expect(backend.history().at(-1)).toMatchObject({
      secrets: ["staging-deploy"],
      state: "completed",
      approval: "local",
      copied: true,
    });
    expect(leaks(JSON.stringify([backend.history(), backend.exportHistory(), result]))).toBe(false);
    for (const file of readdirSync(dir)) {
      if (file.endsWith(".json") || file.endsWith(".jsonl"))
        expect(leaks(readFileSync(join(dir, file), "utf8"))).toBe(false);
    }
  });

  it("copies nothing when the confirmation is refused or fails", async () => {
    for (const confirm of [async () => false, async () => Promise.reject(new Error("cancelled"))]) {
      const { backend } = await owner({ authentication: { available: async () => true, confirm } });
      const write = vi.fn(async () => true);
      expect(await backend.copyValue("staging-deploy", await shownOf(backend), reason, write)).toBe(
        "refused",
      );
      expect(write).not.toHaveBeenCalled();
      expect(backend.history()).toEqual([]);
    }
  });

  it("refuses a value that changed since the row was read, before asking", async () => {
    const confirm = vi.fn(async () => true);
    const { backend } = await owner({ authentication: { available: async () => true, confirm } });
    const shown = await shownOf(backend);
    await backend.putSecret("staging-deploy", "Staging deploy token", Buffer.from(`${TOKEN}x`), {
      discoverable: true,
    });
    const write = vi.fn(async () => true);
    expect(await backend.copyValue("staging-deploy", shown, reason, write)).toBe("changed");
    expect(confirm).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses when the copy cannot be journaled", async () => {
    const { dir, backend } = await owner();
    const shown = await shownOf(backend);
    const realOpen = files.open;
    vi.spyOn(files, "open").mockImplementation(async (path, ...rest) => {
      if (String(path) === join(dir, "history.jsonl")) throw new Error("disk full");
      return realOpen(path, ...rest);
    });
    const write = vi.fn(async () => true);
    expect(await backend.copyValue("staging-deploy", shown, reason, write)).toBe("unavailable");
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses an entry the app keeps for itself", async () => {
    const { backend } = await owner();
    await backend.putSecret("app-sign-in", "Google sign-in", Buffer.from(TOKEN), {});
    const write = vi.fn(async () => true);
    expect(
      await backend.copyValue("app-sign-in", await shownOf(backend, "app-sign-in"), reason, write),
    ).toBe("unavailable");
    expect(write).not.toHaveBeenCalled();
  });

  it("ends the use unknown when the writer fails partway, and unavailable when it writes nothing", async () => {
    const { backend } = await owner();
    expect(
      await backend.copyValue("staging-deploy", await shownOf(backend), reason, async () => {
        throw new Error("clipboard went away");
      }),
    ).toBe("unknown");
    expect(backend.history().at(-1)).toMatchObject({ state: "unknown", copied: true });
    expect(
      await backend.copyValue("staging-deploy", await shownOf(backend), reason, async () => false),
    ).toBe("unavailable");
    expect(backend.history().at(-1)).toMatchObject({ state: "unavailable", copied: true });
  });
});

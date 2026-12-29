import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { promisify } from "node:util";
import { carryServices } from "../lib/carry.ts";
import { listFilesInside, readFileInside, writeFileInside } from "../lib/files.ts";
import { gitAddress } from "../lib/git.ts";
import { attachJournal, startWithJournal } from "../lib/journal.ts";
import {
  type DriverFacts,
  type EnvironmentSpec,
  requireShape,
  specDigest,
} from "../lib/protocol.ts";
import { type Bench, expect, failureOfCall, lineReader, until } from "./bench.ts";

export type Level = "core" | "inside" | "services";
export type Check = {
  id: string;
  level: Level;
  title: string;
  /** Whether the driver claims what this checks. Absent: every driver must pass it. */
  claimed?: (facts: DriverFacts) => boolean;
  run: (bench: Bench) => Promise<string | undefined>;
};

const run = promisify(execFile);
const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const source = (path: string) => readFile(new URL(path, import.meta.url), "utf8");
const ms = (from: number) => `${Math.round(performance.now() - from)} ms`;

/** Git on this side, with none of the person's own settings, hooks or helpers. */
async function git(folder: string, ...args: string[]): Promise<string> {
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
  const quiet = ["-c", "protocol.ext.allow=always", "-c", "core.hooksPath=/dev/null"];
  const who = ["-c", "user.name=kit", "-c", "user.email=kit@example.invalid"];
  const { stdout } = await run("git", ["-C", folder, ...quiet, ...who, ...args], { env });
  return stdout.trim();
}

/** Ends an exec process whose command has started a child: neither may run on. */
async function endsWithItsExec(bench: Bench, id: string): Promise<void> {
  const beat = "(while :; do echo beat; echo beat >>/tmp/beats; sleep 0.1; done) & sleep 600";
  const { child, ended } = await bench.start(id, ["sh", "-c", beat]);
  await lineReader(child.stdout as Readable)();
  child.kill("SIGTERM");
  const { failure } = await ended;
  expect(!failure, "an ended command was called the driver's failure");
  const count = await bench.sh(id, "wc -l </tmp/beats; sleep 0.5; wc -l </tmp/beats");
  const [before, after] = count.split("\n");
  expect(before === after, "what the command started is still running");
}

const WORKER_HOME = "/tmp/workenv-home";
const JOURNAL = "/tmp/workenv-journal";

async function putWorker(bench: Bench): Promise<void> {
  const put = async (path: string, content: string) => {
    await bench.sh(bench.shared.id, `mkdir -p ${WORKER_HOME} && cat >${path}`, { input: content });
  };
  await put(`${WORKER_HOME}/worker.sh`, await source("./worker.sh"));
  await put(`${WORKER_HOME}/attach.sh`, await source("../helpers/attach.sh"));
  await put(`${WORKER_HOME}/relay.sh`, await source("../helpers/relay.sh"));
  const task = { id: "task-1", instructions: "Say each step, then stop.", grants: [] };
  requireShape(task, "task.schema.json", "task");
  await put(`${WORKER_HOME}/task.json`, JSON.stringify(task));
}

const WORKER_VALUES = {
  WORKENV_TASK: `${WORKER_HOME}/task.json`,
  WORKENV_HOME: WORKER_HOME,
};
const workerCommand = (command: string) => [
  "sh",
  "-c",
  `${Object.entries(WORKER_VALUES)
    .map(([name, value]) => `export ${name}=${value}`)
    .join("; ")}; ${command}`,
];

type Message = {
  id?: string | number;
  method?: string;
  params?: { update?: { content: { text: string } } };
  result?: { stopReason?: string };
};
const REQUESTS = [
  { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } },
  { jsonrpc: "2.0", id: 2, method: "session/new", params: { cwd: "/", mcpServers: [] } },
  { jsonrpc: "2.0", id: 3, method: "session/prompt", params: { sessionId: "s1", prompt: [] } },
];
const ALLOW = {
  jsonrpc: "2.0",
  id: "ask",
  result: { outcome: { outcome: "selected", optionId: "allow" } },
};
const MESSAGES = 32;
const DROP_AFTER = 11;

/** The stand-in's whole conversation, worked out from worker.sh's own list of what it sends. */
function expectConversation(messages: readonly Message[]): void {
  const told = messages.map(
    ({ id, method, params }) =>
      params?.update?.content.text ?? (method ? `asks ${id}` : `answers ${id}`),
  );
  const steps = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, index) => `step ${from + index}`);
  const whole = [
    "answers 1",
    "answers 2",
    ...steps(1, 17),
    "asks ask",
    ...steps(18, 28),
    "answers 3",
  ];
  expect(whole.length === MESSAGES, "the kit's own list is wrong");
  expect(told.join() === whole.join(), `the conversation was ${told.join(", ")}`);
}

const numbered: Check[] = [
  {
    id: "1",
    level: "core",
    title: "Create an environment and run a first command",
    async run(bench) {
      const from = performance.now();
      const spec = bench.spec();
      const environment = await bench.create(spec);
      const { id } = environment;
      bench.shared = environment;
      expect(
        (await bench.sh(id, "echo hello")) === "hello",
        "the command's output was not its own",
      );
      const took = ms(from);
      expect(environment.state === "ready", `its state is ${environment.state}`);
      expect(environment.owner === bench.owner, "it names another owner");
      expect(environment.specDigest === specDigest(spec), "its spec digest is wrong");
      expect(
        (await bench.sh(id, "pwd")) === environment.workspace.path,
        "a command does not start in the workspace",
      );
      return `${took} from create to the first command's end`;
    },
  },
  {
    id: "2",
    level: "core",
    title: "Run a command 15 times and record the delay",
    async run(bench) {
      const delays: number[] = [];
      for (let turn = 0; turn < 15; turn++) {
        const from = performance.now();
        await bench.sh(bench.shared.id, "true");
        delays.push(performance.now() - from);
      }
      delays.sort((a, b) => a - b);
      return `median ${Math.round(delays[7] as number)} ms`;
    },
  },
  {
    id: "3",
    level: "core",
    title: "Return the exit code, with output apart from errors",
    async run(bench) {
      const ran = await bench.run(bench.shared.id, ["sh", "-c", "echo out; echo err >&2; exit 37"]);
      expect(ran.code === 37, `the exit code was ${ran.code}`);
      expect(ran.stdout === "out\n", `the output was ${JSON.stringify(ran.stdout)}`);
      expect(ran.stderr === "err\n", `the errors were ${JSON.stringify(ran.stderr)}`);
      expect(!ran.failure, "the command's own failure was called the driver's");
      const missing = await bench.run(bench.shared.id, ["no-such-command"]);
      expect(missing.code === 127, `a missing command gave ${missing.code}`);
      expect(!missing.failure, "a missing command was called the driver's failure");
      const words = ["printf", "%s|", "a b", "$HOME", "'", '"', "", "\n", "-n", "é"];
      const said = await bench.run(bench.shared.id, words);
      const sent = words.slice(2).map((word) => `${word}|`);
      expect(said.stdout === sent.join(""), "a command's words were changed on the way");
      return undefined;
    },
  },
  {
    id: "4",
    level: "core",
    title: "Write a file inside",
    async run(bench) {
      const words = "one line\nand another, with é\n";
      await bench.sh(bench.shared.id, "cat >written.txt", { input: words });
      const { stdout } = await bench.run(bench.shared.id, ["cat", "written.txt"]);
      expect(stdout === words, "the file's content differs");
      return undefined;
    },
  },
  {
    id: "5",
    level: "core",
    title: "Read a 1 MiB file back with the same digest",
    async run(bench) {
      const { id } = bench.shared;
      const digest = await bench.sh(
        id,
        "head -c 1048576 /dev/urandom >big.bin && sha256sum big.bin | cut -d ' ' -f 1",
      );
      const from = performance.now();
      const { child, ended } = await bench.start(id, ["cat", "big.bin"]);
      const chunks: Buffer[] = [];
      for await (const chunk of child.stdout as Readable) chunks.push(chunk);
      await ended;
      const read = Buffer.concat(chunks);
      const took = ms(from);
      expect(read.length === 2 ** 20, `${read.length} bytes came back`);
      expect(sha256(read) === digest, "the digest differs");
      return took;
    },
  },
  {
    id: "6",
    level: "core",
    title: "Bring a workspace in by git over the stream",
    async run(bench) {
      const folder = await mkdtemp(join(tmpdir(), "workenv-kit-"));
      try {
        await git(folder, "init", "--quiet", "--initial-branch=main");
        await writeFile(join(folder, "seed.bin"), randomBytes(300_000));
        await git(folder, "add", ".");
        await git(folder, "commit", "--quiet", "--message=seed");
        await bench.sh(bench.shared.id, "git init --quiet repo");
        await git(
          folder,
          "push",
          "--quiet",
          gitAddress(bench.driver, bench.shared.id, "repo"),
          "main:refs/heads/work",
        );
        await bench.sh(bench.shared.id, "cd repo && git checkout --quiet work");
        const inside = await bench.sh(
          bench.shared.id,
          "sha256sum <repo/seed.bin | cut -d ' ' -f 1",
        );
        expect(
          inside === sha256(await readFile(join(folder, "seed.bin"))),
          "the file differs inside",
        );
        return undefined;
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
  },
  {
    id: "7",
    level: "inside",
    title: "Hold a worker session that asks one permission question",
    claimed: (facts) => facts.capabilities.exec.liveInput,
    async run(bench) {
      const { id } = bench.shared;
      await putWorker(bench);
      const from = performance.now();
      const { child, ended } = await bench.start(
        id,
        workerCommand(`exec sh ${WORKER_HOME}/worker.sh`),
      );
      const input = child.stdin as Writable;
      const line = lineReader(child.stdout as Readable);
      for (const request of REQUESTS) input.write(`${JSON.stringify(request)}\n`);
      const messages: Message[] = [];
      while (messages.length < MESSAGES) {
        const message: Message = JSON.parse(await line());
        messages.push(message);
        if (message.id === "ask") input.write(`${JSON.stringify(ALLOW)}\n`);
      }
      const took = ms(from);
      expectConversation(messages);
      expect((await ended).code === 0, "the worker did not end well");
      const result = JSON.parse(await bench.sh(id, `cat ${WORKER_HOME}/result.json`));
      requireShape(result, "result.schema.json", "result");
      expect(result.state === "completed", `the result's state is ${result.state}`);
      return took;
    },
  },
  {
    id: "8",
    level: "core",
    title: "Fetch the result as a git commit over the stream",
    async run(bench) {
      const { id } = bench.shared;
      const who = "-c user.name=worker -c user.email=worker@example.invalid";
      const head = await bench.sh(
        id,
        `git init --quiet done && cd done && echo result >result.txt && git add . &&
        git ${who} commit --quiet --message=result && git branch work/task-1 && git rev-parse HEAD`,
      );
      const folder = await mkdtemp(join(tmpdir(), "workenv-kit-"));
      try {
        await git(folder, "init", "--quiet");
        const ref = "refs/workenv/task-1";
        await git(
          folder,
          "fetch",
          "--quiet",
          gitAddress(bench.driver, id, "done"),
          `work/task-1:${ref}`,
        );
        expect((await git(folder, "rev-parse", ref)) === head, "another commit arrived");
        expect((await git(folder, "show", `${ref}:result.txt`)) === "result", "its file differs");
        return undefined;
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
  },
  {
    id: "9",
    level: "inside",
    title: "Drop the stream mid-session, attach again, and see every message once and in order",
    claimed: (facts) => facts.capabilities.exec.liveInput,
    async run(bench) {
      const { id } = bench.shared;
      await putWorker(bench);
      const start = bench.starter(id);
      const worker = workerCommand(`exec sh ${WORKER_HOME}/worker.sh ${JOURNAL}`);
      await startWithJournal(start, JOURNAL, worker);

      const messages: Message[] = [];
      const place = { helper: `${WORKER_HOME}/attach.sh`, folder: JOURNAL };
      const attach = async (last: number, answers: readonly object[]) => {
        const stream = await attachJournal(start, place, messages.length);
        for (const answer of answers) stream.send(answer);
        for await (const { message } of stream.frames) {
          messages.push(message);
          if (message.id === "ask") stream.send(ALLOW);
          if (messages.length === last) break;
        }
        await stream.detach();
      };
      await attach(DROP_AFTER, REQUESTS);
      await attach(MESSAGES, []);
      expectConversation(messages);
      return `dropped after message ${DROP_AFTER}, all ${MESSAGES} once and in order`;
    },
  },
  {
    id: "10",
    level: "services",
    title: "Reach one of the orchestrator's services from inside",
    claimed: (facts) => facts.capabilities.exec.liveInput,
    async run(bench) {
      const { id } = bench.shared;
      await putWorker(bench);
      const page = randomBytes(150_000).toString("base64");
      const server = createServer((_request, response) => response.end(page));
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address() as AddressInfo;
      const relay = async (service: string, inside: number) => {
        const { child, ended } = await bench.start(id, [
          "sh",
          `${WORKER_HOME}/relay.sh`,
          service,
          String(inside),
        ]);
        const streams = { output: child.stdout as Readable, input: child.stdin as Writable };
        const carried = carryServices(streams, { page: port });
        return async () => {
          child.kill("SIGTERM");
          await Promise.all([ended, carried]);
        };
      };
      const stops = await Promise.all([relay("page", 8791), relay("not-granted", 8792)]);
      try {
        const listening = async () =>
          (await bench.run(id, ["sh", "-c", "nc -z 127.0.0.1 8791 && nc -z 127.0.0.1 8792"]))
            .code === 0;
        await until(listening, 10, "the relay's port");
        const get = (inside: number) => `wget -q -T 10 -O - http://127.0.0.1:${inside}/`;
        const digests = await bench.sh(
          id,
          `${get(8791)} | sha256sum >one & ${get(8791)} | sha256sum >two; wait; cat one two | cut -d ' ' -f 1`,
        );
        expect(
          digests === `${sha256(page)}\n${sha256(page)}`,
          "the service's answer differs inside",
        );
        const other = await bench.run(id, ["sh", "-c", get(8792)]);
        expect(other.code !== 0 && other.stdout === "", "a service nobody granted answered");
        return "two connections at once, and a service without a grant stayed closed";
      } finally {
        await Promise.all(stops.map((stop) => stop()));
        server.close();
      }
    },
  },
];

const last: Check = {
  id: "11",
  level: "core",
  title: "Find the environment by owner, then destroy it",
  async run(bench) {
    const { id } = bench.shared;
    const again = bench.connect();
    try {
      await again.request("initialize", { protocolVersion: "0.1" });
      const { environments } = await again.request("environment/list", { owner: bench.owner });
      expect(
        environments.some((one) => one.id === id),
        "a new connection does not find it",
      );
      await again.request("environment/destroy", { id, owner: bench.owner });
      // A caller that lost the first answer asks again.
      await again.request("environment/destroy", { id, owner: bench.owner });
      const left = await again.request("environment/list", { owner: bench.owner });
      expect(!left.environments.some((one) => one.id === id), "it is still listed");
    } finally {
      await again.close();
    }
    const ran = await bench.run(id, ["true"]);
    expect(ran.failure, "a command still runs in it");
    return undefined;
  },
};

/** Every request the driver's own facts say it cannot meet, and the field that must be named. */
function beyond(bench: Bench): [string, Partial<EnvironmentSpec>][] {
  const { platforms, isolation, capabilities } = bench.facts;
  const has = (os: string, arch: string) =>
    platforms.some((one) => one.os === os && one.arch === arch);
  const all: [boolean, string, Partial<EnvironmentSpec>][] = [
    [true, "resources.cpus", { resources: { cpus: 100_000 } }],
    [true, "resources.memoryMiB", { resources: { memoryMiB: 1_000_000_000 } }],
    [!capabilities.disk, "resources.diskMiB", { resources: { diskMiB: 10_240 } }],
    [!capabilities.base.includes("template"), "base.template", { base: { template: "any" } }],
    [!capabilities.base.includes("vmImage"), "base.vmImage", { base: { vmImage: "any" } }],
    [
      !capabilities.base.includes("devcontainer"),
      "base.devcontainer",
      { base: { devcontainer: "." } },
    ],
    [!capabilities.egress.includes("none"), "network.egress", { network: { egress: "none" } }],
    [
      !capabilities.egress.includes("allow"),
      "network.egress",
      { network: { egress: { allow: ["example.com"] } } },
    ],
    [isolation !== "vm", "isolation", { isolation: "vm" }],
    [isolation === "none", "isolation", { isolation: "container" }],
    [capabilities.lease === "none", "lease", { lease: { seconds: 60 } }],
    [!has("windows", "amd64"), "platform.os", { platform: { os: "windows" } }],
    [!has("macos", "arm64"), "platform.os", { platform: { os: "macos" } }],
    [
      !capabilities.workspace.includes("shared"),
      "workspace.mode",
      { workspace: { mode: "shared", source: tmpdir() } },
    ],
    [
      capabilities.workspace.includes("shared"),
      "workspace.source",
      { workspace: { mode: "shared", source: join(tmpdir(), randomUUID()) } },
    ],
    [!capabilities.folders, "folders", { folders: [{ path: "/more", source: tmpdir() }] }],
    [
      capabilities.folders === true,
      "folders.0.source",
      { folders: [{ path: "/more", source: join(tmpdir(), randomUUID()) }] },
    ],
  ];
  return all.filter(([cannot]) => cannot).map(([, field, more]) => [field, more]);
}

const rules: Check[] = [
  {
    id: "create-once",
    level: "core",
    title: "The same id gives the same environment, and never a second one",
    async run(bench) {
      const id = randomUUID();
      const spec = bench.spec(
        bench.facts.capabilities.setup ? { setup: ["echo ran >>/tmp/setup-ran"] } : {},
      );
      const second = bench.connect();
      try {
        await second.request("initialize", { protocolVersion: "0.1" });
        await Promise.all([bench.create(spec, id), bench.create(spec, id)]);
        await bench.sh(id, "echo kept >/tmp/kept");
        const again = await second.request("environment/create", { id, spec });
        expect(again.id === id && again.state === "ready", "a repeat gave something else");
      } finally {
        await second.close();
      }
      expect((await bench.sh(id, "cat /tmp/kept")) === "kept", "a repeat made it anew");
      if (spec.setup)
        expect((await bench.sh(id, "cat /tmp/setup-ran")) === "ran", "setup ran twice");
      expect(
        (await bench.list()).filter((one) => one.id === id).length === 1,
        "it is listed twice",
      );
      const other = bench.spec({ resources: { cpus: 1, memoryMiB: 600 } });
      const failure = await failureOfCall(
        bench.create(other, id),
        "another spec under the same id",
      );
      expect(failure.kind === "spec", `it was called a ${failure.kind} failure`);
      return undefined;
    },
  },
  {
    id: "owner-only",
    level: "core",
    title: "List and destroy reach only the owner's own, and nothing beside it stops",
    async run(bench) {
      const other = bench.otherOwner();
      const [mine, theirs] = await Promise.all([
        bench.create(bench.spec()),
        bench.create(bench.spec({ labels: { owner: other } })),
      ]);
      const listed = await bench.list();
      expect(
        listed.some(({ id }) => id === mine.id),
        "the owner's own is not listed",
      );
      expect(!listed.some(({ id }) => id === theirs.id), "another owner's is listed");
      const failure = await failureOfCall(bench.destroy(theirs.id), "destroying another owner's");
      expect(failure.kind === "spec", `it was called a ${failure.kind} failure`);
      await bench.destroy(mine.id);
      await bench.sh(theirs.id, "true");
      return undefined;
    },
  },
  {
    id: "no-start-after-destroy",
    level: "core",
    title: "Nothing starts a destroyed id again",
    async run(bench) {
      const id = randomUUID();
      const creating = bench.create(bench.spec(), id).then(
        () => undefined,
        () => undefined,
      );
      await bench.destroy(id);
      await creating;
      const failure = await failureOfCall(bench.create(bench.spec(), id), "create after destroy");
      expect(failure.kind === "spec", `it was called a ${failure.kind} failure`);
      expect(!(await bench.list()).some((one) => one.id === id), "it is listed");
      return "destroyed while its create was still running";
    },
  },
  {
    id: "refuse-by-name",
    level: "core",
    title: "A field the driver cannot honor is refused by name, and nothing is created",
    async run(bench) {
      const cases = beyond(bench);
      await Promise.all(
        cases.map(async ([field, more]) => {
          const id = randomUUID();
          const spec = bench.spec(more);
          const failure = await failureOfCall(bench.create(spec, id), field);
          expect(failure.kind === "spec", `${field} was called a ${failure.kind} failure`);
          expect(failure.field === field, `${field} was refused as ${failure.field}`);
          expect(!(await bench.list()).some((one) => one.id === id), `${field} left one behind`);
        }),
      );
      return cases.map(([field]) => field).join(", ");
    },
  },
  {
    id: "size-enforced",
    level: "core",
    title: "The environment is held to the size the driver reports",
    async run(bench) {
      const asked = { cpus: 1, memoryMiB: 700 };
      const { id, size } = await bench.create(bench.spec({ resources: asked }));
      expect(
        size.cpus >= asked.cpus && size.memoryMiB >= asked.memoryMiB,
        "it reports less than asked",
      );
      const [cpus, memory] = (
        await bench.sh(
          id,
          `cat /sys/fs/cgroup/cpu.max 2>/dev/null | awk '{ print $1 == "max" ? 1e9 : $1 / $2 }' | grep . || nproc
          { cat /sys/fs/cgroup/memory.max 2>/dev/null; awk '/MemTotal/ { printf "%.0f\\n", $2 * 1024 }' /proc/meminfo; } | grep -v max | sort -n | head -n 1`,
        )
      )
        .split("\n")
        .map(Number) as [number, number];
      const processors = Math.min(cpus, Number(await bench.sh(id, "nproc")));
      expect(processors <= size.cpus, `it may use ${processors} processors`);
      expect(memory <= size.memoryMiB * 2 ** 20, `it may use ${memory} bytes`);
      return `${size.cpus} processors and ${size.memoryMiB} MiB`;
    },
  },
  {
    id: "paid-lease",
    level: "core",
    title: "A paid environment is refused without a lease",
    claimed: (facts) => facts.capabilities.paid,
    async run(bench) {
      expect(
        ["environment", "provider"].includes(bench.facts.capabilities.lease),
        "its lease would end with the driver",
      );
      const { lease: _, ...spec } = bench.spec();
      const failure = await failureOfCall(bench.create(spec), "a paid environment without a lease");
      expect(failure.field === "lease", `it was refused as ${failure.field}`);
      return undefined;
    },
  },
  {
    id: "exec-variable",
    level: "core",
    title: "A command's variable reaches it and is on no command line or in what the driver tells",
    async run(bench) {
      const { id } = bench.shared;
      const secret = randomUUID();
      const said = await bench.sh(
        id,
        'printf %s "$KIT_TOKEN" | sha256sum | cut -d " " -f 1; cat /proc/[0-9]*/cmdline | tr "\\0" " "',
        { values: { KIT_TOKEN: secret } },
      );
      expect(said.startsWith(sha256(secret)), "the command did not get the value");
      expect(!said.includes(secret), "the value is on a command line inside");
      const after = await bench.sh(id, "env");
      expect(!after.includes("KIT_TOKEN"), "the next command has it too");
      const told = await bench.connection.request("environment/get", { id });
      expect(!JSON.stringify(told).includes(secret), "the driver tells the value");
      return undefined;
    },
  },
  {
    id: "exec-end",
    level: "core",
    title:
      "Ending the exec process ends the command, and closing its input ends the command's input",
    async run(bench) {
      const { id } = bench.shared;
      expect((await bench.sh(id, "wc -c", { input: "12345" })) === "5", "its input did not end");
      await endsWithItsExec(bench, id);
      return undefined;
    },
  },
  {
    id: "live-input",
    level: "core",
    title: "Input reaches a command while it runs, byte for byte",
    claimed: (facts) => facts.capabilities.exec.liveInput,
    async run(bench) {
      const { child, ended } = await bench.start(bench.shared.id, ["cat"]);
      const input = child.stdin as Writable;
      const output = child.stdout as Readable;
      const bytes = Buffer.from(Array.from({ length: 256 }, (_, index) => index));
      for (let turn = 0; turn < 3; turn++) {
        input.write(bytes);
        const back: Buffer[] = [];
        while (Buffer.concat(back).length < bytes.length) {
          back.push(
            output.read() ??
              (await new Promise((resolve) =>
                output.once("readable", () => resolve(Buffer.alloc(0))),
              )),
          );
        }
        expect(Buffer.concat(back).equals(bytes), "the bytes changed");
      }
      input.end();
      expect((await ended).code === 0, "it did not end with its input");
      return undefined;
    },
  },
  {
    id: "network-none",
    level: "core",
    title: "An environment asked to have no network has none",
    claimed: (facts) => facts.capabilities.egress.includes("none"),
    async run(bench) {
      const { id, egress } = await bench.create(bench.spec({ network: { egress: "none" } }));
      expect(egress === "none", "it reports a network");
      const others = await bench.sh(
        id,
        'ls /sys/class/net | while read -r one; do cat /sys/class/net/$one/flags /dev/null | sed "s/^/$one /"; done',
      );
      const up = others
        .split("\n")
        .map((line) => line.split(" ") as [string, string])
        .filter(([name, flags]) => name !== "lo" && (Number(flags) & 1) === 1);
      expect(up.length === 0, `${up.map(([name]) => name).join(", ")} is up`);
      const routes = await bench.sh(id, "tail -n +2 /proc/net/route");
      expect(routes === "", "it has a route out");
      return undefined;
    },
  },
  {
    id: "workspace-shared",
    level: "core",
    title: "A shared workspace is the host's folder, in both directions, and that folder alone",
    claimed: (facts) => facts.capabilities.workspace.includes("shared"),
    async run(bench) {
      const parent = await mkdtemp(join(tmpdir(), "workenv kit "));
      const folder = join(parent, "shared");
      try {
        await run("mkdir", [folder]);
        await writeFile(join(folder, "outside.txt"), "from outside");
        await writeFile(join(parent, "beside.txt"), "not shared");
        const { id } = await bench.create(
          bench.spec({ workspace: { mode: "shared", path: "/work", source: folder } }),
        );
        expect(
          (await bench.sh(id, "cat outside.txt")) === "from outside",
          "the file is not inside",
        );
        await bench.sh(id, "printf 'from inside' >inside.txt");
        const back = await readFile(join(folder, "inside.txt"), "utf8");
        expect(back === "from inside", "the file inside did not come out");
        expect(
          (await bench.run(id, ["cat", "/work/../beside.txt"])).code !== 0,
          "its parent is shared",
        );
        await bench.sh(id, "rm inside.txt");
        // Its commands can run as another user than an environment's without a share.
        await endsWithItsExec(bench, id);
        await bench.destroy(id);
        expect(
          (await readFile(join(folder, "outside.txt"), "utf8")) === "from outside",
          "destroy took it",
        );
        return undefined;
      } finally {
        await rm(parent, { recursive: true, force: true });
      }
    },
  },
  {
    id: "folders",
    level: "core",
    title:
      "Each further folder is the host's own at its path, and what is written there is the person's",
    claimed: (facts) => facts.capabilities.folders === true,
    async run(bench) {
      const parent = await mkdtemp(join(tmpdir(), "workenv kit "));
      // The host's own paths, spaces included, as an orchestrator that keeps its paths asks for.
      const folders = ["first", "second one"].map((name) => join(parent, name));
      try {
        for (const folder of folders) {
          await run("mkdir", [folder]);
          await writeFile(join(folder, "outside.txt"), folder);
        }
        await writeFile(join(parent, "beside.txt"), "not shared");
        const { id } = await bench.create(
          bench.spec({ folders: folders.map((folder) => ({ path: folder, source: folder })) }),
        );
        const person = (await stat(parent)).uid;
        for (const folder of folders) {
          const read = await bench.run(id, ["cat", join(folder, "outside.txt")]);
          expect(read.stdout === folder, `${folder} is not inside`);
          const made = join(folder, "made", "inside.txt");
          await bench.sh(id, `mkdir '${join(folder, "made")}' && echo inside >'${made}'`);
          expect((await readFile(made, "utf8")) === "inside\n", "the file did not come out");
          expect((await stat(made)).uid === person, "a file from inside is not the person's");
        }
        const beside = await bench.run(id, ["cat", join(parent, "beside.txt")]);
        expect(beside.code !== 0, "their parent is shared");
        await bench.sh(id, "echo written >here.txt && test -w ~");
        await bench.destroy(id);
        for (const folder of folders) {
          const left = await readFile(join(folder, "outside.txt"), "utf8");
          expect(left === folder, "destroy took it");
        }
        return undefined;
      } finally {
        await rm(parent, { recursive: true, force: true });
      }
    },
  },
  {
    id: "lease",
    level: "core",
    title: "A lease ends the environment unless renewed, with no driver running",
    claimed: (facts) => ["environment", "provider"].includes(facts.capabilities.lease),
    async run(bench) {
      const seconds = 6;
      const renews = bench.facts.capabilities.methods.includes("lease/renew");
      const spec = bench.spec({ lease: { seconds } });
      const [left, renewed] = await Promise.all([bench.create(spec), bench.create(spec)]);
      expect(left.leaseEndsAt && renewed.leaseEndsAt, "it does not say when the lease ends");
      const ready = async (id: string) =>
        (await bench.list()).some((one) => one.id === id && one.state === "ready");
      let renewing: Promise<unknown> | undefined;
      const renew = () => {
        renewing = bench.connection.request("lease/renew", { id: renewed.id, owner: bench.owner });
        renewing.catch(() => {});
      };
      const timer = renews ? setInterval(renew, 1500) : undefined;
      try {
        await until(async () => !(await ready(left.id)), seconds + 10, "the end of the lease");
        await renewing;
        if (renews) expect(await ready(renewed.id), "a renewed lease ended too");
      } finally {
        clearInterval(timer);
      }
      return renews ? "one left to end, one renewed" : "one left to end";
    },
  },
  {
    id: "files",
    level: "core",
    title:
      "Files of any bytes and any name read back as they were written, over the exec face alone",
    async run(bench) {
      const start = bench.starter((await bench.create(bench.spec())).id);
      const every = Buffer.from(Array.from({ length: 256 }, (_, index) => index));
      const files = new Map([
        ["/tmp/kit-files/every byte", every],
        ["/tmp/kit-files/-n é '$HOME\"", randomBytes(300_000)],
        ["/tmp/kit-files/deep/er/empty", Buffer.alloc(0)],
      ]);
      for (const [path, bytes] of files) await writeFileInside(start, path, bytes);
      for (const [path, bytes] of files) {
        const back = await readFileInside(start, path);
        expect(Buffer.isBuffer(back) && back.equals(bytes), `${path} came back changed`);
      }
      const listed = [...(await listFilesInside(start, ["/tmp/kit-files", "/no-such"])).keys()];
      expect(listed.sort().join() === [...files.keys()].sort().join(), `it lists ${listed}`);
      expect((await readFileInside(start, "/no-such")) === "missing", "a missing file was read");
      return undefined;
    },
  },
  {
    id: "start",
    level: "core",
    title: "A stopped environment starts again with its files",
    claimed: ({ capabilities }) =>
      capabilities.methods.includes("environment/start") && capabilities.lease !== "none",
    async run(bench) {
      const seconds = 4;
      const { id } = await bench.create(bench.spec({ lease: { seconds } }));
      await bench.sh(id, "echo kept >kept.txt");
      const state = async () => (await bench.connection.request("environment/get", { id })).state;
      await until(async () => (await state()) === "stopped", seconds + 15, "the end of the lease");
      const { owner } = bench;
      const again = await bench.connection.request("environment/start", { id, owner });
      expect(again.state === "ready", `its state is ${again.state}`);
      expect((await bench.sh(id, "cat kept.txt")) === "kept", "its file is gone");
      return undefined;
    },
  },
  {
    id: "whose-failure",
    level: "core",
    title: "A command that could not run is told apart from one that failed",
    async run(bench) {
      const { failure } = await bench.run(randomUUID(), ["true"]);
      expect(failure, "an exec in no environment gave no failure");
      requireShape(failure, "driver.schema.json#/$defs/failure", "failure");
      const spec = bench.spec({
        base: { image: bench.image.replace(/@.*|:[^/:]*$|$/, `@sha256:${"0".repeat(64)}`) },
      });
      if (bench.facts.capabilities.base.includes("image")) {
        const missing = await failureOfCall(bench.create(spec), "an image nobody has");
        expect(missing.kind !== "task", "a missing image was called the task's failure");
      }
      return undefined;
    },
  },
];

/** Check 1 makes the environment that the shared checks use, and check 11 destroys it. */
const USES_SHARED = new Set(["exec-variable", "exec-end", "live-input"]);
export const FIRST = numbered[0] as Check;
export const SHARED = [...numbered.slice(1), ...rules.filter(({ id }) => USES_SHARED.has(id))];
export const LAST = last;
export const APART = rules.filter(({ id }) => !USES_SHARED.has(id));
export const ALL = [...numbered, last, ...rules];

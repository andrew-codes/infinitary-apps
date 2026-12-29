import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { join, relative, resolve } from "node:path";
import { text } from "node:stream/consumers";
import type { LoadDemand } from "@shared/load";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  containersHere,
  freePort,
  gitRouteHere,
  RUNTIME_HERE,
} from "../../../tests/helpers/containersHere";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ContainerDriver } from "../../../worker-environments/drivers/container/driver.ts";
import { carryServices } from "../../../worker-environments/lib/carry.ts";
import { configureGitRoute } from "../hostEnv";
import { LoadLine } from "../placed/loadLine";
import { readProcesses } from "../placed/processResources";
import { computerEnvironments } from "./computerEnvironments";
import { inProcess } from "./containerDriver";
import { DriverHost } from "./driverHost";
import { gitCarrier } from "./gitCarrier";
import { RelayInside } from "./relayInside";
import { TaskEnvironments, type TaskEnvironmentsOptions } from "./taskEnvironments";

/**
 * A task's container from open to close (INF-18976: every crew command enters
 * it, git crosses with no key inside, its size is counted once, and a close
 * destroys only its own). The driver is the real one over a runtime kept in
 * memory, and its exec face runs each command on this computer, so inside
 * and outside are one place here; the kit and the container journey hold the
 * rest against real runtimes.
 */

let root: string;
let here: ReturnType<typeof containersHere>;
let computer: typeof here.computer;
let endpoint: Server;
let asked: { authorization: string | undefined; url: string | undefined }[];
let port: number;
let opened: TaskEnvironments[];

beforeEach(async () => {
  root = realpathSync(scratchDir("task-environments-"));
  here = containersHere(root);
  computer = here.computer;
  opened = [];
  asked = [];
  // Its own answer is what it was sent, as a push's pack goes up and a fetch's comes down.
  endpoint = createServer((incoming, outgoing) => {
    asked.push({ authorization: incoming.headers.authorization, url: incoming.url });
    incoming.pipe(outgoing);
  });
  await new Promise<void>((done) => endpoint.listen(0, "127.0.0.1", done));
  port = (endpoint.address() as AddressInfo).port;
  writeFileSync(join(root, "key"), "the-tasks-key\n");
});

afterEach(async () => {
  for (const one of opened) one.dispose();
  configureGitRoute(undefined);
  endpoint.closeAllConnections();
  await new Promise((done) => endpoint.close(done));
});

const RUNTIME = RUNTIME_HERE;

const hostOf = (stateDir: string, owner: string) => here.hostOf(stateDir, owner);

function environments(more: Partial<TaskEnvironmentsOptions> = {}): TaskEnvironments {
  const made = new TaskEnvironments({ ...here.options, ...more });
  opened.push(made);
  return made;
}

/** A task with its folders, one of them named as a person's folder can be. */
function task(taskId: string) {
  const taskFolder = join(root, taskId);
  const cwd = join(taskFolder, "working copy");
  const temp = join(taskFolder, "it's temporary");
  for (const folder of [cwd, temp]) mkdirSync(folder, { recursive: true });
  return { taskId, runtime: RUNTIME, cwd, folders: [temp] };
}

async function run(
  enter: string,
  command: string,
  cwd: string,
  env: Record<string, string> = {},
): Promise<{ code: number | null; out: string; errors: string }> {
  const child = spawn(enter, ["-c", command], {
    cwd,
    env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1", ...env },
  });
  const code = new Promise<number | null>((done) => child.once("close", done));
  const [out, errors] = await Promise.all([text(child.stdout), text(child.stderr)]);
  return { code: await code, out, errors };
}

/** Whether git's relay listens, as a command inside would find. */
function relayAnswers(at: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect(at, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.once("error", () => done(false));
  });
}

describe.skipIf(process.platform === "win32")("a task's container", () => {
  let relayPort: number;

  beforeEach(async () => {
    relayPort = await freePort();
    gitRouteHere(relayPort, join(root, "key"));
  });

  it("runs a command where its shell stood, with its words, output and exit code unchanged", async () => {
    const one = task("t1");
    const { enter } = await environments().open(one);
    const command = `pwd; printf '%s\n' "it's" 'a "quoted" $HOME'; echo oops >&2; exit 7`;
    const { code, out, errors } = await run(enter, command, one.folders[0] as string);
    expect(out).toBe(`${one.folders[0]}\nit's\na "quoted" $HOME\n`);
    expect(errors).toBe("oops\n");
    expect(code).toBe(7);
  });

  // INF-18983: a protected run starts inside, "and never starts it on the computer instead".
  it("starts the app's own program with a value no command line holds, or nothing at all where the environment is not open", async () => {
    const one = task("t1");
    const { taskId } = one;
    const tasks = environments({ runsInside: (id) => id === taskId });
    await expect(tasks.insideOf(taskId)).rejects.toThrow("gone");
    expect(await tasks.insideOf("in-a-working-copy")).toBeUndefined();
    await tasks.open(one);
    const inside = await tasks.insideOf(taskId);
    expect(inside).toEqual({ name: "Docker", exec: expect.any(Function) });
    const run = await inside?.exec(["/bin/sh", "-c", 'printf %s "$KEY"'], {
      KEY: "an invented value",
    });
    expect(await text(run?.child.stdout as NodeJS.ReadableStream)).toBe("an invented value");
    expect(run?.child.spawnargs.join(" ")).not.toContain("an invented value");
  });

  it("lets the commit's name and git's settings cross, and never the app's channel, a key or a sign-in", async () => {
    const one = task("t1");
    const { enter } = await environments().open(one);
    await run(enter, "true", one.cwd, {
      GIT_AUTHOR_NAME: "A Person",
      INFINITARY_AXI_ADDRESS: "127.0.0.1:1",
      INFINITARY_AXI_KEY: "/somewhere",
      INFINITARY_GIT_KEY: join(root, "key"),
      ANTHROPIC_API_KEY: "a sign-in",
    });
    const lines = readFileSync(join(root, "state", `${RUNTIME}.crossed`), "utf8")
      .trim()
      .split("\n");
    const crossed = (lines.at(-1) ?? "").trim().split(" ").sort();
    expect(crossed).toEqual(["GIT_AUTHOR_NAME", "GIT_CONFIG_PARAMETERS", "GIT_TERMINAL_PROMPT"]);
    const { out } = await run(enter, "git config --get-regexp 'url|credential'", one.cwd);
    expect(out).toBe(
      `url.http://127.0.0.1:${relayPort}/forge/github.com/.insteadof https://github.com/\n`,
    );
  });

  it("is found again after the app restarts, and is replaced once it has gone", async () => {
    const one = task("t1");
    const before = environments();
    await before.open(one);
    const [first] = [...computer.containers.keys()];
    before.dispose();
    await environments().open(one);
    expect([...computer.containers.keys()]).toEqual([first]);

    computer.containers.clear();
    const { enter } = await environments().open(one);
    const [second] = [...computer.containers.keys()];
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    expect((await run(enter, "echo inside", one.cwd)).out).toBe("inside\n");
  });

  it("goes with its task's close, which leaves every other task's and program's container", async () => {
    const mine = task("t1");
    const other = task("t2");
    const here = environments();
    await here.open(mine);
    const [gone] = [...computer.containers.keys()];
    await here.open(other);
    const theirs = new ContainerDriver(computer.runtime("another program"), computer.ledger());
    await theirs.create("t1", {
      base: { image: "debian:12" },
      network: { egress: "open" },
      workspace: { mode: "inside", path: "/work" },
      labels: { owner: "another program" },
    });
    const kept = [...computer.containers.keys()].filter((name) => name !== gone);

    await here.close("t1");

    expect([...computer.containers.keys()]).toEqual(kept);
    expect(here.enterOf("t1")).toBeUndefined();
    expect(here.enterOf("t2")).toBeDefined();
  });

  // The review of INF-18976: "it never falls back" holds for what the app starts itself, too.
  it("gives a command no shell on this computer while its container is not open", async () => {
    const one = task("t1");
    const here = environments({ runsInside: (taskId) => taskId === "t1" });
    const notHere = "This task's container is gone";
    expect(() => here.enterOf("t1")).toThrow(notHere);
    const { enter } = await here.open(one);
    expect(here.enterOf("t1")).toBe(enter);
    await here.close("t1");
    expect(() => here.enterOf("t1")).toThrow(notHere);

    // This computer's own port answers, which must not count for the container's.
    const loopback = await here.loopback("t1");
    expect(await loopback?.probe("127.0.0.1", port)).toBe("unknown");
    expect(here.enterOf("t2")).toBeUndefined();
    expect(await here.loopback("t2")).toBeUndefined();
  });

  it("is destroyed at the next start when its close could not reach the runtime", async () => {
    await environments().open(task("closed"));
    await environments().open(task("open"));
    const [left, stays] = [...computer.containers.keys()];
    // The real driver's record of its containers, which this one keeps in memory.
    mkdirSync(join(root, "state", RUNTIME));
    // The test's own computer has no Docker program, which the facts look for first.
    mkdirSync(join(root, "bin"));
    writeFileSync(join(root, "bin", RUNTIME), "");
    chmodSync(join(root, "bin", RUNTIME), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${join(root, "bin")}:${path}`;
    try {
      await environments().sweep((taskId) => taskId === "open");
    } finally {
      process.env.PATH = path;
    }
    expect(left).toBeDefined();
    expect([...computer.containers.keys()]).toEqual([stays]);
  });

  // INF-18976's check run: Podman's answer left a store in a fresh home folder at every start.
  it("asks no runtime at a start on a computer whose tasks have used none", async () => {
    const asked: string[] = [];
    const here = environments({
      hostOf: (runtime) => {
        asked.push(runtime);
        throw new Error("no runtime was used");
      },
    });
    mkdirSync(join(root, "bin"));
    for (const runtime of ["docker", "podman", "container"])
      writeFileSync(join(root, "bin", runtime), "", { mode: 0o755 });
    const path = process.env.PATH;
    process.env.PATH = `${join(root, "bin")}:${path}`;
    try {
      await here.sweep(() => false);
    } finally {
      process.env.PATH = path;
    }
    expect(asked).toEqual([]);
  });

  it("holds its size in the line once, from before it starts until its close", async () => {
    const one = task("t1");
    mkdirSync(join(one.cwd, ".devcontainer"));
    writeFileSync(
      join(one.cwd, ".devcontainer/devcontainer.json"),
      `{
        // The file's own comments, and a trailing comma, are allowed.
        "image": "mcr.example.com/base:1", /* "image": "no" */
        "hostRequirements": { "cpus": 3, "memory": "6gb", },
      }`,
    );
    const claims: { pid: number; demand: LoadDemand; containers: number }[] = [];
    let admit = () => {};
    const admitted = new Promise<void>((done) => {
      admit = done;
    });
    const here = environments({
      load: () => ({
        claim: async ({ pid, demand }) => {
          claims.push({ pid, demand, containers: computer.containers.size });
          await admitted;
          return { id: "h", taskId: "t1", pid, demand, state: "running", ahead: 0 } as never;
        },
      }),
    });
    const opening = here.open(one);
    await expect.poll(() => claims.length).toBe(1);
    expect(claims[0]).toMatchObject({
      demand: { cpu: 3, memoryBytes: 6 * 2 ** 30 },
      containers: 0,
    });
    // The line keeps a hold for a living group whose leader asked.
    const holder = async () => (await readProcesses())?.find((row) => row.pid === claims[0]?.pid);
    expect((await holder())?.group).toBe(claims[0]?.pid);
    admit();
    const { enter } = await opening;
    await run(enter, "true", one.cwd);
    await run(enter, "true", one.cwd);
    expect(claims).toHaveLength(1);
    expect([...computer.containers.values()][0]?.image).toBe("mcr.example.com/base:1");
    await here.close("t1");
    await expect.poll(holder).toBeUndefined();
  });

  // INF-18976 asks that the client's record of its working folder keeps working; the client
  // names its scratch folder by its real path, as on a Mac whose temporary folder is a link.
  it("shares a folder behind a link at both of its paths", async () => {
    const linked = join(root, "linked");
    symlinkSync(root, linked);
    const { cwd, folders, ...rest } = task("t1");
    const through = (folder: string) => join(linked, relative(root, folder));
    const temp = folders[0] as string;
    await environments().open({ ...rest, cwd: through(cwd), folders: [through(temp)] });
    const [made] = computer.containers.values();
    expect(made?.mounts).toEqual([
      { path: through(cwd), source: through(cwd) },
      { path: through(temp), source: through(temp) },
      { path: cwd, source: through(cwd) },
      { path: temp, source: through(temp) },
    ]);
  });

  // INF-18976's goal: a container's size is counted "once, at its start". The line admits only
  // against a fresh reading, so the container's own wait asks for one: before its start, no
  // crew work is there for the computer to read for.
  it("gets its room on a computer nothing else is reading", async () => {
    const line = new LoadLine({ stateFile: join(root, "holds.json") });
    let readings = 0;
    try {
      symlinkSync(join(root, "scripts"), join(root, "worker-environments"));
      const here = computerEnvironments({
        dataDir: join(root, "app"),
        resourcesDir: root,
        folderOf: (taskId) => join(root, taskId),
        runsInside: () => true,
        load: line,
        sample: async () => {
          readings += 1;
          line.observe({ ...QUIET, sequence: readings }, await readProcesses());
        },
        log: () => {},
        hostOf: hostOf(join(root, "app/environments"), "this-app"),
      });
      opened.push(here);
      const { enter } = await here.open(task("t1"));
      expect(line.snapshot().runs).toMatchObject([
        { taskId: "t1", state: "running", container: true },
      ]);
      expect((await run(enter, "echo inside", root)).out).toBe("inside\n");
      // Later openings use the reading the line still has.
      await here.open(task("t2"));
      expect(readings).toBe(1);
    } finally {
      line.dispose();
    }
  });

  it("never starts for a task that closes while it waits for room", async () => {
    const one = task("t1");
    const here = environments({
      load: () => ({
        claim: (_claim, hold) =>
          new Promise((done) => {
            hold?.signal?.addEventListener("abort", () => done({ state: "waiting" } as never));
          }),
      }),
    });
    const opening = expect(here.open(one)).rejects.toThrow();
    await here.close("t1");
    await opening;
    expect(computer.events).toEqual([]);
  });

  it("refuses a runtime that does not answer, and runs the task nowhere else", async () => {
    const one = task("t1");
    const here = environments({
      hostOf: () => {
        const lost = new ContainerDriver(
          { ...computer.runtime("app"), host: () => Promise.reject(new Error("no engine")) },
          computer.ledger(),
        );
        return new DriverHost({
          driver: { command: "/bin/false", args: [] },
          owner: "this-app",
          connect: () => inProcess(lost),
        });
      },
    });
    await expect(here.open(one)).rejects.toThrow("no engine");
    expect(here.enterOf("t1")).toBeUndefined();
    expect(existsSync(join(root, "state", "enter", "t1"))).toBe(false);
    expect(await relayAnswers(relayPort)).toBe(false);
  });
});

/** A quiet 14-processor Mac's reading, as `loadLine.test.ts` records one. */
const QUIET = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 0.9 },
  memory: {
    totalBytes: 24 * 1024 ** 3,
    freeBytes: 16 * 1024 ** 3,
    availableBytes: 16 * 1024 ** 3,
    memoryPressure: "normal",
  },
} as const;

describe.skipIf(process.platform === "win32")("a container's git", () => {
  it("reaches the endpoint with the task's key added outside, whatever a command inside sends", async () => {
    const relayPort = await freePort();
    const inside = new RelayInside(resolve("worker-environments/helpers"));
    const [program = "", ...args] = await inside.carry("git", relayPort);
    const relay = spawn(program, args, { stdio: ["pipe", "pipe", "inherit"] });
    const ended = new Promise((done) => relay.once("close", done));
    const carrier = gitCarrier({ port, keyFile: join(root, "key") });
    const carried = carryServices(
      { output: relay.stdout, input: relay.stdin },
      { git: carrier.connect },
    );
    try {
      await expect.poll(() => relayAnswers(relayPort)).toBe(true);
      // Every remainder of three, which is where base64 pads, and more than one frame.
      const packs = [1, 2, 3, 500_000, 500_001].map((size) => randomBytes(size));
      const answers = await Promise.all(
        packs.map(async (pack, n) => {
          const response = await fetch(`http://127.0.0.1:${relayPort}/forge/${n}`, {
            method: "POST",
            headers: { authorization: "Basic someone-else" },
            body: pack,
          });
          return Buffer.from(await response.arrayBuffer());
        }),
      );
      for (const [n, pack] of packs.entries()) expect(answers[n]?.equals(pack)).toBe(true);
      const key = `Basic ${Buffer.from("infinitary:the-tasks-key").toString("base64")}`;
      expect(asked.map(({ authorization }) => authorization)).toEqual(packs.map(() => key));
    } finally {
      carrier.close();
      relay.kill();
      await ended;
      await carried;
    }
  });
});

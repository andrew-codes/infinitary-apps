import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";
import { join, resolve } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AxiChannel, type TaskShell } from "../axi/channel";
import { hostEnv } from "../hostEnv";
import { forkChildProcess } from "../sql/forkChildProcess";
import { KEPT_PLACE_MS, LoadLine, loadGroupExists } from "./loadLine";
import { readProcesses } from "./processResources";

// Outside request #2120 (reproduced by INF-15773): after an app restart the queued heavy runs
// lost their order. The approved plan (INF-15829, "keep its place until its task runs it again")
// keeps the place of a waiting run the restart ended until its task asks again with the same
// declaration. Real native wrappers, the real task channel and its command process, and the
// real line on its saved state file; the restart is the app's quit order (channel closed, line
// disposed) and a new channel and line over the same data folder.
vi.setConfig({ testTimeout: 20_000 });

// The ordinary-use Mac reading recorded by SCR-380 (loadLine.integration.test.ts), with no idle
// processor, so only the lone first run starts and every later run waits.
const reading: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 250,
  cpu: { logicalCpus: 10, idleFraction: 0 },
  memory: {
    totalBytes: 25_165_824 * 1024,
    freeBytes: 356_672 * 1024,
    purgeableBytes: 335_184 * 1024,
    fileBackedBytes: 6_852_624 * 1024,
  },
};
const bin = resolve(__dirname, "../../../resources/axi-bin");
let entry: string;
const channels: AxiChannel[] = [];
const lines: LoadLine[] = [];
const children: ChildProcessWithoutNullStreams[] = [];
beforeAll(async () => {
  entry = await bundleAxiProcess();
}, 60_000);
afterEach(() => {
  for (const child of children.splice(0)) if (child.exitCode === null) child.kill("SIGTERM");
  for (const channel of channels.splice(0)) channel.close();
  for (const line of lines.splice(0)) line.dispose();
});

type Run = { child: ChildProcessWithoutNullStreams; output: () => string; errors: () => string };
function run(shell: TaskShell, dir: string, program: string): Run {
  const child = spawn(
    join(bin, "infinitary-load-axi"),
    ["run", "--processors", "4", "--memory-mib", "4096", "--", process.execPath, "-e", program],
    // A run killed outright cannot remove the two files its launch receipt keeps in TMPDIR
    // (infinitary-load-run, infinitary-load-axi), and Linux's mktemp puts them in the unit run's
    // own temp root, which must end empty: here they go with the test's folder.
    { cwd: dir, env: hostEnv({ ...shell.env, TMPDIR: dir }), stdio: ["pipe", "pipe", "pipe"] },
  );
  children.push(child);
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    errors += chunk.toString();
  });
  return { child, output: () => output, errors: () => errors };
}
const held = `console.log('ready');process.stdin.on('data',d=>{if(String(d).includes('finish'))process.exit(0)})`;
const quick = `console.log('ran')`;
const minute = 60_000;

/** One data folder the app opens again and again, on a clock the test moves. */
function appOver(dir: string) {
  const clock = { now: 0, wall: Date.parse("2026-12-19T15:00:00-08:00") };
  const open = async () => {
    const line = new LoadLine({
      stateFile: join(dir, "load", "holds.json"),
      now: () => clock.now,
      wallClock: () => clock.wall,
    });
    lines.push(line);
    const channel = await AxiChannel.open({
      spawner: forkChildProcess(entry),
      binDir: bin,
      version: "9.9.9-test",
      keysDir: join(dir, "keys"),
    });
    channels.push(channel);
    const shell = (task: string) => channel.grant(task, { load: line.forTask(task) });
    return { line, channel, shell };
  };
  const pass = (ms: number) => {
    clock.now += ms;
    clock.wall += ms;
  };
  return { clock, open, pass };
}

it("keeps queued runs' order across an app restart when their tasks ask again 3 minutes later", async () => {
  const dir = scratchDir("load-restart-");
  const { clock, open, pass } = appOver(dir);

  const first = await open();
  first.line.observe(reading, null);
  const running = run(first.shell("R"), dir, held);
  await expect.poll(running.output).toContain("ready");
  const joined: Record<string, number> = {};
  const waiting: Run[] = [];
  const shells = { A: first.shell("A"), B: first.shell("B") };
  for (const [name, task] of [
    ["A1", "A"],
    ["B1", "B"],
    ["A2", "A"],
  ] as const) {
    clock.wall += minute;
    joined[name] = clock.wall;
    waiting.push(run(shells[task], dir, quick));
    await expect.poll(() => first.line.snapshot().runs.length).toBe(waiting.length + 1);
  }
  await expect
    .poll(() => waiting.every((wrapper) => /state: waiting/.test(wrapper.errors())))
    .toBe(true);

  // The app quits: the channel stops answering and removes the keys, so each waiting
  // wrapper ends (docs/heavy-runs.md, "Asking and running"), and the line goes with the app.
  first.channel.close();
  first.line.dispose();
  await first.line.written();
  const ends = await Promise.all(waiting.map(({ child }) => once(child, "exit")));
  expect(ends.every(([code]) => code !== 0)).toBe(true);
  expect(running.child.exitCode).toBeNull();

  pass(10_000);
  const second = await open();
  second.line.observe(reading, await readProcesses());
  // While away the ended runs hold nothing in the line: only the running run is left.
  await expect.poll(() => second.line.snapshot().runs.map((row) => row.taskId)).toEqual(["R"]);

  // Past the 2-minute place a wrapper that ends while the app runs keeps.
  pass(KEPT_PLACE_MS + minute);
  second.line.observe(reading, null);
  // A newcomer asks first, then B and A ask again in their resumed turns.
  for (const task of ["C", "B", "A"]) {
    run(second.shell(task), dir, quick);
    await expect
      .poll(() => second.line.snapshot().runs.some((row) => row.taskId === task))
      .toBe(true);
    pass(1_000);
    second.line.observe(reading, null);
  }
  const line = second.line.snapshot().runs;
  expect(line.map((row) => [row.taskId, row.state, row.ahead])).toEqual([
    ["R", "running", 0],
    ["A", "waiting", 0],
    ["B", "waiting", 1],
    ["C", "waiting", 2],
  ]);
  // A and B wait on from when they first joined, before the restart.
  expect(line.find((row) => row.taskId === "A")?.ageMs).toBe(clock.wall - (joined.A1 ?? 0));
  expect(line.find((row) => row.taskId === "B")?.ageMs).toBe(clock.wall - (joined.B1 ?? 0));

  running.child.stdin.end("finish\n");
  await once(running.child, "exit");
});

// INF-17495: a run that had waited 272 minutes and started was killed as the app ended, and its
// task's same command joined the back of the line. It takes its place back as a waiting run does;
// a run that had finished by itself before the app ended keeps none.
it("gives a started run the app's end killed its place back, and a finished one none", async () => {
  const dir = scratchDir("load-restart-killed-");
  const { clock, open, pass } = appOver(dir);
  const first = await open();
  first.line.observe(reading, null);
  const finished = run(first.shell("F"), dir, quick);
  await once(finished.child, "exit");
  expect(finished.output()).toContain("ran");
  await expect.poll(() => first.line.snapshot().runs).toEqual([]);

  pass(minute);
  const joined = clock.wall;
  first.line.observe(reading, null);
  const killed = run(first.shell("K"), dir, held);
  await expect.poll(killed.output).toContain("ready");
  const group = first.line.forTask("K").groups()[0];
  if (group?.state !== "running") throw new Error("K started above");

  // The app ends and takes the run with it: its wrapper and its whole group are killed outright.
  first.channel.close();
  first.line.dispose();
  await first.line.written();
  killed.child.kill("SIGKILL");
  process.kill(-group.pid, "SIGKILL");
  await once(killed.child, "exit");
  await expect.poll(() => loadGroupExists(group.pid)).toBe(false);

  pass(10_000);
  const second = await open();
  second.line.observe(reading, await readProcesses());
  await expect.poll(() => second.line.snapshot().runs).toEqual([]);
  pass(KEPT_PLACE_MS + minute);
  second.line.observe(reading, null);
  // N starts, C waits, then F and K run their commands again.
  for (const task of ["N", "C", "F", "K"]) {
    run(second.shell(task), dir, task === "N" ? held : quick);
    await expect
      .poll(() => second.line.snapshot().runs.some((row) => row.taskId === task))
      .toBe(true);
    pass(1_000);
    second.line.observe(reading, null);
  }
  const after = second.line.snapshot().runs;
  expect(after.map((row) => [row.taskId, row.state, row.ahead])).toEqual([
    ["N", "running", 0],
    ["K", "waiting", 0],
    ["C", "waiting", 1],
    ["F", "waiting", 2],
  ]);
  expect(after.find((row) => row.taskId === "K")?.ageMs).toBe(clock.wall - joined);
});

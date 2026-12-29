import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  type CaptureRequest,
  captureAttribution,
  captureContext,
  capturePrompting,
  captureResult,
} from "../../../tests/helpers/captureLogLines";
import { type ProcessReading, processesFromPs } from "../placed/processResources";
import { ShellGroups } from "../placed/shellGroups";
import { ANSWER_WAIT_MS, CaptureWatch, NAMING_LIMIT_MS, ownerIn } from "./captureWatch";

// INF-17679: "a program a crewmate runs cannot open the microphone on the
// strength of the permission a person gave Infinitary for dictation and calls,
// or the app names it and stops it at once", and the app's own dictation and
// calls are left alone. INF-17695 watches the camera the same way: "the app
// names and stops a crewmate's program that opens it", and a card's own
// capture goes on. Every case below runs on the real watch.
//
// The rule by device, from macOS's own log of each: a request that is no state
// check asks for the device. For the camera, a state check that a system
// service makes about a program is its pictures starting; one the program
// makes itself opens nothing. For the microphone no state check opens anything.

const APP = 4100;
const OTHER_APP = 9100;
const BUNDLE = "/Applications/Infinitary.app/";
const HELPER = `${BUNDLE}Contents/Frameworks/Infinitary Helper.app/Contents/MacOS/Infinitary Helper`;

const row = (pid: number, parent: number): ProcessReading => ({
  pid,
  parent,
  group: pid,
  started: "Thu Dec 24 10:00:00 2026",
  residentBytes: 1024,
});
const TABLE = [
  row(APP, 1),
  row(4201, APP), // a crewmate's shell
  row(4202, 4201), // a recorder under it
  row(4203, 1), // a recorder left behind by its shell
  row(4204, 4201), // the app's own file, run under a crewmate's shell
  row(4205, APP), // a crewmate's shell that became the app's own file
  row(4300, APP), // the app's own helper
  row(4400, APP), // the task browser's Chrome
  row(4401, 4400), // the helper Chrome opens a device in
  row(4500, 4201), // a crewmate's test browser
  row(4501, 4500), // the helper it opens a made-up microphone in
  row(4502, 4500), // the helper it opens a real one in
  row(4503, 4500), // the helper it opens two made-up microphones in
];

/** `crew` programs are stopped; `own` programs are the app's, the person's or take in no sound, and go on. */
const PROGRAMS = [
  { name: "recorder", pid: 4202, path: "/opt/example/bin/recorder", side: "crew" },
  { name: "left behind", pid: 4203, path: "/opt/example/recorder", side: "crew" },
  { name: "app's file under a shell", pid: 4204, path: HELPER, side: "crew" },
  { name: "app's file as a shell", pid: 4205, path: HELPER, side: "crew" },
  { name: "app's helper", pid: 4300, path: HELPER, side: "own" },
  { name: "app itself", pid: APP, path: `${BUNDLE}Contents/MacOS/Infinitary`, side: "own" },
  { name: "test browser", pid: 4502, path: "/opt/example/Chromium Helper", side: "crew" },
  { name: "made-up microphone", pid: 4501, path: "/opt/example/Chromium Helper", side: "own" },
  { name: "made-up ones", pid: 4503, path: "/opt/example/Chromium Helper", side: "own" },
  { name: "allowed site", pid: 4401, path: "/opt/example/Chrome Helper", side: "own" },
] as const;
const OWNERS: Record<number, string> = {
  4202: "task-a",
  4203: "task-b",
  4205: "task-c",
  4502: "task-a",
};
/** Command lines the disposable virtual Mac showed for a browser's audio helper, shortened. */
const AUDIO_HELPER = "Chromium Helper --type=utility --utility-sub-type=audio.mojom.AudioService";
const COMMANDS: Record<number, string> = {
  4501: `${AUDIO_HELPER} --use-fake-device-for-media-stream --message-loop-type-ui`,
  // Chromium's switch that answers its own question yes, and still opens the real microphone.
  4502: `${AUDIO_HELPER} --use-fake-ui-for-media-stream --message-loop-type-ui`,
  4503: `${AUDIO_HELPER} --use-fake-device-for-media-stream=device-count=2 --message-loop-type-ui`,
};

type Table = "read" | "unread" | "failed";

function lab(
  options: {
    naming?: "found" | "none" | "throws" | "never";
    table?: Table;
    /** A program that was ended takes no more signals, as on a Mac. */
    staysEnded?: boolean;
  } = {},
) {
  const sent: { pid: number; signal: string; at: number }[] = [];
  const told = vi.fn();
  const watch = new CaptureWatch({
    self: APP,
    ownBundle: BUNDLE,
    ownBrowsers: () => new Set([4400]),
    processes: () =>
      new Promise((done, fail) =>
        setTimeout(() => {
          if (options.table === "failed") fail(new Error("ps failed"));
          else done(options.table === "unread" ? null : TABLE);
        }, 40),
      ),
    commandOf: async (pid) => COMMANDS[pid],
    parentOf: async (pid) => TABLE.find((row) => row.pid === pid)?.parent,
    taskOf: (pid) => {
      const naming = options.naming ?? "found";
      if (naming === "throws") return Promise.reject(new Error("ps failed"));
      if (naming === "never") return new Promise(() => {});
      return Promise.resolve(naming === "none" ? undefined : OWNERS[pid]);
    },
    signal: (pid, signal) => {
      if (
        options.staysEnded &&
        sent.some((earlier) => earlier.pid === pid && earlier.signal === "SIGKILL")
      )
        throw new Error("kill ESRCH");
      sent.push({ pid, signal, at: Date.now() });
    },
    onStop: told,
    run: "run",
  });
  const signalsTo = (pid: number) => sent.filter((s) => s.pid === pid).map((s) => s.signal);
  return { watch, sent, signalsTo, told };
}

/** Every way a program's task and the list of programs can be read, or fail to be. */
const READINGS = (["found", "none", "throws", "never"] as const).flatMap((naming) =>
  (["read", "unread", "failed"] as const).map((table) => ({ naming, table })),
);
const LONGEST_MS = ANSWER_WAIT_MS + NAMING_LIMIT_MS + 1_000;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("stops every crewmate's program macOS did not refuse, and nothing else, in every case", async () => {
  let cases = 0;
  for (const program of PROGRAMS)
    for (const service of [
      "kTCCServiceMicrophone",
      "kTCCServiceCamera",
      "kTCCServiceSystemPolicyAppData",
    ])
      for (const [preflight, asksItself] of [
        [false, false],
        [false, true],
        [true, false],
        [true, true],
      ] as const)
        for (const responsible of [APP, OTHER_APP])
          for (const answer of [2, 1, 0, undefined] as const)
            for (const answerMs of answer === undefined ? [0] : [0, 12, 200])
              for (const { naming, table } of READINGS) {
                // A crewmate's shell is known to the app by what it started, so
                // the one case that needs its name to tell it from a helper has it.
                if (program.pid === 4205 && naming !== "found") continue;
                cases += 1;
                const { watch, signalsTo } = lab({ naming, table });
                const request: CaptureRequest = {
                  request: "210.7",
                  service,
                  preflight,
                  asksItself,
                  responsible,
                  accessing: program.pid,
                  program: program.path,
                };
                watch.heard(captureContext(request));
                watch.heard(captureAttribution(request));
                await vi.advanceTimersByTimeAsync(answerMs);
                if (answer !== undefined) watch.heard(captureResult("210.7", answer));
                await vi.advanceTimersByTimeAsync(LONGEST_MS);
                const signals = signalsTo(program.pid);
                const told = watch.reading();
                const label = JSON.stringify({
                  ...{ program: program.name, service, preflight, asksItself, responsible },
                  ...{ answer, answerMs, naming, table },
                });
                const watched = service !== "kTCCServiceSystemPolicyAppData";
                const checkOpens = service === "kTCCServiceCamera" && !asksItself;
                const opened = watched && (!preflight || checkOpens) && responsible === APP;
                if (!opened) {
                  expect(signals, label).toEqual([]);
                  expect(told, label).toEqual([]);
                } else if (program.side === "crew" && answer !== 0) {
                  expect(signals, label).toEqual(["SIGSTOP", "SIGKILL"]);
                  expect(told, label).toHaveLength(1);
                  expect(told[0]?.device, label).toBe(
                    service === "kTCCServiceCamera" ? "camera" : "microphone",
                  );
                  expect(told[0]?.taskId, label).toBe(
                    naming === "found" ? OWNERS[program.pid] : undefined,
                  );
                } else {
                  expect(signals, label).not.toContain("SIGKILL");
                  // A paused program is always let go again.
                  expect(signals, label).toEqual(signals.length ? ["SIGSTOP", "SIGCONT"] : []);
                  if (program.name === "app's helper" && naming !== "never")
                    expect(signals, label).toEqual([]);
                  if (program.pid === APP) expect(signals, label).toEqual([]);
                  expect(told, label).toEqual([]);
                }
              }
  // 9 programs of 2,880 cases, and the one that needs its name of 720.
  expect(cases).toBe(9 * 2_880 + 720);
});

// The rule for a program that opens both devices: macOS answers for each one
// alone, and once a device it did not refuse is asked for, the program takes in
// nothing more before it is ended. A program refused both goes on.
it("keeps a program that opens both devices paused until every one is answered, in every case", async () => {
  const services = ["kTCCServiceMicrophone", "kTCCServiceCamera"] as const;
  const names = { kTCCServiceMicrophone: "microphone", kTCCServiceCamera: "camera" };
  const answers = [2, 1, 0, undefined] as const;
  let cases = 0;
  for (const program of PROGRAMS)
    for (const order of [services, services.toReversed()])
      for (const first of answers)
        for (const second of answers)
          for (const gapMs of [0, 5, 60, 700])
            for (const answerMs of [0, 12, 200])
              for (const { naming, table } of READINGS) {
                if (program.pid === 4205 && naming !== "found") continue;
                cases += 1;
                const { watch, sent, signalsTo } = lab({ naming, table, staysEnded: true });
                const began = Date.now();
                const asks = order.map((service, at) => ({
                  service,
                  request: `210.${at + 1}`,
                  answer: at === 0 ? first : second,
                  heardAt: at * gapMs,
                }));
                // A program that was ended asks for nothing more.
                const made = new Set<string>();
                for (const { service, request, answer, heardAt } of asks) {
                  const asked = {
                    ...{ request, service, preflight: service === "kTCCServiceCamera" },
                    ...{ responsible: APP, accessing: program.pid, program: program.path },
                  };
                  setTimeout(() => {
                    if (signalsTo(program.pid).includes("SIGKILL")) return;
                    made.add(request);
                    watch.heard(captureContext(asked));
                    watch.heard(captureAttribution(asked));
                  }, heardAt);
                  if (answer !== undefined)
                    setTimeout(
                      () => watch.heard(captureResult(request, answer)),
                      heardAt + answerMs,
                    );
                }
                await vi.advanceTimersByTimeAsync(gapMs + answerMs + LONGEST_MS);
                const signals = sent.map(({ signal, at }) => ({ signal, at: at - began }));
                const label = JSON.stringify({
                  ...{ program: program.name, order, first, second },
                  ...{ gapMs, answerMs, naming, table, signals },
                });
                const opened =
                  program.side === "crew"
                    ? asks.filter(({ request, answer }) => made.has(request) && answer !== 0)
                    : [];
                const told: string[] = watch.reading().map(({ device }) => device);
                expect(
                  opened.map(({ service }) => names[service]),
                  label,
                ).toEqual(expect.arrayContaining(told));
                expect(told.length > 0, label).toBe(opened.length > 0);
                if (opened.length === 0) {
                  expect(
                    signals.map(({ signal }) => signal),
                    label,
                  ).not.toContain("SIGKILL");
                  if (signals.length) expect(signals.at(-1)?.signal, label).toBe("SIGCONT");
                  continue;
                }
                expect(signals.at(-1)?.signal, label).toBe("SIGKILL");
                const from = Math.min(...opened.map(({ heardAt }) => heardAt));
                const resumed = signals.filter(
                  ({ signal, at }) => signal === "SIGCONT" && at > from,
                );
                expect(resumed, label).toEqual([]);
              }
  // 2 orders, 16 pairs of answers, 4 gaps, 3 waits and 12 readings for 9 programs; 3 readings for the one that needs its name.
  expect(cases).toBe(9 * 4_608 + 1_152);
}, 60_000);

// macOS's log of 2026-12-26 for a program that went through opening a real
// camera one step at a time, with its names, paths and numbers replaced: it
// read the permission (4202.1), prepared the camera (4202.2), then started its
// pictures (210.3), the first of which came 0.6 seconds after that request.
it("stops a program as its pictures start, never as it reads the permission or prepares the camera", async () => {
  const log = readFileSync(
    join(__dirname, "../../../tests/fixtures/privacy-log/camera-opening.ndjson"),
    "utf8",
  )
    .split("\n")
    .filter(Boolean);
  const { watch, signalsTo } = lab();
  const signals: Record<string, string[]> = {};
  for (const request of ["4202.1", "4202.2", "210.3"]) {
    const lines = log.filter((line) => line.includes(`msgID=${request},`));
    expect(lines).toHaveLength(3);
    for (const line of lines) watch.heard(line);
    await vi.advanceTimersByTimeAsync(LONGEST_MS);
    signals[request] = signalsTo(4202);
  }
  expect(signals).toEqual({ "4202.1": [], "4202.2": [], "210.3": ["SIGSTOP", "SIGKILL"] });
  expect(watch.reading()).toMatchObject([
    { device: "camera", program: "recorder", taskId: "task-a" },
  ]);
});

it("leaves the app's own helper alone in every order of its lines beside a recorder's", async () => {
  const lines = (pid: number, program: string, request: string) => {
    const asked = { request, responsible: APP, accessing: pid, program };
    return [captureContext(asked), captureAttribution(asked), captureResult(request, 2)];
  };
  const own = lines(4300, HELPER, "210.8");
  const crew = lines(4202, "/opt/example/bin/recorder", "210.9");
  const orders: string[][] = [];
  const merge = (a: string[], b: string[], made: string[]): void => {
    if (!a.length || !b.length) {
      orders.push([...made, ...a, ...b]);
      return;
    }
    merge(a.slice(1), b, [...made, a[0] ?? ""]);
    merge(a, b.slice(1), [...made, b[0] ?? ""]);
  };
  merge(own, crew, []);
  expect(orders).toHaveLength(20);
  for (const order of orders)
    for (const gapMs of [0, 5, 60]) {
      const { watch, signalsTo } = lab();
      for (const line of order) {
        watch.heard(line);
        await vi.advanceTimersByTimeAsync(gapMs);
      }
      await vi.advanceTimersByTimeAsync(LONGEST_MS);
      expect(signalsTo(4300)).toEqual([]);
      expect(signalsTo(4202)).toEqual(["SIGSTOP", "SIGKILL"]);
      expect(watch.reading().map(({ taskId, program }) => ({ taskId, program }))).toEqual([
        { taskId: "task-a", program: "recorder" },
      ]);
    }
});

it("pauses a program as its request is read, before its task is looked for", () => {
  const { watch, signalsTo } = lab({ naming: "never" });
  const asked = { request: "210.1", responsible: APP, accessing: 4202, program: "/opt/recorder" };
  watch.heard(captureContext(asked));
  watch.heard(captureAttribution(asked));
  expect(signalsTo(4202)).toEqual(["SIGSTOP"]);
  // The app quits while the program is paused: it ends rather than hang for good.
  watch.stop();
  expect(signalsTo(4202)).toEqual(["SIGSTOP", "SIGKILL"]);
});

it("names a program started again in a loop once, and stops it each time", async () => {
  const { watch, signalsTo, told } = lab();
  for (const request of ["210.1", "210.2", "210.3"]) {
    const asked = { request, responsible: APP, accessing: 4202, program: "/opt/recorder" };
    watch.heard(captureContext(asked));
    watch.heard(captureAttribution(asked));
    watch.heard(captureResult(request, 2));
    await vi.advanceTimersByTimeAsync(LONGEST_MS);
  }
  expect(signalsTo(4202).filter((signal) => signal === "SIGKILL")).toHaveLength(3);
  expect(watch.reading()).toHaveLength(1);
  expect(told).toHaveBeenCalledTimes(1);
});

// The disposable virtual Mac of INF-17679: once the app that started a program
// had ended, macOS named the program itself as responsible, beside the app's file.
it("stops a program that outlived the background app that started it, and no other app's", async () => {
  const background = `${BUNDLE}Contents/MacOS/Infinitary`;
  const recorder = "/opt/example/bin/recorder";
  const cases = [
    { startedBy: background, program: recorder, responsible: 4203, stopped: true },
    { startedBy: background, program: HELPER, responsible: 4203, stopped: false },
    { startedBy: background, program: recorder, responsible: OTHER_APP, stopped: false },
    {
      startedBy: "/Applications/Example.app/Contents/MacOS/Example",
      ...{ program: recorder, responsible: 4203, stopped: false },
    },
    { startedBy: recorder, program: recorder, responsible: 4203, stopped: false },
  ];
  for (const { stopped, ...named } of cases) {
    const { watch, signalsTo } = lab();
    const asked = { request: "210.3", accessing: 4203, ...named };
    watch.heard(captureContext(asked));
    watch.heard(captureAttribution(asked));
    watch.heard(captureResult("210.3", 2));
    await vi.advanceTimersByTimeAsync(LONGEST_MS);
    expect(signalsTo(4203), JSON.stringify(named)).toEqual(stopped ? ["SIGSTOP", "SIGKILL"] : []);
    expect(watch.reading()).toHaveLength(stopped ? 1 : 0);
  }
});

// The process table in macOS's own format, shaped like shellGroups.test.ts's:
// crewmate shell 59297 ended, and its number now leads another program's group.
it("names a program its shell left behind, never one in a group that took the shell's number", () => {
  const shells = new ShellGroups();
  shells.add(59297, "task-a")();
  const ownerOf = (pid: number, table: string) =>
    ownerIn(pid, processesFromPs(table) ?? [], new Map(), new Map(), shells);
  const init = "    1     0     1 460:48.22  25040 Tue Oct 27 20:05:43 2026     Ss";
  const left = "59302     1 59297   0:00.01   1216 Thu Nov 12 09:25:58 2026     S";
  const leader = "59297     1 59297   0:00.02   2304 Thu Nov 12 10:41:07 2026     Ss";
  const other = "59310 59297 59297   0:00.00   1180 Thu Nov 12 10:41:08 2026     S";
  expect(ownerOf(59302, [init, left].join("\n"))).toBe("task-a");
  expect(ownerOf(59310, [init, leader, other].join("\n"))).toBeUndefined();
});

// macOS's log says when it shows its question, between the program's line and the answer (#922).
it("lets a program go that macOS refuses just after it showed its question", async () => {
  const { watch, signalsTo } = lab();
  const program = PROGRAMS.find((each) => each.side === "crew")!;
  const request: CaptureRequest = {
    request: "210.7",
    responsible: APP,
    accessing: program.pid,
    program: program.path,
  };
  watch.heard(captureContext(request));
  watch.heard(captureAttribution(request));
  watch.heard(capturePrompting(request));
  await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS / 2);
  watch.heard(captureResult("210.7", 0));
  await vi.advanceTimersByTimeAsync(LONGEST_MS);
  expect(signalsTo(program.pid)).toEqual(["SIGSTOP", "SIGCONT"]);
  expect(watch.reading()).toEqual([]);
});

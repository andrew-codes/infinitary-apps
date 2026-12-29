/**
 * One instrumented class run on the emulator itself, detached from the adb link, so the class keeps running through an
 * adb drop (docs/testing.md, "The Android check on request"). The runner (scripts/android-journeys.ts) pushes the script
 * `deviceScript` writes and starts it in a session of its own; the script starts the loopback bridge
 * (`EmulatorLoopbackBridge` in the kit's test fixtures), runs `am instrument -r` into a file and marks the run done. The
 * runner reads the file once the run is done and writes the class's JUnit report from it (`instrumentReport`).
 */

/** The emulator folder a class's run keeps its state in, cleared before each class. */
export const DEVICE_RUN = "/data/local/tmp/journey";
/** Where the instrumented test APK is pushed for the bridge to run from, once per job. */
export const DEVICE_BRIDGE_APK = "/data/local/tmp/journey-bridge.apk";
/** The emulator's name for the computer's own loopback, where the test home and the device control listen. */
export const COMPUTER_FROM_EMULATOR = "10.0.2.2";
const RUNNER = "com.getinfinitary.app.test/androidx.test.runner.AndroidJUnitRunner";
const BRIDGE = "com.getinfinitary.kit.EmulatorLoopbackBridge";

/** One word for the emulator's `sh`, quoted whole. */
const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/**
 * The emulator-side script for one class. `mkdir started` refuses a second start, so a start the runner sent again
 * after a drop it could not tell from a refusal runs the class once. The bridge must listen before the class dials its
 * home, so the class starts once the bridge writes its ready file, and a bridge that ended first ends the run.
 */
export function deviceScript(run: {
  testClass: string;
  arguments: Record<string, string | number>;
  ports: readonly number[];
  follow: readonly { control: string; path: string }[];
}): string {
  const bridgeArgs = [
    COMPUTER_FROM_EMULATOR,
    `${DEVICE_RUN}/bridge.ready`,
    run.ports.join(","),
    ...run.follow.flatMap(({ control, path }) => [control, path]),
  ];
  const instrumentArgs = Object.entries({ class: run.testClass, ...run.arguments }).flatMap(([name, value]) => [
    "-e",
    name,
    String(value),
  ]);
  return [
    "#!/system/bin/sh",
    `d=${DEVICE_RUN}`,
    'mkdir "$d/started" || exit 0',
    `CLASSPATH=${DEVICE_BRIDGE_APK} app_process / ${BRIDGE} ${bridgeArgs.map(quoted).join(" ")} > "$d/bridge.log" 2>&1 &`,
    "bridge=$!",
    'while [ ! -e "$d/bridge.ready" ]; do',
    '  if ! kill -0 "$bridge" 2>/dev/null; then echo "The bridge ended before it listened" > "$d/instrument.txt"; touch "$d/done"; exit 1; fi',
    "  sleep 0.1",
    "done",
    `am instrument -w -r ${instrumentArgs.map(quoted).join(" ")} ${RUNNER} > "$d/instrument.txt" 2>&1`,
    'kill "$bridge"',
    'touch "$d/done"',
    "",
  ].join("\n");
}

/** One test's outcome in `am instrument -r`'s status codes: 0 passed, -1 error, -2 failed, -3 ignored, -4 assumption failed. */
export type InstrumentTest = { className: string; name: string; code?: number; stack?: string };

export type InstrumentRun = {
  tests: InstrumentTest[];
  /** Why the run did not end with every test reported, or none for a run that did. */
  runFailure?: string;
};

const OUTCOMES = new Set([0, -1, -2, -3, -4]);

/**
 * Reads `am instrument -r`'s raw output: each test's status bundles, ended by `INSTRUMENTATION_STATUS_CODE`, and the
 * run's result, ended by `INSTRUMENTATION_CODE`. A value runs on over the lines after its key until the next
 * `INSTRUMENTATION_` line, as a stack does. A run with no result, a result naming a crash, or fewer finished tests than
 * the runner announced did not finish.
 */
export function readInstrumentOutput(output: string): InstrumentRun {
  const tests = new Map<string, InstrumentTest>();
  let bundle: Record<string, string> = {};
  let result: Record<string, string> = {};
  let open: { into: Record<string, string>; key: string } | undefined;
  let announced = 0;
  let ended = false;
  let aborted: string | undefined;
  for (const line of output.split(/\r?\n/)) {
    const keyed = /^INSTRUMENTATION_(STATUS|RESULT): ([^=]+)=(.*)$/.exec(line);
    if (keyed) {
      const into = keyed[1] === "STATUS" ? bundle : result;
      into[keyed[2]!] = keyed[3]!;
      open = { into, key: keyed[2]! };
      continue;
    }
    const status = /^INSTRUMENTATION_STATUS_CODE: (-?\d+)$/.exec(line);
    if (status) {
      const code = Number(status[1]);
      announced = Math.max(announced, Number(bundle.numtests ?? 0));
      if (bundle.class && bundle.test) {
        const id = `${bundle.class}#${bundle.test}`;
        const test = tests.get(id) ?? { className: bundle.class, name: bundle.test };
        if (OUTCOMES.has(code)) Object.assign(test, { code, stack: bundle.stack || undefined });
        tests.set(id, test);
      }
      bundle = {};
      open = undefined;
      continue;
    }
    if (/^INSTRUMENTATION_CODE: -?\d+$/.test(line)) {
      ended = true;
      open = undefined;
      continue;
    }
    const abort = /^INSTRUMENTATION_(ABORTED|FAILED): (.*)$/.exec(line);
    if (abort) {
      aborted = abort[2];
      open = undefined;
      continue;
    }
    if (open) open.into[open.key] += `\n${line}`;
  }
  const all = [...tests.values()];
  const finished = all.filter((test) => test.code !== undefined).length;
  const crash = result.shortMsg?.trim();
  const runFailure =
    aborted !== undefined ? `Instrumentation run failed: ${aborted}`
    : !ended ? "The instrumentation's output ended before its result"
    : crash ? `Instrumentation run failed due to '${crash}'`
    : finished < announced ? `Only ${finished} of the ${announced} tests reported`
    : undefined;
  return { tests: all, runFailure };
}

/** Whether a run passed: it finished, ran a test, and none of its tests errored or failed. */
export const instrumentPassed = (run: InstrumentRun) =>
  run.runFailure === undefined && run.tests.length > 0 && run.tests.every((test) => test.code !== -1 && test.code !== -2);

const xml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);

/**
 * The class's JUnit report, in the Android plugin's shape: a test that never finished fails with the run's reason, and a
 * run that did not finish adds the plugin's own `android-test` `testRunFailed` test, which `runUnfinished` reads.
 */
export function instrumentReport(testClass: string, run: InstrumentRun): string {
  const cases = run.tests.map((test) => {
    const open = `<testcase name="${xml(test.name)}" classname="${xml(test.className)}">`;
    if (test.code === 0) return `  ${open.replace(/>$/, " />")}`;
    if (test.code === -3 || test.code === -4) return `  ${open}<skipped /></testcase>`;
    const words = test.stack ?? `The test never finished: ${run.runFailure ?? "no outcome reported"}`;
    return `  ${open}<failure>${xml(words)}</failure></testcase>`;
  });
  if (run.runFailure !== undefined)
    cases.push(`  <testcase name="testRunFailed" classname="android-test"><error>${xml(run.runFailure)}</error></testcase>`);
  const failures = run.tests.filter((test) => test.code !== 0 && test.code !== -3 && test.code !== -4).length;
  const skipped = run.tests.filter((test) => test.code === -3 || test.code === -4).length;
  const errors = run.runFailure === undefined ? 0 : 1;
  const total = cases.length;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="${xml(testClass)}" tests="${total}" failures="${failures}" errors="${errors}" skipped="${skipped}">`,
    ...cases,
    "</testsuite>",
    "",
  ].join("\n");
}

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  deviceScript,
  instrumentPassed,
  instrumentReport,
  readInstrumentOutput,
} from "../scripts/android-instrument.ts";
import { failureLines, runUnfinished } from "../scripts/android-journeys.ts";

// The ask (INF-16480's answer, "let journeys run through a drop"): each class runs on the emulator detached from the adb
// link, and the runner reads its result from `am instrument -r`'s raw output once the run is done. The capture is that
// output from a hosted runner (tests/fixtures/android-journeys/README.md).
const sceneTier = "com.getinfinitary.app.journeys.SceneTierJourney";
const capture = readFileSync(
  new URL("./fixtures/android-journeys/scene-tier-instrument.txt", import.meta.url),
  "utf8",
);

describe("a class's raw instrumentation output", () => {
  it("reads each test's outcome and its stack whole", () => {
    const run = readInstrumentOutput(capture);
    expect(run.runFailure).toBeUndefined();
    expect(run.tests.map(({ className, name, code }) => ({ className, name, code }))).toEqual([
      { className: sceneTier, name: "theSceneHoldsItsTierLevelOnTheEmulatorShape", code: -2 },
    ]);
    expect(run.tests[0]!.stack?.split("\n")).toEqual([
      "java.lang.AssertionError: Home never showed after joining",
      "\tat org.junit.Assert.fail(Assert.java:89)",
      "\tat org.junit.Assert.assertTrue(Assert.java:42)",
      "\tat org.junit.Assert.assertNotNull(Assert.java:713)",
      "\tat com.getinfinitary.app.journeys.Journey.reach(Journey.kt:286)",
      "\tat com.getinfinitary.app.journeys.Journey.reach$default(Journey.kt:285)",
      "\tat com.getinfinitary.app.journeys.Journey.join(Journey.kt:185)",
      "\tat com.getinfinitary.app.journeys.Journey.join$default(Journey.kt:183)",
      "\tat com.getinfinitary.app.journeys.SceneTierJourney.theSceneHoldsItsTierLevelOnTheEmulatorShape(SceneTierJourney.kt:52)",
      "",
    ]);
    expect(instrumentPassed(run)).toBe(false);
  });

  it("writes a report whose failure lines name the failed test and the journey's line", () => {
    const report = instrumentReport(sceneTier, readInstrumentOutput(capture));
    const lines = failureLines(sceneTier, [report]);
    expect(lines[0]).toBe(`${sceneTier}.theSceneHoldsItsTierLevelOnTheEmulatorShape failed:`);
    expect(lines).toContain("  java.lang.AssertionError: Home never showed after joining");
    expect(lines).toContain(
      "  \tat com.getinfinitary.app.journeys.SceneTierJourney.theSceneHoldsItsTierLevelOnTheEmulatorShape(SceneTierJourney.kt:52)",
    );
    expect(runUnfinished(sceneTier, [report])).toBe(false);
  });

  it("reads the same run passing once its test reported 0", () => {
    const passing = capture.replace(
      "INSTRUMENTATION_STATUS_CODE: -2",
      "INSTRUMENTATION_STATUS_CODE: 0",
    );
    expect(instrumentPassed(readInstrumentOutput(passing))).toBe(true);
  });

  it("calls a run cut before its result unfinished, and its report holds the plugin's testRunFailed", () => {
    const cut = capture.slice(0, capture.indexOf("INSTRUMENTATION_STATUS: stack="));
    const run = readInstrumentOutput(cut);
    expect(run.runFailure).toBe("The instrumentation's output ended before its result");
    expect(run.tests.map(({ name, code }) => ({ name, code }))).toEqual([
      { name: "theSceneHoldsItsTierLevelOnTheEmulatorShape", code: undefined },
    ]);
    expect(instrumentPassed(run)).toBe(false);
    const report = instrumentReport(sceneTier, run);
    expect(runUnfinished(sceneTier, [report])).toBe(true);
    expect(failureLines(sceneTier, [report])).toEqual([
      `${sceneTier}.theSceneHoldsItsTierLevelOnTheEmulatorShape failed:`,
      "  The test never finished: The instrumentation's output ended before its result",
    ]);
  });

  it("calls a run that crashed unfinished", () => {
    const crashed = capture.replace(
      "INSTRUMENTATION_CODE: -1",
      "INSTRUMENTATION_RESULT: shortMsg=Process crashed.\nINSTRUMENTATION_CODE: 0",
    );
    expect(readInstrumentOutput(crashed).runFailure).toBe(
      "Instrumentation run failed due to 'Process crashed.'",
    );
  });
});

describe("the class's script on the emulator", () => {
  const script = deviceScript({
    testClass: sceneTier,
    arguments: { joinLink: "infinitary://join?at=127.0.0.1:23582&key=a'b", shape: "phone-mid" },
    ports: [23582, 42103],
    follow: [{ control: "http://127.0.0.1:42103/token", path: "standby-state" }],
  });

  it("starts once, and only after the bridge listens", () => {
    const lines = script.split("\n");
    const once = lines.indexOf('mkdir "$d/started" || exit 0');
    const bridge = lines.findIndex((line) => line.includes("app_process"));
    const waits = lines.indexOf('while [ ! -e "$d/bridge.ready" ]; do');
    const instrument = lines.findIndex((line) => line.startsWith("am instrument"));
    expect([once, bridge, waits, instrument].every((at) => at >= 0)).toBe(true);
    expect(once < bridge && bridge < waits && waits < instrument).toBe(true);
  });

  it("carries the home's ports to the computer and quotes each argument whole", () => {
    expect(script).toContain(
      "com.getinfinitary.kit.EmulatorLoopbackBridge '10.0.2.2' '/data/local/tmp/journey/bridge.ready' '23582,42103' 'http://127.0.0.1:42103/token' 'standby-state'",
    );
    expect(script).toContain(
      `'-e' 'class' '${sceneTier}' '-e' 'joinLink' 'infinitary://join?at=127.0.0.1:23582&key=a'\\''b' '-e' 'shape' 'phone-mid'`,
    );
  });
});

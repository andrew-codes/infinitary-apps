import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type AdbAnswer, type DeviceList, deviceLists } from "../scripts/android-adb-link.ts";
import {
  failureLines,
  gradle,
  keepJourneyPictures,
  linkDrop,
  linkLines,
  runUnfinished,
} from "../scripts/android-journeys.ts";
import { scratchDir } from "./helpers/scratchDirs";

// The ask: a failed Android journey's words stay in its job's log after its reports' three-day artifact expires, since a
// PanelsTabJourney failure could not be read back once its artifact had gone. The reports are real ones from the Android
// check's journey jobs (tests/fixtures/android-journeys/README.md).
const report = (name: string) =>
  readFileSync(new URL(`./fixtures/android-journeys/${name}.xml`, import.meta.url), "utf8");

describe("a failed journey's words in the log", () => {
  it("prints the assertion message and the frames naming the journey's line, as the report holds them", () => {
    expect(
      failureLines("com.getinfinitary.app.journeys.ShortcutsJourney", [report("shortcuts-title")]),
    ).toEqual([
      "com.getinfinitary.app.journeys.ShortcutsJourney.startEachShortcut failed:",
      "  org.junit.ComparisonFailure: The placed card shortcut keeps no title expected:<[Open a waiting card]> but was:<[A card from this computer, number 1]>",
      "  \tat org.junit.Assert.assertEquals(Assert.java:117)",
      "  \tat com.getinfinitary.app.journeys.ShortcutsJourney.startEachShortcut(ShortcutsJourney.kt:167)",
    ]);
  });

  it("keeps a journey's whole screen dump", () => {
    const lines = failureLines("com.getinfinitary.app.journeys.FoldJourney", [
      report("fold-screen-dump"),
    ]);
    // The failure's text is 67 lines: the message, 64 lines of the screen's parts and two frames.
    expect(lines).toHaveLength(1 + 67);
    expect(lines[1]).toBe(
      "  java.lang.AssertionError: off, the sidebar keeps a tablet's share, short of the fold",
    );
    expect(lines).toContain(
      "  card-title | Choose the harbour entrance |  | TextView | [191,357][816,414]",
    );
    expect(lines.at(-1)).toBe(
      "  \tat com.getinfinitary.app.journeys.FoldJourney.theLayoutFollowsTheFold(FoldJourney.kt:89)",
    );
  });

  it("cuts a message that carries a device log and says how many lines it left out", () => {
    const lines = failureLines("com.getinfinitary.app.journeys.PanelsTabJourney", [
      report("panels-log-export"),
    ]);
    const kept = lines.slice(1, -1).map((line) => line.slice(2));
    expect(lines[0]).toBe("com.getinfinitary.app.journeys.PanelsTabJourney.panelsTab failed:");
    expect(kept[0]).toBe("java.lang.AssertionError: DIAG EXPORT, every step passed");
    expect(kept.join("\n").length).toBeLessThanOrEqual(12_000);
    // The failure's text is 628 lines, 65,536 characters.
    expect(lines.at(-1)).toBe(`  … ${628 - kept.length} more lines left out of the log`);
    expect(kept.at(-1)).toBe(
      "12-16 03:06:14.306 I/PanelDiag( 5860): row page=1 settled=1 stage=[card-fm-phone-first-1, panel-card:phone-tally/note]",
    );
  });

  it("reads only the failed class's tests from a report another class left", () => {
    expect(
      failureLines("com.getinfinitary.app.journeys.PanelsTabJourney", [report("shortcuts-title")]),
    ).toEqual(["com.getinfinitary.app.journeys.PanelsTabJourney: no JUnit result names it"]);
  });
});

// The ask: when a journey class loses the emulator's adb link, the runner keeps the device's and the adb server's record
// of that moment with the class's results and names the drop in the failure lines, so the next drop shows its cause (the
// adb link drop in CardsShareJourney of run 50662855615 left none). A test run that ended before every test reported is
// how that drop showed in the class's own report.
describe("a journey whose test run ended early", () => {
  const cardsShare = "com.getinfinitary.app.journeys.CardsShareJourney";

  it("reads the plugin's testRunFailed test in the report of the class whose link dropped", () => {
    expect(runUnfinished(cardsShare, [report("cards-share-adb-drop")])).toBe(true);
  });

  it("reads a run whose every test reported, its failure included, as finished", () => {
    expect(
      runUnfinished("com.getinfinitary.app.journeys.ShortcutsJourney", [report("shortcuts-title")]),
    ).toBe(false);
  });

  it("leaves a testRunFailed in a report another class left to that class", () => {
    expect(
      runUnfinished("com.getinfinitary.app.journeys.CardsPlaceJourney", [
        report("cards-share-adb-drop"),
      ]),
    ).toBe(false);
  });
});

// The same ask: the runner follows the adb server's device list while a class runs and names a drop it shows. The capture is
// `adb track-devices`' raw output from a hosted runner whose adb link was dropped on purpose mid-CardsShareJourney, and the
// times are when the runner read each list there (tests/fixtures/android-journeys/README.md).
describe("the adb link while a journey runs", () => {
  const cardsShare = "com.getinfinitary.app.journeys.CardsShareJourney";
  const capture = readFileSync(
    new URL("./fixtures/android-journeys/track-devices-drop.txt", import.meta.url),
  );
  const readAt = [
    "2026-12-20T20:03:52.775Z",
    "2026-12-20T20:04:07.767Z",
    "2026-12-20T20:04:08.016Z",
    "2026-12-20T20:04:09.016Z",
    "2026-12-20T20:04:09.016Z",
  ].map((at) => Date.parse(at));
  const sent = deviceLists(capture).lists;
  const read: DeviceList[] = readAt.map((at, index) => ({ at, devices: sent[index] ?? {} }));

  it("reads each list the adb server sent as the emulator went offline, left and came back", () => {
    expect(deviceLists(capture)).toEqual({
      lists: [
        { "emulator-5554": "device" },
        { "emulator-5554": "offline" },
        {},
        { "emulator-5554": "offline" },
        { "emulator-5554": "device" },
      ],
      rest: Buffer.alloc(0),
    });
  });

  it("reads the same lists wherever the pipe splits the output", () => {
    for (let split = 0; split <= capture.length; split++) {
      const first = deviceLists(capture.subarray(0, split));
      const second = deviceLists(Buffer.concat([first.rest, capture.subarray(split)]));
      expect([...first.lists, ...second.lists]).toEqual(deviceLists(capture).lists);
    }
  });

  it("names when the link dropped and when the emulator came back", () => {
    expect(linkDrop(read)).toEqual({
      serial: "emulator-5554",
      lostAt: Date.parse("2026-12-20T20:04:07.767Z"),
      state: "offline",
      backAt: Date.parse("2026-12-20T20:04:09.016Z"),
    });
  });

  it("puts the drop and where its record is kept in the log's lines", () => {
    expect(linkLines(cardsShare, { lists: read }, true, "CardsShareJourney")).toEqual([
      "com.getinfinitary.app.journeys.CardsShareJourney: the adb link to emulator-5554 dropped at 2026-12-20T20:04:07.767Z (offline) and came back 1249 ms later; the device's log and the adb server's log are kept under CardsShareJourney in the job's adb link records",
    ]);
  });

  it("names a run that ended early while the link held, and nothing for a run that finished", () => {
    const held = read.slice(0, 1);
    expect(linkLines(cardsShare, { lists: held }, true, "CardsShareJourney")).toEqual([
      "com.getinfinitary.app.journeys.CardsShareJourney: its test run ended before every test reported, while adb listed the device online throughout; the device's log and the adb server's log are kept under CardsShareJourney in the job's adb link records",
    ]);
    expect(linkDrop(held)).toBeUndefined();
    expect(linkLines(cardsShare, { lists: held }, false, "CardsShareJourney")).toEqual([]);
  });
});

describe("the build beside a running emulator", () => {
  it("asks Gradle for no daemon and passes on what the build ended with", async () => {
    const folder = scratchDir("android-gradle-");
    writeFileSync(join(folder, "gradlew"), '#!/bin/sh\necho "$@" > asked\nexit 3\n', {
      mode: 0o755,
    });

    expect(await gradle([":kit:test"], process.env, folder)).toBe(3);

    const asked = readFileSync(join(folder, "asked"), "utf8").trim().split(" ");
    expect(asked).toContain("--no-daemon");
    expect(asked.at(-1)).toBe(":kit:test");
  });
});

// The ask: a failed Android journey's pictures reach its job's artifact, since `picture(name)` writes them on the
// emulator and two runs made to fail uploaded none.
describe("a failed journey's pictures", () => {
  const answer = (status: number, stdout = "", stderr = ""): AdbAnswer => ({
    status,
    stdout,
    stderr,
    bytes: Buffer.from(stdout),
  });
  const device = (listing: AdbAnswer, pull = answer(0)) => {
    const sent: (readonly string[])[] = [];
    const run = async (args: readonly string[]) => {
      sent.push(args);
      return args[0] === "pull" ? pull : listing;
    };
    return { sent, run };
  };
  const pictures = "/sdcard/Android/data/com.getinfinitary.app/files/journey-pictures";

  it("copies the app's picture folder into the class's results folder", async () => {
    const { sent, run } = device(answer(0, "card-before.png\ncard-after.png\n"));
    expect(
      await keepJourneyPictures(
        "com.getinfinitary.app.journeys.CardJourney",
        "/results/CardJourney",
        run,
      ),
    ).toBe(2);
    expect(sent.at(-1)).toEqual(["pull", pictures, "/results/CardJourney"]);
  });

  it("copies nothing for a class that took no picture", async () => {
    const { sent, run } = device(answer(1));
    expect(
      await keepJourneyPictures(
        "com.getinfinitary.app.journeys.CardJourney",
        "/results/CardJourney",
        run,
      ),
    ).toBe(0);
    expect(sent.some((args) => args[0] === "pull")).toBe(false);
  });

  it("keeps the run's outcome when the copy fails", async () => {
    const { run } = device(
      answer(0, "a.png\n"),
      answer(1, "", "adb: error: remote object does not exist"),
    );
    expect(
      await keepJourneyPictures(
        "com.getinfinitary.app.journeys.CardJourney",
        "/results/CardJourney",
        run,
      ),
    ).toBe(0);
  });
});

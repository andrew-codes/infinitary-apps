import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { batchRunsAndroid, namedParts } from "../scripts/affected-android.ts";
import { ANDROID_SHAPES } from "../scripts/android-devices.ts";
import {
  ANDROID_JOB_BUDGET_MS,
  ANDROID_JOB_START_MS,
  ANDROID_PART_ROWS,
  ANDROID_PARTS,
  ANDROID_SLOW_RUNNER_FACTOR,
  type AndroidPartRow,
  dealAndroidJobs,
  dealAndroidParts,
  journeyFile,
  journeyReach,
  onDefault,
  partShapes,
  readAndroidPartTimes,
  timesOn,
  UNRECORDED_PART_MS,
} from "../scripts/android-test-plan.ts";
import { ANDROID_SETTINGS_SCRIPT } from "../scripts/generate-phone-settings.ts";
import { loadYamlFile } from "./helpers/releaseWorkflows";

// The approved Android plan (INF-10335), part android-ci: the Android check's
// emulator journeys are chosen by the parts a change reaches and dealt into
// jobs of about 10 recorded minutes, and the swept batch runs the Android
// JVM tests and pictures when a member changes android/ or a phone generator.

const minutes = (count: number) => count * 60_000;

const parts: AndroidPartRow[] = [
  {
    name: "words",
    test: "com.getinfinitary.app.journeys.WordsOnDeviceJourney",
    owns: ["android/app/src/main/res/values"],
  },
  {
    name: "join-read",
    test: "com.getinfinitary.app.journeys.JoinAndReadJourney",
    iphone: "join-read",
  },
];

describe("which Android journeys a change reaches", () => {
  it("reaches a part through its own test file alone", () => {
    expect(
      journeyReach(
        ["android/app/src/androidTest/kotlin/com/getinfinitary/app/journeys/JoinAndReadJourney.kt"],
        parts,
      ).parts,
    ).toEqual(["join-read"]);
  });

  it("reaches the parts that own a changed path", () => {
    expect(journeyReach(["android/app/src/main/res/values-ar/strings.xml"], parts).parts).toEqual([
      "words",
    ]);
  });

  it("reaches no journey for a JVM test or a change outside the Android check", () => {
    expect(
      journeyReach(
        [
          "android/app/src/test/kotlin/com/getinfinitary/app/pictures/ScreenPicturesTest.kt",
          "android/kit/src/test/kotlin/com/getinfinitary/kit/PhoneMessagesTest.kt",
          "src/core/devices/homeLink.ts",
          "docs/testing.md",
        ],
        parts,
      ).parts,
    ).toEqual([]);
  });

  // INF-13694: the weak-link part is a kit test, not a journey, and its edit must still run it.
  it("reaches a kit part through its own JVM test and the app's code, not through another JVM test", () => {
    const kit: AndroidPartRow[] = [
      ...parts,
      {
        name: "weak-link",
        test: "com.getinfinitary.kit.PhoneWeakLinkTest",
        iphone: "weak-link",
        kit: true,
      },
    ];
    const tests = "android/kit/src/test/kotlin/com/getinfinitary/kit/";
    expect(journeyReach([`${tests}PhoneWeakLinkTest.kt`], kit).parts).toEqual(["weak-link"]);
    expect(journeyReach([`${tests}PhoneSessionTest.kt`], kit).parts).toEqual([]);
    expect(
      journeyReach(["android/kit/src/main/kotlin/com/getinfinitary/kit/PhoneSession.kt"], kit)
        .parts,
    ).toEqual(["words", "join-read", "weak-link"]);
  });

  it("reaches every part for the app's code, a phone generator, or an unreadable change", () => {
    const every = ["words", "join-read"];
    expect(
      journeyReach(["android/app/src/main/kotlin/com/getinfinitary/app/MainActivity.kt"], parts)
        .parts,
    ).toEqual(every);
    expect(journeyReach(["scripts/generate-phone-theme.ts"], parts).parts).toEqual(every);
    expect(journeyReach(["android/app/build.gradle.kts"], parts).parts).toEqual(every);
    expect(journeyReach(undefined, parts).parts).toEqual(every);
  });
});

const folder = "android/app/src/androidTest/kotlin/com/getinfinitary/app/journeys/";
// A superclass is the one supertype Kotlin writes with a call, so the first name before a "(" is it.
const parents = new Map(
  readdirSync(folder).flatMap((file) =>
    [
      ...readFileSync(folder + file, "utf8").matchAll(/^(?:\w+ )*class (\w+)\b[^{]*?\b(\w+)\(/gm),
    ].map(([, name, parent]) => [name, parent] as const),
  ),
);
const ancestors = (name: string | undefined): string[] => {
  const parent = parents.get(name);
  return parent ? [parent, ...ancestors(parent)] : [];
};

// INF-14162: TalkTasksJourney extends TalkJourney, but its row did not own that helper, so a change that broke the part
// through the helper passed its own Android check. FoldJourney and CardsSwipeJourney were left out the same way.
describe("a change to a shared Android journey helper", () => {
  it.each([...new Set(parents.values())])(
    "chooses every part that extends %s, directly or through another",
    (helper) => {
      const extending = onDefault()
        .filter((part) => ancestors(part.test.split(".").at(-1)).includes(helper ?? ""))
        .map((part) => part.name);
      const chosen = journeyReach([`${folder}${helper}.kt`]).parts;
      expect(extending.filter((part) => !chosen.includes(part))).toEqual([]);
    },
  );
});

// INF-16910: no part owned the Settings words bundle, so a regenerated one, mostly desktop code it pulls in, ran every
// journey on six shapes, though only a journey that opens Settings on a joined computer runs it.
describe("a change to the Settings words bundle", () => {
  const helpers = (part: AndroidPartRow) => ancestors(part.test.split(".").at(-1));
  // `Journey` joins a disposable test home; a class outside it, as the sample's and the stylus's are, shows the sample.
  const joins = (part: AndroidPartRow) => helpers(part).includes("Journey");
  const opensSettings = (part: AndroidPartRow) =>
    [journeyFile(part), ...helpers(part).map((helper) => `${folder}${helper}.kt`)].some((file) => {
      const text = readFileSync(file, "utf8");
      return (
        /\b(?:tap|press)\(By\.res\("settings-button"\)/.test(text) || /KEYCODE_COMMA/.test(text)
      );
    });

  it("reaches the parts that open Settings on a joined computer, in fewer jobs than every part", () => {
    const reach = journeyReach([ANDROID_SETTINGS_SCRIPT]);
    expect(reach.parts).toEqual([
      "join-read",
      "join-away",
      "homes",
      "tailscale",
      "push",
      "widget",
      "shortcuts",
      "cards-swipe",
      "panels",
      "big-home",
      "languages",
      "rest",
      "google",
      "settings-pages",
      "secrets-approvals",
      "fold",
      "keys",
    ]);
    const times = readAndroidPartTimes();
    expect(dealAndroidJobs(reach.parts, times).length).toBeLessThan(
      dealAndroidJobs(
        onDefault().map((part) => part.name),
        times,
      ).length,
    );
  });

  it.each(
    onDefault()
      .filter((part) => joins(part) && opensSettings(part))
      .map((part) => part.name),
  )(
    "chooses %s, whose journey opens Settings by its button or Ctrl+Comma on a joined computer",
    (name) => {
      expect(journeyReach([ANDROID_SETTINGS_SCRIPT]).parts).toContain(name);
    },
  );

  it("leaves out the parts whose Settings shows only the sample", () => {
    const sampleOnly = onDefault().filter((part) => !joins(part) && opensSettings(part));
    expect(sampleOnly.map((part) => part.name)).toEqual(["stylus", "sample"]);
    expect(journeyReach([ANDROID_SETTINGS_SCRIPT]).parts).not.toContain("stylus");
    expect(journeyReach([ANDROID_SETTINGS_SCRIPT]).parts).not.toContain("sample");
  });
});

// The Phase 2 gate (INF-11636): its journey sends through Infinitary's live relay, so only a request naming it runs it.
describe("the live-relay Android part", () => {
  const live: AndroidPartRow[] = [
    ...parts,
    { name: "push-doze", test: "com.getinfinitary.app.journeys.PushDozeJourney", live: true },
  ];

  it("is dealt by no request that names no part, even one that reaches every part", () => {
    expect(
      journeyReach(["android/app/src/main/kotlin/com/getinfinitary/app/MainActivity.kt"], live)
        .parts,
    ).toEqual(["words", "join-read"]);
    expect(journeyReach(undefined, live).parts).toEqual(["words", "join-read"]);
    expect(onDefault(live).map((part) => part.name)).toEqual(["words", "join-read"]);
  });

  it("runs when a request names it", () => {
    expect(namedParts("push-doze")).toEqual(["push-doze"]);
    expect(ANDROID_PARTS.find((part) => part.name === "push-doze")?.live).toBe(true);
  });
});

describe("dealing the Android journeys into jobs", () => {
  it("keeps parts within one 10-minute job together", () => {
    expect(ANDROID_JOB_BUDGET_MS).toBe(minutes(10));
    expect(
      dealAndroidParts(["a", "b", "c"], { a: minutes(3), b: minutes(4), c: minutes(2.5) }),
    ).toEqual([{ number: 1, parts: ["a", "b", "c"] }]);
  });

  it("opens another job once the recorded minutes pass 10, each part once", () => {
    const jobs = dealAndroidParts(["a", "b", "c", "d"], {
      a: minutes(6),
      b: minutes(5.5),
      c: minutes(4.5),
      d: minutes(4),
    });
    expect(jobs).toEqual([
      { number: 1, parts: ["a", "d"] },
      { number: 2, parts: ["b", "c"] },
    ]);
  });

  it("runs a part longer than a job alone and counts an unrecorded part as five minutes", () => {
    expect(UNRECORDED_PART_MS).toBe(minutes(5));
    expect(dealAndroidParts(["long", "new1", "new2"], { long: minutes(25) }, minutes(20))).toEqual([
      { number: 1, parts: ["long"] },
      { number: 2, parts: ["new1", "new2"] },
    ]);
    expect(dealAndroidParts([], {})).toEqual([]);
  });
});

describe("dealing the parts by emulator shape", () => {
  const rows: AndroidPartRow[] = [
    ...parts,
    {
      name: "wide-one",
      test: "com.getinfinitary.app.journeys.WideOneJourney",
      devices: ["tablet"],
      why: "a tablet shows it",
    },
    {
      name: "tier",
      test: "com.getinfinitary.app.journeys.TierJourney",
      devices: ["phone-low", "tablet"],
      why: "each tier holds a level",
      onlyOn: true,
    },
  ];
  const times = {
    compact: {
      words: minutes(2),
      "join-read": minutes(3),
      "wide-one": minutes(4),
      tier: minutes(1),
    },
    tablet: { "wide-one": minutes(6) },
  };

  it("runs a part on the base shape and on each shape its row names, and an onlyOn part on those alone", () => {
    expect(partShapes(rows[0]!)).toEqual(["compact"]);
    expect(partShapes(rows[2]!)).toEqual(["compact", "tablet"]);
    expect(partShapes(rows[3]!)).toEqual(["phone-low", "tablet"]);
  });

  it("deals one shape's parts into jobs of its own, numbered across the shapes in plan order", () => {
    expect(
      dealAndroidJobs(
        ["words", "join-read", "wide-one", "tier"],
        times,
        ANDROID_JOB_BUDGET_MS,
        rows,
      ),
    ).toEqual([
      { number: 1, device: "compact", parts: ["words", "join-read", "wide-one"] },
      { number: 2, device: "phone-low", parts: ["tier"] },
      { number: 3, device: "tablet", parts: ["wide-one", "tier"] },
    ]);
  });

  it("deals no job for a shape no named part runs on", () => {
    expect(dealAndroidJobs(["words"], times, ANDROID_JOB_BUDGET_MS, rows)).toEqual([
      { number: 1, device: "compact", parts: ["words"] },
    ]);
  });

  it("reads a shape's own time, and the base's for a part the shape has not recorded", () => {
    expect(timesOn(times, "tablet")).toEqual({
      words: minutes(2),
      "join-read": minutes(3),
      "wide-one": minutes(6),
      tier: minutes(1),
    });
  });
});

describe("the recorded Android part times", () => {
  const times = readAndroidPartTimes();
  const runsOn = (shape: string) =>
    ANDROID_PART_ROWS.filter((part) => (partShapes(part) as string[]).includes(shape))
      .map((part) => part.name)
      .toSorted();

  it("hold a time for every part on every shape it runs on and for no other", () => {
    expect(Object.keys(times).toSorted()).toEqual([...ANDROID_SHAPES].toSorted());
    for (const shape of ANDROID_SHAPES)
      expect(Object.keys(times[shape] ?? {}).toSorted(), shape).toEqual(runsOn(shape));
    // Each time the runner prints holds its test home's start, which alone takes longer, so a shorter time is
    // a test's own duration from a report instead.
    for (const shape of ANDROID_SHAPES)
      for (const [part, ms] of Object.entries(times[shape] ?? {}))
        expect(ms, `${part} on ${shape}`).toBeGreaterThanOrEqual(10_000);
  });

  it("deal every part into jobs that end within the journeys job's limit on a slow runner", () => {
    const { jobs } = loadYamlFile(".github/workflows/android.yml") as {
      jobs: { journeys: { "timeout-minutes": number } };
    };
    const limit = minutes(jobs.journeys["timeout-minutes"]);
    const slowest = (recorded: number) =>
      ANDROID_JOB_START_MS + recorded * ANDROID_SLOW_RUNNER_FACTOR;
    expect(slowest(ANDROID_JOB_BUDGET_MS)).toBeLessThanOrEqual(limit);
    const every = dealAndroidJobs(
      ANDROID_PARTS.map((part) => part.name),
      times,
    );
    for (const job of every) {
      const here = timesOn(times, job.device);
      const recorded = job.parts.reduce((sum, part) => sum + (here[part] ?? UNRECORDED_PART_MS), 0);
      expect(slowest(recorded), `${job.device}: ${job.parts.join(" ")}`).toBeLessThanOrEqual(limit);
    }
  });
});

describe("the swept batch's Android reading", () => {
  it("runs the Android check for the app, a phone generator, the check itself, or an unreadable change", () => {
    expect(batchRunsAndroid(["android/gradle/libs.versions.toml"])).toBe(true);
    expect(batchRunsAndroid(["scripts/generate-messages.ts", "src/shared/i18n/en.ts"])).toBe(true);
    expect(batchRunsAndroid([".github/workflows/android.yml"])).toBe(true);
    expect(batchRunsAndroid(undefined)).toBe(true);
  });

  it("skips it for a change the Android check does not read", () => {
    expect(
      batchRunsAndroid(["ios/Infinitary/InfinitaryApp/PhoneSceneTouches.swift", "docs/ios.md"]),
    ).toBe(false);
  });
});

describe("a request's named parts", () => {
  it("keeps the plan's order and refuses a part the plan does not have", () => {
    expect(namedParts("  words  ")).toEqual(["words"]);
    expect(() => namedParts("words join-reed")).toThrow(
      "No Android part is named join-reed; the parts are words",
    );
  });
});

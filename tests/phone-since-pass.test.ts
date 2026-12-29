import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type EditSides,
  ownEdits,
  type PartTable,
  partReach,
  sinceDiff,
  withPassDiffs,
} from "../scripts/affected-phone";
import { AFFECTED_REQUEST_TITLE, lastPass, type PhoneRun } from "../scripts/phone-last-pass";

// Fix 4 of the daily velocity review, the captain's "After a pass, let a phone request find its last pass itself and
// compare words and test edits only since that pass".

// The phone's message lines a diff adds or removes, by the message each names.
const messages = (diff: string) =>
  [
    ...new Set(
      diff
        .split("\n")
        .filter((line) => /^[+-][^+-]/.test(line))
        .map((line) => /`(\w+)`\(|^[+-]\s*"(\w+)"/.exec(line))
        .map((found) => found?.[1] ?? found?.[2]),
    ),
  ].sort();

describe("the words a phone request reads after a pass", () => {
  // Request 46991078644 on the App Store link branch named its last pass, 9f74931a, the version request 46974709317
  // passed. Both versions sit on the same merge point with main. The fixture keeps the two words files' whole-change
  // diff from that merge point and the change's own edit at each version, read by git as the chooser reads them.
  const fixture = JSON.parse(
    readFileSync("tests/fixtures/phone-changes/app-store-link-since-pass.json", "utf8"),
  ) as {
    changeDiff: string;
    passEdit: string;
    nowEdit: string;
  };

  it("drops a message the pass already proved and keeps each one added since", () => {
    // Before the pass the change added phoneSettingsAppStore, which the phone's Settings reads, and
    // settingsDevicesPanelPhoneAppStore; after it, six more desktop panel messages.
    expect(messages(fixture.changeDiff)).toEqual([
      "phoneSettingsAppStore",
      "settingsDevicesPanelPhoneAppScan",
      "settingsDevicesPanelPhoneAppStore",
      "settingsDevicesPanelPhoneHaveApp",
      "settingsDevicesPanelPhoneStepApp",
      "settingsDevicesPanelPhoneStepPair",
      "settingsDevicesPanelPhoneSteps",
      "settingsDevicesPhoneAppCodeLabel",
    ]);
    // settingsDevicesPanelPhoneAppStore shares a hunk with the newer AppScan and HaveApp lines, so it stays.
    expect(messages(sinceDiff(fixture.changeDiff, fixture.passEdit, fixture.nowEdit))).toEqual([
      "settingsDevicesPanelPhoneAppScan",
      "settingsDevicesPanelPhoneAppStore",
      "settingsDevicesPanelPhoneHaveApp",
      "settingsDevicesPanelPhoneStepApp",
      "settingsDevicesPanelPhoneStepPair",
      "settingsDevicesPanelPhoneSteps",
      "settingsDevicesPhoneAppCodeLabel",
    ]);
  });

  it("reads the whole change when the pass edited nothing these files hold", () => {
    expect(sinceDiff(fixture.changeDiff, "", fixture.nowEdit)).toBe(fixture.changeDiff);
  });
});

describe("a phone request finding its last pass", () => {
  // The App Store link branch's requests: 46954934129 passed at cd83e3cc, 46974709317 at 9f74931a, 46991048859 failed
  // and 46991078644 passed at 30cb6fda, and 47020608648 is the request now running.
  const run = (
    id: number,
    sha: string,
    conclusion: string | null,
    title = AFFECTED_REQUEST_TITLE,
  ): PhoneRun => ({
    id,
    head_sha: sha,
    display_title: title,
    status: conclusion ? "completed" : "in_progress",
    conclusion,
  });
  const runs = [
    run(47020608648, "c1e1f0f040dcbfc34d07019786d34b313f3ca604", null),
    run(46991078644, "30cb6fda0c11c28207e3beb90cedfb5760a757f8", "success"),
    run(46991048859, "30cb6fda0c11c28207e3beb90cedfb5760a757f8", "failure"),
    run(46974709317, "9f74931a814210031e75483074bfb30113b22f1d", "success"),
    run(46954934129, "cd83e3cc4d83e138ffd49e1c47c17b6d858bdd1c", "success"),
  ];

  it("takes the newest affected request that passed before it", () => {
    expect(lastPass(runs, 47020608648)).toEqual({
      commit: "30cb6fda0c11c28207e3beb90cedfb5760a757f8",
      run: 46991078644,
    });
    // A full rerun of the 3:03 PM request finds the pass its first attempt found, never itself.
    expect(lastPass(runs, 46991078644)).toEqual({
      commit: "9f74931a814210031e75483074bfb30113b22f1d",
      run: 46974709317,
    });
  });

  // The captain's approved "a carried pass names the run it came from" (docs/testing/worked-out-phone-values.md).
  it("names the run a request's own last pass came from, and none for a version no run passed", () => {
    expect(lastPass(runs, 47020608648, "9f74931a814210031e75483074bfb30113b22f1d")).toEqual({
      commit: "9f74931a814210031e75483074bfb30113b22f1d",
      run: 46974709317,
    });
    expect(lastPass(runs, 47020608648, "c1e1f0f040dcbfc34d07019786d34b313f3ca604")).toBeUndefined();
  });

  it("takes no run of named parts, one device or a failure as a pass", () => {
    const others = [
      run(46991078644, "30cb6fda0c11c28207e3beb90cedfb5760a757f8", "success", "phone"),
      ...runs.slice(2, 3),
    ];
    expect(lastPass(others, 47020608648)).toBeUndefined();
  });
});

describe("a phone request after a pass whose change no longer edits a test file", () => {
  // Fix 6 of the Dec 5 daily velocity review, the captain's "Stop a phone request after a pass from repeating every
  // part when a changed UI test file is missing from its test diff", restoring docs/testing.md's "checks only the
  // parts the change's own edits since that version reach". Request 47457320437 checked 3e85a1bc against its pass at
  // 39e76c91. Between them the branch was rebuilt on a batch version that already carried its edits to the cards-form
  // and fold tests, so the change no longer edits those two files and its test diff holds no section for them. The
  // fixture keeps the test diff that request read, both files' diffs from the pass to now as git read them (empty: the
  // files are as they passed), and the test files it read at 3e85a1bc.
  const fixture = JSON.parse(
    readFileSync("tests/fixtures/phone-changes/inf-9365-since-pass.json", "utf8"),
  ) as { testDiff: string; passDiffs: Record<string, string>; testFiles: Record<string, string> };
  const tests = "ios/Infinitary/InfinitaryUITests/";
  const form = `${tests}PhoneJourney+CardsForm.swift`;
  const fold = `${tests}PhoneJourney+Fold.swift`;
  // The rows of scripts/phone-test-plan.ts's PHONE_PARTS at 3e85a1bc whose tests these files declare, the rest part last.
  const parts: PartTable = [
    { name: "cards-form", test: "testCardForm" },
    { name: "cards-media", test: "testCardMediaAndBody" },
    { name: "card-questions", test: "testCardQuestionSteps" },
    { name: "fold", test: "testLayoutFollowsTheFold" },
    { name: "rest", test: "testCharacterAndPastChoices" },
  ];
  // The request's changed UI test files, as its placement recorded them.
  const reasons = [
    `${tests}PhoneJourney+CardQuestions.swift`,
    form,
    `${tests}PhoneJourney+CardsMedia.swift`,
    fold,
    `${tests}PhoneWaits.swift`,
  ];
  const repeated = (testDiff: string, files = fixture.testFiles) =>
    partReach(reasons, testDiff, Object.keys(files), (path) => files[path], parts)
      .filter((each) => each.repeat)
      .map((each) => each.part)
      .sort();

  it("repeats only the parts the edits since the pass reach", () => {
    expect(repeated(fixture.testDiff)).toEqual([
      "card-questions",
      "cards-form",
      "cards-media",
      "fold",
      "rest",
    ]);
    const read = withPassDiffs(fixture.testDiff, reasons, (path) => fixture.passDiffs[path] ?? "");
    expect(repeated(read)).toEqual(["card-questions", "cards-media"]);
  });

  it("repeats the parts a test file's own diff since the pass reaches", () => {
    // Had the batch not carried the fold test's edit, the file would stand as before the change: its line 261 reads the
    // answered form directly again, the opposite of the edit the pass proved.
    const proved = "        let answered = answeredPhoneForm(in: app)";
    const undone =
      '        let answered = app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", phoneAnsweredFormPattern)).firstMatch';
    const files = {
      ...fixture.testFiles,
      [fold]: (fixture.testFiles[fold] ?? "").replace(proved, undone),
    };
    expect(files[fold]?.split("\n")[260]).toBe(undone);
    const sincePass = (path: string) =>
      path === fold
        ? [
            `diff --git a/${fold} b/${fold}`,
            `--- a/${fold}`,
            `+++ b/${fold}`,
            "@@ -261 +261 @@ extension PhoneJourney {",
            `-${proved}`,
            `+${undone}`,
            "",
          ].join("\n")
        : (fixture.passDiffs[path] ?? "");
    expect(repeated(withPassDiffs(fixture.testDiff, reasons, sincePass), files)).toEqual([
      "card-questions",
      "cards-media",
      "fold",
    ]);
  });
});

describe("an edit git draws from another line after the branch was brought up to date", () => {
  // docs/testing.md, "What a task branch requests": a request after only bringing the branch up to date checks none. The
  // open link count branch passed its phone check at e8e5954, then was rebased to f81386d with the same Spanish words
  // entry, which git now drew two closing tags earlier, so the chooser counted the file and chose a phone job. The
  // fixture keeps both of git's diffs whole and, of the file on each side, the entry with the ones beside it.
  type Version = { edit: string } & EditSides;
  const { lastPass, now } = JSON.parse(
    readFileSync("tests/fixtures/phone-changes/inf-17263-redrawn.json", "utf8"),
  ) as { lastPass: Version; now: Version };

  it("counts no file whose edit is the one that passed", () => {
    const first = (edit: string) => edit.split("\n").find((line) => /^\+ /.test(line));
    expect(first(lastPass.edit)).toBe("+  <key>cardShareAllowanceUnlimited</key>");
    expect(first(now.edit)).toBe("+    </dict>");
    expect(ownEdits(lastPass.edit, now.edit, () => ({ since: lastPass, now }))).toEqual([]);
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { JOURNEYS, plainTaps, TAP_OWNER, tapProblem } from "../scripts/phone-taps";

/**
 * The tap check (INF-2485: the choice card's Discard and close, sent as a plain
 * XCTest tap, reached the app while UIKit still ignored touches for the arriving
 * alert, and the close question stayed open; docs/ios.md's rule, from INF-1477 and
 * INF-1541's "checks each target itself", is that every journey tap goes through
 * tapOnPhone). `pnpm check` runs it over the tree; here, what it refuses. The owner
 * is the code's own file; the refused line is the one that dropped its tap.
 */
describe("the tap check", () => {
  const JOURNEY = "ios/Infinitary/InfinitaryUITests/PhoneJourney.swift";
  const owner = readFileSync(TAP_OWNER.path, "utf8");

  it("passes the taps tapOnPhone itself sends", () => {
    // An element's tap, a coordinate's tap and the tap at a steady frame (tapOnPhone(whereSteady:in:)).
    const outside = plainTaps(JOURNEY, owner);
    expect(outside.filter((call) => !call.kind)).toHaveLength(3);
    expect(outside.filter((call) => call.kind === "doubleTap")).toHaveLength(1);
    expect(plainTaps(TAP_OWNER.path, owner)).toEqual([]);
  });

  it("refuses the plain tap that left the close question open, at its line", () => {
    const text = [
      "    private func verifyCardMediaAndBody() async throws {",
      '        tapOnPhone(app.buttons["close-card"])',
      '        let question = app.alerts[try XCTUnwrap(fixture["closeTitle"] as? String)]',
      "        XCTAssertTrue(question.waitForPresence(timeout: 10), app.debugDescription)",
      '        question.buttons[try XCTUnwrap(fixture["discardAndClose"] as? String)].tap()',
      "    }",
    ].join("\n");
    const taps = plainTaps(JOURNEY, text);
    expect(taps).toEqual([{ path: JOURNEY, line: 5 }]);
    expect(taps.map(tapProblem)[0]).toMatch(
      /^ios\/Infinitary\/InfinitaryUITests\/PhoneJourney\.swift:5: .* tapOnPhone/,
    );
  });

  it("owns the tap in tapOnPhone, not in its file: a plain tap elsewhere in PhoneKeys.swift is refused", () => {
    const helper = [
      "@MainActor func closeKeyboard(_ app: XCUIApplication) {",
      '    app.buttons["Done"].tap()',
      "}",
    ];
    const text = `${owner}\n${helper.join("\n")}\n`;
    expect(plainTaps(TAP_OWNER.path, text)).toEqual([
      { path: TAP_OWNER.path, line: owner.split("\n").length + 2 },
    ]);
  });

  it("reads only code: a tap a comment or a string names is no tap", () => {
    const text = [
      "// A plain button.tap() skips the steady wait.",
      "/* Never sheet.tap(): /* nested */ the sheet is still arriving. */",
      'let advice = "use tapOnPhone, not .tap()"',
      'let raw = #"element.tap()"#',
      '    tapOnPhone(app.buttons["Done"])',
    ].join("\n");
    expect(plainTaps(JOURNEY, text)).toEqual([]);
  });
});

// The phone journey rule in docs/testing.md: only the corresponding observation or gesture owner may time a
// wait or inject a touch. These are the calls the card, keyboard, settings and shared clock paths use.
describe("phone journey waits and steady taps", () => {
  const swift = "ios/Infinitary/InfinitaryUITests/";
  const cases = [
    [swift, "PhoneKeys.swift", "tapOnPhone", "element.tap()"],
    [swift, "PhoneKeys.swift", "doubleTapOnPhone", "viewer.doubleTap()"],
    [
      swift,
      "PhoneWaits.swift",
      "data",
      "try await Task.sleep(for: .seconds(PhoneWaitDeadline.tick))",
    ],
    [
      swift,
      "PhoneWaitsTests.swift",
      "testDelayedFileSurvivesAStallOnlyWhenNotGrading",
      "Thread.sleep(forTimeInterval: 0.2)",
    ],
    [swift, "PhoneWaits.swift", "readPhoneUntil", "try await Task.sleep(for: .seconds(interval))"],
    [
      swift,
      "PhoneWaits.swift",
      "staysTrue",
      "try await Task.sleep(for: .seconds(PhoneWaitDeadline.tick))",
    ],
    [
      swift,
      "PhoneWaits.swift",
      "waitForPhonePredicate",
      "RunLoop.current.run(until: Date(timeIntervalSinceNow: PhoneWaitDeadline.tick))",
    ],
    [
      swift,
      "PhoneWaitsTests.swift",
      "testFrozenClockStillExpiresAtTheWallCap",
      "Thread.sleep(forTimeInterval: phoneRequestBudget(budget))",
    ],
    [JOURNEYS, "PhoneTaps.kt", "tapWhenStill", "target.click()"],
    [
      JOURNEYS,
      "PhoneTaps.kt",
      "tapWhenStill",
      "back.performAction(AccessibilityNodeInfo.ACTION_CLICK)",
    ],
    [JOURNEYS, "PhoneTaps.kt", "holdWhenStill", "found.longClick()"],
    [JOURNEYS, "PhoneTaps.kt", "tapWhenStill", "device.click(bounds.centerX(), bounds.centerY())"],
    [JOURNEYS, "PhoneTaps.kt", "tapWhenStill", "compose.onNode(send).performClick()"],
    [JOURNEYS, "PhoneTaps.kt", "holdWhenStill", "performTouchInput { longClick() }"],
    [JOURNEYS, "CardNodes.kt", "waitUntil", "SystemClock.sleep(interval)"],
    [JOURNEYS, "CardsMediaJourney.kt", "doubleTap", "SystemClock.sleep(TAP_GAP_MS)"],
    [JOURNEYS, "KeyboardJourney.kt", "drag", "SystemClock.sleep(holdMillis)"],
    [JOURNEYS, "TalkTasksJourney.kt", "busyAsTheFingerGoesDown", "SystemClock.sleep(STALL_MS)"],
  ] as const;

  it("limits each call to both its owner path and its owner body", () => {
    for (const [folder, file, owner, call] of cases) {
      const ios = folder === swift;
      const journey = folder + (ios ? "PhoneJourney+CardsSwipe.swift" : "CardsSwipeJourney.kt");
      for (const path of [folder + file, journey]) {
        for (const name of [owner, ios ? "verifySwipeDeckOrder" : "deckOrder"]) {
          const source = `${ios ? "func" : "fun"} ${name}() {\n    ${call}\n}`;
          const problems = plainTaps(path, source);
          if (path === folder + file && name === owner) expect(problems, source).toEqual([]);
          else expect(problems, source).toContainEqual(expect.objectContaining({ path, line: 2 }));
        }
      }
    }
  });

  it("rejects bare idle waits even in a wait owner and never grants the next statement its exception", () => {
    for (const [folder, file, owner, call] of cases) {
      const ios = folder === swift;
      const idle = ios ? "app.waitForQuiescence()" : "device.waitForIdle()";
      const source = `${ios ? "func" : "fun"} ${owner}() { ${idle} }; ${call}`;
      const problems = plainTaps(folder + file, source);
      expect(problems[0]?.kind, source).toBe("idle");
      expect(problems.length, source).toBeGreaterThanOrEqual(2);
    }
  });

  it("checks multiline calls, not quoted advice or comments", () => {
    const path = `${JOURNEYS}CardsSwipeJourney.kt`;
    const source = [
      "// UiAutomator's waitForIdle() does not wait for a scroll.",
      'val advice = """SystemClock.sleep(200)"""',
      "/* Do not call /* device.click(x, y) */ here. */",
      "SystemClock . sleep\n    (HOLD_PAST_MS)",
      "device.waitForIdle()",
      "waitFor(UNDO)?.click()",
      "tap(UNDO)",
    ].join("\n");
    expect(plainTaps(path, source)).toEqual([
      { path, line: 4, kind: "sleep" },
      { path, line: 6, kind: "idle" },
      { path, line: 7, kind: "touch" },
    ]);
  });
});

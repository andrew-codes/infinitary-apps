/** Phone journeys wait for observations and route taps through the platform's steady-target owner (docs/testing.md). */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { blankSwift, UI_TESTS } from "./affected-phone.ts";

export const TAP_OWNER = { path: `${UI_TESTS}PhoneKeys.swift`, function: "tapOnPhone" } as const;
const androidTests = "android/app/src/androidTest/kotlin/com/getinfinitary/app/";
export const JOURNEYS = `${androidTests}journeys/`;
const listing = `${androidTests}store/PlayListingCapture.kt`;

type Kind = "tap" | "doubleTap" | "touch" | "sleep" | "idle";
export type PlainTap = { path: string; line: number; kind?: Kind };

// Exceptions belong to a function, never its whole file. The clock and busy-touch tests deliberately stall a real thread.
const owners: Partial<Record<Kind, Record<string, string[]>>> = {
  tap: { [TAP_OWNER.path]: [TAP_OWNER.function] },
  doubleTap: { [TAP_OWNER.path]: ["doubleTapOnPhone"] },
  touch: { [`${JOURNEYS}PhoneTaps.kt`]: ["tapWhenStill", "holdWhenStill"] },
  sleep: {
    [`${UI_TESTS}PhoneWaits.swift`]: ["data", "readPhoneUntil", "staysTrue", "waitForPhonePredicate"],
    [`${UI_TESTS}PhoneWaitsTests.swift`]: ["testDelayedFileSurvivesAStallOnlyWhenNotGrading", "testFrozenClockStillExpiresAtTheWallCap"],
    [`${JOURNEYS}CardNodes.kt`]: ["waitUntil"],
    [`${JOURNEYS}KeyboardJourney.kt`]: ["drag"],
    [`${JOURNEYS}TalkTasksJourney.kt`]: ["busyAsTheFingerGoesDown"],
    [`${JOURNEYS}CardsMediaJourney.kt`]: ["doubleTap"],
  },
};

// The two languages share nested comments, quoted strings and brace bodies. Skip default argument closures
// before finding the body, and use offsets so a call on the same line after the closing brace is still checked.
function ownerBodies(code: string, names: string[]) {
  const bodies: { start: number; end: number }[] = [];
  for (const decl of code.matchAll(/\b(?:fun|func)\s+(?:\w+\.)?(\w+)(?:<[^>]+>)?\s*\(/g)) {
    if (!names.includes(decl[1]!)) continue;
    let pos = decl.index + decl[0].length;
    let depth = 1;
    while (pos < code.length && depth > 0) {
      if (code[pos] === "(") depth++;
      if (code[pos++] === ")") depth--;
    }
    const signature = /^[^{}=]*\{/.exec(code.slice(pos));
    if (!signature) continue;
    const start = pos + signature[0].length;
    depth = 1;
    for (pos = start; pos < code.length && depth > 0; pos++) {
      if (code[pos] === "{") depth++;
      if (code[pos] === "}") depth--;
    }
    if (!depth) bodies.push({ start, end: pos });
  }
  return bodies;
}

export function plainTaps(path: string, text: string): PlainTap[] {
  const code = blankSwift(text);
  const violations: { offset: number; kind: Kind }[] = [];
  function refuse(kind: Kind, pattern: RegExp) {
    const names = owners[kind]?.[path];
    const allowed = names ? ownerBodies(code, names) : [];
    for (const call of code.matchAll(pattern)) {
      if (allowed.some((body) => body.start <= call.index && call.index < body.end)) continue;
      violations.push({ offset: call.index, kind });
    }
  }
  if (path.endsWith(".swift")) {
    refuse("tap", /\.\s*tap\s*\(/g);
    refuse("doubleTap", /\.\s*doubleTap\s*\(/g);
  } else {
    refuse("touch", /\b(?:click|longClick|performClick|clickAndWait|performTouchInput)\s*[({]|\bperformAction\s*\(\s*(?:AccessibilityNodeInfo\s*\.\s*)?ACTION_(?:LONG_)?CLICK\b/g);
  }
  refuse("sleep", /\b(?:sleep|usleep|delay|asyncAfter)\s*\(|\bRunLoop\s*\.\s*current\s*\.\s*run\s*\(/g);
  refuse("idle", /\b(?:waitForIdle|waitForIdleSync|awaitIdle|waitForQuiescence)\s*\(/g);
  return violations.sort((a, b) => a.offset - b.offset).map(({ offset, kind }) => {
    const line = code.slice(0, offset).split("\n").length;
    return kind === "tap" ? { path, line } : { path, line, kind };
  });
}

export function tapProblem(tap: PlainTap): string {
  const where = `${tap.path}:${tap.line}: `;
  switch (tap.kind) {
    case "sleep":
    case "idle":
      return `${where}a ${tap.kind === "sleep" ? "fixed delay" : "bare idle wait"} cannot tell when the phone is ready; wait on the app or test home with ${tap.path.endsWith(".kt") ? "CardNodes.waitUntil" : "waitForPhonePredicate or readPhoneUntil"}, or observe a forbidden effect with staysTrue`;
    case "touch":
      return `${where}a direct press can land while the target moves; use tapWhenStill or holdWhenStill`;
    case "doubleTap":
      return `${where}wait for the zoom target with doubleTapOnPhone`;
    default:
      return `${where}a plain XCTest tap skips tapOnPhone, which waits for its target and the screen inside it to hold still and reads whether the simulator delivered the touch (docs/ios.md)`;
  }
}

function main(): number {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const paths = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", UI_TESTS, JOURNEYS, listing],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
    .split("\0")
    .filter((path) => /\.(swift|kt)$/.test(path));
  const taps = paths.flatMap((path) => {
    try {
      return plainTaps(path, readFileSync(resolve(root, path), "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  });
  for (const tap of taps) console.error(tapProblem(tap));
  if (taps.length) {
    console.error(`phone taps: ${taps.length} unguarded tap(s) or wait(s)`);
    return 1;
  }
  console.log(`phone taps: checked taps and waits in ${paths.length} Swift and Kotlin UI test files`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main();

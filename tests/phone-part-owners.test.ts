import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { partReach, requestedParts } from "../scripts/affected-phone";
import { journeyStrings, ownerGaps, phoneSwiftFiles } from "../scripts/phone-owner-witnesses";

const { tests, production } = phoneSwiftFiles(fileURLToPath(new URL("..", import.meta.url)));
const chosen = (paths: string[]) =>
  requestedParts(
    paths,
    partReach(paths, "", [], () => undefined),
  ).map(({ part }) => part);

// INF-16742's fix 3, the captain's pick: only the launch path stays on every phone part; a file reached after a press
// names the parts that drive it, and a missed break surfaces at the phone release's whole run.
describe("the phone files every part owns", () => {
  it("runs a real Settings change on the parts that open Settings, not on every part", () => {
    // The files of b01ec18371 (keep a press on the Settings side switch through a redraw), which ran every part.
    const paths = [
      "docs/ios.md",
      "ios/Infinitary/InfinitaryApp/PhoneSettingsParts.swift",
      "ios/Infinitary/InfinitaryApp/PhoneSettingsSheet.swift",
      "release-notes/changes/iphone-settings-side-switch-keeps-a-tap.json",
    ];
    expect(chosen(paths).sort()).toEqual([
      "big-home",
      "cards-swipe",
      "fold",
      "google",
      "homes",
      "join-activity",
      "join-away",
      "join-read",
      "languages",
      "move-reach",
      "panels",
      "push",
      "rest",
      "sample",
      "settings-pages",
      "tailscale",
      "take-over",
      "talk-compose",
      "talk-drafts",
    ]);
  });

  it("runs only the smoke part for the Home Screen widget, which no part draws", () => {
    expect(chosen(["ios/Infinitary/InfinitaryWidget/InfinitaryWidget.swift"])).toEqual([
      "join-read",
    ]);
  });

  it("runs the permission prompts' words on the smoke part and the Shortcuts' rest part", () => {
    expect(chosen(["ios/Infinitary/InfinitaryApp/ja.lproj/InfoPlist.strings"])).toEqual([
      "join-read",
      "rest",
    ]);
  });

  it("runs the rest part for a change to how a task's saved-fact lines or summary facts are worded", () => {
    // b4bf6d84824 changed how PhoneWork words a waiting task's status, which the rest part's crew summary compares
    // with the desktop's words, and its request ran no rest part.
    for (const path of [
      "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneWork.swift",
      "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneTaskFacts.swift",
    ])
      expect(chosen([path])).toContain("rest");
  });
});

describe("the parts a journey names a file's identifiers in", () => {
  const strings = journeyStrings(tests) ?? new Map<string, Set<string>>();

  it("own that file", () => {
    expect(journeyStrings(tests)).toBeDefined();
    expect(ownerGaps(production, strings)).toEqual([]);
  });

  it("are named when the table leaves one out", () => {
    // Every part's journey starts at launchFresh, which waits for the join screen's paste-link button.
    const path = "ios/Infinitary/InfinitaryApp/InfinitaryApp.swift";
    const [gap] = ownerGaps(new Map([[path, production.get(path) ?? ""]]), strings, () => []);
    expect(gap?.path).toBe(path);
    expect(gap?.identifiers).toContain("paste-link");
    expect(gap?.parts).toContain("join-read");
    expect(gap?.parts).toContain("talk-compose");
  });
});

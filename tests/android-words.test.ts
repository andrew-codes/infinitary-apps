import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { journeyReach, onDefault } from "../scripts/android-test-plan.ts";
import {
  ANDROID_CATALOG,
  ANDROID_MESSAGE_FILLS,
  ANDROID_MESSAGES,
  androidWordsFile,
  androidWordsReach,
} from "../scripts/android-words.ts";
import { before } from "../scripts/words-diff.ts";

// Fix 4 of the Dec 22 phone check waste review (the captain's "Android gets the words reach iPhone has"): a regenerated
// Android words file reaches only what each file calling a changed message reaches, as INF-6223's answer has the iPhone
// chooser read its own. Each case is a real change to main, its two generated files kept only on their changed lines
// (the messages file with its header and closing line), and its sources a real Kotlin file of that version.

type Recorded = {
  paths: string[];
  generated: Record<string, { diff: string; after: string }>;
  sources: Record<string, string>;
};
const { texts, cases } = JSON.parse(
  readFileSync("tests/fixtures/android-changes/words.json", "utf8"),
) as {
  texts: Record<string, string>;
  cases: Record<string, Recorded>;
};

function words(name: string) {
  const each = cases[name]!;
  const sources = new Map(Object.entries(each.sources).map(([path, id]) => [path, texts[id]!]));
  const reaches = new Map(
    Object.entries(each.generated).map(([path, { diff, after }]) => [
      path,
      androidWordsReach(diff, texts[after], sources, path),
    ]),
  );
  return { each, sources, reaches };
}

const every = onDefault().map((part) => part.name);

/** The zero-context diff of the messages file's line `at` (1-based) written again, as a regenerated line would be. */
const rewritten = (text: string, at: number) => {
  const line = text.split("\n")[at - 1]!;
  return `--- a/${ANDROID_MESSAGES}\n+++ b/${ANDROID_MESSAGES}\n@@ -${at} +${at} @@\n-${line}\n+${line}\n`;
};

describe("a regenerated Android words file", () => {
  it("reaches no part for desktop words no Android code calls", () => {
    // fb209d7d2ed added Secrets' "Allowed for this task" words; SecretsViews.kt calls other Secrets messages only.
    const { each, reaches } = words("fb209d7d2ed");
    expect(reaches.get(ANDROID_MESSAGES)).toEqual([]);
    expect(reaches.get(ANDROID_MESSAGE_FILLS)).toEqual([]);
    // Its string files reach the words part, which owns them, and its test fixture no part; its hosts are read below.
    const paths = each.paths.filter((path) => !path.endsWith("Host.generated.js"));
    expect(journeyReach(paths, undefined, reaches as Map<string, string[]>).parts).toEqual([
      "words",
    ]);
  });

  it("reaches what a change to the app's own file calling a changed message reaches", () => {
    // 7e67125faf2 added the join screen's scan and paste words, which JoinScreen.kt calls through PhoneMessages.
    const { reaches } = words("7e67125faf2");
    expect(reaches.get(ANDROID_MESSAGES)).toEqual(every);
    expect(reaches.get(ANDROID_MESSAGE_FILLS)).toEqual(every);
  });

  it("follows an import's other name for PhoneMessages", () => {
    // PlayListingCapture.kt imports PhoneMessages as Words and calls the sample photo card's title through it; it is
    // test code no part runs, so it reaches every part. The change is that message's line written again.
    const capture =
      "android/app/src/androidTest/kotlin/com/getinfinitary/app/store/PlayListingCapture.kt";
    const sources = new Map([[capture, readFileSync(capture, "utf8")]]);
    const after = readFileSync(ANDROID_MESSAGES, "utf8");
    const at = after
      .split("\n")
      .findIndex((line) => line.includes("fun `phoneSampleCardPhotoTitle`("));
    const diff = rewritten(after, at + 1);
    expect(androidWordsReach(diff, after, sources, ANDROID_MESSAGES)).toEqual(every);
  });

  it("follows a function reference to a message, and still reaches no part for one the file never names", () => {
    // INF-17295: PhoneTaskFacts.kt hands each checks count over as PhoneMessages::name, which gave every words change
    // every part. It never names the sample photo card's title.
    const facts = "android/kit/src/main/kotlin/com/getinfinitary/kit/PhoneTaskFacts.kt";
    const sources = new Map([[facts, readFileSync(facts, "utf8")]]);
    const after = readFileSync(ANDROID_MESSAGES, "utf8");
    const reach = (message: string) => {
      const at = after.split("\n").findIndex((line) => line.includes(`fun \`${message}\`(`));
      expect(at, message).toBeGreaterThan(-1);
      return androidWordsReach(rewritten(after, at + 1), after, sources, ANDROID_MESSAGES);
    };
    expect(reach("taskChecksPassedCount")).toEqual(every);
    expect(reach("phoneSampleCardPhotoTitle")).toEqual([]);
  });

  it("keeps the file's own reach for a source it cannot follow, a line naming no message or an unreadable diff", () => {
    const { each, sources } = words("fb209d7d2ed");
    const { diff, after } = each.generated[ANDROID_MESSAGES]!;
    // The object passed along, and its class, whose members Kotlin can look up by name at run time.
    for (const unread of ["val words = PhoneMessages\n", "val words = PhoneMessages::class\n"]) {
      const passed = new Map([
        ...sources,
        ["android/app/src/main/kotlin/com/getinfinitary/app/Words.kt", unread],
      ]);
      expect(
        androidWordsReach(diff, texts[after], passed, ANDROID_MESSAGES),
        unread,
      ).toBeUndefined();
    }
    const object = texts[after]!.split("\n").indexOf("object PhoneMessages {") + 1;
    expect(
      androidWordsReach(rewritten(texts[after]!, object), texts[after], sources, ANDROID_MESSAGES),
    ).toBeUndefined();
    expect(androidWordsReach(undefined, texts[after], sources, ANDROID_MESSAGES)).toBeUndefined();
  });
});

// The card and panel hosts are the same generated files in both apps (scripts/generate-phone-cards.ts), so these are the
// iPhone chooser's recorded host changes, read at the Android copy's path.
describe("a regenerated Android card host", () => {
  const ios = JSON.parse(
    readFileSync("tests/fixtures/phone-changes/inf-6223-words.json", "utf8"),
  ) as {
    texts: Record<string, string>;
    cases: Record<string, Recorded>;
  };
  const host = (name: string, file: string) => {
    const from = `ios/Infinitary/InfinitaryApp/CardAssets/${file}`;
    const to = `android/app/src/main/assets/cards/${file}`;
    const { diff, after } = ios.cases[name]!.generated[from]!;
    return androidWordsReach(diff.replaceAll(from, to), ios.texts[after], new Map(), to);
  };

  it("reaches no part when only its catalog's messages changed", () => {
    // cadd726dc added the command panel's words, which both hosts bundle and neither host's code calls.
    expect(host("cadd726dc", "CardHost.generated.js")).toEqual([]);
    expect(host("cadd726dc", "PanelHost.generated.js")).toEqual([]);
  });

  it("keeps its own reach when its code changed", () => {
    // One hunk of 6b3f5ff11, which added the build identity's schema to the card host.
    expect(host("6b3f5ff11", "CardHost.generated.js")).toBeUndefined();
    expect(journeyReach(["android/app/src/main/assets/cards/CardHost.generated.js"]).parts).toEqual(
      every,
    );
  });
});

// INF-16784's part 2 (the captain's "unnecessary coupling"): the words left both hosts for one catalog file per app,
// which each chooser reads as the catalog. These are the iPhone chooser's recorded catalog changes, read at the Android
// copies' paths, since scripts/generate-phone-cards.ts writes the same messages for both apps.
describe("a regenerated Android card catalog file", () => {
  const ios = "ios/Infinitary/InfinitaryApp/CardAssets/";
  const android = "android/app/src/main/assets/cards/";
  const { hosts, cases } = JSON.parse(
    readFileSync("tests/fixtures/phone-changes/inf-16784-catalog-file.json", "utf8"),
  ) as { hosts: Record<string, string>; cases: Record<string, { diff: string; after: string }> };
  const read = new Map(
    Object.entries(hosts).map(([path, text]) => [path.replace(ios, android), text]),
  );
  const reach = (name: string, given: ReadonlyMap<string, string> = read) => {
    const { diff, after } = cases[name]!;
    return androidWordsReach(
      diff.replaceAll(ios, android),
      after,
      new Map(),
      ANDROID_CATALOG,
      given,
    );
  };

  it("reaches no part for new messages no host calls", () => {
    // bc8e70320cb added the draft review card's words, which only the desktop calls.
    expect(androidWordsFile(ANDROID_CATALOG)).toBe(true);
    expect(reach("bc8e70320cb")).toEqual([]);
  });

  it("reaches what a change to each host calling a changed message reaches", () => {
    // 0cb81e42694 reworded "Decline every choice on the card" in every language, which both hosts' command lists call.
    expect(reach("0cb81e42694")).toEqual(every);
  });

  it("keeps the file's own reach when no host could be read", () => {
    expect(reach("0cb81e42694", new Map())).toBeUndefined();
  });
});

// INF-16798: the change that took the whole catalog out of the hosts in one hunk crashed the iPhone chooser with
// "Maximum call stack size exceeded", which would have failed its phone request. Both choosers read this undo.
it("reads back a host that lost the whole catalog in one hunk", () => {
  const cards = "android/app/src/main/assets/cards/";
  const host = readFileSync(`${cards}CardHost.generated.js`, "utf8");
  const catalog = readFileSync(`${cards}CardCatalog.generated.js`, "utf8");
  const end = host.indexOf("\n");
  const hunk = { oldStart: 2, removed: catalog.split("\n"), newStart: 2, added: 0 };
  // Compared as a boolean, since a failure would otherwise print 17 MB.
  expect(before(host, [hunk]) === `${host.slice(0, end)}\n${catalog}${host.slice(end)}`).toBe(true);
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PHONE_CATALOG, phoneWordsFile, wordsReach } from "../scripts/affected-phone";
import { catalogHosts } from "../scripts/phone-card-modules";
import { phoneFileOwners } from "../scripts/phone-part-owners";

// INF-16784's part 2, the captain's approved plan: the phone chooser reads the card catalog file as the catalog, as it
// read the hosts when they carried it, and a word change no longer rewrites the hosts. Each case is a real change to
// main's catalog, regenerated with this generator: its catalog file kept only on the lines the reader looks at (each
// changed message's function and its table entries, positions moved) and each host only on its lines that name a
// message.
describe("the phone's card catalog file", () => {
  const { hosts, cases } = JSON.parse(
    readFileSync("tests/fixtures/phone-changes/inf-16784-catalog-file.json", "utf8"),
  ) as { hosts: Record<string, string>; cases: Record<string, { diff: string; after: string }> };
  const read = new Map(Object.entries(hosts));
  const reach = (name: string, given: ReadonlyMap<string, string> = read) =>
    wordsReach(cases[name]!.diff, cases[name]!.after, new Map(), PHONE_CATALOG, undefined, given);
  const card = "ios/Infinitary/InfinitaryApp/CardAssets/CardHost.generated.js";
  const panel = "ios/Infinitary/InfinitaryApp/CardAssets/PanelHost.generated.js";

  it("reaches the owners of each host whose code calls a changed message", () => {
    // 0cb81e42694 reworded "Decline every choice on the card" in every language, which both hosts' command lists call.
    expect(phoneWordsFile(PHONE_CATALOG)).toBe(true);
    expect(reach("0cb81e42694")).toEqual([
      ...new Set([...phoneFileOwners(card), ...phoneFileOwners(panel)]),
    ]);
    expect(reach("0cb81e42694", new Map([[panel, hosts[panel]!]]))).toEqual(phoneFileOwners(panel));
  });

  it("reaches no part for new messages no host calls", () => {
    // bc8e70320cb added the draft review card's words, which only the desktop calls.
    expect(reach("bc8e70320cb")).toEqual([]);
  });

  it("keeps every part when a host the record names could not be read", () => {
    const record = {
      "CardCatalog.generated.js": [],
      "CardHost.generated.js": [],
      "PanelHost.generated.js": [],
    };
    expect(catalogHosts(PHONE_CATALOG, record, (path) => hosts[path])).toEqual(read);
    const unread = catalogHosts(PHONE_CATALOG, record, (path) =>
      path === panel ? undefined : hosts[path],
    );
    expect(reach("0cb81e42694", unread)).toBeUndefined();
    expect(
      reach(
        "0cb81e42694",
        catalogHosts(PHONE_CATALOG, undefined, (path) => hosts[path]),
      ),
    ).toBeUndefined();
  });
});

import {
  FRAME_LINK_HREF_MAX,
  isSafeCardHref,
  LOCALHOST_SUFFIX,
  LOOPBACK_HOSTS,
  OPEN_EXTERNAL_HREF_MAX,
  splitCardBodyUrls,
} from "@shared/linkify";
import { CARD_OPEN_ALL_CASES, cardOpenAllCases } from "@shared/linkify.privateSitesCases";
import { FRAME_LINK_SCRIPT } from "@shared/plugins/frameLinkScript";
import { describe, expect, it } from "vitest";
import { opensFromCard } from "./openExternal";

/**
 * Plan INF-17072, question plain-http (the captain's answer "Yes, for names on
 * your Private sites list"; outside request #660): a card opens https to any
 * address, and plain http exactly when its host is loopback, a `.localhost`
 * name, or a name the captain's Private sites list covers - never a
 * written-out address that way - and every copy of the opener agrees: the
 * shared rule, a thread's split, the card frame bridge's own `opens` and the
 * window's gate. The phone kits replay the same cases from
 * PhoneCardOpens.generated.json (PhoneLinkedWordsTests, PhoneLinkedWordsTest).
 *
 * A bounded check over every case of the typed table: 4 schemes x 22 hosts
 * (loopback, a listed or unlisted name, a written-out address) x every list
 * made of the 6 entries, alone or with one of 3 address-shaped entries. The
 * expected answer is read from the table, never from the code under check.
 * The phones replay a seeded 400-case sample of the same table.
 */

/** The bridge's own `opens`, `listed` and `writtenOut`, run from its spliced text with the constants the frame gives them. */
function bridgeOpens(): (address: string, sites: readonly string[]) => boolean {
  const take = (name: string): string => {
    const start = FRAME_LINK_SCRIPT.indexOf(`  function ${name}(`);
    const end = FRAME_LINK_SCRIPT.indexOf("\n  }\n", start);
    if (start < 0 || end < 0) throw new Error(`The bridge has no ${name}`);
    return FRAME_LINK_SCRIPT.slice(start, end + 4);
  };
  const source = [take("opens"), take("listed"), take("writtenOut")].join("\n");
  const make = new Function(
    "ADDRESS_MAX",
    "LOOPBACK_HOSTS",
    "LOCALHOST_SUFFIX",
    "addresses",
    `${source}\nreturn opens;`,
  );
  return (address, sites) =>
    make(FRAME_LINK_HREF_MAX, LOOPBACK_HOSTS, LOCALHOST_SUFFIX, { sites: [...sites] })(address);
}

const cases = cardOpenAllCases();

describe("a card opens plain http exactly to loopback, .localhost and listed names", () => {
  it("holds every case of the table, covering every kind of answer", () => {
    expect(cases).toHaveLength(CARD_OPEN_ALL_CASES);
    expect(CARD_OPEN_ALL_CASES).toBe(4 * 22 * 64 * 4);
    const httpOpened = cases.filter(
      (c) => c.expected && c.address.toLowerCase().startsWith("http:"),
    );
    const httpRefused = cases.filter(
      (c) => !c.expected && c.address.toLowerCase().startsWith("http:"),
    );
    expect(httpOpened.length).toBeGreaterThan(20);
    expect(httpRefused.length).toBeGreaterThan(20);
  });

  it("the shared rule answers every case as the rule says", () => {
    for (const { address, sites, expected } of cases)
      expect(isSafeCardHref(address, sites), `${address} with [${sites}]`).toBe(expected);
  });

  it("a thread's split links an address exactly where the rule opens it", () => {
    for (const { address, sites, expected } of cases) {
      const parts = splitCardBodyUrls(`Preview at ${address} now`, OPEN_EXTERNAL_HREF_MAX, sites);
      const linked = parts.some((part) => part.type === "url");
      expect(linked, `${address} with [${sites}]`).toBe(expected);
    }
  });

  it("the card frame bridge's own opener answers every case the same", () => {
    const opens = bridgeOpens();
    for (const { address, sites, expected } of cases)
      expect(opens(address, sites), `${address} with [${sites}]`).toBe(expected);
  });

  it("the window's gate opens every case the rule opens, reading the list only for plain http", async () => {
    for (const { address, sites, expected } of cases) {
      let read = false;
      const opened = await opensFromCard(address, async () => {
        read = true;
        return sites;
      });
      expect(opened, `${address} with [${sites}]`).toBe(expected);
      if (read) expect(address.toLowerCase().startsWith("http:")).toBe(true);
    }
  });
});

describe("the window's gate", () => {
  it("opens nothing more when the list cannot be read", async () => {
    const opened = await opensFromCard("http://macbook:8300/", async () => {
      throw new Error("The first mate's computer is out of reach.");
    });
    expect(opened).toBe(false);
  });
});

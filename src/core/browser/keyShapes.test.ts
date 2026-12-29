import { describe, expect, it } from "vitest";
import { consoleKeys, HEX_DIGITS, madeUpKeys } from "../../../tests/helpers/madeUpKeys";
import { KEY_HIDDEN } from "../keyFormats";
import { hidePageKeys, keyShaped, labelledNodes, soleKeyIn } from "./keyShapes";
import type { BrowserNode } from "./outline";

/**
 * Words shaped like a key, which a signed-in task browser keeps from its
 * crewmate (docs/task-browser.md, "A signed-in page"), judged on made-up
 * keys only (tests/helpers/madeUpKeys.ts).
 */

const KEYS = consoleKeys(14_557);

function text(id: string, name: string): BrowserNode {
  return { id, role: "StaticText", name, ignored: false, childIds: [], properties: {} };
}

describe("words shaped like a key", () => {
  it("hides a console's long one-time keys anywhere in the words, keeping the rest", () => {
    for (const key of [KEYS.consumerKey, KEYS.consumerSecret, KEYS.bearerToken]) {
      expect(hidePageKeys(key)).toBe(KEY_HIDDEN);
      expect(hidePageKeys(`Copied ${key} to the form.`)).toBe(`Copied ${KEY_HIDDEN} to the form.`);
    }
  });

  it("hides a hexadecimal secret only after a key's label, or with the label in its own words", () => {
    expect(hidePageKeys(KEYS.webhookSecret)).toBe(KEYS.webhookSecret);
    expect(hidePageKeys(KEYS.webhookSecret, true)).toBe(KEY_HIDDEN);
    expect(hidePageKeys(`Signing secret: ${KEYS.webhookSecret}`)).toBe(
      `Signing secret: ${KEY_HIDDEN}`,
    );
  });

  it("hides nearly every made-up key anywhere, and every one after a label", () => {
    const draw = madeUpKeys(7);
    const keys = Array.from({ length: 2_000 }, (_, at) => draw(20 + (at % 31)));
    const anywhere = keys.filter((key) => keyShaped(key)).length;
    expect(anywhere / keys.length).toBeGreaterThan(0.97);
    expect(keys.filter((key) => !keyShaped(key, true)).length).toBeLessThanOrEqual(2);
    const short = Array.from({ length: 500 }, () => draw(16));
    expect(short.filter((key) => !keyShaped(key, true)).length).toBeLessThanOrEqual(2);
    const hex = Array.from({ length: 500 }, () => draw(32, HEX_DIGITS));
    expect(hex.filter((key) => !keyShaped(key, true))).toEqual([]);
  });

  it("keeps ordinary words readable: names, numbers, dates, files, hashes, ids and addresses", () => {
    const ordinary = [
      "These keys are shown once. Store them somewhere safe.",
      "Order 112-3456789-1234567 shipped on 2026-12-16T09:05:13Z to someone@example.com.",
      "Q3Report_Final_v2.pdf and Screenshot2024-12-16at9.05AM.png were attached; app id 33749714.",
      "Commit 3f9a2b7c4d1e8f6a9b0c1d2e3f4a5b6c7d8e9f0a deployed v0.8.20-alpha.205.",
      "Request 550e8400-e29b-41d4-a716-446655440000 called getElementsByTagName2.",
      "TeslaModel3LongRange2024, SamsungGalaxyS24Ultra512GB and PlayStation5DigitalEdition",
      "OAuth2ClientCredentialsFlow in /Users/someone/Documents/Project2024Files",
      "IBAN DE89370400440532013000, tracking 1Z999AA10123456784, card ending 4242",
      "Read https://developer.example.com/docs/getting-started before you continue.",
      "Donaudampfschifffahrtsgesellschaftskapitän sagte: Grüß Gott!",
      "注文番号 112-3456789 は 2026年12月16日 に発送されました。",
    ];
    for (const words of ordinary) expect(hidePageKeys(words)).toBe(words);
  });

  it("keeps a token's own name readable under a label", () => {
    expect(hidePageKeys("deploy-bot-2024-production", true)).toBe("deploy-bot-2024-production");
    expect(hidePageKeys("Personal access tokens: github-actions-runner-mac2")).toBe(
      "Personal access tokens: github-actions-runner-mac2",
    );
  });

  it("judges an address in the words piece by piece", () => {
    const piece = madeUpKeys(3)(24);
    expect(
      hidePageKeys(`Your webhook: https://hooks.example.com/services/T0001/B0002/${piece}`),
    ).toBe(`Your webhook: https://hooks.example.com/services/T0001/B0002/${KEY_HIDDEN}`);
    expect(hidePageKeys(`Go to https://app.example.com/start?code=${piece}&lang=en`)).toBe(
      `Go to https://app.example.com/start?code=${KEY_HIDDEN}&lang=en`,
    );
  });
});

describe("a key's label", () => {
  it("reaches the next two pieces of text, a Copy button's between them, and no further", () => {
    const nodes: BrowserNode[] = [
      {
        id: "root",
        role: "RootWebArea",
        name: "Console",
        ignored: false,
        childIds: ["label", "value", "copy", "status", "state"],
        properties: {},
      },
      text("label", "API Key Secret"),
      { ...text("value", KEYS.consumerSecret), childIds: ["inline"] },
      { ...text("copy", "Copy") },
      text("status", "Status"),
      text("state", "active since 2026"),
      { ...text("inline", KEYS.consumerSecret), role: "InlineTextBox" },
    ];
    const labelled = labelledNodes(nodes);
    expect([...labelled].sort()).toEqual(["copy", "inline", "value"]);
  });

  it("reaches a value inside a table cell after its label's cell", () => {
    const nodes: BrowserNode[] = [
      { id: "row", role: "row", name: "", ignored: false, childIds: ["c1", "c2"], properties: {} },
      {
        id: "c1",
        role: "cell",
        name: "Bearer Token",
        ignored: false,
        childIds: ["t1"],
        properties: {},
      },
      text("t1", "Bearer Token"),
      {
        id: "c2",
        role: "cell",
        name: KEYS.webhookSecret,
        ignored: false,
        childIds: ["t2"],
        properties: {},
      },
      text("t2", KEYS.webhookSecret),
    ];
    expect([...labelledNodes(nodes)].sort()).toEqual(["c2", "t2"]);
  });
});

// Intent: the approved plan's page source for a bring (INF-17633): "Only a
// hidden key qualifies", and what moves is the whole key, never a part of one.
describe("the one key a line hides", () => {
  const key = KEYS.consumerSecret;
  const soleKey = (
    text: string,
    labelled: boolean,
    touching?: { before?: string; after?: string },
  ) => soleKeyIn(text, hidePageKeys(text, labelled), touching);

  it("is the whole key, with the line as a person reads it", () => {
    expect(soleKey(key, false)).toEqual({ value: key, line: KEY_HIDDEN });
    expect(soleKey(`Secret key: ${key}`, false)).toEqual({
      value: key,
      line: `Secret key: ${KEY_HIDDEN}`,
    });
    expect(soleKey(`Copy "${key}", then close`, false)).toEqual({
      value: key,
      line: `Copy "${KEY_HIDDEN}", then close`,
    });
    expect(soleKey(`CONSOLE_SECRET=${key}`, false)).toEqual({
      value: key,
      line: `CONSOLE_SECRET=${KEY_HIDDEN}`,
    });
    expect(soleKey(KEYS.webhookSecret, true)).toEqual({
      value: KEYS.webhookSecret,
      line: KEY_HIDDEN,
    });
  });

  it("is refused where the page may show more or less than one whole key", () => {
    expect(soleKey("Production app", false)).toBe("none");
    expect(soleKey(KEYS.webhookSecret, false)).toBe("none");
    expect(soleKey(`${KEY_HIDDEN} ${key}`, false)).toBe("none");
    expect(soleKey(`${key} ${KEYS.consumerKey}`, false)).toBe("several");
    expect(soleKey(`https://hooks.example.com/in/${key}`, false)).toBe("address");
    expect(soleKey(`${key}…`, false)).toBe("masked");
    expect(soleKey(`${key}••••`, false)).toBe("masked");
    expect(soleKey(key, false, { after: "Q9z" })).toBe("joined");
    expect(soleKey(key, false, { before: "1234:" })).toBe("joined");
  });
});

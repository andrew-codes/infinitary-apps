import { describe, expect, it } from "vitest";
import { consoleKeys, HEX_DIGITS, madeUpKeys } from "../../../tests/helpers/madeUpKeys";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { KEY_HIDDEN } from "../keyFormats";
import { KEYS_HIDDEN_WORDS } from "./crewmateCommands";
import type { BrowserNode } from "./outline";

/**
 * A key the page shows after the captain handed the browser back, such as
 * one he just made on a provider's site, never reaches the crewmate in a
 * known format (docs/task-browser.md, "A signed-in page"), against the
 * stand-in host (tests/helpers/taskBrowserStandIn.ts).
 */

/** An invented key in GitHub's personal token format, built here so no file holds one whole. */
const KEY = ["github", "pat", "11FIXTURE0INVENTED0NOT0A0KEY0000000"].join("_");

/** The page a provider shows once a key is made: a line with the key and a button that names it. */
function keyNodes(key = KEY): BrowserNode[] {
  return [
    {
      id: "1",
      role: "RootWebArea",
      name: "New token",
      ignored: false,
      // 5 and 6 are a list and a link a test adds; the outline skips an id it is not given.
      childIds: ["2", "3", "4", "5", "6"],
      properties: {},
    },
    {
      id: "2",
      role: "heading",
      name: "New token",
      ignored: false,
      childIds: [],
      properties: { level: 1 },
    },
    {
      id: "3",
      role: "StaticText",
      name: `Your key: ${key}`,
      ignored: false,
      childIds: [],
      properties: {},
    },
    {
      id: "4",
      role: "button",
      name: `Copy ${key}`,
      ignored: false,
      childIds: [],
      target: 41,
      properties: { description: `Copies ${key}` },
    },
  ];
}

/** The page shows a new key; with `handBack` the captain held the browser while it appeared. */
async function shownKey(handBack = true, key = KEY) {
  const h = harness();
  const browser = h.browsers.forTask("t1");
  await browser.navigate({ url: "https://keys.example/" });
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  if (handBack) await h.browsers.takeControl("t1", handle);
  page.nodeList = keyNodes(key);
  page.boxes.set(41, { x: 10, y: 300, width: 60, height: 30 });
  page.pageTitle = `Token ${key}`;
  page.current = `https://keys.example/tokens/${key}?tab=new`;
  if (handBack) await h.browsers.returnControl("t1", handle);
  return { ...h, browser, page, handle };
}

describe('a key the page shows after a handback (docs/task-browser.md, "A signed-in page")', () => {
  it("reads a text line with the key hidden in place, and says why", async () => {
    const { browser } = await shownKey();
    const read = await browser.inspect({});
    expect(read.text).toContain(`text "Your key: ${KEY_HIDDEN}"`);
    expect(read.text).toContain(KEYS_HIDDEN_WORDS);
    expect(read.text).not.toContain(KEY);
  });

  it("reads a control's name and description with the key hidden, and its ref still works", async () => {
    const { browser, page } = await shownKey();
    const read = await browser.inspect({});
    const ref = /button "Copy \[key hidden\]" \[(g\d+:e\d+)\]/.exec(read.text)?.[1];
    expect(ref).toBeDefined();
    const clicked = await browser.act({ action: "click", ref: ref as string });
    expect(page.effects).toContain("click 40,315");
    expect(clicked.text).toContain(`Clicked button "Copy ${KEY_HIDDEN}"`);
    expect(clicked.text).not.toContain(KEY);
  });

  // Intent: the approved plan (INF-17633): "the crewmate points at a place its own task browser shows as [key hidden]".
  it("gives a line of plain text a ref once it hides a key, and no other line one", async () => {
    const { browser, page } = await shownKey();
    page.nodeList = page.nodeList.map((one) => (one.id === "3" ? { ...one, target: 33 } : one));
    page.nodeList.push({
      id: "5",
      role: "StaticText",
      name: "Shown once",
      ignored: false,
      childIds: [],
      target: 55,
      properties: {},
    });
    const read = await browser.inspect({});
    expect(read.text).toMatch(/text "Your key: \[key hidden\]" \[g\d+:e\d+\]/);
    expect(read.text).toMatch(/text "Shown once"$/m);
  });

  it("reads a full passage with the key hidden", async () => {
    const { browser } = await shownKey();
    const read = await browser.inspect({});
    const ref = /\[(g\d+:e\d+)\]/.exec(read.text)?.[1] as string;
    const passage = await browser.inspect({ ref });
    expect(passage.text).toContain(`Full text of button "Copy ${KEY_HIDDEN}"`);
    expect(passage.text).toContain(`title: "Copies ${KEY_HIDDEN}"`);
    expect(passage.text).not.toContain(KEY);
  });

  it("never finds the key in a search", async () => {
    const { browser } = await shownKey();
    const found = await browser.inspect({ find: KEY });
    // Only the crewmate's own words name it, in saying no line holds them.
    expect(found.text).toContain(`No line holds ${JSON.stringify(KEY)}.`);
    expect(found.text.replace(JSON.stringify(KEY), "")).not.toContain(KEY);
  });

  it("never sees the key appear in a wait", async () => {
    const { browser } = await shownKey();
    const waited = await browser.inspect({ waitFor: KEY.slice(0, 20) });
    expect(waited.text).toContain("did not appear");
    expect(waited.page?.title).not.toContain(KEY);
  });

  it("reads the page title and address with the key hidden, in every answer that names them", async () => {
    const { browser } = await shownKey();
    const read = await browser.inspect({});
    expect(read.page?.title).toBe(`Token ${KEY_HIDDEN}`);
    expect(read.page?.url).toBe(`https://keys.example/tokens/${KEY_HIDDEN}`);
    const pages = await browser.pages();
    expect(pages.pages?.[0]).toMatchObject({
      title: `Token ${KEY_HIDDEN}`,
      url: `https://keys.example/tokens/${KEY_HIDDEN}`,
    });
    expect(`${read.text}\n${pages.text}`).not.toContain(KEY);
  });

  it("reads a dialog's message with the key hidden", async () => {
    const { browser, page } = await shownKey();
    page.dialog("alert", `Copied ${KEY}`);
    const read = await browser.inspect({});
    expect(read.text).toContain(`alert "Copied ${KEY_HIDDEN}"`);
    expect(read.text).not.toContain(KEY);
  });

  it("takes no picture of a page that shows a key, of an element neither", async () => {
    const { browser, page } = await shownKey();
    const read = await browser.inspect({});
    const ref = /\[(g\d+:e\d+)\]/.exec(read.text)?.[1] as string;
    for (const ask of [{}, { fullPage: true }, { ref }]) {
      const shot = await browser.capture({ ...ask, reason: "show the token page" });
      expect(shot.refused).toBe("refused");
      expect(shot.text).toContain("Did not photograph the page: it shows a key");
      expect(shot.image).toBeUndefined();
    }
    expect(page.effects.some((effect) => effect.startsWith("capture"))).toBe(false);
  });

  it("names a list's options with the key hidden when a choice matches none", async () => {
    const { browser, page } = await shownKey();
    page.nodeList.push({
      id: "5",
      role: "combobox",
      name: "Token",
      ignored: false,
      childIds: [],
      target: 17,
      properties: {},
    });
    page.choose = async () => ({ kind: "no-match", options: ["None", KEY] });
    const read = await browser.inspect({});
    const ref = /combobox "Token" \[(g\d+:e\d+)\]/.exec(read.text)?.[1] as string;
    for (const ask of [
      { action: "select", ref, option: KEY_HIDDEN },
      { action: "set", ref, text: KEY_HIDDEN },
    ] as const) {
      const refusal = await browser.act(ask);
      expect(refusal.text).toContain(`Its options: "None", "${KEY_HIDDEN}".`);
      expect(refusal.text).not.toContain(KEY);
    }
  });

  it("reads a link's address bare where its host looks like a key, and hides a key in its path", async () => {
    const { browser, page } = await shownKey();
    page.nodeList.push(
      {
        id: "5",
        role: "link",
        name: "Docs",
        ignored: false,
        childIds: [],
        target: 51,
        properties: { url: "https://xai-docs.example.com/start?session=abc#top" },
      },
      {
        id: "6",
        role: "link",
        name: "This token",
        ignored: false,
        childIds: [],
        target: 52,
        properties: { url: `https://keys.example/tokens/${KEY}?tab=new` },
      },
    );
    const read = await browser.inspect({});
    expect(read.text).toContain(`link "Docs" [g2:e2] → https://${KEY_HIDDEN}.example.com/start`);
    expect(read.text).toContain(`link "This token" [g2:e3] → /tokens/${KEY_HIDDEN}`);
    expect(read.text).not.toContain("session=abc");
    expect(read.text).not.toContain(KEY);
  });

  it("lists a request to the page's address with the key hidden in the network list", async () => {
    const { browser, page } = await shownKey();
    page.opened.onNetwork({
      kind: "request",
      id: "reload",
      method: "GET",
      type: "Document",
      url: page.current,
    });
    page.opened.onNetwork({ kind: "response", id: "reload", status: 200 });
    const listed = await browser.inspect({ show: "network" });
    expect(listed.text).toContain(
      `- GET https://keys.example/tokens/${KEY_HIDDEN} (Document; status 200)`,
    );
    expect(listed.diagnostics).toMatchObject({
      rows: [{ url: `https://keys.example/tokens/${KEY_HIDDEN}` }],
    });
    expect(JSON.stringify(listed)).not.toContain(KEY);
  });

  it("reads a browser never handed back as it is", async () => {
    const { browser } = await shownKey(false);
    const read = await browser.inspect({});
    expect(read.text).toContain(`text "Your key: ${KEY}"`);
    expect(read.text).not.toContain(KEY_HIDDEN);
    expect(read.text).not.toContain(KEYS_HIDDEN_WORDS);
  });
});

/**
 * Invented keys in the two formats Google issues to a person: an OAuth
 * client's secret, which the Google integration lets a person bring, and an
 * API key. Built here so no file holds one whole.
 */
const GOOGLE_KEYS = [
  { issued: "an OAuth client secret", key: ["GOCSPX", "Fixture0Invented0NotAKey0000"].join("-") },
  { issued: "an API key", key: ["AIza", "SyFixture0Invented0NotAKey000000000"].join("") },
];

describe.each(GOOGLE_KEYS)("Google's $issued shown after a handback", ({ key }) => {
  it("reads in a text line as hidden", async () => {
    const { browser } = await shownKey(true, key);
    const read = await browser.inspect({});
    expect(read.text).toContain(`text "Your key: ${KEY_HIDDEN}"`);
    expect(read.text).not.toContain(key);
  });

  it("reads in a control's name as hidden", async () => {
    const { browser } = await shownKey(true, key);
    const read = await browser.inspect({});
    expect(read.text).toContain(`button "Copy ${KEY_HIDDEN}"`);
    expect(read.text).not.toContain(key);
  });

  it("reads in a full passage as hidden", async () => {
    const { browser } = await shownKey(true, key);
    const read = await browser.inspect({});
    const ref = /\[(g\d+:e\d+)\]/.exec(read.text)?.[1] as string;
    const passage = await browser.inspect({ ref });
    expect(passage.text).toContain(`Full text of button "Copy ${KEY_HIDDEN}"`);
    expect(passage.text).toContain(`title: "Copies ${KEY_HIDDEN}"`);
    expect(passage.text).not.toContain(key);
  });

  it("is never found in a search", async () => {
    const { browser } = await shownKey(true, key);
    const found = await browser.inspect({ find: key });
    expect(found.text).toContain(`No line holds ${JSON.stringify(key)}.`);
    expect(found.text.replace(JSON.stringify(key), "")).not.toContain(key);
  });
});

/**
 * The keys a developer console shows once, as plain text in no issuer's
 * format, when an app is made: made-up keys in the shapes X's console uses
 * (tests/helpers/madeUpKeys.ts), each under its label, beside a part of
 * the page whose words a crewmate still reads.
 */
const CONSOLE = consoleKeys(14_557);
const ORDINARY = [
  "Order 112-3456789-1234567 shipped on 2026-12-16T09:05:13Z to someone@example.com.",
  "Commit 3f9a2b7c4d1e8f6a9b0c1d2e3f4a5b6c7d8e9f0a deployed Q3Report_Final_v2.pdf.",
  "Read https://developer.example.com/docs/getting-started before you continue.",
];

function consoleNodes(): BrowserNode[] {
  const shown = { onScreen: true, box: { x: 10, y: 10, width: 300, height: 20 } };
  const words = (id: string, name: string): BrowserNode => ({
    id,
    role: "StaticText",
    name,
    ignored: false,
    childIds: [],
    properties: {},
    ...shown,
  });
  const copy = (id: string, target: number): BrowserNode => ({
    id,
    role: "button",
    name: "Copy",
    ignored: false,
    childIds: [],
    target,
    properties: {},
    ...shown,
  });
  return [
    {
      id: "1",
      role: "RootWebArea",
      name: "Developer console",
      ignored: false,
      childIds: ["2", "3"],
      properties: {},
    },
    {
      id: "2",
      role: "dialog",
      name: "App created",
      ignored: false,
      childIds: ["k1", "v1", "c1", "k2", "v2", "c2", "k3", "v3", "c3", "k4", "v4"],
      properties: {},
      ...shown,
    },
    words("k1", "API Key"),
    words("v1", CONSOLE.consumerKey),
    copy("c1", 61),
    words("k2", "API Key Secret"),
    words("v2", CONSOLE.consumerSecret),
    copy("c2", 62),
    words("k3", "Bearer Token"),
    words("v3", CONSOLE.bearerToken),
    copy("c3", 63),
    words("k4", "Webhook signing secret"),
    words("v4", CONSOLE.webhookSecret),
    {
      id: "3",
      role: "region",
      name: "Recent activity",
      ignored: false,
      childIds: ["o1", "o2", "o3"],
      properties: {},
    },
    words("o1", ORDINARY[0] as string),
    words("o2", ORDINARY[1] as string),
    words("o3", ORDINARY[2] as string),
  ];
}

/** The console shows its new app's keys; with `handBack` the captain held the browser while it did. */
async function shownConsole(handBack = true) {
  const h = harness();
  const browser = h.browsers.forTask("t1");
  await browser.navigate({ url: "https://console.example/apps" });
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  if (handBack) await h.browsers.takeControl("t1", handle);
  page.nodeList = consoleNodes();
  for (const target of [61, 62, 63])
    page.boxes.set(target, { x: 10, y: 300, width: 60, height: 30 });
  if (handBack) await h.browsers.returnControl("t1", handle);
  return { ...h, browser, page, handle };
}

const EVERY_KEY = Object.values(CONSOLE);

describe('a console\'s one-time keys after a handback (docs/task-browser.md, "A signed-in page")', () => {
  it("reads each key as hidden under its label, the page's other words as they are, and says why", async () => {
    const { browser } = await shownConsole();
    const read = await browser.inspect({});
    for (const label of ["API Key", "API Key Secret", "Bearer Token", "Webhook signing secret"]) {
      expect(read.text).toContain(`text "${label}"\n  text "${KEY_HIDDEN}"`);
    }
    for (const words of ORDINARY) expect(read.text).toContain(`text ${JSON.stringify(words)}`);
    expect(read.text).toContain(KEYS_HIDDEN_WORDS);
    for (const key of EVERY_KEY) expect(read.text).not.toContain(key);
  });

  it("never finds a key in a search or sees one appear in a wait", async () => {
    const { browser } = await shownConsole();
    for (const key of EVERY_KEY) {
      const found = await browser.inspect({ find: key.slice(0, 12) });
      expect(found.text).toContain(`No line holds ${JSON.stringify(key.slice(0, 12))}.`);
    }
    const waited = await browser.inspect({ waitFor: CONSOLE.consumerSecret.slice(0, 16) });
    expect(waited.text).toContain("did not appear");
  });

  it("takes no picture of the page", async () => {
    const { browser, page } = await shownConsole();
    const shot = await browser.capture({ reason: "show the new app's keys" });
    expect(shot.refused).toBe("refused");
    expect(shot.text).toContain("Did not photograph the page: it shows a key");
    expect(page.effects.some((effect) => effect.startsWith("capture"))).toBe(false);
  });

  it("names each key as hidden to the captain's Point at, as the crewmate reads it", async () => {
    const { browsers } = await shownConsole();
    const read = await browsers.places("t1");
    const names = read.ok ? read.places.map((place) => place.name) : [];
    expect(names).toContain("API Key Secret");
    expect(names.filter((name) => name === KEY_HIDDEN)).toHaveLength(4);
    for (const key of EVERY_KEY) expect(JSON.stringify(read)).not.toContain(key);
  });

  it("reads a key in a dialog's message and in the page's title as hidden", async () => {
    const { browser, page } = await shownConsole();
    page.pageTitle = `App ${CONSOLE.consumerKey}`;
    page.dialog("alert", `Copied ${CONSOLE.bearerToken}`);
    const read = await browser.inspect({});
    expect(read.page?.title).toBe(`App ${KEY_HIDDEN}`);
    expect(read.text).toContain(`alert "Copied ${KEY_HIDDEN}"`);
    for (const key of EVERY_KEY) expect(read.text).not.toContain(key);
  });

  it("reads a key the crewmate typed itself as its own, with the key hidden", async () => {
    const { browser, page } = await shownConsole();
    const field: BrowserNode = {
      id: "f1",
      role: "textbox",
      name: "Client ID",
      ignored: false,
      childIds: [],
      target: 71,
      properties: {},
    };
    page.nodeList = [{ ...(consoleNodes()[0] as BrowserNode), childIds: ["f1"] }, field];
    page.boxes.set(71, { x: 10, y: 100, width: 200, height: 20 });
    const ref = /textbox "Client ID" \[(g\d+:e\d+)\]/.exec((await browser.inspect({})).text)?.[1];
    await browser.act({ action: "type", ref: ref as string, text: CONSOLE.consumerKey });
    page.nodeList = [page.nodeList[0] as BrowserNode, { ...field, value: CONSOLE.consumerKey }];
    const read = await browser.inspect({});
    expect(read.text).toContain(`textbox "Client ID" [${ref}]: "${KEY_HIDDEN}"`);
    expect(read.text).not.toContain(CONSOLE.consumerKey);
    const shot = await browser.capture({ reason: "show the filled form" });
    expect(shot.text).toContain("Did not photograph the page: it shows a key");
    expect(shot.text).not.toContain("text you did not type yourself");
  });

  it("reads a browser never handed back as it is", async () => {
    const { browser } = await shownConsole(false);
    const read = await browser.inspect({});
    for (const key of EVERY_KEY) expect(read.text).toContain(key);
    expect(read.text).not.toContain(KEY_HIDDEN);
  });
});

/**
 * A site's recovery codes, made up (tests/helpers/madeUpKeys.ts), as the
 * page that shows them once lays them out: words about them, a list with a
 * button to copy each, and a button to save them all. The captain names a
 * recovery code as something to keep from the crewmate (INF-4121).
 */
const drawCode = madeUpKeys(17_760);
const CODES = Array.from(
  { length: 8 },
  () => `${drawCode(5, HEX_DIGITS)}-${drawCode(5, HEX_DIGITS)}`,
);
const CODES_PAGE_WORDS = [
  "Signed in as ann-example on 2026-12-24.",
  "Keep them as safe as your password, in a password manager.",
];

function codesNodes(): BrowserNode[] {
  const shown = { onScreen: true, box: { x: 10, y: 10, width: 300, height: 20 } };
  const node = (id: string, role: string, name: string, childIds: string[] = []): BrowserNode => ({
    id,
    role,
    name,
    ignored: false,
    childIds,
    properties: {},
    ...shown,
  });
  return [
    node("1", "RootWebArea", "Two-step sign-in", [
      "w0",
      "h",
      "w1",
      ...CODES.flatMap((_, at) => [`c${at}`, `b${at}`]),
      "save",
    ]),
    node("w0", "StaticText", CODES_PAGE_WORDS[0] as string),
    { ...node("h", "heading", "Your recovery codes"), properties: { level: 2 } },
    node("w1", "StaticText", CODES_PAGE_WORDS[1] as string),
    ...CODES.flatMap((code, at) => [
      node(`c${at}`, "StaticText", code),
      { ...node(`b${at}`, "button", `Copy ${code}`), target: 80 + at },
    ]),
    { ...node("save", "button", "Download"), target: 99 },
  ];
}

/** The site shows its codes; with `handBack` the captain held the browser while it did. */
async function shownCodes(handBack = true) {
  const h = harness();
  const browser = h.browsers.forTask("t1");
  await browser.navigate({ url: "https://accounts.example/security" });
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  if (handBack) await h.browsers.takeControl("t1", handle);
  page.nodeList = codesNodes();
  if (handBack) await h.browsers.returnControl("t1", handle);
  return { ...h, browser, page };
}

describe('recovery codes after a handback (docs/task-browser.md, "A signed-in page")', () => {
  it("reads each code as hidden, on its line and its button, the page's other words as they are, and says why", async () => {
    const { browser } = await shownCodes();
    const read = await browser.inspect({});
    for (const code of CODES) expect(read.text).not.toContain(code);
    expect(read.text.split(`text "${KEY_HIDDEN}"`)).toHaveLength(CODES.length + 1);
    expect(read.text.split(`button "Copy ${KEY_HIDDEN}"`)).toHaveLength(CODES.length + 1);
    for (const words of CODES_PAGE_WORDS) expect(read.text).toContain(`text "${words}"`);
    expect(read.text).toContain('heading "Your recovery codes"');
    expect(read.text).toContain(KEYS_HIDDEN_WORDS);
  });

  it("reads a button's full passage with its code hidden", async () => {
    const { browser } = await shownCodes();
    const read = await browser.inspect({});
    const ref = /button "Copy [^"]*" \[(g\d+:e\d+)\]/.exec(read.text)?.[1] as string;
    const passage = await browser.inspect({ ref });
    expect(passage.text).toContain(`Copy ${KEY_HIDDEN}`);
    expect(passage.text).not.toContain(CODES[0]);
  });

  it("never finds a code in a search or sees one appear in a wait", async () => {
    const { browser } = await shownCodes();
    const code = CODES[3] as string;
    const found = await browser.inspect({ find: code });
    expect(found.text).toContain(`No line holds ${JSON.stringify(code)}.`);
    const waited = await browser.inspect({ waitFor: code });
    expect(waited.text).toContain("did not appear");
  });

  it("takes no picture of the page, and names no code to Point at", async () => {
    const { browser, browsers, page } = await shownCodes();
    const shot = await browser.capture({ reason: "show the codes page" });
    expect(shot.text).toContain("Did not photograph the page: it shows a key");
    expect(page.effects.some((effect) => effect.startsWith("capture"))).toBe(false);
    const read = await browsers.places("t1");
    expect(JSON.stringify(read)).toContain("Your recovery codes");
    for (const code of CODES) expect(JSON.stringify(read)).not.toContain(code);
  });

  it("reads a code in a dialog's message and in the page's title as hidden", async () => {
    const { browser, page } = await shownCodes();
    page.pageTitle = `Recovery code ${CODES[0]}`;
    page.dialog("alert", `Backup codes:\n${CODES[1]}\n${CODES[2]}`);
    const read = await browser.inspect({});
    expect(read.page?.title).toBe(`Recovery code ${KEY_HIDDEN}`);
    expect(read.text).toContain('alert "Backup codes:');
    for (const code of CODES) expect(read.text).not.toContain(code);
  });

  it("reads a browser never handed back as it is", async () => {
    const { browser } = await shownCodes(false);
    const read = await browser.inspect({});
    for (const code of CODES) expect(read.text).toContain(code);
    expect(read.text).not.toContain(KEY_HIDDEN);
  });
});

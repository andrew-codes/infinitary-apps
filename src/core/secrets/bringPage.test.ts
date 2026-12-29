import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import { secretBringRows } from "@shared/secretBring";
import {
  type PlacedSecretBringAnswer,
  type PlacedSecretBringInput,
  placedSecretBringAnswerSchema,
  placedSecretBringInputSchema,
} from "@shared/workSecrets";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { consoleKeys, HEX_DIGITS, madeUpKeys } from "../../../tests/helpers/madeUpKeys";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import type { BrowserNode } from "../browser/outline";
import { SecretBringsThere } from "../helper/secretBrings";
import { SessionHostSecrets } from "../helper/sessionHostSecrets";
import { hostEnv } from "../hostEnv";
import { type SecretBringCommand, type SecretBringEnded, SecretBrings } from "./bring";
import { SECRET_BRING_WORDS } from "./commandWords";
import { ProtectedSecrets } from "./protected";

// Intent: the captain's words, "the app should NEVER rely on the user to do
// manual steps like this... the user should only need to grant permissions",
// and the approved plan's page source for `bring` (INF-17633): a press moves
// a key a signed-in page shows into Secrets, the crew never reads it, and a
// typed field never qualifies. The real bring owner, task browsers and
// protected store run here over the stand-in page
// (tests/helpers/taskBrowserStandIn.ts); custody is the disposable stand-in.

const KEYS = consoleKeys(17_633);
const KEY = KEYS.consumerSecret;
const OTHER = consoleKeys(4_133).consumerSecret;
/** A site's recovery code: far shorter than a key, and hidden only by the words that name it. */
const CODE = ((draw) => `${draw(5, HEX_DIGITS)}-${draw(5, HEX_DIGITS)}`)(madeUpKeys(17_633));
const SPACED_CODE = ((draw) => `${draw(4, "0123456789")} ${draw(4, "0123456789")}`)(
  madeUpKeys(17_633),
);
const LABEL = "API key secret";
const TASK = "t1";
const PAGE = "https://console.example/apps/7/keys?tab=api#new";
const BUILD_PC = { id: "work-pc-1", label: "Build PC" };
type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;

const node = (
  id: string,
  role: string,
  name: string,
  more: Partial<BrowserNode> = {},
): BrowserNode => ({ id, role, name, ignored: false, childIds: [], properties: {}, ...more });

/** The key's own element among a console's page: `spot` is it and what it holds, first the one with target 41. */
function consolePage(spot: BrowserNode[], label = LABEL): BrowserNode[] {
  return [
    node("root", "RootWebArea", "Keys", { childIds: ["h", "label", spot[0]?.id ?? "", "note"] }),
    node("h", "heading", "Production app", { childIds: ["ht"], properties: { level: 1 } }),
    node("ht", "StaticText", "Production app"),
    node("label", "paragraph", "", { childIds: ["lt"] }),
    node("lt", "StaticText", label),
    ...spot,
    node("note", "paragraph", "", { childIds: ["nt"] }),
    node("nt", "StaticText", "Shown once"),
  ];
}

/** The key alone in a paragraph, as a console shows one it just made. */
const alone = (key = KEY) => [
  node("p", "paragraph", "", { childIds: ["k"] }),
  node("k", "StaticText", key, { target: 41 }),
];

async function store() {
  const dir = scratchDir("secret-bring-page-");
  const owner = await ProtectedSecrets.open({
    dir: join(dir, "secrets"),
    custody: disposableCustody(),
    initialize: true,
    environment: () => hostEnv(),
    authentication: { available: async () => true, confirm: async () => true },
  });
  // Secrets has no read of a value: what is sealed is copied as it goes in, before its buffer is zero-filled.
  const sealed: string[] = [];
  const put = owner.putSecret.bind(owner);
  owner.putSecret = (ref, label, value, options) => {
    sealed.push(value.toString("utf8"));
    return put(ref, label, value, options);
  };
  const saved = () => {
    const walk = (at: string): string[] =>
      readdirSync(at, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? walk(join(at, entry.name))
          : [readFileSync(join(at, entry.name)).toString("latin1")],
      );
    return walk(dir).join("\n");
  };
  return { owner, saved, sealed };
}

/** One crewmate on a console's page, and the bring owner its command reaches: here, or at its home. */
async function crewmate(
  kept: Awaited<ReturnType<typeof store>>,
  nodes: BrowserNode[],
  options: { signedIn?: boolean; elsewhere?: boolean } = {},
) {
  const h = harness();
  const browser = h.browsers.forTask(TASK);
  await browser.navigate({ url: "https://console.example/" });
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  const signedIn = options.signedIn !== false;
  if (signedIn) await h.browsers.takeControl(TASK, handle);
  page.nodeList = nodes;
  page.pageTitle = "Keys · Production app";
  page.current = PAGE;
  if (signedIn) await h.browsers.returnControl(TASK, handle);
  const cards: Raised[] = [];
  const heard: SecretBringEnded[] = [];
  const told: string[] = [];
  const brings = new SecretBrings({
    owner: async () => kept.owner,
    offered: true,
    environment: () => hostEnv(),
    ...(options.elsewhere ? {} : { pageKeys: () => h.browsers.pageKeys }),
    raise: (card) => {
      cards.push(card);
    },
    withdraw: () => {},
    changed: () => {},
    brought: (_task, ended) => {
      heard.push(ended);
    },
  });
  const route: { input: PlacedSecretBringInput; answer: PlacedSecretBringAnswer }[] = [];
  const there = new SecretBringsThere({
    environment: () => hostEnv(),
    pageKeys: () => h.browsers.pageKeys.forTask(TASK),
    home: async (input) => {
      const sent = placedSecretBringInputSchema.parse(JSON.parse(JSON.stringify(input)));
      const answer = placedSecretBringAnswerSchema.parse(
        JSON.parse(JSON.stringify(await brings.elsewhere(TASK, BUILD_PC, sent, "call"))),
      );
      route.push({ input: sent, answer });
      return answer;
    },
  });
  const command: SecretBringCommand = options.elsewhere ? there : brings.commandFor(TASK);
  const look = async () => {
    const read = await browser.inspect({});
    told.push(JSON.stringify(read));
    return read.text;
  };
  const ask = async (ref: string, id = "console-key", more: { replace?: string } = {}) => {
    const answer = await command.bring({
      id,
      reason: "The deploy reads this key",
      from: { source: { page: ref }, secrets: [{ name: "Console secret", ...more }] },
    });
    told.push(JSON.stringify(answer));
    return answer;
  };
  const press = async () => {
    const card = cards.at(-1);
    const offer = card && secretBringRows({ ...card, author: "host" });
    if (!offer) throw new Error("The card offers no rows.");
    const answer = await brings.bringInto({
      pass: offer.pass,
      picked: offer.rows.map((row) => row.id),
    });
    told.push(JSON.stringify(answer));
    return answer;
  };
  /** Everything a crewmate, card, event or note was given; the store's own files are read apart. */
  const said = () => [...told, JSON.stringify(cards), JSON.stringify(heard), ...h.notes].join("\n");
  return {
    ...h,
    browser,
    page,
    handle,
    brings,
    command,
    cards,
    heard,
    route,
    look,
    ask,
    press,
    said,
  };
}

/** Whether words hold any of a key's characters in a run long enough to matter, plain or in base64. */
const leaks = (text: string, key = KEY) =>
  text.includes(key.slice(0, 16)) ||
  text.includes(key.slice(-16)) ||
  text.includes(Buffer.from(key).toString("base64").slice(0, 20));

const refBy = (text: string, words: string) =>
  new RegExp(`${words}[^\\n]*?\\[(g\\d+:e\\d+)\\]`).exec(text)?.[1] as string;
const keyLine = `"[^"\\n]*\\[key hidden\\][^"\\n]*"`;

const PARTS = [KEY.slice(0, 26), KEY.slice(26)] as const;

/** Two texts in plain boxes of their own, 100 pixels each, at the heights given; the second's target is 41. */
const boxed = (...texts: [string, number][]): BrowserNode[] => [
  node("p", "generic", "", { childIds: texts.map((_, at) => `b${at}`) }),
  ...texts.flatMap(([text, y], at) => [
    node(`b${at}`, "generic", "", { childIds: [`k${at}`] }),
    node(`k${at}`, "StaticText", text, {
      target: at === texts.length - 1 ? 41 : 50 + at,
      layout: { x: y === texts[0]?.[1] ? at * 100 : 0, y, width: 100, height: 18 },
    }),
  ]),
];

/**
 * Every kind of place a console may show a key in, each with whether its one
 * hidden key may move, by the documented rule (docs/secrets.md, "Bringing a
 * key a website shows"): one whole key in words no one typed. A place shows
 * `KEY` beside `LABEL` unless it names its own.
 */
const PLACES: {
  where: string;
  moves: boolean;
  spot: (key: string) => BrowserNode[];
  key?: string;
  label?: string;
}[] = [
  { where: "alone in a paragraph", moves: true, spot: alone },
  {
    where: "after its own label",
    moves: true,
    spot: (key) => alone(key).map((one) => (one.name ? { ...one, name: `Secret: ${key}` } : one)),
  },
  {
    where: "as a setting's line",
    moves: true,
    spot: (key) => [
      node("p", "code", "", { childIds: ["k"] }),
      node("k", "StaticText", `CONSOLE_SECRET=${key}`, { target: 41 }),
    ],
  },
  {
    where: "as a button's words",
    moves: true,
    spot: (key) => [
      node("p", "button", key, { target: 41, childIds: ["k"] }),
      node("k", "StaticText", key),
    ],
  },
  {
    where: "under its label in plain boxes, where the browser gives each text its place",
    moves: true,
    spot: (key) => boxed(["Your new key", 20], [key, 38]),
  },
  {
    where: "in a frame whose corner measures as touching the page's own text",
    moves: true,
    spot: (key) => [
      node("p", "generic", "", { childIds: ["w", "f"] }),
      node("w", "StaticText", "Your new key", {
        layout: { x: 0, y: 0, width: 80, height: 18 },
      }),
      node("f", "Iframe", "", { childIds: ["g"], frameUrl: "about:srcdoc" }),
      node("g", "generic", "", { childIds: ["k"] }),
      node("k", "StaticText", key, {
        target: 41,
        layout: { x: 80, y: 0, width: 300, height: 18 },
      }),
    ],
  },
  {
    where: "as a button's words beside another key typed in a field the button holds",
    moves: true,
    spot: (key) => [
      node("p", "button", `${key} ${OTHER}`, { target: 41, childIds: ["k", "t"] }),
      node("k", "StaticText", key),
      node("t", "textbox", "", { target: 42, value: OTHER, childIds: ["kt"] }),
      node("kt", "StaticText", OTHER, { target: 43 }),
    ],
  },
  {
    where: "as a recovery code alone on its line, named elsewhere on the page",
    moves: true,
    key: CODE,
    label: "Your recovery codes",
    spot: alone,
  },
  {
    where: "as a recovery code after its own name",
    moves: true,
    key: CODE,
    spot: (key) => alone(`Recovery code: ${key}`),
  },
  {
    where: "as two recovery codes in one line",
    moves: false,
    key: CODE,
    label: "Your recovery codes",
    spot: (key) => alone(`${key} ${key.split("-").reverse().join("-")}`),
  },
  {
    where: "as a recovery code with a space inside",
    moves: false,
    key: SPACED_CODE,
    label: "Your recovery codes",
    spot: alone,
  },
  {
    where: "as a recovery code typed in a field",
    moves: false,
    key: CODE,
    label: "Your recovery codes",
    spot: (key) => [
      node("p", "textbox", "Recovery code", { target: 40, value: key, childIds: ["k"] }),
      node("k", "StaticText", key, { target: 41 }),
    ],
  },
  {
    where: "as a field's value",
    moves: false,
    spot: (key) => [node("p", "textbox", "API key secret", { target: 41, value: key })],
  },
  {
    where: "as the text inside a field",
    moves: false,
    spot: (key) => [
      node("p", "textbox", "", { target: 40, childIds: ["k"] }),
      node("k", "StaticText", key, { target: 41 }),
    ],
  },
  {
    where: "in an editable part of the page",
    moves: false,
    spot: (key) => [
      node("p", "generic", "", { childIds: ["k"], properties: { editable: "plaintext" } }),
      node("k", "StaticText", key, { target: 41 }),
    ],
  },
  {
    where: "as a field's own name",
    moves: false,
    spot: (key) => [node("p", "textbox", key, { target: 41, value: "typed" })],
  },
  {
    where: "as a button's words in an editable part of the page",
    moves: false,
    spot: (key) => [
      node("p", "generic", "", { childIds: ["b"], properties: { editable: "richtext" } }),
      node("b", "button", key, { target: 41 }),
    ],
  },
  {
    where: "beside a second key in one line",
    moves: false,
    spot: (key) =>
      alone(key).map((one) => (one.name ? { ...one, name: `${key} or ${OTHER}` } : one)),
  },
  {
    where: "inside an address",
    moves: false,
    spot: (key) =>
      alone(key).map((one) =>
        one.name ? { ...one, name: `https://hooks.example/in/${key}` } : one,
      ),
  },
  {
    where: "with its end masked",
    moves: false,
    spot: (key) => alone(key).map((one) => (one.name ? { ...one, name: `${key}…` } : one)),
  },
  {
    where: "with its middle masked",
    moves: false,
    spot: (key) => alone(`${key.slice(0, 12)}xxxxxxxx${key.slice(-12)}`),
  },
  {
    where: "split across two pieces of text",
    moves: false,
    spot: () => [
      node("p", "paragraph", "", { childIds: ["k", "k2"] }),
      node("k", "StaticText", PARTS[0], { target: 41 }),
      node("k2", "StaticText", PARTS[1], { target: 42 }),
    ],
  },
  {
    where: "split across two boxes side by side",
    moves: false,
    spot: () => boxed([PARTS[0], 20], [PARTS[1], 20]),
  },
  {
    where: "broken by a line break after its label",
    moves: false,
    spot: () => [
      node("p", "paragraph", "", { childIds: ["k", "br", "k2"] }),
      node("k", "StaticText", `Secret: ${PARTS[0]}`, { target: 41 }),
      node("br", "LineBreak", "\n"),
      node("k2", "StaticText", PARTS[1], { target: 42 }),
    ],
  },
  {
    where: "broken over plain boxes, one a line",
    moves: false,
    spot: () => boxed([PARTS[0], 20], [PARTS[1], 38]),
  },
  {
    where: "broken over code boxes, one a line",
    moves: false,
    spot: () => [
      node("p", "generic", "", { childIds: ["c", "br", "c2"] }),
      node("c", "code", "", { childIds: ["k"] }),
      node("k", "StaticText", PARTS[0], { target: 41 }),
      node("br", "LineBreak", "\n"),
      node("c2", "code", "", { childIds: ["k2"] }),
      node("k2", "StaticText", PARTS[1], { target: 42 }),
    ],
  },
  {
    where: "typed in a field a radio button's label wraps",
    moves: false,
    spot: (key) => [
      node("p", "LabelText", "", { target: 40, childIds: ["r", "w", "t"] }),
      node("r", "radio", `Use my own key: ${key}`, { target: 41, namedBy: [40] }),
      node("w", "StaticText", "Use my own key: "),
      node("t", "textbox", "", { target: 42, value: key, childIds: ["k"] }),
      node("k", "StaticText", key, { target: 43 }),
    ],
  },
  {
    where: "typed in an editable part of a heading",
    moves: false,
    spot: (key) => [
      node("p", "heading", `Key ${key}`, { target: 41, childIds: ["w", "e"] }),
      node("w", "StaticText", "Key "),
      node("e", "generic", key, {
        target: 42,
        childIds: ["k"],
        properties: { editable: "plaintext" },
      }),
      node("k", "StaticText", key, { target: 43 }),
    ],
  },
  {
    where: "in a button's tooltip",
    moves: false,
    spot: (key) => [node("p", "button", "Copy", { target: 41, properties: { description: key } })],
  },
];

type Crew = Awaited<ReturnType<typeof crewmate>>;
const reworded = (f: Crew, from: string, to: string) => {
  f.page.nodeList = f.page.nodeList.map((one) => ({ ...one, name: one.name.replace(from, to) }));
};

/** What may happen between the card and the press, each with whether the place still shows the card's key. */
const CHANGES: {
  what: string;
  same: boolean;
  make: (f: Crew, key: string, label: string) => unknown;
}[] = [
  { what: "nothing", same: true, make: () => undefined },
  {
    what: "the captain takes the browser",
    same: true,
    make: (f) => f.browsers.takeControl(TASK, f.handle),
  },
  { what: "the key is made again", same: false, make: (f, key) => reworded(f, key, OTHER) },
  {
    what: "one character of the key changes",
    same: false,
    make: (f, key) => reworded(f, key, `${key.slice(0, -1)}${key.endsWith("a") ? "b" : "a"}`),
  },
  { what: "the page hides the key", same: false, make: (f, key) => reworded(f, key, "Hidden") },
  {
    what: "a second key joins it",
    same: false,
    make: (f, key) => reworded(f, key, `${key} ${OTHER}`),
  },
  {
    what: "the words beside it change",
    same: false,
    make: (f, _key, label) => reworded(f, label, `Old ${label}`),
  },
  {
    what: "the page's title changes",
    same: false,
    make: (f) => {
      f.page.pageTitle = "Keys · Test app";
    },
  },
  {
    what: "the address's query changes",
    same: false,
    make: (f) => {
      f.page.current = PAGE.replace("tab=api", "tab=old");
    },
  },
  {
    what: "the address's fragment changes",
    same: false,
    make: (f) => {
      f.page.current = PAGE.replace("#new", "#old");
    },
  },
  {
    what: "the site changes",
    same: false,
    make: (f) => {
      f.page.current = PAGE.replace("console.example", "console-example.test");
    },
  },
  {
    what: "the element is drawn anew",
    same: false,
    make: (f) => {
      f.page.nodeList = f.page.nodeList.map((one) =>
        one.target === 41 ? { ...one, target: 77 } : one,
      );
    },
  },
  {
    what: "the place becomes editable",
    same: false,
    make: (f) => {
      f.page.nodeList = f.page.nodeList.map((one) =>
        one.id === "p" ? { ...one, properties: { editable: "plaintext" } } : one,
      );
    },
  },
  {
    what: "the page moves on while it is read",
    same: false,
    make: (f) => {
      const shown = f.page.nodeList;
      f.page.nodes = async () => {
        f.page.current = "https://console.example/apps";
        return shown;
      };
    },
  },
  { what: "the browser stops", same: false, make: (f) => f.browsers.stopByCaptain(TASK) },
  {
    what: "the browser stops and opens the same page again",
    same: false,
    make: async (f) => {
      const shown = f.page.nodeList;
      f.browsers.stopByCaptain(TASK);
      await f.browsers.forTask(TASK).navigate({ url: "https://console.example/" });
      const again = f.pages.at(-1) as FakePage;
      again.nodeList = shown;
      again.pageTitle = f.page.pageTitle;
      again.current = PAGE;
    },
  },
];

describe("bringing a key a website shows", () => {
  it("keeps the key on the press, and names the site, page and words beside it, never the key", async () => {
    const kept = await store();
    const f = await crewmate(kept, consolePage(alone()));
    const text = await f.look();
    expect(text).toContain("infinitary-secrets-axi bring --from");
    const started = await f.ask(refBy(text, keyLine));
    expect(started).toEqual({ bring: "console-key", state: "waiting" });
    const card = f.cards.at(-1);
    expect(card?.title).toBe("Bring 1 secret from console.example?");
    expect(card?.body).toContain("Keys · Production app");
    expect(card?.body).toContain("Production app · API key secret · ••••••••");
    expect(card?.body).toContain("The deploy reads this key");
    expect(card?.body).not.toContain("in the crewmate");
    expect(await f.press()).toEqual({ brought: true });
    expect(f.heard).toEqual([
      {
        bring: "console-key",
        state: "kept",
        secrets: [
          { name: "Console secret", place: "", outcome: "kept", ref: "console-secret", version: 1 },
        ],
      },
    ]);
    expect(kept.sealed).toEqual([KEY]);
    expect(leaks(f.said())).toBe(false);
    expect(leaks(kept.saved())).toBe(false);
  });

  // Bounded check (the rule in docs/secrets.md): every kind of place, every
  // change between card and press, a signed-in browser or not, and the bring
  // asked here or from a computer that runs work.
  for (const elsewhere of [false, true])
    it(`moves only the one hidden key its card named, and never says it, asked ${elsewhere ? "from a computer that runs work" : "here"}`, async () => {
      const kept = await store();
      let cases = 0;
      let moved = 0;
      for (const signedIn of [true, false])
        for (const place of PLACES)
          for (const change of place.moves && signedIn ? CHANGES : CHANGES.slice(0, 1)) {
            cases += 1;
            const name = `${place.where}; ${change.what}; signed in ${signedIn}`;
            const { key = KEY, label = LABEL } = place;
            const page = consolePage(place.spot(key), label);
            const f = await crewmate(kept, page, { signedIn, elsewhere });
            const text = await f.look();
            // Every ref the page's answer gave, and the ones a crewmate could guess.
            const refs = new Set([
              ...[...text.matchAll(/\[(g\d+:e\d+)\]/g)].map((found) => found[1] as string),
              ...[1, 2, 3].flatMap((g) => [1, 2, 3].map((e) => `g${g}:e${e}`)),
            ]);
            const waiting: string[] = [];
            for (const ref of refs)
              if ((await f.ask(ref, `ask-${ref.replace(":", "-")}`)).state === "waiting")
                waiting.push(ref);
            const may = place.moves && signedIn;
            expect(waiting, name).toEqual(may ? [refBy(text, keyLine)] : []);
            expect(f.cards.length, name).toBe(may ? 1 : 0);
            const before = kept.sealed.length;
            if (may) {
              await change.make(f, key, label);
              await f.press();
              expect(f.heard, name).toMatchObject([{ state: change.same ? "kept" : "changed" }]);
            }
            const sealed = kept.sealed.slice(before);
            expect(sealed, name).toEqual(may && change.same ? [key] : []);
            moved += sealed.length;
            // A browser no one signed in to reads as it is (docs/task-browser.md, "A signed-in page").
            if (signedIn) expect(leaks(f.said(), key) || leaks(f.said(), OTHER), name).toBe(false);
            // Only the one delivery to the home carries it, and only for a press that keeps it.
            const carried = f.route.filter((one) => leaks(JSON.stringify(one), key));
            expect(carried.length, name).toBe(elsewhere && may && change.same ? 1 : 0);
            f.browsers.stopByCaptain(TASK);
          }
      // 9 places that move under 16 changes, 20 that never do, and all 29 with no sign-in.
      expect(cases).toBe(9 * 16 + 20 + 29);
      expect(moved).toBe(9 * 2);
      for (const key of [KEY, OTHER, CODE, SPACED_CODE])
        expect(leaks(kept.saved(), key)).toBe(false);
    }, 60_000);

  it("names a frame's web site on the card, and never an address that may hold the page's content", async () => {
    for (const [frameUrl, named] of [
      ["https://vault.example/embed", "vault.example"],
      ["about:srcdoc", undefined],
      [`data:text/html,<p>${KEY}</p>`, undefined],
    ] as const) {
      const f = await crewmate(await store(), [
        node("root", "RootWebArea", "Keys", { childIds: ["f"] }),
        node("f", "Iframe", "", { childIds: ["label", "p"], frameUrl }),
        node("label", "paragraph", "", { childIds: ["lt"] }),
        node("lt", "StaticText", "API key secret"),
        ...alone(),
      ]);
      expect((await f.ask(refBy(await f.look(), keyLine))).state).toBe("waiting");
      const { title, body } = f.cards.at(-1) ?? {};
      expect(title).toBe("Bring 1 secret from console.example?");
      const row = /<dt>In a frame from<\/dt><dd>(.*?)<\/dd>/.exec(body ?? "")?.[1];
      expect(row, frameUrl).toBe(named);
      expect(leaks(body ?? ""), frameUrl).toBe(false);
    }
  });

  // Intent: the approved plan's "the card names the site, the page, the words beside the key".
  it("names a list's heading for a code far down it, past the codes, bullets and buttons between", async () => {
    const draw = madeUpKeys(4_133);
    const codes = [1, 2, 3, 4].map(() => `${draw(5, HEX_DIGITS)}-${draw(5, HEX_DIGITS)}`);
    const kept = await store();
    const f = await crewmate(
      kept,
      consolePage(
        [
          node("p", "list", "", { childIds: codes.map((_, at) => `i${at}`) }),
          ...codes.flatMap((code, at) => [
            node(`i${at}`, "listitem", "", { childIds: [`m${at}`, `k${at}`, `b${at}`] }),
            node(`m${at}`, "ListMarker", "", { childIds: [`mt${at}`] }),
            node(`mt${at}`, "StaticText", "• "),
            node(`k${at}`, "StaticText", code, { target: 41 + at }),
            node(`b${at}`, "button", "Copy", { target: 61 + at, childIds: [`bt${at}`] }),
            node(`bt${at}`, "StaticText", "Copy"),
          ]),
        ],
        "Your recovery codes",
      ),
    );
    const refs = [...(await f.look()).matchAll(/\[key hidden\]"? \[(g\d+:e\d+)\]/g)];
    expect(refs).toHaveLength(4);
    expect((await f.ask(refs[3]?.[1] as string)).state).toBe("waiting");
    expect(f.cards.at(-1)?.body).toContain("Your recovery codes · ");
    await f.press();
    expect(kept.sealed).toEqual([codes[3]]);
    for (const code of codes) expect(f.said()).not.toContain(code);
  });

  it("sends a crewmate to the captain for a code with a space inside", async () => {
    const f = await crewmate(await store(), consolePage(alone(SPACED_CODE), "Your recovery codes"));
    const answer = await f.ask(refBy(await f.look(), keyLine));
    expect(answer).toMatchObject({
      state: "unavailable",
      help: expect.stringContaining("ask the captain on a card"),
    });
    expect(f.cards).toEqual([]);
  });

  it("tells two keys in cells of their own apart, and moves the one it was pointed at", async () => {
    const kept = await store();
    const f = await crewmate(
      kept,
      consolePage([
        node("p", "row", "", { childIds: ["c", "c2"] }),
        node("c", "cell", "", { childIds: ["k"] }),
        node("k", "StaticText", OTHER, { target: 42 }),
        node("c2", "cell", "", { childIds: ["k2"] }),
        node("k2", "StaticText", KEY, { target: 41 }),
      ]),
    );
    const refs = [...(await f.look()).matchAll(/\[key hidden\]"? \[(g\d+:e\d+)\]/g)];
    expect(refs).toHaveLength(2);
    expect((await f.ask(refs[1]?.[1] as string)).state).toBe("waiting");
    await f.press();
    expect(kept.sealed).toEqual([KEY]);
  });

  it("asks nothing for a page with no web address, whose site no card could name", async () => {
    const f = await crewmate(await store(), consolePage(alone()));
    const ref = refBy(await f.look(), keyLine);
    f.page.current = `data:text/html,<p>${KEY}</p>`;
    const answer = await f.ask(ref);
    expect(answer.state).toBe("unavailable");
    expect(leaks(JSON.stringify(answer))).toBe(false);
    expect(f.cards).toEqual([]);
  });

  it("replaces a kept secret by its reference, and a page's words never become the card's markup", async () => {
    const kept = await store();
    await kept.owner.putSecret("console-secret", "Console secret", Buffer.from("old"), {
      discoverable: true,
      expectedVersion: 0,
      expectedRevision: null,
    });
    const f = await crewmate(kept, consolePage(alone(), '<b onclick="x()">API key secret</b>'));
    await f.ask(refBy(await f.look(), keyLine), "again", { replace: "console-secret" });
    expect(f.cards.at(-1)?.body).toContain("&lt;b onclick=");
    expect(f.cards.at(-1)?.body).not.toContain("<b onclick");
    await f.press();
    expect(f.heard).toMatchObject([
      { state: "kept", secrets: [{ outcome: "kept", ref: "console-secret", version: 2 }] },
    ]);
  });

  it("refuses a page source with anything more than a place and one name", async () => {
    const f = await crewmate(await store(), consolePage(alone()));
    const ref = refBy(await f.look(), keyLine);
    const one = { name: "Console secret" };
    for (const from of [
      { source: { page: ref }, secrets: [one, { name: "Second" }] },
      { source: { page: ref }, secrets: [] },
      { source: { page: ref } },
      { source: { page: ref, file: "/etc/hosts" }, secrets: [one] },
      { source: { page: ref }, secrets: [one], tool: "Your bank" },
      { source: { page: ref }, secrets: [one], uses: { KEY: "console-secret" } },
      { source: { page: ref }, secrets: [{ ...one, as: "Other" }] },
      { source: { page: "" }, secrets: [one] },
    ])
      await expect(
        f.command.bring({ id: "wide", reason: "Try", from } as never),
        JSON.stringify(from),
      ).rejects.toThrow("Invalid bring.");
    expect(f.cards).toEqual([]);
  });

  it("asks nothing where this computer keeps no task browser", async () => {
    const f = await crewmate(await store(), consolePage(alone()));
    const bare = new SecretBringsThere({
      environment: () => hostEnv(),
      home: async () => {
        throw new Error("The home was asked.");
      },
    });
    const answer = await bare.bring({
      id: "bare",
      reason: "Try",
      from: { source: { page: refBy(await f.look(), keyLine) }, secrets: [{ name: "K" }] },
    });
    expect(answer).toEqual({
      bring: "bare",
      state: "unavailable",
      help: SECRET_BRING_WORDS.pagesNotHere,
    });
  });

  it("asks a home from before page brings nothing, and one that lists them for its card", async () => {
    const ref = async () => {
      const f = await crewmate(await store(), consolePage(alone()));
      return { f, ref: refBy(await f.look(), keyLine) };
    };
    for (const lists of [true, false]) {
      const { f, ref: page } = await ref();
      const asked: string[] = [];
      const secrets = new SessionHostSecrets(
        {
          homeChanges: () => (lists ? ["secret-bring-pages"] : ["secret-bring-uses-elsewhere"]),
          commands: { pageKeys: f.browsers.pageKeys },
          tasks: { secretReceipts: () => [], keepSecretReceipts: () => {} },
        } as unknown as ConstructorParameters<typeof SessionHostSecrets>[0],
        {
          home: {
            asks: () => ({}),
            call: async (_held: unknown, channel: string, { input }: { input: { op: string } }) => {
              if (input.op !== "bring") return { over: true };
              asked.push(`${channel} ${JSON.stringify(input)}`);
              return { bring: { bring: "older", state: "waiting" } };
            },
          },
          log: () => {},
        } as unknown as ConstructorParameters<typeof SessionHostSecrets>[1],
      );
      const uses = secrets.usesOf(
        { task: TASK } as Parameters<typeof secrets.usesOf>[0],
        scratchDir("secret-bring-page-runs-"),
        { secretBrings: true } as Parameters<typeof secrets.usesOf>[2],
      );
      const answer = await uses.bring?.({
        id: "older",
        reason: "The deploy reads this key",
        from: { source: { page }, secrets: [{ name: "Console secret" }] },
      });
      expect(answer).toEqual(
        lists
          ? { bring: "older", state: "waiting" }
          : { bring: "older", state: "unavailable", help: SECRET_BRING_WORDS.pagesNotThere },
      );
      expect(asked.length).toBe(lists ? 1 : 0);
      expect(leaks(asked.join("\n"))).toBe(false);
    }
  });
});

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CardLinksView, ShareChoices, ShareLook } from "@shared/cardLinks";
import { type Card, cardSchema } from "@shared/cards";
import { fromBase64url, shareKeys, unsealJson } from "@shared/share/sealing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ShareStandIn } from "../../../tests/share-page/standIn";
import { loadOrCreateHomeIdentity } from "../devices/identity";
import { type AppDatabase, openInMemoryDatabase } from "../storage/db";
import { CardLinkStore } from "./cardLinkStore";
import { CardLinks } from "./cardLinks";
import { ShareServiceClient } from "./shareService";

/**
 * The plan's machine-checked rule (INF-14427, part 3): no part of a card is sent to the share service unless the author
 * pressed Create link or Update link. Bounded check: every sequence of up to three of the app's thirteen card-link doors,
 * run against the share service's stand-in over real HTTP, records each request and the door it came from; a request
 * that carries a copy - making a link or replacing its card - or touches a link's own preview comes only from Create
 * link or Update link, and every other door sends at most whether sharing is open, a decision, or an end. A decision the page is told holds no word
 * the author hid, though the chosen label names one. What a link's own preview may hold, and when it leaves, is
 * `linkPreview.sends.bounded.test.ts`'s rule.
 */

type Door =
  | "view"
  | "card"
  | "preview"
  | "post"
  | "post-switch"
  | "create"
  | "update"
  | "end"
  | "show-on"
  | "show-off"
  | "answer"
  | "end-all"
  | "purge";
const DOORS: readonly Door[] = [
  "view",
  "card",
  "preview",
  "post",
  "post-switch",
  "create",
  "update",
  "end",
  "show-on",
  "show-off",
  "answer",
  "end-all",
  "purge",
];
const LONGEST = 3;

const CARDS = join(import.meta.dirname, "../../../tests/share-page/cards");
/** The decision card the share page's own tests draw, as a crewmate raised it. */
const CARD: Card = cardSchema.parse({
  id: "card-webkit-packets",
  status: "ready",
  author: "crewmate",
  priority: 10,
  title: "WebKit lets a shared card's script send packets out",
  meta: "crewmate",
  body: readFileSync(join(CARDS, "decision.html"), "utf8"),
  actions: [
    { id: "warning", label: "Keep the warning page" },
    { id: "allow", label: "Allow scripts in Safari" },
  ],
  createdAt: Date.parse("2026-12-10T18:00:00Z"),
  taskId: "9e2a781e",
});
const HIDDEN_WORD = "WebKit";
const CHOICES: ShareChoices = { show: [], hide: [HIDDEN_WORD], leaveOut: [], days: 7, name: "Sam" };
/** The label the author chose, naming the word they hid. */
const SAID = "Keep the WebKit warning page";
const LOOK: ShareLook = { style: "body { margin: 0; color: var(--fg-1); }", language: "en" };

type Sent = {
  door: Door;
  method: string;
  path: string;
  bytes: number;
  decision?: string;
  /** The decision as the page opens it, with the link's key as kept when it was sent. */
  said?: string;
};

/** The picture every link shares, as the drawing: the service takes its size. */
const PICTURE = readFileSync(join(import.meta.dirname, "../../main/linkPreview/sealed.jpg"));

let server: Server;
let address: string;
let keys: string;
let db: AppDatabase;

beforeAll(async () => {
  const standIn = new ShareStandIn();
  standIn.previews = true;
  server = createServer((request, response) => {
    if (!standIn.handle(request, response)) response.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  keys = mkdtempSync(join(tmpdir(), "inf-share-sends-"));
  db = openInMemoryDatabase();
});

afterAll(async () => {
  db.close();
  rmSync(keys, { recursive: true, force: true });
  await new Promise((done) => server.close(done));
});

function* sequences(length: number): Generator<Door[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const door of DOORS) yield [...head, door];
}

async function run(doors: readonly Door[]): Promise<Sent[]> {
  db.exec("DELETE FROM card_links; DELETE FROM card_link_fingerprint;");
  const sent: Sent[] = [];
  let door: Door = "view";
  let gone = false;
  let answered = false;
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const body = init?.body;
    const bytes =
      body instanceof Uint8Array ? body.byteLength : typeof body === "string" ? body.length : 0;
    const decision =
      typeof body === "string" && url.pathname.endsWith("/decide")
        ? (JSON.parse(body) as { decision?: string }).decision
        : undefined;
    const linkKey = fromBase64url(store.get(url.pathname.split("/")[3] ?? "")?.linkKey ?? "");
    const said =
      decision && linkKey
        ? (
            (await unsealJson((await shareKeys(linkKey)).decision, decision)) as {
              said?: string;
            } | null
          )?.said
        : undefined;
    sent.push({
      door,
      method: init?.method ?? "GET",
      path: url.pathname,
      bytes,
      ...(decision ? { decision } : {}),
      ...(said !== undefined ? { said } : {}),
    });
    return fetch(input, init);
  };
  const store = new CardLinkStore(db);
  const links = new CardLinks({
    store,
    client: new ShareServiceClient(address, fetcher),
    channel: "alpha",
    card: (id) => (id === CARD.id && !gone ? CARD : undefined),
    answeredWith: (id) => (id === CARD.id && answered ? { said: SAID } : undefined),
    consentOn: () => false,
    disabled: () => false,
    homeKey: () => loadOrCreateHomeIdentity(keys).key,
    computerNames: () => ["Studio Mac"],
    readFile: () => undefined,
    drawer: { draw: async () => PICTURE, sealed: async () => PICTURE },
    now: () => Date.now(),
    emit: (_view: CardLinksView) => {},
  });
  const linkId = () => store.forCard(CARD.id, Date.now())?.id ?? "AAAAAAAAAAAAAAAAAAAAAA";
  let post: string | undefined;
  // The Share panel sends the card's version its page showed, and the preview it showed, with each press.
  const seen = (): ShareLook => {
    const preview = links.preview(CARD.id, CHOICES, LOOK);
    return {
      ...LOOK,
      ...(preview.ok ? { seen: preview.preview.digest } : {}),
      ...(post ? { post } : {}),
    };
  };
  for (const next of doors) {
    door = next;
    if (next === "view") links.view();
    else if (next === "card") await links.cardState(CARD.id);
    else if (next === "preview") links.preview(CARD.id, CHOICES, LOOK);
    else if (next === "post") {
      const shown = await links.post(CARD.id, CHOICES, LOOK);
      post = shown.offered ? shown.id : undefined;
    } else if (next === "post-switch") links.postSwitch(true);
    else if (next === "create") await links.create(CARD.id, CHOICES, seen());
    else if (next === "update") await links.update(linkId(), CHOICES, seen());
    else if (next === "end") await links.end(linkId());
    else if (next === "show-on") await links.showDecision(linkId(), true);
    else if (next === "show-off") await links.showDecision(linkId(), false);
    else if (next === "answer") {
      answered = true;
      await links.answered(CARD.id, SAID);
    } else if (next === "end-all") await links.endAll();
    else {
      gone = true;
      await links.endWhereCardGone();
    }
  }
  return sent;
}

/** A request that carries a copy of the card: making a link, or replacing a link's card. */
const carriesCopy = (request: Sent) =>
  (request.method === "POST" && /^\/v1\/links\/?$/.test(request.path)) ||
  (request.method === "PUT" && /^\/v1\/links\/[^/]+\/card$/.test(request.path));

/** A request that adds, replaces or takes away a link's own preview. */
const touchesPreview = (request: Sent) =>
  (request.method === "PUT" || request.method === "DELETE") &&
  /^\/v1\/links\/[^/]+\/preview$/.test(request.path);

/** What every other door may send: whether sharing is open, a decision, an end. */
const carriesNoCard = (request: Sent) =>
  (request.method === "GET" && request.path === "/v1/status") ||
  (request.method === "POST" && /^\/v1\/links\/[^/]+\/decide$/.test(request.path)) ||
  (request.method === "DELETE" && /^\/v1\/links\/[^/]+$/.test(request.path));

describe("what the app sends to the share service", () => {
  it("sends a card only from Create link or Update link, in every sequence of up to three doors", async () => {
    let checked = 0;
    let copies = 0;
    let previews = 0;
    let decisions = 0;
    for (let length = 1; length <= LONGEST; length++) {
      for (const doors of sequences(length)) {
        for (const request of await run(doors)) {
          const where = `${doors.join(" → ")}: ${request.door} sent ${request.method} ${request.path}`;
          if (carriesCopy(request)) {
            copies += 1;
            expect(["create", "update"], where).toContain(request.door);
            expect(request.bytes, where).toBeGreaterThan(0);
          } else if (touchesPreview(request)) {
            previews += 1;
            expect(["create", "update"], where).toContain(request.door);
          } else expect(carriesNoCard(request), where).toBe(true);
          if (request.decision) {
            decisions += 1;
            expect(request.said, where).toBeDefined();
            expect(request.said, where).not.toContain(HIDDEN_WORD);
          }
        }
        checked += 1;
      }
    }
    // 13 + 13² + 13³ sequences, counted so a narrowed loop fails; and copies and previews did leave, so the check saw sends.
    expect(checked).toBe(13 + 169 + 2197);
    expect(copies).toBeGreaterThan(0);
    expect(previews).toBeGreaterThan(0);
    expect(decisions).toBeGreaterThan(0);
  }, 240_000);
});

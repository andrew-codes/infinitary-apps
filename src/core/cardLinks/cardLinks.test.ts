import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ShareChoices, ShareLook } from "@shared/cardLinks";
import { type Card, cardSchema } from "@shared/cards";
import { APP_FRAME_SCHEME } from "@shared/csp";
import { fromBase64url, shareKeys, unseal, unsealJson } from "@shared/share/sealing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ShareStandIn } from "../../../tests/share-page/standIn";
import { loadOrCreateHomeIdentity } from "../devices/identity";
import { type AppDatabase, openInMemoryDatabase } from "../storage/db";
import { CardLinkStore } from "./cardLinkStore";
import { CardLinks } from "./cardLinks";
import { ShareServiceClient } from "./shareService";

/**
 * Cards shared as links, on the first mate's side (INF-14427's plan, part 3), against the share service's stand-in
 * over real HTTP: what leaves holds no hidden word, path or key; Reset ends every open link and Purge the links of the
 * cards it removed; answering a card closes voting and tells the page what was chosen only when the switch is on.
 */

const PATH = "/Users/sam/Projects/print-shop/src/cart/checkout.ts";
const KEY = "sk-ant-api03-Qm9vN2xT8pX4rW1cZ6yH3kJ5vB0nF7gD9sA2eU4iO6tL8qR1wE3yT5uI7oP9aS-AAAA";
const CLIENT = "Northwind";

/** A crewmate's decision as a report would raise it: a file path, a key it pasted, a client's name. */
function card(id: string, title: string): Card {
  return cardSchema.parse({
    id,
    status: "ready",
    author: "crewmate",
    priority: 10,
    title,
    meta: "crewmate",
    body: `<p>The checkout for ${CLIENT} rounds tax twice. The cause is in <code class="inf-mono">${PATH}</code>, where the cart total is rounded before the tax is added.</p>
<p>I tested with the staging key <code class="inf-mono">${KEY}</code>, which the run printed.</p>
<p>Round once, at the end, or keep both and show the rounding line?</p>`,
    actions: [
      { id: "once", label: "Round once at the end" },
      { id: "both", label: "Keep both and show it" },
    ],
    createdAt: Date.parse("2026-12-10T18:00:00Z"),
    taskId: "9e2a781e",
  });
}

/** What a hidden word reads as in what leaves (`HIDDEN_MARK`). */
const HIDDEN = "•••••";
/** A phone photo with its camera model in its Exif, as `pictureMetadata.test.ts` describes it. */
const PHONE_PHOTO = readFileSync(
  join(import.meta.dirname, "../../../tests/fixtures/pictures/phone-photo-with-second-image.jpg"),
).subarray(0, 4562);
const CAMERA = "iPhone 15 Pro";

const CHOICES: ShareChoices = { show: [], hide: [CLIENT], leaveOut: [], days: 7, name: "Sam" };
const LOOK: ShareLook = { style: "body { margin: 0; color: var(--fg-1); }", language: "en" };

let server: Server;
let address: string;
let keys: string;
let db: AppDatabase;

beforeAll(async () => {
  const standIn = new ShareStandIn();
  server = createServer((request, response) => {
    if (!standIn.handle(request, response)) response.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((done) => server.close(done));
});

beforeEach(() => {
  keys = mkdtempSync(join(tmpdir(), "inf-card-links-"));
  db = openInMemoryDatabase();
});

afterEach(() => {
  db.close();
  rmSync(keys, { recursive: true, force: true });
});

type Decide = { link: string; body: string; status: number };

/**
 * The share service as the app reaches it; `unreachable` makes every request fail as a dropped network would, and
 * `status` replaces the stand-in's answer to `GET /v1/status`.
 */
function links(
  cards: Map<string, Card>,
  service: { unreachable: boolean; status?: string } = { unreachable: false },
  answers = new Map<string, string>(),
  channel: "alpha" | "stable" = "stable",
) {
  const decides: Decide[] = [];
  const creates: string[] = [];
  let shares = 0;
  const fetcher: typeof fetch = async (input, init) => {
    if (service.unreachable) throw new TypeError("fetch failed");
    const url = new URL(String(input));
    if (url.pathname === "/v1/status" && service.status !== undefined)
      return new Response(service.status, { headers: { "Content-Type": "application/json" } });
    if (init?.method === "POST" && url.pathname === "/v1/links") creates.push(url.pathname);
    const answer = await fetch(input, init);
    const decide = /^\/v1\/links\/([^/]+)\/decide$/.exec(url.pathname);
    if (decide?.[1])
      decides.push({ link: decide[1], body: String(init?.body ?? ""), status: answer.status });
    return answer;
  };
  const store = new CardLinkStore(db);
  const made = new CardLinks({
    store,
    client: new ShareServiceClient(address, fetcher),
    channel,
    card: (id) => cards.get(id),
    answeredWith: (id) => (answers.has(id) ? { said: answers.get(id) } : undefined),
    consentOn: () => false,
    disabled: () => false,
    homeKey: () => loadOrCreateHomeIdentity(keys).key,
    computerNames: () => ["Studio Mac"],
    readFile: () => undefined,
    now: () => Date.now(),
    emit: () => {},
    created: () => {
      shares += 1;
    },
  });
  return { links: made, decides, creates, shares: () => shares };
}

/** The look a window sends with a press: the card's version its preview showed, as the Share panel sends it. */
function seenLook(shared: CardLinks, cardId: string, choices = CHOICES): ShareLook {
  const preview = shared.preview(cardId, choices, LOOK);
  if (!preview.ok) throw new Error(`preview refused: ${preview.refusal}`);
  return { ...LOOK, seen: preview.preview.digest };
}

/** The card a link's page reads: fetched from the service and opened with the key after # in the link. */
async function served(url: string): Promise<{ status: number; card?: Record<string, unknown> }> {
  const link = new URL(url);
  const id = link.pathname.split("/").at(-1) ?? "";
  const answer = await fetch(`${address}/v1/links/${id}/card`);
  if (!answer.ok) return { status: answer.status };
  const key = fromBase64url(link.hash.slice(1));
  if (!key) throw new Error(`no key in ${url}`);
  const opened = await unseal(
    (await shareKeys(key)).card,
    new Uint8Array(await answer.arrayBuffer()),
  );
  if (!opened) throw new Error("the copy does not open with the link's key");
  return { status: answer.status, card: JSON.parse(new TextDecoder().decode(opened)) };
}

async function created(shared: CardLinks, cardId: string) {
  const result = await shared.create(cardId, CHOICES, seenLook(shared, cardId));
  if (!result.ok) throw new Error(`Create link refused: ${result.refusal}`);
  return result.link;
}

describe("cards shared as links", () => {
  it("sends a copy that holds no hidden word, path or key, with the name the author typed", async () => {
    const cards = new Map([
      ["card-tax", card("card-tax", `Checkout for ${CLIENT} rounds tax twice`)],
    ]);
    const { links: shared } = links(cards);
    const preview = shared.preview("card-tax", CHOICES, LOOK);
    if (!preview.ok) throw new Error(`preview refused: ${preview.refusal}`);
    expect(preview.preview.details.map((detail) => detail.kind).sort()).toEqual(["key", "path"]);

    const link = await created(shared, "card-tax");
    expect(link.url).toMatch(/\/c\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{43}$/);
    const { card: copy } = await served(link.url);
    const text = JSON.stringify(copy);
    expect(text).not.toContain(CLIENT);
    expect(text).not.toContain(PATH);
    expect(text).not.toContain("/Users/sam");
    expect(text).not.toContain(KEY);
    expect(text).not.toContain("sk-ant-");
    expect(copy?.author).toBe("Sam");
    expect(text).toContain("rounds tax twice");
  });

  // The ask: a path the panel hides is hidden whole when part of it reads as a key. `xai-demo` is an ordinary folder,
  // so the author can still show the path; the part that reads as a key stays hidden even then.
  it("sends a path holding a key's form as one hidden detail, and never the key once the path is shown", async () => {
    const shop = card("card-demo", "Tidy the demo folder");
    const cards = new Map([
      ["card-demo", { ...shop, body: "<p>Update /Users/sam/xai-demo/README.md tonight?</p>" }],
    ]);
    const { links: shared } = links(cards);
    const preview = shared.preview("card-demo", CHOICES, LOOK);
    if (!preview.ok) throw new Error(`preview refused: ${preview.refusal}`);
    const [detail, ...others] = preview.preview.details;
    expect(others).toEqual([]);
    expect(detail).toMatchObject({
      kind: "path",
      text: `/Users/sam/${HIDDEN}/README.md`,
      shown: false,
    });

    const link = await created(shared, "card-demo");
    const { card: copy } = await served(link.url);
    expect(copy?.html).toContain(`>Update ${HIDDEN} tonight?</p>`);

    const show = { ...CHOICES, show: [detail?.id ?? ""] };
    const updated = await shared.update(link.id, show, seenLook(shared, "card-demo", show));
    expect(updated.ok).toBe(true);
    const { card: again } = await served(link.url);
    expect(again?.html).toContain(`>Update /Users/sam/${HIDDEN}/README.md tonight?</p>`);
  });

  // The ask: a value that follows a sensitive name is listed and hidden before a card's link is created. The words may be
  // ordinary ones, so the author can show each again.
  it("sends no value that follows a sensitive name, until the author shows it", async () => {
    const printer = card("card-printer", "The label printer needs a new sign-in");
    const body =
      "<p>I started it again.</p><pre><code>export PRINTER_API_KEY=plum-harbor-4471\n" +
      "print-server --token cobalt-lantern-82 --port 631\npassword: maple-staircase-19</code></pre>";
    const cards = new Map([["card-printer", { ...printer, body }]]);
    const { links: shared } = links(cards);
    const preview = shared.preview("card-printer", CHOICES, LOOK);
    if (!preview.ok) throw new Error(`preview refused: ${preview.refusal}`);
    const { details } = preview.preview;
    expect(details.map(({ kind, text }) => [kind, text]).sort()).toEqual([
      ["key", "cobalt-lantern-82"],
      ["key", "maple-staircase-19"],
      ["key", "plum-harbor-4471"],
    ]);

    const link = await created(shared, "card-printer");
    const { card: copy } = await served(link.url);
    expect(copy?.html).toContain(
      `export PRINTER_API_KEY=${HIDDEN}\nprint-server --token ${HIDDEN} --port 631\npassword: ${HIDDEN}<`,
    );
    expect(JSON.stringify(copy)).not.toMatch(/4471|lantern|staircase/);

    const token = details.find(({ text }) => text === "cobalt-lantern-82");
    const show = { ...CHOICES, show: [token?.id ?? ""] };
    const updated = await shared.update(link.id, show, seenLook(shared, "card-printer", show));
    expect(updated.ok).toBe(true);
    const { card: again } = await served(link.url);
    expect(again?.html).toContain(
      `export PRINTER_API_KEY=${HIDDEN}\nprint-server --token cobalt-lantern-82 --port 631\npassword: ${HIDDEN}<`,
    );
  });

  // No shared card's script runs, in the panel or on the web (docs/card-links.md, "Where a card's own scripts run"), and
  // what a script holds is code no finder reads well: here a pattern's quote hides where a string starts.
  it("sends no words of a card's own script, and still says the card carries one", async () => {
    const base = card("card-chart", "Pick a chart for the weekly totals");
    const body =
      `<script id="draw">const q=/"/g;const c={password:"maple-staircase-19"};draw(c)</script>` +
      `<button onclick="signIn('cobalt-lantern-82')">Draw it</button><p>Bars or a line?</p>`;
    const { links: shared } = links(new Map([["card-chart", { ...base, body }]]));
    const preview = shared.preview("card-chart", CHOICES, LOOK);
    if (!preview.ok) throw new Error(`preview refused: ${preview.refusal}`);
    expect(preview.preview).toMatchObject({ scripts: true, details: [] });
    expect(preview.preview.html).not.toMatch(/maple|cobalt|draw\(c\)/);

    const { card: copy } = await served((await created(shared, "card-chart")).url);
    expect(copy?.html).toContain(">Bars or a line?</p>");
    expect(copy?.html).toContain('<script id="draw"></script>');
    expect(copy?.html).not.toMatch(/maple|cobalt|draw\(c\)/);
  });

  // The panel lists a detail as hidden, so the copy hides it wherever it stands: here after a picture on the same line,
  // whose own quotes must not shift where the style's next string starts.
  it("hides a value a style writes after a picture, and keeps the picture and the style's rules", async () => {
    const photo = `data:image/jpeg;base64,${PHONE_PHOTO.toString("base64")}`;
    const base = card("card-banner", "The banner photo is cropped");
    const style = (value: string) =>
      `.b::after{content:"password: ${value}"}.c::after{content:"token: ${value}";color:red}`;
    const body = `<style>.a{background:url("${photo}")}${style("maple-19")}</style><p>Keep it?</p>`;
    const { links: shared } = links(new Map([["card-banner", { ...base, body }]]));
    const preview = shared.preview("card-banner", CHOICES, LOOK);
    if (!preview.ok) throw new Error(`preview refused: ${preview.refusal}`);
    expect(preview.preview.details.map(({ text, count }) => [text, count])).toEqual([
      ["maple-19", 2],
    ]);
    expect(preview.preview.pictures).toHaveLength(1);

    const { card: copy } = await served((await created(shared, "card-banner")).url);
    expect(copy?.html).toContain(style(HIDDEN));
    expect(copy?.html).toContain('.a{background:url("data:image/jpeg;base64,');
  });

  // The ask: sharing opens to alpha builds first, for trying it out, and stays off stable builds until the service opens
  // it there too. The status answers are the share service's own shapes: `{"open":true}` and `{"open":false}` as it
  // answers today, with `stable` added once sharing opens to stable builds.
  it.each([
    { status: '{"open":true}', alpha: true, stable: false },
    { status: '{"open":true,"stable":true}', alpha: true, stable: true },
    { status: '{"open":false}', alpha: false, stable: false },
    { status: '{"open":false,"stable":true}', alpha: false, stable: false },
    { status: '{"open":true,"stable":"yes"}', alpha: true, stable: false },
  ])(
    "with status $status offers Share to alpha builds: $alpha, stable builds: $stable",
    async (row) => {
      for (const channel of ["alpha", "stable"] as const) {
        const id = `card-${channel}`;
        const cards = new Map([[id, card(id, "Checkout rounds tax twice")]]);
        const { links: shared, creates } = links(
          cards,
          { unreachable: false, status: row.status },
          undefined,
          channel,
        );
        const offered = row[channel];
        expect(await shared.cardState(id)).toEqual({ shareable: offered, closed: !offered });
        const made = await shared.create(id, CHOICES, seenLook(shared, id));
        expect(made.ok ? "made" : made.refusal).toBe(offered ? "made" : "closed");
        expect(creates.length).toBe(offered ? 1 : 0);
      }
    },
  );

  it("replaces the copy with the revised card on Update link, and only once the card changed", async () => {
    const cards = new Map([["card-tax", card("card-tax", "Checkout rounds tax twice")]]);
    const { links: shared } = links(cards);
    const link = await created(shared, "card-tax");
    expect(shared.view().links[0]?.changed).toBe(false);
    const revised = card("card-tax", "Checkout rounds tax twice");
    cards.set("card-tax", {
      ...revised,
      body: revised.body.replace("Round once, at the end", "Round once, after the tax"),
    });
    expect(shared.view().links[0]?.changed).toBe(true);

    const updated = await shared.update(link.id, CHOICES, seenLook(shared, "card-tax"));
    expect(updated.ok && updated.link.version).toBe(2);
    expect(shared.view().links[0]?.changed).toBe(false);
    const { card: copy } = await served(link.url);
    expect(JSON.stringify(copy)).toContain("Round once, after the tax");
  });

  it("ends every open link when Reset asks, so the service answers gone for each", async () => {
    const cards = new Map([
      ["card-tax", card("card-tax", "Checkout rounds tax twice")],
      ["card-ship", card("card-ship", "Shipping labels print twice")],
    ]);
    const { links: shared } = links(cards);
    const urls = [
      (await created(shared, "card-tax")).url,
      (await created(shared, "card-ship")).url,
    ];
    expect(shared.openCount()).toBe(2);
    expect(await shared.endAll()).toEqual({ ended: 2, failed: 0 });
    expect(shared.openCount()).toBe(0);
    for (const url of urls) expect((await served(url)).status).toBe(404);
  });

  it("ends only the links of cards Purge task data removed", async () => {
    const cards = new Map([
      ["card-tax", card("card-tax", "Checkout rounds tax twice")],
      ["card-ship", card("card-ship", "Shipping labels print twice")],
    ]);
    const { links: shared } = links(cards);
    const tax = (await created(shared, "card-tax")).url;
    const ship = (await created(shared, "card-ship")).url;
    cards.delete("card-tax");
    await shared.endWhereCardGone();
    expect((await served(tax)).status).toBe(404);
    expect((await served(ship)).status).toBe(200);
    expect(shared.view().links.map((link) => link.cardId)).toEqual(["card-ship"]);
  });

  it("tells the page only that the card was decided, and what was chosen only with the switch on", async () => {
    const cards = new Map([
      ["card-tax", card("card-tax", "Checkout rounds tax twice")],
      ["card-ship", card("card-ship", "Shipping labels print twice")],
    ]);
    const { links: shared, decides } = links(cards);
    const quiet = await created(shared, "card-tax");
    const shown = await created(shared, "card-ship");
    await shared.showDecision(shown.id, true);
    expect(decides).toEqual([]);

    await shared.answered("card-tax", "Round once at the end");
    // The chosen label names the client the author hid, and the copy's path: both stay hidden in the decision.
    await shared.answered("card-ship", `Keep both for ${CLIENT} in ${PATH}`);
    const told = new Map(decides.map((decide) => [decide.link, decide.body]));
    expect(told.get(quiet.id)).toBe("{}");
    const sealed = (JSON.parse(told.get(shown.id) ?? "{}") as { decision?: string }).decision;
    const key = fromBase64url(new URL(shown.url).hash.slice(1));
    if (!sealed || !key) throw new Error("no decision was sent with the switch on");
    expect(await unsealJson((await shareKeys(key)).decision, sealed)).toEqual({
      said: `Keep both for ${HIDDEN} in ${HIDDEN}`,
    });
    expect(shared.view().links.every((link) => link.decided)).toBe(true);
  });

  it("closes voting from the start on a link made for a card already answered", async () => {
    const cards = new Map([["card-tax", card("card-tax", "Checkout rounds tax twice")]]);
    const { links: shared, decides } = links(
      cards,
      undefined,
      new Map([["card-tax", "Round once at the end"]]),
    );
    const link = await created(shared, "card-tax");
    expect(link.decided).toBe(true);
    expect(decides).toEqual([{ link: link.id, body: "{}", status: 204 }]);
  });

  it("tells the service a decision it could not take on the next call that reaches it", async () => {
    const cards = new Map([
      ["card-tax", card("card-tax", "Checkout rounds tax twice")],
      ["card-ship", card("card-ship", "Shipping labels print twice")],
    ]);
    const service = { unreachable: false };
    const { links: shared, decides } = links(cards, service);
    const tax = await created(shared, "card-tax");
    await created(shared, "card-ship");
    service.unreachable = true;
    await shared.answered("card-tax", "Round once at the end");
    expect(decides).toEqual([]);
    expect(shared.view().links.find((link) => link.id === tax.id)?.decided).toBe(true);

    service.unreachable = false;
    cards.delete("card-ship");
    await shared.endWhereCardGone();
    // 204: the service took it (docs/share-service.md, "voting closes").
    expect(decides).toEqual([{ link: tax.id, body: "{}", status: 204 }]);
    await shared.endWhereCardGone();
    expect(decides).toHaveLength(1);
  });

  it("refuses Create link for a card revised after its preview, sending nothing, until the preview is drawn again", async () => {
    const cards = new Map([["card-tax", card("card-tax", "Checkout rounds tax twice")]]);
    const { links: shared, creates } = links(cards);
    const before = seenLook(shared, "card-tax");
    const revised = card("card-tax", "Checkout rounds tax twice");
    cards.set("card-tax", { ...revised, body: `${revised.body}<p>The key was revoked.</p>` });
    expect(await shared.create("card-tax", CHOICES, before)).toEqual({
      ok: false,
      refusal: "changed",
    });
    expect(creates).toEqual([]);
    const made = await shared.create("card-tax", CHOICES, seenLook(shared, "card-tax"));
    expect(made.ok).toBe(true);
    expect(creates).toHaveLength(1);
  });

  // INF-16627, the captain's choice "Yes: a Diagnostics event per share, under its install ID": one card_link_created
  // per link Create link makes, whichever window or phone pressed it, since every one reaches this create.
  it("counts one share for each link Create link makes, and none for a refusal, a card's second press or Update link", async () => {
    const cards = new Map([["card-tax", card("card-tax", "Checkout rounds tax twice")]]);
    const { links: shared, shares } = links(cards);
    const stale = seenLook(shared, "card-tax");
    const revised = card("card-tax", "Checkout rounds tax twice");
    cards.set("card-tax", { ...revised, body: `${revised.body}<p>The key was revoked.</p>` });
    expect(await shared.create("card-tax", CHOICES, stale)).toEqual({
      ok: false,
      refusal: "changed",
    });
    expect(shares()).toBe(0);

    const link = await created(shared, "card-tax");
    expect(shares()).toBe(1);
    const again = await shared.create("card-tax", CHOICES, seenLook(shared, "card-tax"));
    expect(again.ok && again.link.id).toBe(link.id);
    cards.set("card-tax", { ...revised, body: `${revised.body}<p>Rotated again.</p>` });
    const updated = await shared.update(link.id, CHOICES, seenLook(shared, "card-tax"));
    expect(updated.ok && updated.link.version).toBe(2);
    expect(shares()).toBe(1);
  });

  it("lists a picture the markup carries inline, sends it without its metadata, and leaves it out when asked", async () => {
    const base = card("card-receipt", "The receipt shows the tax twice");
    const cards = new Map([
      [
        "card-receipt",
        {
          ...base,
          body: `<p>The till printed this.</p><img alt="Receipt photo" src="data:image/jpeg;base64,${PHONE_PHOTO.toString("base64")}">
<div style="background-image: url(${APP_FRAME_SCHEME}://media/9e2a781e/till.mp4)">Till recording</div>`,
        },
      ],
    ]);
    const { links: shared } = links(cards);
    const preview = shared.preview("card-receipt", CHOICES, LOOK);
    if (!preview.ok) throw new Error(`preview refused: ${preview.refusal}`);
    const [picture] = preview.preview.pictures;
    expect(preview.preview.pictures).toHaveLength(1);
    expect(picture?.alt).toBe("Receipt photo");

    const link = await created(shared, "card-receipt");
    const html = String((await served(link.url)).card?.html ?? "");
    const inline = /src="data:image\/jpeg;base64,([^"]+)"/.exec(html)?.[1];
    if (!inline) throw new Error("the picture did not leave");
    expect(PHONE_PHOTO.includes(CAMERA)).toBe(true);
    expect(Buffer.from(inline, "base64").includes(CAMERA)).toBe(false);
    expect(html).not.toContain(`${APP_FRAME_SCHEME}:`);

    const leaveOut = { ...CHOICES, leaveOut: [picture?.file ?? ""] };
    const updated = await shared.update(
      link.id,
      leaveOut,
      seenLook(shared, "card-receipt", leaveOut),
    );
    expect(updated.ok).toBe(true);
    expect(String((await served(link.url)).card?.html ?? "")).not.toContain("<img");
  });

  it("carries a picture a style holds as a data: address whole and without its metadata, listed once to leave out", async () => {
    const photo = `data:image/jpeg;base64,${PHONE_PHOTO.toString("base64")}`;
    const base = card("card-banner", "The banner photo is cropped");
    const cards = new Map([
      [
        "card-banner",
        {
          ...base,
          body: `<style>.banner { background-image: url("${photo}"); height: 80px; }</style>
<div class="banner"></div><div style="background: url(${photo}) center / cover">The same photo, cropped</div>`,
        },
      ],
    ]);
    const { links: shared } = links(cards);
    const preview = shared.preview("card-banner", CHOICES, LOOK);
    if (!preview.ok) throw new Error(`preview refused: ${preview.refusal}`);
    expect(preview.preview.details.filter((detail) => detail.kind === "path")).toEqual([]);
    expect(preview.preview.pictures).toEqual([
      { file: expect.stringMatching(/^inline-/), alt: "", leftOut: false },
    ]);

    const link = await created(shared, "card-banner");
    const html = String((await served(link.url)).card?.html ?? "");
    const carried = [...html.matchAll(/url\("?data:image\/jpeg;base64,([A-Za-z0-9+/=]+)"?\)/g)].map(
      (match) => Buffer.from(match[1] ?? "", "base64"),
    );
    expect(carried).toHaveLength(2);
    for (const bytes of carried) {
      expect(bytes.subarray(0, 2).toString("hex")).toBe("ffd8");
      expect(bytes.subarray(-2).toString("hex")).toBe("ffd9");
      expect(bytes.includes(CAMERA)).toBe(false);
    }

    const leaveOut = { ...CHOICES, leaveOut: [preview.preview.pictures[0]?.file ?? ""] };
    const updated = await shared.update(
      link.id,
      leaveOut,
      seenLook(shared, "card-banner", leaveOut),
    );
    expect(updated.ok).toBe(true);
    expect(String((await served(link.url)).card?.html ?? "")).not.toContain("data:image");
  });

  it("lists each data: picture once wherever the markup uses it, a poster's too, so each can be left out", async () => {
    const photo = `data:image/jpeg;base64,${PHONE_PHOTO.toString("base64")}`;
    const screenshot = `data:image/png;base64,${readFileSync(
      join(import.meta.dirname, "../../../tests/fixtures/pictures/screenshot-with-exif.png"),
    ).toString("base64")}`;
    const base = card("card-clip", "The clip's poster is the wrong frame");
    const cards = new Map([
      [
        "card-clip",
        {
          ...base,
          body: `<img alt="Banner photo" src="${photo}"><div style="background: url(${photo})">Cropped</div>
<video controls poster="${screenshot}"></video>`,
        },
      ],
    ]);
    const { links: shared } = links(cards);
    const preview = shared.preview("card-clip", CHOICES, LOOK);
    if (!preview.ok) throw new Error(`preview refused: ${preview.refusal}`);
    const [banner, poster] = preview.preview.pictures;
    expect(preview.preview.pictures).toHaveLength(2);
    expect(banner?.alt).toBe("Banner photo");
    expect(poster?.alt).toBe("");

    const leaveOut = { ...CHOICES, leaveOut: [poster?.file ?? ""] };
    const link = await created(shared, "card-clip");
    const updated = await shared.update(link.id, leaveOut, seenLook(shared, "card-clip", leaveOut));
    expect(updated.ok).toBe(true);
    const html = String((await served(link.url)).card?.html ?? "");
    expect(html).toContain('poster=""');
    expect(html).not.toContain("data:image/png");
    expect(html).toContain("data:image/jpeg");
  });
});

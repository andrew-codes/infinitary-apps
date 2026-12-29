import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LinkPost, ShareChoices, ShareLook } from "@shared/cardLinks";
import { type Card, cardSchema } from "@shared/cards";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openedPreview } from "../../../tests/helpers/openedPreview";
import { ShareStandIn } from "../../../tests/share-page/standIn";
import { loadOrCreateHomeIdentity } from "../devices/identity";
import { type AppDatabase, openInMemoryDatabase } from "../storage/db";
import { CardLinkStore } from "./cardLinkStore";
import { CardLinks } from "./cardLinks";
import type { LinkPictureWords, LinkPreviewDrawer } from "./linkPreview";
import { ShareServiceClient } from "./shareService";

/**
 * The approved plan's machine-checked rule for a link's own preview (docs/card-links.md, "Preview in posts and chats"):
 * the share service is sent something it can read only by Create link or Update link, only while the switch is on, and
 * then exactly the picture and words the panel last showed. Bounded check: every order of up to four of the panel's six
 * steps, run on the real code against the share service's stand-in over real HTTP; then every order of up to three
 * where the drawing fails, the card runs a script or the service is closed to previews, when nothing readable may leave.
 */

const STEPS = ["show", "off", "on", "rename", "create", "update"] as const;
type Step = (typeof STEPS)[number];

const HIDDEN_WORD = "Northwind";
const LOOK: ShareLook = { style: "body { margin: 0; }", language: "en" };
/** The two names the author types in turn; the second holds the word they hid. */
const NAMES = ["Sam", `Sam of ${HIDDEN_WORD}`] as const;

const card = (script: string): Card =>
  cardSchema.parse({
    id: "card-tax",
    status: "ready",
    author: "crewmate",
    priority: 10,
    title: `Checkout for ${HIDDEN_WORD} rounds tax twice`,
    meta: "crewmate",
    body: `<p>The checkout for ${HIDDEN_WORD} rounds tax twice. Round once, or keep both?</p>${script}`,
    actions: [
      { id: "once", label: "Round once at the end" },
      { id: "both", label: "Keep both and show it" },
    ],
    createdAt: Date.parse("2026-12-10T18:00:00Z"),
    taskId: "9e2a781e",
  });
const PLAIN = card("");
const SCRIPTED = card("<script>document.title = 'tax';</script>");

/** A picture of the size the service takes, with the words it was drawn for in a JPEG comment, so each is its own. */
const SEALED = readFileSync(join(import.meta.dirname, "../../main/linkPreview/sealed.jpg"));
function pictureOf(words: LinkPictureWords): Buffer {
  const said = Buffer.from(JSON.stringify(words));
  const comment = Buffer.from([0xff, 0xfe, 0, 0]);
  comment.writeUInt16BE(said.length + 2, 2);
  return Buffer.concat([SEALED.subarray(0, 2), comment, said, SEALED.subarray(2)]);
}
const DRAWS: LinkPreviewDrawer = {
  draw: async (words) => pictureOf(words),
  sealed: async () => SEALED,
};
const FAILS: LinkPreviewDrawer = {
  draw: async () => {
    throw new Error("the window went away");
  },
  sealed: async () => SEALED,
};
/** A drawing of another size than posts show, as a window on a scaled display could hand back. */
const WRONG: LinkPreviewDrawer = {
  draw: async () =>
    readFileSync(
      join(
        import.meta.dirname,
        "../../../tests/fixtures/pictures/phone-photo-with-second-image.jpg",
      ),
    ),
  sealed: async () => SEALED,
};

let server: Server;
let standIn: ShareStandIn;
let address: string;
let keys: string;
let db: AppDatabase;

beforeAll(async () => {
  standIn = new ShareStandIn();
  server = createServer((request, response) => {
    if (!standIn.handle(request, response)) response.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  keys = mkdtempSync(join(tmpdir(), "inf-post-sends-"));
  db = openInMemoryDatabase();
});

afterAll(async () => {
  db.close();
  rmSync(keys, { recursive: true, force: true });
  await new Promise((done) => server.close(done));
});

function* orders(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of orders(length - 1)) for (const step of STEPS) yield [...head, step];
}

type Setting = { card: Card; drawer: LinkPreviewDrawer; previews: boolean };

/** The app's card links on an empty record, at a service that takes previews as `setting` says. */
function linksFor(
  setting: Setting,
  heard: { request?: (method: string, url: string) => void; emit?: () => void } = {},
): CardLinks {
  db.exec(
    "DELETE FROM card_links; DELETE FROM card_link_fingerprint; DELETE FROM card_link_preview_switch;",
  );
  standIn.previews = setting.previews;
  return new CardLinks({
    store: new CardLinkStore(db),
    client: new ShareServiceClient(address, async (input, init) => {
      heard.request?.(init?.method ?? "GET", String(input));
      return fetch(input, init);
    }),
    channel: "alpha",
    card: (id) => (id === setting.card.id ? setting.card : undefined),
    answeredWith: () => undefined,
    consentOn: () => false,
    disabled: () => false,
    homeKey: () => loadOrCreateHomeIdentity(keys).key,
    computerNames: () => [],
    readFile: () => undefined,
    drawer: setting.drawer,
    now: () => Date.now(),
    emit: () => heard.emit?.(),
  });
}

/** Runs one order of steps as the panel would, checking after each what the service holds; the previews that left. */
async function run(steps: readonly Step[], setting: Setting): Promise<number> {
  let step: Step = "show";
  const sentBy: Step[] = [];
  const links = linksFor(setting, {
    request: (method, url) => {
      if (method === "PUT" && url.endsWith("/preview")) sentBy.push(step);
    },
  });
  let name = 0;
  let on = true;
  /** What the panel shows, and the name it was asked with; the panel names it with every press, whatever changed. */
  let shown: { post: Extract<LinkPost, { offered: true }>; name: number } | undefined;
  let linkId: string | undefined;
  const choices = (): ShareChoices => ({
    show: [],
    hide: [HIDDEN_WORD],
    leaveOut: [],
    days: 7,
    name: NAMES[name],
  });
  const press = (): ShareLook => {
    const page = links.preview(setting.card.id, choices(), LOOK);
    return {
      ...LOOK,
      ...(page.ok ? { seen: page.preview.digest } : {}),
      ...(shown?.post.id ? { post: shown.post.id } : {}),
    };
  };
  for (const [at, next] of steps.entries()) {
    step = next;
    const where = `${steps.slice(0, at + 1).join(" → ")}`;
    const held = linkId ? standIn.previewOf(linkId) : undefined;
    if (next === "show") {
      const post = await links.post(setting.card.id, choices(), LOOK);
      shown = post.offered ? { post, name } : undefined;
    } else if (next === "off" || next === "on") {
      on = next === "on";
      links.postSwitch(on);
    } else if (next === "rename") name = 1 - name;
    else {
      const sent =
        next === "create"
          ? await links.create(setting.card.id, choices(), press())
          : linkId
            ? await links.update(linkId, choices(), press())
            : undefined;
      if (!sent) continue;
      if (!sent.ok) throw new Error(`${where}: ${sent.refusal}`);
      // Create link on a card that has a link answers with that link and sends nothing.
      const pressed = next === "update" || !linkId;
      linkId = sent.link.id;
      if (!pressed) {
        expect(standIn.previewOf(linkId), where).toBe(held);
        continue;
      }
      const kept = standIn.previewOf(linkId);
      const due = on && shown?.post.id && shown.name === name ? shown.post : undefined;
      if (!due) expect(kept, where).toBeUndefined();
      else {
        if (!kept) throw new Error(`${where}: the preview the panel showed never left`);
        const read = openedPreview(kept, sent.link.url);
        // X's own title is the plan's, "Open the card to answer"; no panel shows it.
        expect(read.said, where).toEqual({
          title: due.title,
          titleOnX: "Open the card to answer",
          description: due.description,
        });
        expect(read.picture.toString("base64") === due.picture, where).toBe(true);
        expect(read.words, where).not.toContain(HIDDEN_WORD);
        expect(read.picture.includes(HIDDEN_WORD), where).toBe(false);
      }
      continue;
    }
    if (linkId) expect(standIn.previewOf(linkId), where).toBe(held);
  }
  for (const by of sentBy) expect(["create", "update"], steps.join(" → ")).toContain(by);
  return sentBy.length;
}

async function every(longest: number, setting: Setting): Promise<{ orders: number; sent: number }> {
  let checked = 0;
  let sent = 0;
  for (let length = 1; length <= longest; length++)
    for (const steps of orders(length)) {
      sent += await run(steps, setting);
      checked += 1;
    }
  return { orders: checked, sent };
}

describe("what the share service can read", () => {
  it("is only the preview the panel last showed, while the switch is on, in every order of up to four steps", async () => {
    const seen = await every(4, { card: PLAIN, drawer: DRAWS, previews: true });
    expect(seen.orders).toBe(6 + 36 + 216 + 1296);
    // Previews did leave, so the check saw some.
    expect(seen.sent).toBeGreaterThan(0);
  }, 240_000);

  it.each<[string, Setting]>([
    ["the drawing fails", { card: PLAIN, drawer: FAILS, previews: true }],
    ["the drawing has another size", { card: PLAIN, drawer: WRONG, previews: true }],
    ["the card runs a script", { card: SCRIPTED, drawer: DRAWS, previews: true }],
    ["the service is closed to previews", { card: PLAIN, drawer: DRAWS, previews: false }],
  ])(
    "is nothing where %s, in every order of up to three steps",
    async (_, setting) => {
      expect(await every(3, setting)).toEqual({ orders: 6 + 36 + 216, sent: 0 });
    },
    120_000,
  );
});

// From the plan's words that Create link never fails for a preview, and a defect its review found.
describe("a preview whose arrival the app fails to record", () => {
  it("leaves Create link, Update link and End link working", async () => {
    let failures = 1;
    const links = linksFor(
      { card: PLAIN, drawer: DRAWS, previews: true },
      {
        emit: () => {
          if (failures-- > 0) throw new Error("the window went away");
        },
      },
    );
    const choices: ShareChoices = { show: [], hide: [], leaveOut: [], days: 7, name: "Sam" };
    const page = links.preview(PLAIN.id, choices, LOOK);
    const post = await links.post(PLAIN.id, choices, LOOK);
    if (!page.ok || !post.offered) throw new Error("the panel shows no page or preview");
    const press = { ...LOOK, seen: page.preview.digest, post: post.id };
    const made = await links.create(PLAIN.id, choices, press);
    if (!made.ok) throw new Error(`Create link: ${made.refusal}`);
    expect(failures).toBeLessThan(1);
    expect((await links.update(made.link.id, choices, press)).ok).toBe(true);
    expect(await links.end(made.link.id)).toEqual({ ok: true });
  });
});

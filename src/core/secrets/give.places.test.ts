import { DECISION_MODEL_CATALOG, decisionConsent } from "@shared/decisions";
import { SECRET_GIVE_WORDS } from "@shared/secretGive";
import { SECRETS_WORDS } from "@shared/secrets";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { keyedService } from "../../../tests/helpers/keyedServices";
import { decisionPlace } from "../decisions/decisionPlaceTestKit";
import { home, OTHER, PLACES, placeCases, SECRET, stopPlaces, VALUE } from "./givePlacesTestKit";

// Intent: INF-17634, from the captain's words "the app should NEVER rely on
// the user to do manual steps like this ... the user should only need to grant
// permissions": one Allow gives a kept secret to any other key field. Each
// service tries it first, keeps it only when it works, and names where it is
// sent; a refused key changes nothing. The custom API's own cases are in
// customApiKeys.test.ts, whose fixture needs a worker of its own.
vi.setConfig({ testTimeout: 15_000 });

afterEach(stopPlaces);

describe.each(Object.entries(PLACES))("giving a kept secret to %s", placeCases);

/** A card's words as they are read. */
const read = (body = "") => body.replaceAll("&#39;", "'").replaceAll("&amp;", "&");

// Intent: INF-17634's one Allow stands in for the form's Turn on, so the card
// says all the form says, and the press does all it does.
describe("a decision model's first key", () => {
  async function jev() {
    const h = home();
    await h.f.put(SECRET);
    const stand = await keyedService("jev", VALUE);
    onTestFinished(stand.close);
    const at = { secrets: h.f.settings, settings: h.settings, root: h.root, url: stand.url };
    return { h, stand, ...decisionPlace(at) };
  }
  const to = { place: "decision-model", name: "jev" };

  it("shows the whole approval screen and the pick, and Allow makes the model answer", async () => {
    const { h, stand, decisions, ask } = await jev();
    await h.give(to);
    const card = h.card();
    for (const words of decisionConsent(DECISION_MODEL_CATALOG[0]))
      expect(read(card?.body)).toContain(words);
    expect(card?.body).toContain("Jev answers your decisions from now on");
    await h.f.click(SECRET_GIVE_WORDS.allow, card);
    await h.ended();
    expect(decisions.view().settings.answerer).toEqual({ kind: "native", id: "jev" });
    const before = stand.asked.length;
    await ask();
    expect(stand.asked.length).toBeGreaterThan(before);
  });

  it("changes only the key of a model that is on already, and leaves the pick", async () => {
    const { h, decisions } = await jev();
    await decisions.setKey("jev", "a-typed-key");
    await h.give(to);
    expect(h.card()?.body).not.toContain("answers your decisions from now on");
    await h.f.click(SECRET_GIVE_WORDS.allow, h.card());
    await h.ended();
    expect(h.heard[0]?.state).toBe("given");
    expect(decisions.view().settings.answerer).toEqual({ kind: "adapted", offering: "auto" });
  });
});

// Intent: INF-17634's card says what its one Allow starts, as the form does above Save.
it("says what a new reporting connection sends, with the sign-in email", async () => {
  const h = home();
  await h.f.put(SECRET);
  const joined = await PLACES["usage-report"]?.(h);
  if (!joined) throw new Error("No reporting place.");
  await h.give(joined.to);
  const body = read(h.card()?.body);
  expect(body).toContain("models, tokens and estimated cost, never prompts or replies");
  expect(body).toContain("Each record carries your Claude Code sign-in email");
});

// Intent: INF-17634's "Typing a key stays possible": a server signed in with a
// typed app secret, kept in the form its requests send, takes a given one.
it("replaces an MCP app's typed secret with a kept one, which its next renewal sends", async () => {
  const h = home();
  await h.f.put(OTHER);
  const joined = await PLACES["mcp-app"]?.(h);
  if (!joined?.typed || !joined.saved) throw new Error("No MCP app place.");
  await joined.typed();
  joined.takes(`invented-${OTHER}`);
  await h.give(joined.saved, "over", OTHER);
  await h.f.click(SECRET_GIVE_WORDS.allow, h.card());
  await h.ended();
  expect(h.heard[0]).toMatchObject({ state: "given", secret: OTHER });
  expect(await joined.use()).toBe(true);
});

describe("naming where a key goes", () => {
  it("answers an unknown place with every place and what each takes, asking nothing", async () => {
    const h = home();
    await h.f.put(SECRET);
    for (const join of Object.values(PLACES)) await join(h);
    const answer = await h.give({ place: "list" });
    expect(answer).toMatchObject({ state: "unavailable", refused: "place" });
    for (const place of Object.keys(PLACES)) expect(JSON.stringify(answer)).toContain(place);
    expect(await h.give({ place: "web-search", name: "altavista" })).toMatchObject({
      refused: "place",
    });
    expect(await h.give({ place: "live-voice", field: "token" })).toMatchObject({
      refused: "place",
    });
    expect(h.f.cards).toEqual([]);
  });

  it("gives nothing on Not now, or when the field got another key while the card waited", async () => {
    const h = home();
    await h.f.put(SECRET);
    const joined = await PLACES["live-voice"]?.(h);
    if (!joined) throw new Error("No live voice place.");
    await h.give(joined.to);
    await h.f.click(SECRETS_WORDS.deny, h.card());
    await h.ended();
    expect(h.heard[0]?.state).toBe("not-given");
    await h.give(joined.to, "again");
    const drawn = h.card();
    h.settings.setLiveVoiceKey("typed-meanwhile");
    await h.f.click(SECRET_GIVE_WORDS.allow, drawn).catch(() => undefined);
    await h.ended(2);
    expect(h.heard[1]?.state).toBe("changed");
    expect(h.settings.getLiveVoiceKey()).toBe("typed-meanwhile");
    expect(joined.asked).toHaveLength(0);
  });
});

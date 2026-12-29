import type { Card } from "@shared/cards";
import { SECRET_GIVE_WORDS } from "@shared/secretGive";
import { SECRET_ASK_CARD_WORDS } from "@shared/secrets";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ProtectedSecrets } from "../secrets/protected";
import { SecretsSettings } from "../secrets/settings";
import { createSecretTools } from "./secretTools";

// Intent: INF-4239, direction A, for the first mate: it asks by name, place
// and reason through its own tool; the ask raises Infinitary's card, which the
// turn counts as its answer, and an ask that names no secret is refused in
// words it can act on. INF-5516 with the captain's write-in: the first mate
// may lay out how to get it, and a how-to the card cannot take is refused in
// words saying why, with nothing asked. The Secrets controller is real, over
// disposable custody. INF-17632: the first mate hands a kept secret to a
// connection with its own tool, whose card counts as the turn's answer; the
// connection side is a stand-in with one connection, Notes.
function tool() {
  const custody = disposableCustody();
  const dir = scratchDir("secret-tool-");
  const cards: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
  const settings = new SecretsSettings({
    open: (initialize) =>
      ProtectedSecrets.open({
        dir,
        custody,
        initialize,
        environment: () => ({}),
        now: () => 1000,
        authentication: { available: async () => true, confirm: async () => true },
      }),
    raise: (card) => {
      cards.push(card);
    },
    withdraw: () => {},
    changed: () => {},
    connections: () => ({
      target: ({ connection }) =>
        connection === "Notes"
          ? {
              name: "Notes",
              program: "npx notes-server",
              at: { id: "mcp-notes", ref: "c-notes", revision: "1" },
              keeps: { actions: [], groups: [] },
              keyed: [],
            }
          : { refused: "connection", help: `There is no connection named ${connection}.` },
      stands: () => true,
      give: async () => {},
      holding: () => [],
      restart: async () => {},
    }),
  });
  const raised: string[] = [];
  const [ask, give] = createSecretTools(
    {
      ask: (input) => settings.askToKeep(null, input),
      cancel: (id) => settings.cancelAsk(null, id),
      give: settings.firstMateAsks().give,
      cancelGive: settings.firstMateAsks().cancelGive,
    },
    (id) => raised.push(id),
  );
  if (!ask || !give) throw new Error("A tool is missing.");
  return { ask, give, settings, cards, raised };
}

describe("the first mate's ask_secret", () => {
  it("raises Infinitary's card for the first mate and counts it as the turn's answer", async () => {
    const t = tool();
    const out = await t.ask.run({
      id: "stripe",
      reason: "The checkout task needs the test key",
      secrets: [{ name: "Stripe test key", place: "Test" }],
    });
    expect(JSON.parse(out.text)).toEqual({ ask: "stripe", state: "waiting" });
    expect(t.raised).toEqual(["stripe"]);
    expect(t.cards.at(-1)?.title).toBe(SECRET_ASK_CARD_WORDS.title(["Stripe test key"], false));
    expect(t.cards.at(-1)?.body).toContain(SECRET_ASK_CARD_WORDS.asked(null));
    expect(t.cards.at(-1)?.taskId).toBeUndefined();
    expect(JSON.parse((await t.ask.run({ id: "stripe", cancel: true })).text)).toEqual({
      ask: "stripe",
      cancelled: true,
    });
  });

  it("refuses an ask with no secret in words naming what it needs", async () => {
    const t = tool();
    const out = await t.ask.run({ id: "empty", reason: "Needs a key", secrets: [] });
    expect(out.text).toMatch(/^Refused: /);
    expect(t.cards).toEqual([]);
    expect(t.raised).toEqual([]);
  });

  it("draws the first mate's how-to under its words, and refuses one holding a script", async () => {
    const t = tool();
    const secrets = [{ name: "Bitbucket API token" }];
    const how =
      '<ol><li>Open <a href="https://bitbucket.org/account/settings/api-tokens/">bitbucket.org/account/settings/api-tokens</a>.</li><li>Tick <code>read:repository:bitbucket</code>.</li></ol>';
    const refused = await t.ask.run({
      id: "bad",
      reason: "Review pull requests",
      secrets,
      how: `${how}<script>alert(1)</script>`,
    });
    expect(refused.text).toMatch(/^Refused: /);
    expect(refused.text).toContain("<script>");
    expect(t.cards).toEqual([]);
    const out = await t.ask.run({ id: "bitbucket", reason: "Review pull requests", secrets, how });
    expect(JSON.parse(out.text)).toEqual({ ask: "bitbucket", state: "waiting" });
    const body = t.cards.at(-1)?.body ?? "";
    expect(body).toContain(SECRET_ASK_CARD_WORDS.how(false));
    expect(body).toContain(SECRET_ASK_CARD_WORDS.by(null));
    expect(body).toContain("<code>read:repository:bitbucket</code>");
  });
});

describe("the first mate's give_secret", () => {
  const GIVE = {
    id: "notes",
    reason: "The notes service needs its key",
    secret: "notes-key",
    connection: "Notes",
    variable: "NOTES_API_KEY",
  };
  const kept = async () => {
    const t = tool();
    await t.settings.put({
      ref: "notes-key",
      label: "Notes key",
      value: "invented-notes-key",
      expectedVersion: 0,
      expectedRevision: null,
      environment: "",
    });
    return t;
  };

  it("raises the app's card and counts it as the turn's answer, and withdraws it", async () => {
    const t = await kept();
    const out = await t.give.run(GIVE);
    expect(JSON.parse(out.text)).toMatchObject({ give: "notes", state: "waiting" });
    expect(t.raised).toEqual(["notes"]);
    expect(t.cards.at(-1)?.title).toBe(SECRET_GIVE_WORDS.title("Notes key", "Notes"));
    expect(t.cards.at(-1)?.taskId).toBeUndefined();
    expect(JSON.parse((await t.give.run({ id: "notes", cancel: true })).text)).toEqual({
      give: "notes",
      cancelled: true,
    });
  });

  // Intent: INF-17634, the same ask for the other key fields: the tool carries a place's own settings.
  it("names another key field with its settings, and refuses a mix of the two ways to name one", async () => {
    const t = await kept();
    const asked: unknown[] = [];
    t.settings.registerPlace({
      id: "usage-report",
      takes: "with: address",
      reads: ["field"],
      settings: ["address"],
      find: (to) => {
        asked.push(to);
        return { refused: "no collector answers there" };
      },
      holding: () => [],
    });
    const { connection, variable: _variable, ...secret } = GIVE;
    const field = {
      place: "usage-report",
      field: "x-api-key",
      with: { address: "https://collector.example.com" },
    };
    const out = await t.give.run({ ...secret, ...field });
    expect(JSON.parse(out.text)).toMatchObject({ state: "unavailable", refused: "place" });
    expect(asked).toEqual([{ field: field.field, with: field.with }]);
    expect((await t.give.run({ ...secret, ...field, connection })).text).toMatch(/^Refused: /);
    expect(asked).toHaveLength(1);
  });

  it("says why nothing was asked, with no card", async () => {
    const t = await kept();
    const { secret: _secret, ...unnamed } = GIVE;
    expect((await t.give.run(unnamed)).text).toContain("the kept secret's reference");
    const elsewhere = await t.give.run({ ...GIVE, connection: "Calendar" });
    expect(JSON.parse(elsewhere.text)).toMatchObject({
      state: "unavailable",
      refused: "connection",
    });
    expect(t.cards).toEqual([]);
    expect(t.raised).toEqual([]);
  });
});

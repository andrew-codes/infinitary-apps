import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SECRET_GIVE_WORDS } from "@shared/secretGive";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type GiveHome,
  home,
  type Joined,
  placeCases,
  SECRET,
  stopPlaces,
  VALUE,
} from "../secrets/givePlacesTestKit";
import type { AccountVault } from "./accountVault";
import { fixture, input, vault } from "./customApiAccountsFixture";
import { createPiSessionFactory } from "./session";

// Intent: INF-17634, whose goal names "a custom API's key and headers" among
// the places one Allow gives a kept secret to, and "Typing a key stays
// possible" (docs/custom-api.md, "A key from Secrets").
vi.setConfig({ testTimeout: 20_000 });

afterEach(stopPlaces);

type World = ReturnType<typeof vault>;

/** One turn of a crewmate on the first saved connection, read from what its server answered. */
async function turn(world: World, api: Awaited<ReturnType<typeof fixture>>): Promise<boolean> {
  const [account] = world.vault.list();
  if (!account) return false;
  const answered = api.answered.length;
  const runtime = await world.vault.runtimeFor(account.id);
  const session = await createPiSessionFactory({
    agentDir: join(world.paths.userData, "agent"),
  }).open({
    machine: "local",
    owner: "synthetic-session",
    cwd: world.paths.userData,
    binding: { backend: "pi", accountId: account.id, runtime },
    model: { provider: account.providerId, id: "operator-model" },
    thinking: { level: "off" },
    instructions: { base: "Synthetic session instruction" },
    builtins: "none",
    tools: [],
    shape: { turns: "rolling", record: { dir: join(world.paths.userData, "sessions") } },
  });
  try {
    await session.prompt("Say hello");
    return api.answered.length > answered;
  } finally {
    session.dispose();
  }
}

/** Every byte the connection's store keeps, to look for a value in. */
const everyFile = (root: string) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"))
    .join("\n");

const keepIn = (h: GiveHome, accounts: AccountVault) =>
  accounts.keepCustomKeysIn(h.f.settings, (draftId) => accounts.customSave(draftId, false));

async function added(h: GiveHome): Promise<Joined> {
  const api = await fixture();
  api.takes(VALUE);
  const world = vault();
  keepIn(h, world.vault);
  return {
    to: {
      place: "custom-api",
      with: {
        address: api.baseUrl,
        protocol: "openai-completions",
        models: "operator-model",
        label: "Team gateway",
        // The stand-in's list states no size for this model, as many servers' lists do.
        context: "65536",
        output: "1024",
      },
    },
    saved: { place: "custom-api", name: "Team gateway" },
    shown: { name: "Team gateway", field: "API key" },
    url: api.baseUrl,
    asked: api.requests,
    takes: api.takes,
    use: () => turn(world, api),
  };
}

describe("giving a kept secret to a new custom API connection", () => {
  placeCases("custom-api", added);

  it("takes the token limits its server lists, or those the ask states, and never guesses them", async () => {
    const h = home();
    await h.f.put(SECRET);
    const api = await fixture();
    api.takes(VALUE);
    const world = vault();
    keepIn(h, world.vault);
    const ask = async (id: string, settings: Record<string, string>) =>
      h.give(
        {
          place: "custom-api",
          with: {
            address: api.baseUrl,
            protocol: "openai-completions",
            label: id,
            ...settings,
          },
        },
        id,
      );
    const allowed = async (id: string, settings: Record<string, string>) => {
      const heard = h.heard.length;
      await ask(id, settings);
      const card = h.card();
      await h.f.click(SECRET_GIVE_WORDS.allow, card);
      await h.ended(heard + 1);
      return { card, state: h.heard.at(-1)?.state };
    };
    expect((await allowed("listed", { models: "listed-model" })).state).toBe("given");
    expect((await allowed("unlisted", { models: "unlisted-limits" })).state).toBe("failed");
    const stated = await allowed("stated", {
      models: "unlisted-limits",
      context: "65536",
      output: "1024",
    });
    expect(stated.state).toBe("given");
    for (const limit of ["65,536", "1,024"]) expect(stated.card?.body).toContain(limit);
    // Intent: AGENTS.md, "Every change" 2: the card names the protocol as the form does.
    expect(stated.card?.body).toContain("Chat Completions");
    expect(
      world.vault.customViews().map(({ label, models }) => [label, models[0]?.context]),
    ).toEqual([
      ["listed", 131072],
      ["stated", 65536],
    ]);
    expect(await ask("words", { models: "unlisted-limits", context: "64k" })).toMatchObject({
      state: "unavailable",
      refused: "place",
    });
  });
});

describe("giving a kept secret to a saved custom API connection", () => {
  async function saved() {
    const h = home();
    await h.f.put(SECRET);
    const api = await fixture();
    const world = vault();
    keepIn(h, world.vault);
    const draft = world.vault.customPrepare({ ...input(api.baseUrl), key: "a-typed-key" });
    await world.vault.customCheck(draft.draftId ?? "", "operator-model");
    const account = await world.vault.customSave(draft.draftId ?? "", false);
    const give = async (field?: string) => {
      const name = world.vault.list()[0]?.label;
      await h.give({ place: "custom-api", ...(name ? { name } : {}), ...(field ? { field } : {}) });
      const card = h.card();
      await h.f.click(SECRET_GIVE_WORDS.allow, card);
      await h.ended();
      return card;
    };
    return { h, api, world, account, give };
  }

  it("replaces the typed key, which leaves the connection's own file", async () => {
    const { h, api, world, give } = await saved();
    expect(await turn(world, api)).toBe(true);
    expect(api.requests.at(-1)?.authorization).toBe("Bearer a-typed-key");
    api.takes(VALUE);
    await give();
    expect(h.heard[0]?.state).toBe("given");
    expect(await turn(world, api)).toBe(true);
    const files = everyFile(world.paths.userData);
    expect(files).not.toContain(VALUE);
    expect(files).not.toContain("a-typed-key");
    expect(world.vault.list()).toHaveLength(1);
  });

  it("adds a secret header beside the typed key, and says it is that header", async () => {
    const { h, api, world, give } = await saved();
    const card = await give("x-gateway-token");
    expect(card?.body).toContain("x-gateway-token");
    expect(h.heard[0]).toMatchObject({ state: "given", variable: "x-gateway-token" });
    expect(await turn(world, api)).toBe(true);
    expect(api.requests.at(-1)).toMatchObject({
      authorization: "Bearer a-typed-key",
      extra: { token: VALUE },
    });
    expect(everyFile(world.paths.userData)).not.toContain(VALUE);
  });

  // Intent: INF-17634's "Typing a key stays possible".
  it("takes a typed key, or another given one, while Secrets cannot open the one it has", async () => {
    const { h, api, world, account, give } = await saved();
    await give();
    const again = async () => {
      const kept = (await h.f.entries()).find((entry) => entry.ref === SECRET);
      await h.f.settings.put({
        ref: SECRET,
        label: SECRET,
        value: "a-newer-key",
        expectedVersion: kept?.version ?? 0,
        expectedRevision: kept?.revision ?? null,
        environment: "",
      });
    };
    await again();
    const closed = vi.spyOn(h.f.settings, "use").mockResolvedValue({ state: "unavailable" });
    expect(await turn(world, api)).toBe(false);

    api.takes("a-newer-key");
    await h.give({ place: "custom-api", name: account.label }, "again");
    await h.f.click(SECRET_GIVE_WORDS.allow, h.card());
    await h.ended(2);
    expect(h.heard[1]?.state).toBe("given");
    expect(await turn(world, api)).toBe(true);

    await again();
    expect(await turn(world, api)).toBe(false);
    api.takes("typed-again");
    const { view } = await world.vault.customConnect({
      ...input(api.baseUrl),
      key: "typed-again",
      replaceAccountId: account.id,
    });
    const draft = view?.draftId ?? "";
    await world.vault.customCheck(draft, "operator-model");
    await world.vault.customSave(draft, false);
    expect(await turn(world, api)).toBe(true);
    expect(closed).toHaveBeenCalled();
    await vi.waitFor(async () => expect(await h.copies()).toEqual([]));
  });

  // Intent: INF-17634: a give changes the key alone, so the name the captain chose stays.
  it("keeps the name the connection was given since it was saved", async () => {
    const { h, world, account, give } = await saved();
    world.vault.rename(account.id, "Team gateway");
    const saves = vi.spyOn(world.vault, "customSave");
    await give();
    expect(await saves.mock.results[0]?.value).toMatchObject({ label: "Team gateway" });
    expect(h.heard[0]).toMatchObject({ state: "given", connection: "Team gateway" });
    expect(world.vault.list().map(({ label }) => label)).toEqual(["Team gateway"]);
  });

  // Intent: INF-17634's one Allow: the captain cannot be asked to stop the crew first.
  it("takes the secret while a turn runs, which ends on the key it began with", async () => {
    const { h, api, world, give } = await saved();
    const reached = api.hold("work");
    const running = turn(world, api);
    await reached;
    const began = api.requests.at(-1);
    await give();
    expect(h.heard[0]?.state).toBe("given");
    api.release();
    expect(await running).toBe(true);
    expect(began?.authorization).toBe("Bearer a-typed-key");
    expect(await turn(world, api)).toBe(true);
    expect(api.requests.at(-1)?.authorization).toBe(`Bearer ${VALUE}`);
  });

  it("forgets its copy when the connection is removed", async () => {
    const { h, world, account, give } = await saved();
    await give();
    expect(await h.copies()).toHaveLength(1);
    await world.vault.remove(account.id);
    await vi.waitFor(async () => expect(await h.copies()).toEqual([]));
  });
});

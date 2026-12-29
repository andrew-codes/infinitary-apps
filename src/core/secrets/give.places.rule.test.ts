import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { SECRET_GIVE_WORDS } from "@shared/secretGive";
import { SECRETS_WORDS } from "@shared/secrets";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { searchKeys } from "../search/searchKeys";
import { USAGE_CONNECTION_FILE, usageConnection } from "../usageReport/usageConnection";
import type { SecretGiveRequest } from "./give";
import { type GiveHome, home, TASK } from "./givePlacesTestKit";
import type { Fixture } from "./settingsTestKit";

/**
 * The hand-over rule for the other places a key goes, checked on every case
 * up to its bound (method bounded; INF-17634's goal, "One owner holds the
 * rule", over INF-17632's, "a secret reaches only the connection and variable
 * on the card whose Allow was pressed", and "No value reaches an agent, event
 * or log"):
 *
 * A kept secret reaches only the place and field named on the card whose
 * Allow was pressed, and no card, answer, view or saved setting holds its
 * value.
 *
 * Bound: two of the nine places. Two gives wait at once: the first is one
 * secret for one field of each place, the second each of the seven others over
 * two secrets and four fields (two headers of one connection and two services
 * of one place), so 14 of the 56 ordered pairs; one of five
 * events between the cards and the presses (`EVENTS`, on the first give);
 * every answer to them (none, either alone, both in either order, and Not now
 * to one beside Allow to the other); and every press made a second time.
 *
 * Secrets, its cards, the registry and both places are the real ones; the
 * services are a local server that takes every key and notes which header of
 * which path it arrived in.
 */
const SECRETS = ["notes-key", "mail-key"] as const;
const FIELDS = [
  { path: "report", header: "x-api-key", to: { place: "usage-report", field: "x-api-key" } },
  { path: "report", header: "x-team-key", to: { place: "usage-report", field: "x-team-key" } },
  {
    path: "brave",
    header: "x-subscription-token",
    to: { place: "web-search", name: "brave" },
  },
  { path: "exa", header: "x-api-key", to: { place: "web-search", name: "exa-key" } },
] satisfies { path: string; header: string; to: SecretGiveRequest["to"] }[];

type Give = { secret: string; field: (typeof FIELDS)[number] };
const GIVES: Give[] = SECRETS.flatMap((secret) => FIELDS.map((field) => ({ secret, field })));

/** Which give is answered, in order: `true` presses Allow, `false` Not now. */
const ANSWERS: [index: 0 | 1, allow: boolean][][] = [
  [],
  [[0, true]],
  [[1, true]],
  [
    [0, true],
    [1, true],
  ],
  [
    [1, true],
    [0, true],
  ],
  [
    [0, false],
    [1, true],
  ],
  [
    [1, false],
    [0, true],
  ],
];

/** What happens while both cards wait, to the first give or what it names. */
const EVENTS = ["nothing", "withdrawn", "moved", "replaced", "restarted"] as const;
type Event = (typeof EVENTS)[number];

/** `invented-…` is the value `fixture`'s put keeps for a reference. */
const madeValue = (secret: string) => `invented-${secret}`;
const replacedValue = (secret: string) => `replaced-${secret}`;
const VALUES = SECRETS.flatMap((secret) => [madeValue(secret), replacedValue(secret)]);
const arrival = ({ path, header }: Give["field"], value: string) => `${path} ${header} ${value}`;

/** What arrived, by the case its path names. */
const arrived = new Map<string, Set<string>>();
let origin = "";
const server = createServer((request, response) => {
  const [, id = "", path = ""] = new URL(request.url ?? "", "http://stand.in").pathname.split("/");
  const seen = arrived.get(id) ?? new Set<string>();
  arrived.set(id, seen);
  for (const [header, value] of Object.entries(request.headers))
    if (typeof value === "string" && VALUES.includes(value))
      seen.add(arrival({ path, header } as Give["field"], value));
  request.resume();
  request.on("end", () => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{}");
  });
});
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const save = (connection: ReturnType<typeof usageConnection>, id: string, path = "report") =>
  connection.save({ endpoint: `${origin}/${id}/${path}`, format: "standard", headers: [] });

async function joined(h: GiveHome, id: string) {
  const connection = usageConnection({
    file: join(h.root, USAGE_CONNECTION_FILE),
    keys: h.f.settings,
  });
  await save(connection, id);
  const search = searchKeys({
    keys: h.f.settings,
    settings: h.settings,
    urls: { brave: `${origin}/${id}/brave`, "exa-key": `${origin}/${id}/exa` },
  });
  return {
    /** What the first card named becomes another target: a new address, or a key the captain typed. */
    moves: async ({ field }: Give) => {
      if (field.path === "report") await save(connection, id, "elsewhere");
      else await search.add(field.path === "brave" ? "brave" : "exa-key", "typed-meanwhile");
    },
  };
}

async function check(
  id: string,
  gives: [Give, Give],
  answers: (typeof ANSWERS)[number],
  event: Event,
) {
  const label = JSON.stringify({ gives, answers, event });
  const h = home();
  for (const secret of SECRETS) await h.f.put(secret);
  const places = await joined(h, id);
  const said: unknown[] = [];
  const cards: Fixture["cards"] = [];
  for (const [index, { secret, field }] of gives.entries()) {
    const answer = await h.f.settings.commandFor({ task: TASK }).give?.({
      id: `give-${index}`,
      reason: "The service needs its key",
      secret,
      to: field.to,
    });
    said.push(answer);
    expect(answer, label).toMatchObject({ state: "waiting" });
    cards.push(...h.f.cards.slice(-1));
  }
  const seen = () => arrived.get(id) ?? new Set<string>();
  expect(seen(), label).toEqual(new Set());
  const [first] = gives;
  if (event === "withdrawn") await h.f.settings.commandFor({ task: TASK }).cancelGive?.("give-0");
  else if (event === "moved") await places.moves(first);
  else if (event === "restarted") await h.f.restart();
  else if (event === "replaced") {
    const kept = (await h.f.entries()).find((entry) => entry.ref === first.secret);
    await h.f.settings.put({
      ref: first.secret,
      label: first.secret,
      value: replacedValue(first.secret),
      expectedVersion: kept?.version ?? 0,
      expectedRevision: kept?.revision ?? null,
      environment: "",
    });
  }
  /** Whether the event ends this give, by what its card showed. */
  const ends = (index: 0 | 1) =>
    event === "restarted" ||
    (event === "withdrawn" && index === 0) ||
    (event === "moved" &&
      (index === 0 ||
        // Both headers are one connection's, so its new address is neither card's.
        (first.field.path === "report" && gives[index].field.path === "report") ||
        gives[index].field === first.field)) ||
    (event === "replaced" && gives[index].secret === first.secret);
  const press = (index: 0 | 1, allow: boolean) =>
    h.f
      .click(allow ? SECRET_GIVE_WORDS.allow : SECRETS_WORDS.deny, cards[index])
      .catch((error: unknown) => said.push(String(error)));
  for (const [index, allow] of answers) {
    await press(index, allow);
    // Its asker heard of a withdrawal or a restart as it happened.
    if (event === "restarted" || (event === "withdrawn" && index === 0)) continue;
    await vi.waitFor(() => expect(h.heard.map(({ give }) => give)).toContain(`give-${index}`), {
      interval: 1,
    });
  }
  for (const [index, allow] of answers) await press(index, allow);
  const pressed = answers.filter(([, allow]) => allow).map(([index]) => index);
  const stateOf = (index: number) => h.heard.find(({ give }) => give === `give-${index}`)?.state;
  const given = pressed.filter((index) => stateOf(index) === "given");
  // Exactly the pressed gives that said they were given arrived, each where its own card said.
  expect(seen(), label).toEqual(
    new Set(given.map((index) => arrival(gives[index].field, madeValue(gives[index].secret)))),
  );
  expect(
    h.heard.filter(({ state }) => state === "given").map(({ give }) => give),
    label,
  ).toHaveLength(given.length);
  for (const index of given) expect(ends(index), label).toBe(false);
  // The first Allow gives when nothing its card showed changed.
  const [allowed] = pressed;
  if (allowed !== undefined && !ends(allowed)) expect(stateOf(allowed), label).toBe("given");

  const everything = JSON.stringify([said, h.heard, h.f.cards, await h.f.settings.view()]);
  for (const value of VALUES) expect(everything + h.saved(), label).not.toContain(value);
  arrived.delete(id);
  return given.length;
}

describe("a kept secret reaches only the place and field the pressed card names", () => {
  it("holds for one first give of each of two places against every other, over five events and seven ways of answering", async () => {
    // One of each place, since an event moves each place's fields its own way.
    const firsts = GIVES.filter(
      ({ secret, field }) => secret === "notes-key" && (field === FIELDS[0] || field === FIELDS[2]),
    );
    const cases = firsts.flatMap((first) =>
      GIVES.filter((other) => other !== first).flatMap((other) =>
        EVENTS.flatMap((event) =>
          ANSWERS.map((answers) => (id: string) => check(id, [first, other], answers, event)),
        ),
      ),
    );
    // 2 first gives, 7 others each, 5 events, 7 answers.
    expect(cases).toHaveLength(490);
    let given = 0;
    // Each case has its own home, and most of its time is its journal reaching the disk.
    const lane = async () => {
      for (let next = cases.pop(); next; next = cases.pop())
        given += await next(`case-${cases.length}`);
    };
    await Promise.all(Array.from({ length: 16 }, lane));
    expect(given).toBeGreaterThan(0);
  }, 240_000);
});

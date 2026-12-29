import { rmSync } from "node:fs";
import { SECRET_GIVE_WORDS } from "@shared/secretGive";
import { SECRETS_WORDS } from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { IntegrationBinding } from "../integrations/binding";
import { parseRuns, runsWithKey } from "../integrations/providers/mcp/runs";
import { IntegrationsService } from "../integrations/service";
import { IntegrationSettingsStore } from "../integrations/store";
import type { SecretBroker } from "./brokers";
import { sha256 } from "./custody";
import type { SecretGiveEnded } from "./give";
import { type Fixture, fixture } from "./settingsTestKit";

/**
 * The hand-over rule, checked on every case up to its bound (method bounded;
 * INF-17632's goal, "a secret reaches only the connection and variable on the
 * card whose Allow was pressed", and "No value reaches an agent, event or
 * log"):
 *
 * A kept secret reaches only the connection and variable named on the card
 * whose Allow was pressed, and no card, answer or view holds its value.
 *
 * Bound: two gives waiting at once, the first one fixed and the second every
 * other over two secrets, two connections and two variables, so each way a
 * pair can share them; one of six events between the cards and the presses
 * (`EVENTS`, on the first give); every answer to them (none, either alone,
 * both in either order, and Not now to one beside Allow to the other); and
 * every press made a second time.
 *
 * Secrets, its cards and the integrations service are the real ones. The
 * binding is a stand-in that starts no process: a start opens each key its
 * saved line names, through Secrets, and notes what arrived in which variable.
 */
const SECRETS = ["notes-key", "mail-key"] as const;
const CONNECTIONS = ["Notes", "Mail"] as const;
const VARIABLES = ["SERVICE_TOKEN", "SERVICE_KEY"] as const;

type Give = { secret: string; connection: string; variable: string };
const GIVES: Give[] = SECRETS.flatMap((secret) =>
  CONNECTIONS.flatMap((connection) =>
    VARIABLES.map((variable) => ({ secret, connection, variable })),
  ),
);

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
const EVENTS = ["nothing", "names traded", "withdrawn", "edited", "replaced", "restarted"] as const;
type Event = (typeof EVENTS)[number];

const TASK = "task-1";
const START = "test-start";
/** `invented-…` is the value `fixture`'s put keeps for a reference. */
const madeValue = (secret: string) => `invented-${secret}`;
const replacedValue = (secret: string) => `replaced-${secret}`;
const arrival = (id: string, variable: string, value: string) => `${id} ${variable} ${value}`;

async function home() {
  const root = scratchDir("secret-give-rule-");
  const heard: SecretGiveEnded[] = [];
  let service: IntegrationsService | undefined;
  const f = fixture({
    joined: {
      connections: () => service?.keyHandOver,
      gave: (_task, ended) => heard.push(ended),
    },
  });
  for (const secret of SECRETS) await f.put(secret);
  const rows = CONNECTIONS.map((name, index) => ({
    id: `program-${index}`,
    name: name as string,
    runs: `/bin/echo ${name}`,
  }));
  const rowOf = (id: string) => {
    const row = rows.find((one) => one.id === id);
    if (!row) throw new Error("No such connection.");
    return row;
  };
  const keysOf = (runs: string) => {
    const parsed = parseRuns(runs, "darwin");
    return parsed.kind === "program" ? parsed.keys : {};
  };
  const arrived = new Set<string>();
  const starter: SecretBroker = {
    id: START,
    givenWithProgram: true,
    prepare: async (input) => {
      const { id, runs } = input as { id: string; runs: string };
      return {
        facts: {
          broker: START,
          label: id,
          destination: id,
          operation: "start",
          inputDigest: sha256(runs),
          read: false,
          result: "none",
          secrets: keysOf(runs),
        },
        run: async (values) => {
          for (const [variable, value] of Object.entries(values))
            arrived.add(arrival(id, variable, value.toString("utf8")));
          return null;
        },
      };
    },
  };
  f.settings.registerBroker(starter);
  let starts = 0;
  const binding: IntegrationBinding = {
    kind: "mcp",
    connections: () =>
      rows.map((row) => ({
        ...row,
        canEditRuns: true,
        account: null,
        health: "ok" as const,
        actions: [],
      })),
    check: async () => {},
    remove: () => {},
    call: async () => ({ text: "" }),
    keyPlace: (at) => {
      const runs = "id" in at ? rowOf(at.id).runs : at.runs;
      return { program: runs, keys: keysOf(runs) };
    },
    heldKeys: (id) => Object.values(keysOf(rowOf(id).runs)),
    giveKey: async (id, { variable, keep }, commit) => {
      const ref = await keep(id);
      if (!ref) throw new Error("Secrets kept no copy.");
      const runs = runsWithKey(rowOf(id).runs, variable, ref, "darwin");
      starts += 1;
      const used = await f.settings.use({
        id: `start-${starts}`,
        reason: "Start the program",
        broker: START,
        input: { id, runs },
      });
      if (used.state !== "completed") throw new Error("The program did not start.");
      commit(() => {
        rowOf(id).runs = runs;
      });
    },
  };
  service = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(root),
  });
  const made = service;
  return {
    f,
    root,
    heard,
    arrived,
    idOf: (name: string) => rowOf(rows.find((one) => one.name === name)?.id ?? "").id,
    happens: async (event: Event, { secret, connection }: Give) => {
      if (event === "names traded") {
        const names = rows.map(({ name }) => name).reverse();
        for (const [index, row] of rows.entries()) row.name = names[index] ?? "";
        made.changed();
      } else if (event === "withdrawn") {
        await f.settings.commandFor({ task: TASK }).cancelGive?.("give-0");
      } else if (event === "edited") {
        const row = rows.find((one) => one.name === connection);
        if (row) row.runs += " --later";
      } else if (event === "replaced") {
        const kept = (await f.entries()).find((entry) => entry.ref === secret);
        await f.settings.put({
          ref: secret,
          label: secret,
          value: replacedValue(secret),
          expectedVersion: kept?.version ?? 0,
          expectedRevision: kept?.revision ?? null,
          environment: "",
        });
      } else if (event === "restarted") {
        await f.restart();
        f.settings.registerBroker(starter);
      }
    },
    dispose: async () => {
      await made.dispose();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

async function check(gives: [Give, Give], answers: (typeof ANSWERS)[number], event: Event) {
  const label = JSON.stringify({ gives, answers, event });
  const h = await home();
  const said: unknown[] = [];
  const cards: Fixture["cards"] = [];
  const places = gives.map(({ connection }) => h.idOf(connection));
  for (const [index, { secret, connection, variable }] of gives.entries()) {
    const answer = await h.f.settings.commandFor({ task: TASK }).give?.({
      id: `give-${index}`,
      reason: "The service needs its key",
      secret,
      to: { connection, variable },
    });
    said.push(answer);
    expect(answer, label).toMatchObject({ state: "waiting" });
    cards.push(...h.f.cards.slice(-1));
  }
  expect(h.arrived, label).toEqual(new Set());
  await h.happens(event, gives[0]);
  /** Whether the event ends this give, by what its card showed. */
  const ends = (index: 0 | 1) =>
    event === "restarted" ||
    (event === "withdrawn" && index === 0) ||
    // Both connections trade names, so neither card names its connection any more.
    event === "names traded" ||
    (event === "edited" && gives[index].connection === gives[0].connection) ||
    (event === "replaced" && gives[index].secret === gives[0].secret);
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
  // Exactly the pressed gives that said they were given arrived, each where its own card said.
  const given = pressed.filter((index) => stateOf(index) === "given");
  expect(h.arrived, label).toEqual(
    new Set(
      given.map((index) => {
        const { secret, variable } = gives[index];
        return arrival(places[index] ?? "", variable, madeValue(secret));
      }),
    ),
  );
  for (const { give, state } of h.heard)
    if (state === "given")
      expect(
        pressed.map((index) => `give-${index}`),
        label,
      ).toContain(give);
  for (const index of given) expect(ends(index), label).toBe(false);
  // The first Allow gives when nothing its card showed changed.
  const [first] = pressed;
  if (first !== undefined && !ends(first)) expect(stateOf(first), label).toBe("given");

  const everything = JSON.stringify([said, h.heard, h.f.cards, await h.f.settings.view()]);
  for (const secret of SECRETS)
    for (const value of [madeValue(secret), replacedValue(secret)])
      expect(everything, label).not.toContain(value);
  await h.dispose();
  return given.length;
}

describe("a kept secret reaches only what the pressed card names", () => {
  it("holds for every pair of waiting gives, every event between and every way of answering them", async () => {
    const [first, ...others] = GIVES as [Give, ...Give[]];
    const cases = others.flatMap((other) =>
      EVENTS.flatMap((event) =>
        ANSWERS.map((answers) => () => check([first, other], answers, event)),
      ),
    );
    // 7 pairs, 6 events, 7 answers.
    expect(cases).toHaveLength(294);
    let given = 0;
    // Each case has its own home, and most of its time is its journal reaching the disk.
    const lane = async () => {
      for (let next = cases.pop(); next; next = cases.pop()) given += await next();
    };
    await Promise.all(Array.from({ length: 16 }, lane));
    expect(given).toBeGreaterThan(0);
  }, 240_000);
});

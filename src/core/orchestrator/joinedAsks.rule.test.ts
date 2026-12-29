/**
 * The rule every approval card keeps, whoever asked (docs/integrations.md,
 * "The rules"; INF-18817's approved plan): a press runs exactly the ticked
 * rows its card drew, each at most once, and no other ask; and whoever asked
 * hears once of every row a press took, a stop part way included (the
 * captain's choice on that change's review).
 *
 * Every order of `STEPS` below, up to `BOUND` steps after a first call and a
 * look at its card, runs against the real supervisor, cards and record for a
 * first mate, a crewmate and a panel. Each order ends with a look and a
 * press, so a row left waiting is seen to run then.
 */
import { ALLOW_VALUE, allowFieldOf } from "@shared/integrations";
import type { IntegrationAsk } from "@shared/writeAsk";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { CardChoiceUnavailableError } from "./cardActions";
import type { CrewSupervisor } from "./crewSupervisor";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

fakeCrewTimersEachTest();

const STEPS = {
  ask: "another call arrives",
  change: "the newest waiting call is changed",
  untick: "the captain switches the first drawn row's box",
  look: "the captain reads the card as it is now",
  press: "the captain presses Only this time on the card last read",
  keep: "a call is kept and the app has not drawn it yet",
  restart: "the app stops and starts",
  cut: "the captain presses, and the app stops while the first call runs",
} as const;
type Step = keyof typeof STEPS;
const EVERY = Object.keys(STEPS) as Step[];
const BOUND = Number(process.env.JOINED_ASKS_BOUND ?? 2);

type Asker = "firstmate" | "crewmate" | "panel";
const TASK = "t-asker";

/** Every order of the steps from none up to `BOUND` of them. */
function orders(): Step[][] {
  let longest: Step[][] = [[]];
  const all = [...longest];
  for (let n = 0; n < BOUND; n++) {
    longest = longest.flatMap((order) => EVERY.map((step) => [...order, step]));
    all.push(...longest);
  }
  return all;
}

/** The calls a card's body shows, in its order; each call's text appears nowhere else. */
const drawnIn = (body: string): string[] => [
  ...new Set([...body.matchAll(/call-\d+-v\d+/g)].map(([text]) => text)),
];

async function runOrder(asker: Asker, order: readonly Step[]): Promise<void> {
  const sent: string[] = [];
  let hold = false;
  const options: Pick<CrewSupervisorOptions, "sendTakenIntegrationAsk" | "panelAskAnswered"> = {
    sendTakenIntegrationAsk: async (_row, taken) => {
      if (!("ask" in taken))
        return { ok: false, call: "", place: "", outcome: { kind: "refused", why: taken.refused } };
      const ask = taken.ask as IntegrationAsk;
      sent.push((JSON.parse(ask.input) as { text: string }).text);
      if (hold) await new Promise(() => {});
      return { ok: true, ask, call: ask.action, place: ask.place, outcome: { kind: "ran" } };
    },
    panelAskAnswered: () => {},
  };
  const h = setup(fakeCrewmate(), options);
  let app: CrewSupervisor = h.supervisor;
  let { tasks } = h;
  if (asker === "crewmate") seedTask(tasks, { id: TASK, title: "Ask", status: "running" });
  /** Every row its asker was told of, in every message; a panel hears as the click lands. */
  const told: string[] = [];
  const hear = (facts: unknown) => {
    const one = facts as { kind?: string; ask: string; also?: { ask: string }[] };
    if (one.kind === "write-answered")
      told.push(one.ask, ...(one.also ?? []).map((row) => row.ask));
  };
  const listen = () => {
    app.setFirstmateHooks({ notifyOp: (wake) => hear(wake.facts), retryConverse: () => {} });
    vi.spyOn(app.steer, "steerCrewmate").mockImplementation(async (_task, body) => {
      hear((body as { facts?: unknown }).facts);
      return "steered" as never;
    });
  };
  listen();
  const restart = async () => {
    tasks = new TaskService({ db: h.db, strict: true });
    app = reboot(
      { paths: h.paths, db: h.db, workspace: h.workspace, tasks },
      async () => fakeCrewmate(),
      options,
    );
    listen();
    await tick();
  };

  /** What the test expects to wait, by id, in arrival order. */
  let waiting: { id: string; text: string; drawn: boolean }[] = [];
  const unticked = new Set<string>();
  let made = 0;
  const call = (n: number, version: number): IntegrationAsk => ({
    id: `ia${n}`,
    kind: "integration",
    ...(asker === "crewmate" ? {} : { by: asker }),
    ...(asker === "panel" ? { panel: { key: "glance", title: "Glance" } } : {}),
    integration: "mcp-desk",
    connection: "mcp-desk#1",
    place: "Desk",
    // A panel keeps one waiting call per action, so each call is an action of its own.
    action: `act_${n}`,
    effect: "changes",
    reason: "Because.",
    signature: `act_${n}:changes`,
    input: JSON.stringify({ text: `call-${n}-v${version}` }),
    at: n,
  });
  const cardUp = () => app.cards.snapshot().find((card) => card.id.startsWith("integration-ask-"));
  const rowKeeping = (cardId: string) =>
    asker === "crewmate" ? TASK : (tasks.capture.openCardTaskFor(cardId)?.id ?? "");

  const arrive = () => {
    const ask = call(++made, 1);
    if (asker === "firstmate") app.integrationAsks.askIntegrationForFirstmate(ask);
    else if (asker === "panel") app.integrationAsks.askIntegrationForPanel(ask);
    else {
      tasks.delivery.keepWriteAsk(TASK, ask);
      app.integrationAsks.askIntegration(TASK, ask);
    }
    waiting = [...waiting, { id: ask.id, text: `call-${made}-v1`, drawn: true }].map((one) => ({
      ...one,
      drawn: true,
    }));
  };
  let seen: { card: string; offer?: string; rows: string[]; boxes: Set<string> } | undefined;
  const look = () => {
    const card = cardUp();
    seen = card && {
      card: card.id,
      offer: card.offerId,
      rows: drawnIn(card.body),
      boxes: new Set(
        [...card.body.matchAll(/data-inf-ask-row="([^"#]+)/g)].map((match) => match[1] ?? ""),
      ),
    };
  };
  let gestures = 0;
  const took: string[] = [];
  const press = async (cut: boolean) => {
    const before = sent.length;
    const looked = seen;
    if (looked) {
      hold = cut;
      try {
        app.cardActions.act(
          looked.card,
          "once",
          "chrome",
          {
            answers: [...looked.boxes].map((id) => ({
              name: allowFieldOf(id),
              values: unticked.has(id) ? [] : [ALLOW_VALUE],
              changed: unticked.has(id),
            })),
          },
          { id: `gesture-${String(++gestures).padStart(4, "0")}`, offerId: looked.offer },
        );
      } catch (caught) {
        // Only a refusal of the drawing counts as one; what it ran is read below either way.
        if (!(caught instanceof CardChoiceUnavailableError)) throw caught;
      }
      await tick();
      hold = false;
    }
    const ran = sent.slice(before);
    const current =
      looked !== undefined &&
      waiting.length > 0 &&
      waiting.every((one) => one.drawn) &&
      looked.rows.join() === waiting.map((one) => one.text).join();
    const ticked = waiting.filter((one) => !(looked?.boxes.has(one.id) && unticked.has(one.id)));
    const expected = current ? ticked.map((one) => one.text) : [];
    // A refused press may have been current in words and only older as a drawing, as after a restart.
    const refused = ran.length === 0 && cardUp()?.id === looked?.card;
    if (!refused) expect(ran).toEqual(cut ? expected.slice(0, 1) : expected);
    if (!refused && current) {
      took.push(...waiting.map((one) => one.id));
      waiting = [];
    }
    return { refused, current };
  };

  arrive();
  look();
  for (const step of order) {
    const before = sent.length;
    if (step === "ask") arrive();
    else if (step === "change") {
      const old = waiting.at(-1);
      if (!old || asker === "panel") continue;
      const [, n, v] = /call-(\d+)-v(\d+)/.exec(old.text) ?? [];
      const next = { ...call(Number(n), Number(v) + 1), id: `new-${old.id}` };
      if (asker === "firstmate") app.integrationAsks.askIntegrationForFirstmate(next, old.id);
      else {
        tasks.delivery.keepWriteAsk(TASK, { ...next, id: old.id }, old.id);
        app.integrationAsks.askIntegration(TASK, { ...next, id: old.id, revision: 1 });
      }
      waiting = waiting.map((one) => ({
        ...one,
        drawn: true,
        ...(one.id === old.id ? { text: `call-${n}-v${Number(v) + 1}` } : {}),
      }));
    } else if (step === "untick") {
      const id = [...(seen?.boxes ?? [])][0];
      if (id !== undefined && !unticked.delete(id)) unticked.add(id);
    } else if (step === "look") look();
    else if (step === "press") await press(false);
    else if (step === "keep") {
      const card = cardUp();
      if (!card) continue;
      const ask = { ...call(++made, 1), card: card.id };
      tasks.delivery.keepWriteAsk(rowKeeping(card.id), ask);
      waiting = [...waiting, { id: ask.id, text: `call-${made}-v1`, drawn: false }];
    } else {
      if (step === "cut") await press(true);
      const ran = sent.length;
      await restart();
      expect(sent).toHaveLength(ran);
      waiting = waiting.map((one) => ({ ...one, drawn: true }));
    }
    if (step !== "press" && step !== "cut") expect(sent).toHaveLength(before);
  }
  // Nothing waits undrawn once the app draws again, and a press on what is up runs it.
  if (waiting.some((one) => !one.drawn)) {
    await restart();
    waiting = waiting.map((one) => ({ ...one, drawn: true }));
  }
  look();
  expect(seen?.rows ?? []).toEqual(waiting.map((one) => one.text));
  const last = await press(false);
  expect(last.refused && last.current).toBe(false);
  expect(new Set(sent).size).toBe(sent.length);
  expect([...told].sort()).toEqual(asker === "panel" ? [] : [...took].sort());
}

describe("a press runs exactly the ticked rows its card drew, each at most once (INF-18817)", () => {
  it.each<Asker>(["firstmate", "crewmate", "panel"])(
    "in every order of steps, for a %s",
    async (asker) => {
      for (const order of orders()) {
        await runOrder(asker, order).catch((caught: unknown) => {
          throw new Error(`${asker}: ${order.join(", ")}`, { cause: caught });
        });
      }
    },
  );
});

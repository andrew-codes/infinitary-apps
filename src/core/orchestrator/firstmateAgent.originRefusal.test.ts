import { describe, expect, it, vi } from "vitest";
import { fakeClockEachTest, setup, tick, toolsOf } from "../../../tests/helpers/firstmateHarness";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import type { TypedWake } from "./wakes";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

/*
 * Outside issue #2108: in turns that read wakes, an origin the turn could not
 * name was refused with "this turn read none", and a reviewer's verdict or a
 * requested response could not be named at all. docs/principles.md, "A
 * refusal carries what passes": one corrected call then passes. INF-11307's
 * plan, "Per action": only a message of the captain's gives an action their
 * authority.
 */

type Harness = ReturnType<typeof setup>;

const SEEDS = [
  { id: "t1", title: "Ship the docs", status: "idle" as const },
  { id: "t2", title: "Queued follow-up", status: "queued" as const },
  { id: "t3", title: "Measure the slow journeys", status: "idle" as const },
  { id: "rv", title: "Review Ship the docs", status: "idle" as const },
  { id: "t4", title: "Find the Acme MCP address", status: "idle" as const },
  { id: "tgt", title: "Tidy the backlog", status: "idle" as const },
];

const WORDS = "keep the backlog tidy";

const RUN = { rule: { id: "r-sweep", name: "Backlog sweep" }, run: 7 };

const key = (f: Harness, id: string) => f.tasks.get(id)?.key ?? id;

/** How a refusal must name a source: a name `origin` takes, with the task id it also takes, or a wake it lists as one no origin names. */
type Naming = { origin: string; id?: string } | { holds: string };

type Wake = {
  wake: (f: Harness) => TypedWake | string;
  origin: "crewmate-report" | "agent" | "scheduled";
  ref?: string;
  naming: (f: Harness) => Naming;
};

const report = (id: string, title: string, captainWords?: string): TypedWake =>
  ({
    facts: {
      kind: "report",
      task: { id, title },
      crewmate: "crewmate",
      excerpt: "Done; the branch is pushed.",
      filed: [],
      cards: [],
      ...(captainWords ? { captainWords: { text: captainWords, at: Date.now() } } : {}),
    },
  }) as unknown as TypedWake;

const WAKES = {
  report: {
    wake: () => report("t1", "Ship the docs"),
    origin: "crewmate-report",
    ref: "t1",
    naming: (f) => ({ origin: key(f, "t1"), id: "t1" }),
  },
  "ready-start": {
    wake: (f) =>
      ({
        facts: {
          kind: "ready-start",
          task: { id: "t2", key: key(f, "t2"), title: "Queued follow-up" },
          at: Date.now(),
          waits: [],
        },
      }) as unknown as TypedWake,
    origin: "agent",
    ref: "t2",
    naming: () => ({ holds: "a ready-start wake about t2 (no origin names it)" }),
  },
  "requested response": {
    wake: () =>
      ({
        facts: {
          kind: "requested-response",
          requestId: "rq-1",
          responseId: "resp-1",
          taskId: "t3",
          contributorTask: "t3",
          status: "answered",
          question: "Which journey is slow?",
          excerpt: "The sign-in journey.",
        },
      }) as unknown as TypedWake,
    origin: "crewmate-report",
    naming: (f) => ({ origin: key(f, "t3"), id: "t3" }),
  },
  "review verdict": {
    wake: () =>
      ({
        facts: {
          kind: "review-verdict",
          task: { id: "rv", title: "Review Ship the docs" },
          builder: { id: "t1", title: "Ship the docs" },
          crewmate: "crewmate",
          verdict: "blocked",
          excerpt: "Blocked: the docs build fails.",
          cards: [],
        },
      }) as unknown as TypedWake,
    origin: "crewmate-report",
    ref: "rv",
    naming: (f) => ({ origin: key(f, "rv"), id: "rv" }),
  },
  "automation run": {
    wake: () =>
      ({
        facts: { kind: "scheduled", prompt: "sweep the backlog", catchUp: false, ...RUN },
      }) as unknown as TypedWake,
    origin: "scheduled",
    naming: () => ({ origin: `${RUN.rule.id}#${RUN.run}` }),
  },
  notice: {
    wake: () => "[fm-op] crew status: 2 tasks running, 1 idle.",
    origin: "agent",
    naming: () => ({ holds: "an agent wake (no origin names it)" }),
  },
  "relayed report": {
    wake: () => report("t4", "Find the Acme MCP address", "give me the form for Acme EU"),
    origin: "crewmate-report",
    ref: "t4",
    naming: (f) => ({ origin: key(f, "t4"), id: "t4" }),
  },
} satisfies Record<string, Wake>;

type Kind = keyof typeof WAKES;

type Call = { origin?: string; ask_id?: string | string[] };

/** The calls a refusal offers after "Call again with", as a model reading it would make them. */
function offeredCalls(refusal: string): Call[] {
  const ways = refusal.split("Call again with ")[1]?.replace(/\.$/, "") ?? "";
  return ways.split(/; (?:or )?/).flatMap((way): Call[] => {
    const origins = /^origin set to (?:one of )?(.+)$/.exec(way)?.[1];
    if (origins)
      return origins.split(", ").map((name) => ({ origin: name.replace(/ \(".*"\)$/, "") }));
    const together = /^ask_id still set to all of (.+), with origin left out$/.exec(way)?.[1];
    if (together) return [{ ask_id: together.split(", ") }];
    const messages = /^ask_id set to (?:one of )?(.+) for the captain's message$/.exec(way)?.[1];
    if (messages) return messages.split(", ").map((id) => ({ ask_id: id }));
    if (way === `ask_id "" for work that answers none of the captain's messages`)
      return [{ ask_id: "" }];
    if (way === "origin left out") return [{}];
    return [{ origin: `unreadable way: ${way}` }];
  });
}

async function refusalOf(f: Harness, tool: string, params: Record<string, unknown>) {
  try {
    await toolsOf(f.specs).get(tool)?.execute("refused", params);
  } catch (caught) {
    return caught instanceof Error ? caught.message : String(caught);
  }
  return `${tool} was not refused`;
}

async function textOf(f: Harness, tool: string, params: Record<string, unknown>) {
  const out = await toolsOf(f.specs).get(tool)?.execute("call", params);
  return (out?.content[0] as { text?: string } | undefined)?.text ?? "";
}

/** Serves the wakes as one turn, then the captain's message into it; the message's id when one was sent. */
async function serve(f: Harness, kinds: readonly Kind[], message: boolean) {
  const inbox = new InboxStore(f.db);
  for (const kind of kinds) {
    const wake: Wake = WAKES[kind];
    inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake.wake(f) as never, wake.origin, wake.ref);
  }
  if (kinds.length > 0) {
    f.agent.pokeInbox();
    await vi.advanceTimersByTimeAsync(3_100);
    await tick();
  }
  if (message) {
    await f.agent.converse(WORDS);
    f.session.readSteers();
    await tick();
  }
  expect(f.session.prompts).toHaveLength(1);
  return message ? f.tasks.capture.listAsks().find((ask) => ask.text === WORDS)?.id : undefined;
}

const KINDS = Object.keys(WAKES) as Kind[];
const MIXES: Kind[][] = [
  ...KINDS.map((kind) => [kind]),
  ...KINDS.flatMap((first, at) => KINDS.slice(at + 1).map((second) => [first, second])),
];
const CASES: [string, Kind[], boolean][] = [
  ["the captain's message alone", [], true],
  ...MIXES.flatMap((kinds): [string, Kind[], boolean][] => [
    [kinds.join(" + "), kinds, false],
    [`${kinds.join(" + ")}, with the captain's message`, kinds, true],
  ]),
];

const CAPTAINS_WORDS_ONLY =
  "cost_limit is set only on the captain's words: ask them on a card first.";

describe("an origin the turn cannot name is refused with every source and the calls that pass", () => {
  // Bounded check: every mix of up to two of the seven wake kinds, with and
  // without a message of the captain's steered into the turn, on a tool that
  // files work and one that edits it.
  it.each(CASES)("%s", async (_, kinds, message) => {
    const f = setup({ silent: true, seedTasks: SEEDS });
    const askId = await serve(f, kinds, message);
    const target = key(f, "tgt");
    let priority = 1;
    let filed = 0;
    const tools = {
      update_task: {
        params: () => {
          priority = 4 - priority;
          return { task: target, priority };
        },
        tookEffect: () => f.tasks.get("tgt")?.priority === priority,
      },
      create_task: {
        params: () => {
          filed += 1;
          return { title: `Filed ${filed}`, goal: "It is filed." };
        },
        tookEffect: () => f.tasks.list().some((task) => task.title === `Filed ${filed}`),
      },
    };
    let updateCalls: Call[] = [];
    for (const [tool, { params, tookEffect }] of Object.entries(tools)) {
      const refusal = await refusalOf(f, tool, { ...params(), origin: "NOPE-9" });
      expect(refusal).toMatch(/^origin "NOPE-9" names no automation run/);
      expect(refusal).not.toContain("this turn read none");
      const offered = offeredCalls(refusal);
      const holds = /This turn holds (.+?)\. Call again/.exec(refusal)?.[1] ?? "";
      for (const kind of kinds) {
        const naming = WAKES[kind].naming(f);
        if ("holds" in naming) expect(holds).toContain(naming.holds);
        else expect(offered).toContainEqual({ origin: naming.origin });
      }
      const messages = offered.flatMap((call) => (call.ask_id ? [call.ask_id] : []));
      expect(messages).toEqual(askId ? [askId] : []);
      for (const call of offered) {
        await toolsOf(f.specs)
          .get(tool)
          ?.execute("offered", { ...params(), ...call });
        expect({ tool, call, tookEffect: tookEffect() }).toEqual({ tool, call, tookEffect: true });
      }
      if (tool === "update_task") updateCalls = offered;
    }
    // A reporting task's id passes as its key does.
    for (const kind of kinds) {
      const naming = WAKES[kind].naming(f);
      if (!("id" in naming) || !naming.id) continue;
      await toolsOf(f.specs)
        .get("update_task")
        ?.execute("by-id", { ...tools.update_task.params(), origin: naming.id });
      expect({ kind, tookEffect: tools.update_task.tookEffect() }).toEqual({
        kind,
        tookEffect: true,
      });
    }
    // Of the offered calls, only the one naming the captain's message carries
    // their authority, which a cost limit needs.
    for (const call of updateCalls) {
      const answer = await textOf(f, "update_task", { task: target, cost_limit: "5", ...call });
      if (askId && call.ask_id === askId) expect(answer).toContain("now has a cost limit of $5");
      else expect({ call, answer }).toEqual({ call, answer: CAPTAINS_WORDS_ONLY });
    }
    f.session.emitTurnEnd("Done.");
    f.session.resolveNextPrompt();
    await tick();
  });

  // INF-18950: a refusal that named one message made the first mate drop the
  // ask its correction changes.
  it.each([
    ["an earlier message and one the turn holds", true],
    ["earlier messages alone", false],
  ])("offers a steer that names %s only calls that pass", async (_, namesHeld) => {
    const f = setup({ silent: true, seedTasks: SEEDS });
    const send = async (text: string) => {
      await f.agent.converse(text);
      f.session.readSteers();
      await tick();
      const id = f.tasks.capture.listAsks().find((ask) => ask.text === text)?.id;
      if (!id) throw new Error("The message opened no ask");
      return id;
    };
    const earlier: string[] = [];
    for (const text of ["tidy the backlog", "start with the oldest"]) {
      earlier.push(await send(text));
      // Work filed for a message keeps it open, so a later turn may still name it.
      await textOf(f, "spawn_crewmate", {
        title: text,
        goal: "It is tidy",
        ask_id: earlier.at(-1),
      });
      await tick();
    }
    const running = f.tasks.list().find((task) => task.title === "tidy the backlog")?.id ?? "";
    f.session.emitTurnEnd("Filed.");
    f.session.resolveNextPrompt();
    await tick();
    new InboxStore(f.db).enqueueWake(
      FIRSTMATE_RECIPIENT,
      WAKES.report.wake() as never,
      WAKES.report.origin,
      WAKES.report.ref,
    );
    f.agent.pokeInbox();
    await vi.advanceTimersByTimeAsync(3_100);
    await tick();
    const held = await send(WORDS);
    const named = namesHeld ? [...earlier, held] : earlier;
    const steer = (n: number) => ({ task_id: running, message: `Steer ${n}` });

    const refusal = await refusalOf(f, "steer_crewmate", {
      ...steer(0),
      ask_id: named,
      origin: "NOPE-9",
    });

    const offered = offeredCalls(refusal);
    expect(offered.flatMap((call) => (call.ask_id ? [call.ask_id] : []))).toEqual([
      namesHeld ? named : held,
    ]);
    for (const [n, call] of offered.entries()) {
      expect(await refusalOf(f, "steer_crewmate", { ...steer(n + 1), ...call })).toBe(
        "steer_crewmate was not refused",
      );
      expect(JSON.stringify(f.tasks.eventsOfKinds(running, ["steered"]))).toContain(
        `Steer ${n + 1}`,
      );
    }
    f.session.emitTurnEnd("Done.");
    f.session.resolveNextPrompt();
    await tick();
  });
});

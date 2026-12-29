import type { CallTurn } from "@shared/liveVoice";
import { describe, expect, it } from "vitest";
import { type CallTurnEvent, CallTurns, QUIET_TURN_MS } from "./callTurns";
import { SAME_TURN_MS } from "./heardTurns";

/**
 * Formal verification, bounded check (part call-turns-core of INF-15922's
 * approved plan, rules 1, 5 and 7: "words heard after a request and before
 * its answer are never dropped", "the strip draws it as one round with one
 * key for its whole life", "a closed turn takes no more words"). The rule,
 * over every order of a call's turn events up to the bound:
 *
 * 1. every word the provider heard shows in exactly one turn, once, with its
 *    newest text: no heard word is dropped or drawn twice;
 * 2. a turn keeps one key: no key is ever dropped or given twice, and a word
 *    changes turn only when a request or press takes it;
 * 3. a turn that stopped taking words gains no newly heard word, apart from
 *    the text of a provider item it already held;
 * 4. at most one turn takes words at a time, and none after the call ends.
 *
 * Every order of up to BOUND events from the alphabet below runs on the real
 * `CallTurns`. What each heard word should read is kept by this test from
 * the events it sent, never from the rule under test.
 */

const BOUND = 5;

type Step = {
  name: string;
  /** The events it sends at `at`, given what the run sent before. */
  events(run: Run, at: number): CallTurnEvent[];
  /** How far the call's clock moves first. */
  after: number;
};

type Run = {
  n: number;
  items: Map<string, string>;
  pieces: string[];
  replies: string[];
  asks: string[];
  reply?: string;
};

const ALPHABET: Step[] = [
  { name: "speech on", after: 100, events: (_run, at) => [{ at, kind: "speech", on: true }] },
  { name: "speech off", after: 100, events: (_run, at) => [{ at, kind: "speech", on: false }] },
  {
    name: "heard piece",
    after: 100,
    events: (run, at) => {
      const word = `piece${++run.n}`;
      run.pieces.push(word);
      return [{ at, kind: "heard", text: ` ${word}` }];
    },
  },
  {
    name: "heard new item",
    after: 100,
    events: (run, at) => {
      const item = `item${++run.n}`;
      run.items.set(item, `said${run.n}`);
      return [{ at, kind: "heard", item, text: `said${run.n}`, interim: true }];
    },
  },
  {
    name: "newest item written again",
    after: 100,
    events: (run, at) => {
      const item = [...run.items.keys()].at(-1);
      if (!item) return [];
      run.items.set(item, `fixed${++run.n}`);
      return [{ at, kind: "heard", item, text: `fixed${run.n}` }];
    },
  },
  {
    name: "provider takes an item",
    after: 100,
    events: (run, at) => {
      const item = `item${++run.n}`;
      run.items.set(item, "");
      return [{ at, kind: "taken", item }];
    },
  },
  {
    name: "voice speaks",
    after: 100,
    events: (run, at) => {
      if (run.reply) return [{ at, kind: "said", text: " more" }];
      run.reply = `r${++run.n}`;
      return [
        { at, kind: "reply-start", reply: run.reply },
        { at, kind: "said", text: "Sure" },
      ];
    },
  },
  {
    name: "captain cuts in",
    after: 100,
    events: (run, at) => {
      const reply = run.reply;
      delete run.reply;
      return reply ? [{ at, kind: "reply-cut", reply }] : [];
    },
  },
  {
    name: "reply plays out",
    after: 100,
    events: (run, at) => {
      const reply = run.reply;
      delete run.reply;
      return reply ? [{ at, kind: "reply-end", reply }] : [];
    },
  },
  {
    name: "request",
    after: 100,
    events: (run, at) => {
      const id = `w${++run.n}`;
      const ask = `a${run.n}`;
      run.asks.push(ask);
      return [
        { at, kind: "request", id, text: "show me the next" },
        { at, kind: "asked", id, ask },
      ];
    },
  },
  {
    name: "request replacing the last",
    after: 100,
    events: (run, at) => {
      const last = run.asks.at(-1);
      const id = `w${++run.n}`;
      const ask = `a${run.n}`;
      run.asks.push(ask);
      return [
        {
          at,
          kind: "request",
          id,
          text: "show me the next important card",
          ...(last ? { replaces: last } : {}),
        },
        { at, kind: "asked", id, ask },
      ];
    },
  },
  {
    name: "answer",
    after: 100,
    events: (run, at) => {
      const ask = run.asks.at(-1);
      return ask ? [{ at, kind: "answer", ask, text: "Here it is.", also: [], spoken: true }] : [];
    },
  },
  {
    name: "press",
    after: 100,
    events: (run, at) => [{ at, kind: "press", id: `p${++run.n}`, move: "cards.next" }],
  },
  { name: "typed", after: 100, events: (_run, at) => [{ at, kind: "typed" }] },
  {
    name: "a second passes",
    after: SAME_TURN_MS + 100,
    events: (_run, at) => [{ at, kind: "tick" }],
  },
  {
    name: "quiet passes",
    after: QUIET_TURN_MS + 100,
    events: (_run, at) => [{ at, kind: "tick" }],
  },
];

const END: Step = { name: "call ends", after: 100, events: (_run, at) => [{ at, kind: "end" }] };

/** Where each word id sits: its turn's key. */
function places(turns: CallTurn[]): Map<string, string> {
  const at = new Map<string, string>();
  for (const turn of turns) for (const word of turn.words) at.set(word.id, turn.key);
  return at;
}

function check(
  run: Run,
  before: CallTurn[],
  after: CallTurn[],
  step: Step,
  ended: boolean,
): string | undefined {
  const words = after.flatMap((turn) => turn.words);
  for (const [item, text] of run.items) {
    const held = words.filter((word) => word.id === item);
    if (held.length !== 1) return `item ${item} shows ${held.length} times`;
    if (held[0]?.text !== text) return `item ${item} reads "${held[0]?.text}", not "${text}"`;
  }
  const pieceText = words
    .filter((word) => word.id.startsWith("piece-"))
    .map((word) => word.text)
    .join(" ");
  for (const piece of run.pieces) {
    const shown = pieceText.split(/\s+/).filter((one) => one === piece).length;
    if (shown !== 1) return `${piece} shows ${shown} times`;
  }
  const keys = after.map((turn) => turn.key);
  if (new Set(keys).size !== keys.length) return "two turns share a key";
  for (const turn of before) if (!keys.includes(turn.key)) return `turn ${turn.key} was dropped`;
  const was = places(before);
  const now = places(after);
  const taking = step.name.startsWith("request") || step.name === "press";
  for (const [id, key] of was)
    if (now.has(id) && now.get(id) !== key && !taking)
      return `${id} moved from ${key} on ${step.name}`;
  if (step.name.startsWith("heard") || step.name === "provider takes an item")
    for (const turn of before.filter((one) => one.closed)) {
      const gained = after
        .find((one) => one.key === turn.key)
        ?.words.filter((word) => !turn.words.some((old) => old.id === word.id));
      if (gained && gained.length > 0) return `closed turn ${turn.key} took ${gained[0]?.id}`;
    }
  const open = after.filter((turn) => !turn.closed).length;
  if (open > 1) return `${open} turns take words`;
  if (ended && open > 0) return "a turn takes words after the call ended";
  return undefined;
}

/** Runs one order of steps on the real rule; the first broken clause, with the order that broke it. */
function runOrder(order: Step[]): string | undefined {
  const turns = new CallTurns("call.");
  const run: Run = { n: 0, items: new Map(), pieces: [], replies: [], asks: [] };
  let at = 0;
  let ended = false;
  for (const step of order) {
    at += step.after;
    const before = turns.all;
    for (const event of step.events(run, at)) turns.step(event);
    if (step === END) ended = true;
    const fault = check(run, before, turns.all, step, ended);
    if (fault) return `${fault} after ${order.map((one) => one.name).join(", ")}`;
  }
  return undefined;
}

describe("a call's turns over every order of their events", () => {
  it(`drop no heard word, draw none twice, keep each key and take no words once closed, up to ${BOUND} events and the call's end`, () => {
    let orders = 0;
    const faults: string[] = [];
    const walk = (prefix: Step[]) => {
      if (prefix.length > 0) {
        orders += 1;
        const fault = runOrder([...prefix, END]);
        if (fault && faults.length < 3) faults.push(fault);
      }
      if (prefix.length === BOUND) return;
      for (const step of ALPHABET) walk([...prefix, step]);
    };
    walk([]);
    expect(faults).toEqual([]);
    expect(orders).toBe(
      Array.from({ length: BOUND }, (_, k) => ALPHABET.length ** (k + 1)).reduce(
        (a, b) => a + b,
        0,
      ),
    );
  });
});

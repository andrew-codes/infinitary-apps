/**
 * The rule a crewmate's served facts keep (INF-21446; docs/inbox.md, "The honest retry"): a fact
 * counts as held only while the newest copy its conversation read is the current one. A prompt
 * that came back unread was not read, whatever requests began before or since, until a read names
 * it. A bounded check of every order of events up to `DEPTH`, on the real slots
 * (`crewServedFacts.ts`) and the real fold note (`crewFolds.ts`), driven the way
 * `CrewTurns.runTurn` and the session's event hook drive them.
 */
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import type { SessionEvent } from "../session/session";
import { servesDirections } from "./crewDirections";
import { type FoldToTell, foldTold, handedFold, heardFold, returnedFold } from "./crewFolds";
import type { TaskRuntime } from "./crewRuntime";
import {
  handServedFacts,
  hearServedFacts,
  returnServedFacts,
  SERVED_FACTS,
  type ServedBlocks,
  type ServedFact,
} from "./crewServedFacts";
import type { ReviewRead } from "./reviewHandoff";

const DEPTH = 8;
const CONVERSATION = "conversation-1";
const FACTS = Object.keys(SERVED_FACTS) as ServedFact[];

const STEPS = [
  /** A turn hands its prompt over, with every fact its conversation does not hold. */
  "hand",
  /** A turn that leaves the task as it was, which reads no assignment. */
  "hand-quiet",
  /** The turn ends, its prompt taken. */
  "end",
  /** The turn ends, its prompt given back unread. */
  "unread",
  /** A model request begins, of the prompt's own turn or of one the client started by itself. */
  "request",
  /** The session names the newest prompt as read. */
  "read",
  /** The session names an earlier prompt as read, after it was given back. */
  "read-late",
  /** Every fact changes. */
  "change",
  /** The directions alone change. */
  "change-directions",
  /** The conversation folds into a summary. */
  "fold",
] as const;
type Step = (typeof STEPS)[number];

type Input = {
  words: string;
  /** The copy of each fact it carried, by name; `review` and `fold` beside the served ones. */
  carried: ReadonlyMap<string, string>;
  /** What is known of it: a request after it counts as a read until it is given back. */
  heard: "handed" | "requested" | "returned" | "read";
  /** It went into the conversation before the newest fold. */
  folded: boolean;
  told?: FoldToTell;
};

type State = {
  task: TaskRuntime;
  versions: { directions: number; others: number };
  folds: number;
  inputs: readonly Input[];
  /** A turn runs, whose prompt is the newest input. */
  running: boolean;
};

const textOf = (state: State, fact: string) =>
  `${fact} v${fact === "directions" ? state.versions.directions : state.versions.others}`;

const serves = (state: State, fact: ServedFact) =>
  servesDirections(state.task[SERVED_FACTS[fact].held], CONVERSATION, textOf(state, fact), true);

const tellsFold = (task: TaskRuntime) =>
  foldTold({
    fold: task.fold,
    conversation: CONVERSATION,
    foldsHeard: true,
    turnedIn: undefined,
  }) === "folded";

function hand(state: State, quiet: boolean): State {
  const task = { ...state.task };
  const carried = new Map<string, string>();
  for (const fact of FACTS)
    if (serves(state, fact) && !(quiet && fact === "assignment"))
      carried.set(fact, textOf(state, fact));
  const blocks = Object.fromEntries(carried) as ServedBlocks;
  if (blocks.assignment) carried.set("review", blocks.assignment);
  const tells = tellsFold(task);
  if (tells) carried.set("fold", `fold ${state.folds}`);
  const words = `prompt ${state.inputs.length}: ${[...carried.values()].join(", ")}`;
  handServedFacts(
    task,
    CONVERSATION,
    words,
    blocks,
    blocks.assignment
      ? { read: { head: blocks.assignment } as ReviewRead, serves: true }
      : undefined,
  );
  let told: FoldToTell | undefined;
  if (tells && task.fold) told = task.fold = handedFold(task.fold, words);
  const input: Input = {
    words,
    carried,
    heard: "handed",
    folded: false,
    ...(told ? { told } : {}),
  };
  return { ...state, task, running: true, inputs: [...state.inputs, input] };
}

function hear(state: State, event: SessionEvent): TaskRuntime {
  const task = { ...state.task };
  hearServedFacts(task, event);
  task.fold = heardFold(task.fold, event, CONVERSATION);
  return task;
}

const readOf = (input: Input): SessionEvent => ({
  type: "input_read",
  textSha256: createHash("sha256").update(input.words).digest("hex"),
});

/** The state after `step`, or undefined where no session or turn gives that step. */
function after(state: State, step: Step): State | undefined {
  const { inputs, versions } = state;
  const newest = inputs.at(-1);
  const marked = (which: Input, heard: Input["heard"]) =>
    inputs.map((input) => (input === which ? { ...input, heard } : input));
  switch (step) {
    case "hand":
    case "hand-quiet":
      return state.running ? undefined : hand(state, step === "hand-quiet");
    case "end":
      return state.running ? { ...state, running: false } : undefined;
    case "unread": {
      if (!state.running || !newest || newest.heard === "read") return undefined;
      const task = { ...state.task };
      returnServedFacts(task, newest.words);
      if (newest.told) task.fold = returnedFold(task.fold, newest.told);
      return { ...state, task, running: false, inputs: marked(newest, "returned") };
    }
    case "request":
      return {
        ...state,
        task: hear(state, { type: "request_started" }),
        inputs: inputs.map((input) =>
          input.heard === "handed" ? { ...input, heard: "requested" } : input,
        ),
      };
    case "read":
      if (!newest || newest.heard === "read") return undefined;
      return { ...state, task: hear(state, readOf(newest)), inputs: marked(newest, "read") };
    case "read-late": {
      const late = inputs.findLast((input) => input !== newest && input.heard === "returned");
      if (!late) return undefined;
      return { ...state, task: hear(state, readOf(late)), inputs: marked(late, "read") };
    }
    case "change":
      return {
        ...state,
        versions: { directions: versions.directions + 1, others: versions.others + 1 },
      };
    case "change-directions":
      return { ...state, versions: { ...versions, directions: versions.directions + 1 } };
    case "fold":
      return {
        ...state,
        task: hear(state, { type: "context_compacted", turn: "unknown" }),
        folds: state.folds + 1,
        inputs: inputs.map((input) => ({ ...input, folded: true })),
      };
  }
}

/** The first fact the slots hold and the conversation did not read, or the other way around. */
function broken(state: State): string | undefined {
  const { task } = state;
  const carrying = (fact: string) =>
    state.inputs.filter((input) => !input.folded && input.carried.has(fact));
  const wasRead = (input: Input) => input.heard === "requested" || input.heard === "read";
  const check = (fact: string, holds: boolean, current: string): string | undefined => {
    const copies = carrying(fact);
    if (holds && copies.findLast(wasRead)?.carried.get(fact) !== current)
      return `${fact} counts as held, and its conversation never read it`;
    const newest = copies.at(-1);
    if (!holds && newest && wasRead(newest) && newest.carried.get(fact) === current)
      return `${fact} was read, and goes again`;
    return undefined;
  };
  for (const fact of FACTS) {
    const wrong = check(fact, !serves(state, fact), textOf(state, fact));
    if (wrong) return wrong;
  }
  const review = task.heldReview;
  const wrong = check(
    "review",
    review?.read === true,
    review?.read === true
      ? review.review.head
      : (carrying("review").at(-1)?.carried.get("review") ?? ""),
  );
  if (wrong) return wrong;
  return state.folds > 0 ? check("fold", !tellsFold(task), `fold ${state.folds}`) : undefined;
}

it(`holds a fact only once its conversation read it, through every order of ${DEPTH} events`, () => {
  const failures: string[] = [];
  let orders = 0;
  let returns = 0;
  const walk = (state: State, path: readonly Step[]) => {
    if (failures.length > 0) return;
    const wrong = broken(state);
    if (wrong) {
      failures.push(`${path.join(" → ")}: ${wrong}`);
      return;
    }
    if (path.length === DEPTH) {
      orders += 1;
      if (path.includes("unread")) returns += 1;
      return;
    }
    for (const step of STEPS) {
      const next = after(state, step);
      if (next) walk(next, [...path, step]);
    }
  };
  const start: State = {
    task: {} as TaskRuntime,
    versions: { directions: 1, others: 1 },
    folds: 0,
    inputs: [],
    running: false,
  };
  // The first event is the first hand-over: before it nothing is held and nothing can be read.
  walk(after(start, "hand") as State, ["hand"]);
  expect(failures).toEqual([]);
  // The walk reached the orders this rule is about, not only those a guard above cut short.
  expect(returns).toBeGreaterThan(0);
  expect(orders).toBeGreaterThan(returns);
}, 60_000);

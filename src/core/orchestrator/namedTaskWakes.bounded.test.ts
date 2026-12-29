/**
 * Formal verification (bounded check, INF-16227 part card-facts-wake).
 * Rule: "While a decision card is open, each status change (started, paused,
 * queued, unqueued, merged, done, dropped) of a task the card names by its exact key, recorded
 * after the card's latest revision, wakes the card's author exactly once, in
 * the order the changes happened; a
 * change before that revision, or a look after the card closed, wakes nothing,
 * whatever the order of changes, revisions, replies and closes."
 * A start out of the backlog is a start; a move of a task not yet started
 * between starting by itself and waiting for a Start is queued or unqueued. Conditions: the host looks after
 * record changes, as the crew watch's change seam does - after every step, or
 * once after them all as a coalesced look does - and once more at start (a
 * repeated look tells nothing new).
 *
 * Every valid sequence of 1 to 5 steps over the named task's queue, unqueue,
 * start, pause, resume, drop and merge and the card's revision, reply and close runs on the
 * real `NamedTaskWakes`, `CardService`, `TaskService`, `CardStore` and
 * `InboxStore`, for a crewmate's card and for the first mate's own, with each
 * close purging the task's inbox rows in its transaction as the real close
 * does. The expected wakes come from the rule alone: each change is owed
 * once, at the first look that finds the card open and the change newer than
 * the oracle's own record of the card's last revision, and the changes one
 * look tells are told oldest first.
 */
import type { Card } from "@shared/cards";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { namedTaskHarness, seedAuthorAndNamed } from "../../../tests/helpers/namedTaskHarness";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";

type Step =
  | "queue"
  | "unqueue"
  | "start"
  | "pause"
  | "resume"
  | "drop"
  | "merge"
  | "revise"
  | "reply"
  | "close";
const STEPS: readonly Step[] = [
  "queue",
  "unqueue",
  "start",
  "pause",
  "resume",
  "drop",
  "merge",
  "revise",
  "reply",
  "close",
];
const BOUND = 5;

/** The named task and the card as the oracle tracks them, apart from the code under test. */
type Model = {
  /** Not started and starting by itself ("queued") or waiting for a Start ("waiting"), then started, paused or closed. */
  task: "queued" | "waiting" | "active" | "backlog" | "closed";
  card: "open" | "closed";
  revisedAt: number;
};

function allowed(model: Model, step: Step): boolean {
  switch (step) {
    case "queue":
      return model.task === "waiting";
    case "unqueue":
      return model.task === "queued";
    case "start":
      return model.task === "queued" || model.task === "waiting";
    case "pause":
      return model.task === "active";
    case "resume":
      return model.task === "backlog";
    case "drop":
    case "merge":
      return model.task !== "closed";
    case "revise":
    case "reply":
    case "close":
      return model.card === "open";
  }
}

function* sequences(model: Model, prefix: Step[]): Generator<Step[]> {
  if (prefix.length > 0) yield prefix;
  if (prefix.length === BOUND) return;
  for (const step of STEPS) {
    if (!allowed(model, step)) continue;
    yield* sequences(apply(model, step, 0), [...prefix, step]);
  }
}

function apply(model: Model, step: Step, at: number): Model {
  switch (step) {
    case "queue":
      return { ...model, task: "queued" };
    case "unqueue":
      return { ...model, task: "waiting" };
    case "start":
      return { ...model, task: "active" };
    case "pause":
      return { ...model, task: "backlog" };
    case "resume":
      return { ...model, task: "active" };
    case "drop":
    case "merge":
      return { ...model, task: "closed" };
    case "revise":
      return { ...model, revisedAt: at };
    case "reply":
      return model;
    case "close":
      return { ...model, card: "closed" };
  }
}

const CHANGE_OF: Partial<Record<Step, string>> = {
  queue: "queued",
  unqueue: "unqueued",
  start: "started",
  pause: "paused",
  resume: "started",
  drop: "dropped",
  merge: "merged",
};

type Author = "crewmate" | "firstmate";
type Looks = "every step" | "at the end";

function run(sequence: readonly Step[], writer: Author, looks: Looks) {
  const h = namedTaskHarness();
  // Thousands of cases each open a database; an unclosed one stays in memory
  // until the worker ends, which filled a 16 GB hosted runner.
  try {
    return runOn(h, sequence, writer, looks);
  } finally {
    h.db.close();
  }
}

function runOn(
  h: ReturnType<typeof namedTaskHarness>,
  sequence: readonly Step[],
  writer: Author,
  looks: Looks,
) {
  const { author, named, basis } = seedAuthorAndNamed(h.tasks);
  const body = (n: number) =>
    `<p>${named.key} starts only after ${basis.key} merges (revision ${n}).</p>`;
  const card = {
    id: "pr-2043-design-guidance",
    title: "Send the design guidance to PR #2043's contributor?",
    actions: [
      { id: "send", label: "Send it to GitHub", default: true },
      { id: "hold", label: "Hold it" },
    ],
  };
  const emit = (n: number) =>
    writer === "crewmate"
      ? h.emit(author.id, { ...card, body: body(n) })
      : h.cards.addFirstmateCard({ ...card, body: body(n) });
  const close = (status: "done" | "dropped") =>
    h.tasks.together(() => {
      h.tasks.close(named.id, {
        status,
        reason: status === "done" ? "merged" : "cancelled",
        actor: status === "done" ? "host" : "captain",
      });
      h.inbox.purgeTask(named.id);
    });
  const id = emit(0);
  let model: Model = { task: "queued", card: "open", revisedAt: h.now() };
  const pending: { change: string; at: number }[] = [];
  const owed: string[] = [];
  const look = () => {
    h.look();
    if (model.card !== "open") return;
    for (const change of pending.splice(0)) {
      if (change.at > model.revisedAt) owed.push(`${change.change}@${change.at}`);
    }
  };
  let revisions = 0;
  for (const step of sequence) {
    const at = h.tick();
    switch (step) {
      case "queue":
        expect(h.tasks.starts.setQueued(named.id, "queue-task", { actor: "captain" })).toEqual({
          ok: true,
          changed: true,
        });
        break;
      case "unqueue":
        expect(h.tasks.starts.setQueued(named.id, "unqueue-task", { actor: "captain" })).toEqual({
          ok: true,
          changed: true,
        });
        break;
      case "start":
        expect(h.tasks.starts.claimForDispatch(named.id)).toBe(true);
        break;
      case "pause":
        expect(h.tasks.starts.setQueued(named.id, "unqueue-task", { actor: "captain" })).toEqual({
          ok: true,
          changed: true,
        });
        break;
      case "resume":
        expect(h.tasks.starts.leaveBacklog(named.id, { actor: "captain" })).toBe(true);
        break;
      case "drop":
        close("dropped");
        break;
      case "merge":
        close("done");
        break;
      case "revise":
        revisions += 1;
        expect(emit(revisions)).toBe(id);
        break;
      case "reply":
        if (writer === "crewmate")
          expect(
            h.cards.replyFromCrewmate(author.id, { cardId: id, text: "Still holds." }),
          ).not.toMatch(/refused|Unknown/);
        else
          expect(
            h.cards.replyAs({ actor: "firstmate" }, { cardId: id, text: "Still holds." }).effect,
          ).not.toBe("refused");
        break;
      case "close":
        h.cards.resolve(h.cards.get(id) as Card, "hold", "hold");
        break;
    }
    model = apply(model, step, at);
    const change = CHANGE_OF[step];
    if (change) pending.push({ change, at });
    if (looks === "every step") look();
  }
  // The look at start after a restart, and a repeated one, tell nothing new.
  look();
  look();
  const told = h.heard.map((one) => {
    const facts = one.wake.facts as { change: string; at: number };
    return `${facts.change}@${facts.at}`;
  });
  const lane = writer === "crewmate" ? author.id : FIRSTMATE_RECIPIENT;
  expect(h.heard.every((one) => one.lane === lane)).toBe(true);
  return { told, owed };
}

describe("NamedTaskWakes, every order up to five steps", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("wakes the author exactly once per change after the last revision while the card is open", () => {
    const start: Model = { task: "queued", card: "open", revisedAt: 0 };
    let count = 0;
    const mismatches: string[] = [];
    for (const sequence of sequences(start, [])) {
      count += 1;
      for (const writer of ["crewmate", "firstmate"] as const)
        for (const looks of ["every step", "at the end"] as const) {
          const { told, owed } = run(sequence, writer, looks);
          if (JSON.stringify(told) !== JSON.stringify(owed))
            mismatches.push(
              `${writer}, looking ${looks}, ${sequence.join(",")}: told ${told.join(" ")}; owed ${owed.join(" ")}`,
            );
        }
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
    expect(count).toBeGreaterThan(1_000);
  }, 600_000);
});

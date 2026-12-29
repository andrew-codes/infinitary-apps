import { type Card, MERGE_HELD_MARK } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { seedTask } from "../tasks/seedTask";
import { STANDING_ROW_CAP } from "./heartbeatHandoffs";
import { fixture, HOUR, T0 } from "./standingWork.fixture";

/**
 * What answers a heartbeat row (docs/automation.md, "A row's answer"), from the approved plan for
 * the captain's ask: "how can we treat that task as not progressing, and let first mate figure out
 * this solution by itself, especially during heartbeat?" The rule over every order of answers is
 * in `standingAnswers.bounded.test.ts`.
 */
const MINUTE = 60_000;
/** When the second beat after a look goes, before the row's standing time doubles. */
const NEXT = 2 * HOUR + 55 * MINUTE;

/** One idle task a beat showed at 2 hours. */
function shown() {
  const f = fixture();
  seedTask(f.tasks, { id: "a", title: "Rerun the evaluation", status: "idle", createdAt: T0 });
  f.at(2 * HOUR);
  f.beat().seen();
  f.at(2 * HOUR + MINUTE);
  return f;
}

describe("a row the first mate let wait", () => {
  it("says beside its facts, the next time it comes, what was weighed, why and when to look again", () => {
    const f = shown();
    expect(f.letWait("a", T0 + 3 * HOUR)).toBe(
      `a: saved. It returns by ${new Date(T0 + 3 * HOUR).toISOString()} unless it moves first.`,
    );
    f.at(3 * HOUR + MINUTE);
    const text = f.beat().text();
    expect(text).toContain("you_let_it_wait{at,weighed,why,look_again}");
    expect(text).toContain("Run it on the other plan.");
    expect(text).toContain("The other plan cannot run this test.");
    expect(text).toContain(new Date(T0 + 3 * HOUR).toISOString());
    expect(text).not.toContain("no_answer_since_that_look");
  });

  // A date the first mate set for itself is what hid INF-16711 for 45 hours.
  it("returns when its standing time doubles, whatever later time was given (INF-16711)", () => {
    const f = shown();
    expect(f.letWait("a", T0 + 45 * HOUR)).toContain(new Date(T0 + 4 * HOUR).toISOString());
    f.at(4 * HOUR - 1);
    expect(f.beat().due).toBe(false);
    f.at(4 * HOUR);
    expect(f.beat().due).toBe(true);
  });

  it("answers only what the row had shown: tasks past the page come on the next beat", () => {
    const f = fixture();
    seedTask(f.tasks, { id: "base", title: "Base", status: "idle", createdAt: T0 });
    for (let one = 0; one < STANDING_ROW_CAP + 2; one += 1)
      seedTask(f.tasks, {
        id: `w${one}`,
        title: `Waiter ${one}`,
        status: "idle",
        blockedBy: ["base"],
      });
    f.at(2 * HOUR);
    f.beat().seen();
    expect(f.letWait("base")).toBe(
      "base: saved. It returns on the next heartbeat with what it has not shown you yet.",
    );
    f.at(NEXT);
    expect(f.beat().due).toBe(true);
    f.beat().seen();
    expect(f.letWait("base")).toContain("It returns by");
    expect(f.beat().due).toBe(false);
  });

  it("is refused without a reason, for a past time, for a row no beat showed and for no row", () => {
    const f = shown();
    expect(f.letWait("a", T0)).toContain("not saved. look_again takes a future ISO time");
    expect(f.letWait("a", undefined, "")).toContain("not saved. Say both what you weighed and why");
    expect(f.letWait("gone")).toContain("not saved. It is no standing row now");
    seedTask(f.tasks, { id: "b", title: "Another", status: "idle", createdAt: T0 });
    f.at(5 * HOUR);
    expect(f.letWait("b")).toContain("not saved. No heartbeat has shown you this row yet.");
    expect(f.beat().text()).not.toContain("you_let_it_wait");
  });
});

describe("a row the first mate steered or asked about", () => {
  it("shows the steer once its standing time doubles", () => {
    const f = shown();
    f.steer("a");
    f.at(NEXT);
    expect(f.beat().due).toBe(false);
    f.at(4 * HOUR);
    expect(f.beat().text()).toContain("Run the check that is left, then report.");
  });

  it("is not answered by a steer sent before the look", () => {
    const f = fixture();
    seedTask(f.tasks, { id: "a", title: "Rerun the evaluation", status: "idle", createdAt: T0 });
    f.at(HOUR);
    f.steer("a");
    f.at(2 * HOUR);
    f.beat().seen();
    f.at(NEXT);
    expect(f.beat().text()).toContain("no_answer_since_that_look");
  });

  it("is answered by the first mate's card while it names the task and is open, and comes back once the card is withdrawn", () => {
    const f = shown();
    const card = f.askOnCard(["a"]);
    f.at(NEXT);
    expect(f.beat().due).toBe(false);
    card.withdraw();
    expect(f.beat().text()).toContain("no_answer_since_that_look");
  });

  // The captain's Not until keeps the question open for them, so it is still asked.
  it("is answered by a card the captain put off", () => {
    const f = shown();
    f.askOnCard(["a"]).putOff();
    f.at(NEXT);
    expect(f.cards.listOpen()).toEqual([]);
    expect(f.beat().due).toBe(false);
  });

  it.each<[string, Partial<Card>, string[]]>([
    ["a card about other work", {}, []],
    ["a note with nothing to choose", { actions: [] }, ["a"]],
    ["a merge card the app holds", { body: `<p ${MERGE_HELD_MARK}="behind">Held.</p>` }, ["a"]],
  ])("is not answered by %s", (_what, extra, related) => {
    const f = shown();
    f.askOnCard(related, extra);
    f.at(NEXT);
    expect(f.beat().due).toBe(true);
  });

  // `let_wait` answers a row, so a task listed behind one is sent to it.
  it("names the row a task waits behind when the first mate lets the task itself wait", () => {
    const f = fixture();
    seedTask(f.tasks, { id: "base", title: "Base", status: "idle", createdAt: T0 });
    seedTask(f.tasks, { id: "next", title: "Next", status: "idle", blockedBy: ["base"] });
    f.at(2 * HOUR);
    f.beat().seen();
    const base = f.tasks.get("base")?.key;
    expect(f.letWait("next")).toBe(
      `next: not saved. It waits behind ${base}: let that row wait instead.`,
    );
  });
});

describe("a row the captain answered about on a card the first mate asked on", () => {
  it("stands from that answer on, and shows it when it comes back", () => {
    const f = shown();
    const card = f.askOnCard(["a"]);
    f.at(3 * HOUR);
    card.answer();
    f.at(5 * HOUR - 1);
    expect(f.beat().due).toBe(false);
    f.at(5 * HOUR);
    const text = f.beat().text();
    expect(text).toContain("card answered");
    // The text quotes the answer, so the quotes inside it are escaped.
    expect(text).toContain(String.raw`card \"Run it on credits?\": chose \"Wait for the reset\"`);
  });

  it("takes no answer from a card that did not name it", () => {
    const f = shown();
    seedTask(f.tasks, { id: "b", title: "Another", status: "idle", createdAt: T0 });
    f.askOnCard(["b"]).answer();
    f.at(NEXT);
    expect(
      f
        .read()
        .rows.filter((row) => f.due(row))
        .map(({ id }) => id),
    ).toEqual(["a"]);
  });

  // A revision keeps the card's links, so only its newest version says what the captain answered about.
  it("takes no answer from a card that no longer named it when the captain answered", () => {
    const f = shown();
    seedTask(f.tasks, { id: "b", title: "Another", status: "idle", createdAt: T0 });
    const card = f.askOnCard(["a", "b"]);
    card.revise(["b"]);
    card.answer();
    f.at(NEXT);
    expect(
      f
        .read()
        .rows.filter((row) => f.due(row))
        .map(({ id }) => id),
    ).toEqual(["a"]);
  });

  it("is not brought back when it is parked work whose last blocker closed before the answer", () => {
    const f = fixture();
    seedTask(f.tasks, {
      id: "plan",
      title: "Plan",
      status: "queued",
      startPolicy: "on-request",
      createdAt: T0,
    });
    seedTask(f.tasks, { id: "base", title: "Base", parentId: "plan", status: "running" });
    f.parked("later", "Later part", "plan", ["base"]);
    f.at(HOUR);
    f.merge("base");
    f.at(3 * HOUR);
    const listed = () => f.read().rows.some(({ id }) => id === "later");
    expect(listed()).toBe(true);
    f.askOnCard(["later"]).answer();
    f.at(6 * HOUR);
    expect(listed()).toBe(false);
  });
});

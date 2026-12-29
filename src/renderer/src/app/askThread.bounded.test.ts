import type { CardMessage, CardThread } from "@shared/cards";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useShellStore } from "./store";
import { resetShell, settle } from "./storeTestKit";

// Intent: INF-17508, "fix the cause so an accepted line always appears": a teacher's answer that the
// first mate's computer had accepted never showed under its lesson card. The answer to a reply holds
// the thread as it was before the author's line, and on a busy computer it can land after that
// line's push.
//
// Rule: whatever order the requests for a card's thread, their answers and its pushes land in, no
// answer takes away a line the window has shown, and once everything has landed the window shows
// every line the first mate's computer accepted.
//
// Bounded check: every order of the steps below on the window's real store, with one open, one
// reply, one line from the author and at most one gap, whose pushes are lost. The first mate's
// computer and the link between are a stand-in that keeps what the real ones promise
// (docs/connection.md, "Pacing and liveness"): pushes land in the order they were sent, an answer
// lands before or after any of them, and a drop refuses every request under way. Not reached: two
// gaps, two replies under way at once, and the real socket.

const CARD = "lesson-round-1";
const OPENING = "Round one is done: 5 of 8 on the first try.";
const REPLY = "can the rook jump over a piece?";
const ANSWER = "No. A rook stops at the first piece in its way.";

const HOME_STEPS = ["serve", "author writes"] as const;
const WINDOW_STEPS = [
  "open",
  "reply",
  "push lands",
  "open's answer lands",
  "reply's answer lands",
  "gap's answer lands",
] as const;
type Step = (typeof HOME_STEPS)[number] | (typeof WINDOW_STEPS)[number] | "gap";
type Asker = "open" | "reply" | "gap";

const state = () => useShellStore.getState();
const shown = () => (state().threads[CARD] ?? []).map((line) => line.text);

/** The first mate's computer and its link: one append-only thread, its pushes and its answers under way. */
class Home {
  readonly lines: CardMessage[] = [
    { id: 1, cardId: CARD, who: "crewmate", text: OPENING, at: 1_001 },
  ];
  /** Requests on their way there, oldest first. */
  private asked: { serve: () => void; refuse: () => void }[] = [];
  private pushes: CardThread[] = [];
  private answers: { asker: Asker; lines: number; land: () => void }[] = [];
  /** Whose answers landed holding fewer lines than the window showed. */
  readonly older = new Set<Asker>();
  asker: Asker = "open";

  private thread(): CardThread {
    return { cardId: CARD, messages: this.lines.map((line) => ({ ...line })) };
  }
  accept(who: CardMessage["who"], text: string) {
    const id = this.lines.length + 1;
    this.lines.push({ id, cardId: CARD, who, text, at: 1_000 + id });
    this.pushes.push(this.thread());
  }
  request(work: () => void): Promise<CardThread> {
    const { asker } = this;
    return new Promise((resolve, reject) => {
      this.asked.push({
        refuse: () => reject(new Error("the link dropped")),
        serve: () => {
          work();
          const thread = this.thread();
          this.answers.push({
            asker,
            lines: thread.messages.length,
            land: () => resolve(thread),
          });
        },
      });
    });
  }
  /** What the link and the first mate's computer can do next. */
  steps(): Step[] {
    return [
      ...(this.asked.length > 0 ? ["serve" as const] : []),
      ...(this.pushes.length > 0 ? ["push lands" as const] : []),
      ...this.answers.map((answer) => `${answer.asker}'s answer lands` as const),
    ];
  }
  serve() {
    this.asked.shift()?.serve();
  }
  landPush() {
    const push = this.pushes.shift();
    if (push) state().applyThread(push.cardId, push.messages);
  }
  landAnswer(step: Step) {
    const at = this.answers.findIndex((answer) => step === `${answer.asker}'s answer lands`);
    const [answer] = this.answers.splice(at, 1);
    if (!answer) return;
    if (answer.lines < shown().length) this.older.add(answer.asker);
    answer.land();
  }
  drop() {
    this.pushes = [];
    this.answers = [];
    for (const request of this.asked.splice(0)) request.refuse();
  }
}

/** A fresh window linked to a fresh first mate's computer. */
function connect(): Home {
  resetShell();
  const home = new Home();
  vi.stubGlobal("window", {
    infinitary: {
      cards: {
        thread: () => home.request(() => {}),
        reply: (_card: string, text: string) => home.request(() => home.accept("captain", text)),
        list: async () => [],
      },
      app: { firstRun: async () => null },
      conversation: { lastTurn: async () => null },
      tasks: { board: async () => null },
    },
  });
  return home;
}

/** Runs these steps in a fresh window; answers what can come next and what each side then holds. */
async function run(path: readonly Step[]) {
  const home = connect();
  const did = new Set<Step>();
  let before: string[] = [];
  for (const [at, step] of path.entries()) {
    did.add(step);
    if (step === "open" || step === "reply" || step === "gap") home.asker = step;
    if (step === "open") state().loadThread(CARD);
    else if (step === "reply") {
      state().setReplyDraft(CARD, REPLY);
      void state().sendReply(CARD);
    } else if (step === "author writes") home.accept("crewmate", ANSWER);
    else if (step === "serve") home.serve();
    else if (step === "push lands") home.landPush();
    else if (step === "gap") {
      home.drop();
      void state().resync();
    } else home.landAnswer(step);
    await settle();
    const now = shown();
    const lost = before.filter((line) => !now.includes(line));
    // A push that an answer overtook brings its older copy, and the pushes behind it the rest.
    if (lost.length > 0 && step !== "push lands")
      expect.fail(`Taken away: ${lost.join(" ")}\nafter ${path.slice(0, at + 1).join(", ")}`);
    before = now;
  }
  const next = home.steps();
  if (!did.has("open")) next.push("open");
  else if (!did.has("reply")) next.push("reply");
  if (!did.has("author writes")) next.push("author writes");
  if (next.length > 0 && did.has("open") && !did.has("gap")) next.push("gap");
  const accepted = home.lines.map((line) => line.text);
  return { next, shown: before, accepted, older: home.older };
}

beforeEach(resetShell);
afterEach(() => {
  vi.unstubAllGlobals();
  resetShell();
});

describe("a card's thread keeps every accepted line", () => {
  it("keeps the author's answer when the reply's own answer lands after it", async () => {
    const { shown: lines } = await run([
      "open",
      "serve",
      "open's answer lands",
      "reply",
      "serve",
      "author writes",
      "push lands",
      "push lands",
      "reply's answer lands",
    ]);
    expect(lines).toEqual([OPENING, REPLY, ANSWER]);
  });

  // The two sides' steps commute: each touches its own state and the far end of the other's queue,
  // while a gap empties the queues, so it commutes with none. Sleep sets skip orders that differ
  // only by swapping such steps, so each distinct order runs once.
  const atHome = (step: Step) => HOME_STEPS.some((each) => each === step);
  const commute = (a: Step, b: Step) => a !== "gap" && b !== "gap" && atHome(a) !== atHome(b);

  it("keeps every line in every order of an open, a reply, an author's line and a gap", async () => {
    const older = new Set<Asker>();
    const explore = async (path: Step[], asleep: ReadonlySet<Step>): Promise<void> => {
      const { next, shown: lines, accepted, older: landed } = await run(path);
      if (next.length === 0) {
        for (const asker of landed) older.add(asker);
        if (lines.join() !== accepted.join())
          expect.fail(`Shown: ${lines.join(" ")}\nafter ${path.join(", ")}`);
        return;
      }
      const tried: Step[] = [];
      for (const step of next) {
        if (asleep.has(step)) continue;
        await explore(
          [...path, step],
          new Set([...asleep, ...tried].filter((other) => commute(other, step))),
        );
        tried.push(step);
      }
    };
    await explore([], new Set());
    // The orders reach the hazard on every path that asks for a thread.
    expect([...older].sort()).toEqual(["gap", "open", "reply"]);
  });
});

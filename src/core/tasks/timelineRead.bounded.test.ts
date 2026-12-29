import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { CardService } from "../orchestrator/cardService";
import { CardStore } from "../storage/cardStore";
import type { SourcedAction } from "./crewActions";
import { seedTask } from "./seedTask";
import { queryTasks, queryTasksAsync, type TaskQueryReach } from "./taskQuery";
import { TaskService } from "./taskService";
import { TaskTimeline } from "./taskTimeline";

// Intent: INF-17524, the goal that an agent's read of one task's timeline field "holds the main
// thread under 50 ms per stretch, with the same answer". The read runs over the main thread's turns,
// between which the task, its cards, the tasks its lines name and its crewmate's session may change.
// The rule: the answer is the timeline as it stood at one moment of the read, never part from before
// a change and part from after.
// Bounded check: each kind of change below made at each turn of the real read, one change a read;
// and each kind made again and again, so that no read over turns meets none.

const RECORD = "chart";
/** No read of the small timeline below takes fewer turns than this. */
const FEWEST_TURNS = 20;
const NOW = 1_800_000_000_000;

/** The clock each rest reads, moved on by hand so where a turn ends never depends on the computer. */
let elapsed = 0;
let msARest = 0;
beforeEach(() => {
  elapsed = 0;
  // Longer than a turn's slice, so every rest gives the turn back.
  msARest = 10;
  // The card service tells the windows later, on a timer; the read's own turns stay real.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(performance, "now").mockImplementation(() => (elapsed += msARest));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** A task with lines of its own, a card with a question under it, a session, and a line naming a title an unsafe data reader wrote. */
function world() {
  let at = NOW;
  const now = () => (at += 1_000);
  const db = freshDatabase();
  const tasks = new TaskService({ db, strict: true, now });
  const cardStore = new CardStore(db);
  const cards = new CardService({
    now,
    tasks,
    cardStore,
    syncCaptainGate: () => {},
    closeAnsweredTask: () => false,
    settleFacts: () => undefined,
    followupNotice: () => undefined,
    broadcastCrewCounts: () => {},
    broadcastEvent: () => {},
    broadcastCards: () => {},
    broadcastThread: () => {},
  });
  const actions: SourcedAction[] = [];
  const act = () =>
    void actions.push({
      at: now(),
      text: `Drew bar ${actions.length + 1}.`,
      file: "session.jsonl",
      index: actions.length,
    });
  const timeline = new TaskTimeline({ tasks, cards: cardStore, actions: () => [...actions] });
  seedTask(tasks, {
    id: "reader",
    title: "Read the waiting issues",
    status: "idle",
    shape: { kind: "research", deliverable: "answer", unsafe_data_reader: true },
  });
  seedTask(tasks, { id: "found", title: "Use the old scale", status: "queued" });
  tasks.graph.link("found", "reader", "discovered-from", "crewmate");
  seedTask(tasks, { id: RECORD, title: "Draw the chart", status: "idle" });
  tasks.graph.link("found", RECORD, "blocks", "firstmate");
  tasks.noteProgress(RECORD, "Read the data.");
  act();
  const show = (id: string) =>
    cards.emitCrewmateCard(
      RECORD,
      {
        id,
        title: `Which ${id} should the chart use?`,
        body: "<p>Both fit the data.</p>",
        actions: [
          { id: "linear", label: "Linear", default: true },
          { id: "log", label: "Logarithmic" },
        ],
      },
      "The work",
      "A model",
    );
  const cardId = show("scale");
  cards.addMessage(cardId, "captain", "Which one reads better?");
  const read = (id: string) => ({ key: id, field: "timeline" });
  const cardBody = (id: string) => cardStore.newestForTask(id)?.body;
  return {
    tasks,
    cards,
    cardId,
    show,
    act,
    atOnce: (reach: TaskQueryReach = {}) =>
      JSON.stringify(
        queryTasks(tasks, read(RECORD), undefined, cardBody, undefined, { ...reach, timeline }),
      ),
    /** The read over turns, `atTurn` before each of them. */
    overTurns: async (atTurn: () => void, reach: TaskQueryReach = {}) =>
      JSON.stringify(
        await queryTasksAsync(tasks, read(RECORD), undefined, cardBody, undefined, {
          ...reach,
          timeline,
          step: (run) => {
            atTurn();
            return run();
          },
        }),
      ),
    end: () => {
      cards.dispose();
      db.close();
    },
  };
}
type World = ReturnType<typeof world>;

let writes = 0;
const CHANGES: Record<string, (w: World) => void> = {
  "a line on its timeline": ({ tasks }) => void tasks.noteProgress(RECORD, `Line ${++writes}.`),
  "its own title": ({ tasks }) =>
    void tasks.updateFields(RECORD, { title: `Draw chart ${++writes}` }, "firstmate"),
  "a title a line of its names": ({ tasks }) =>
    void tasks.updateFields("found", { title: `Use scale ${++writes}` }, "firstmate"),
  "another task's line that concerns it": ({ tasks }) => {
    const id = `next-${++writes}`;
    seedTask(tasks, { id, title: "Check the chart", status: "queued" });
    tasks.graph.link(RECORD, id, "blocks", "firstmate");
  },
  "a line under its card": ({ cards, cardId }) =>
    void cards.addMessage(cardId, "captain", `And at ${++writes} bars?`),
  "another card": ({ show }) => void show(`color-${++writes}`),
  "an answer to its card": ({ cards, cardId }) => {
    const card = cards.get(cardId);
    if (card) cards.resolve(card, "linear", "linear");
  },
  "an action in its session": ({ act }) => act(),
};

describe("an agent's read of a task's timeline, over the main thread's turns", () => {
  it("is the timeline at one moment, whatever changes at whichever of its turns", async () => {
    const wrong: string[] = [];
    let fewest = Number.POSITIVE_INFINITY;
    for (const [name, change] of Object.entries(CHANGES)) {
      let met = true;
      let changeAt = 0;
      while (met) {
        changeAt += 1;
        let turn = 0;
        const w = world();
        const moments = [w.atOnce()];
        const answer = await w.overTurns(() => {
          turn += 1;
          if (turn !== changeAt) return;
          change(w);
          moments.push(w.atOnce());
        });
        met = turn >= changeAt;
        if (met && moments[0] === moments[1]) wrong.push(`${name} changed nothing`);
        if (!moments.includes(answer)) wrong.push(`${name}, at turn ${changeAt}`);
        w.end();
      }
      fewest = Math.min(fewest, changeAt);
    }
    expect(wrong).toEqual([]);
    expect(fewest).toBeGreaterThan(FEWEST_TURNS);
  }, 60_000);

  it("still answers, as of one moment, when it changes each time it is read", async () => {
    const changedEachRead: string[] = [];
    for (const [name, change] of Object.entries(CHANGES)) {
      const w = world();
      const moments = [w.atOnce()];
      let turn = 0;
      const answer = await w.overTurns(() => {
        turn += 1;
        // Fewer turns than any read takes; at every turn, a change that adds an entry would
        // add more turns than it uses, and the read would grow without end.
        if (turn % FEWEST_TURNS !== 0) return;
        change(w);
        moments.push(w.atOnce());
      });
      if (moments.length > 3) changedEachRead.push(name);
      expect(moments.includes(answer), name).toBe(true);
      w.end();
    }
    // The session is read once, in one part, so an action after it has nothing read again.
    expect(changedEachRead).toEqual(
      Object.keys(CHANGES).filter((name) => name !== "an action in its session"),
    );
  });

  it("works out no card's words and no time, which its answer leaves out and take long on one turn", async () => {
    const w = world();
    const workedOut: string[] = [];
    const reach = {
      cardWords: () => {
        workedOut.push("card words");
        return "Which scale should the chart use?";
      },
      time: () => {
        workedOut.push("time");
        return { from: 0, to: 0, open: true, lanes: [] };
      },
    };
    expect(await w.overTurns(() => {}, reach)).toBe(w.atOnce(reach));
    expect(workedOut).toEqual([]);
    w.end();
  });

  it("gives the turn back at least every eight entries of a long timeline, at a millisecond an entry", async () => {
    const w = world();
    const lines = 400;
    for (let line = 0; line < lines; line += 1)
      w.tasks.noteProgress(RECORD, `Drew bar ${line} of the chart.`);
    msARest = 1;
    let turns = 0;
    const answer = await w.overTurns(() => {
      turns += 1;
    });
    expect(answer).toBe(w.atOnce());
    // Each entry rests twice: as its record is read, and as it is served.
    expect(turns).toBeGreaterThanOrEqual((2 * lines) / 8);
    w.end();
  });
});

import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor, crewmateSessionsDir } from "../paths";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { RepoRegistry } from "../workspace/repoRegistry";
import { startHomeCrewRecords } from "./homeCrewRecords";
import { startHomeTaskProtocol } from "./homeTaskProtocol";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

// What a close reads ahead (docs/task-record.md, "A finished task's time,
// kept"): its crewmate's sessions, then the whole read of its time, each on a
// turn apart from the close's own save (INF-17250).

const T0 = Date.parse("2026-11-02T17:00:00.000Z");
const line = (seconds: number, role: "user" | "assistant", text: string) =>
  `${JSON.stringify({
    type: "message",
    timestamp: new Date(T0 + seconds * 1000).toISOString(),
    message: { role, content: [{ type: "text", text }] },
  })}\n`;

function home() {
  const root = scratchDir("infinitary-time-ahead-");
  const paths = appPathsFor(root);
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, now: () => T0 + 600_000 });
  const repos = new RepoRegistry(db, join(root, "fleet"));
  const cardStore = new CardStore(db);
  const crewRecords = startHomeCrewRecords({
    paths,
    vault: { backendIdOf: () => "pi" } as never,
    tasks,
    cards: cardStore,
    modelLabel: () => undefined,
  });
  const ran: string[] = [];
  const { taskProtocol, taskReads } = startHomeTaskProtocol({
    tasks,
    paths,
    repos,
    cardStore,
    crewRecords,
    ledger: new DecisionStore(db),
    settings: { getRoutingSettings: () => ({ pins: [] }) } as never,
    recordReader: undefined,
    modelLabel: () => undefined,
    step: (name, run) => {
      // The task the test adds sets off a board update, whose steps come due on their own timers.
      if (name === "close-ahead") ran.push(name);
      return run();
    },
    ownTurn: async () => {
      ran.push("own turn");
    },
    broadcastEvent: () => {},
    emit: () => {},
  });
  seedTask(tasks, { id: "harbour", title: "Chart the harbour", status: "idle", createdAt: T0 });
  const dir = crewmateSessionsDir(paths, "harbour");
  mkdirSync(dir, { recursive: true });
  const session = join(dir, "2026-11-02T17-00-00-000Z_pi-harbour.jsonl");
  writeFileSync(
    session,
    `${JSON.stringify({ type: "session", version: 3, id: "pi-harbour", cwd: "/work" })}\n${line(0, "user", "Chart it.")}${line(120, "assistant", "Charted.")}`,
  );
  const working = () => {
    const record = tasks.get("harbour");
    if (!record) throw new Error("the task is gone");
    return taskReads.taskTime(record).lanes.find((lane) => lane.lane === "working")?.totalMs;
  };
  return { tasks, ran, session, working, stop: () => taskProtocol.dispose() };
}

it("reads a close's whole time ahead on a turn of its own, again only once the session grew", async () => {
  const { tasks, ran, session, working, stop } = home();
  await tasks.readAheadOfClose("harbour");
  expect(ran).toEqual(["own turn", "close-ahead", "own turn"]);
  expect(tasks.readAheadOfClose("harbour")).toBeUndefined();

  appendFileSync(session, line(180, "assistant", "And checked."));
  await tasks.readAheadOfClose("harbour");
  expect(ran.filter((name) => name === "close-ahead")).toHaveLength(2);
  expect(working()).toBe(180_000);
  stop();
});

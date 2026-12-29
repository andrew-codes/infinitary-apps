import { expect, it } from "vitest";
import { crewStatusLines } from "./crewStatusLines";
import type { CrewStatusEntry } from "./crewTools";

// Intent: INF-17284, the approved plan's words - crew status with no task id "lists one short line
// per crewmate that is running, flagged or waiting, counts the rest, and leaves full state to a
// read by task id". As a rule: every crew row is on exactly one line or in exactly one count, and
// a row is on a line when it runs, stopped short, or started and carries a fact that flags it,
// started work put back in the backlog included.
// Bounded check: a crew of every status with every such fact and with none.

const STATUSES = {
  running: "listed",
  starting: "listed",
  "could not start": "listed",
  interrupted: "listed",
  idle: "by its facts",
  active: "by its facts",
  queued: "counted",
  backlog: "by its facts",
} as const;

const REPORT = "The menu animation is right on both themes. ".repeat(60);
const FLAGS: Partial<CrewStatusEntry>[] = [
  { stalled: "stalled 1h 20m · 2 wakes" },
  { waiting: "inside github_read 13h 46m; 1 steer unread 12h" },
  { line: "waiting 1h 16m in this computer's heavy-run line, 2 ahead" },
  { job: "running 1h 26m: pnpm test" },
  { checkBack: "in 20m: the unit tests" },
  { hold: "held until 9:05 AM: the release" },
  {
    gate: "stopped by its crewmate, in the backlog 3d: the phone is out of reach; until it charges",
  },
  { away: "Mac mini is out of reach; a move continues it here" },
  { review: "review open (INF-90)" },
  { review: "review passed at 5d1f0e2 only, an earlier version than 9c0a7b1 on offer" },
  { thread: "thread: 2 messages, last from captain" },
  {
    cardRefused: {
      title: "Merge the menu fix",
      at: "2026-12-23T18:00:00.000Z",
      reason: "checks" as NonNullable<CrewStatusEntry["cardRefused"]>["reason"],
      why: "Two checks still run.",
    },
  },
];
const QUIET: Partial<CrewStatusEntry>[] = [
  {},
  { review: "review passed at 5d1f0e2" },
  { gate: "started, in the backlog 3d" },
  { thread: "thread: 2 messages, last from crewmate" },
];

it("puts every crew row on one line or in one count", () => {
  const facts = [
    ...FLAGS.map((fact) => ({ fact, flags: true })),
    ...QUIET.map((fact) => ({ fact, flags: false })),
  ];
  const crew = Object.entries(STATUSES).flatMap(([status, place]) =>
    facts.map(({ fact, flags }, index) => ({
      listed: place === "listed" || (place === "by its facts" && flags),
      entry: {
        taskId: `${status.replaceAll(" ", "")}${index}x`,
        key: `INF-${index}`,
        title: `Open the menu at the pointer in ${status} case ${index}, with a title longer than a line needs`,
        status,
        branch: "inf/menu",
        lastReport: REPORT,
        ...fact,
      } as CrewStatusEntry,
    })),
  );
  const text = crewStatusLines(crew.map(({ entry }) => entry));
  const lines = text.split("\n");
  for (const { entry, listed } of crew) {
    const own = lines.filter((line) => line.includes(`(${entry.taskId})`));
    expect(own, `${entry.status} ${JSON.stringify(entry)}`).toHaveLength(listed ? 1 : 0);
    if (own[0]) expect(own[0].length).toBeLessThan(260);
  }
  expect(lines[0]).toBe("100 of 128 running, flagged or waiting:");
  expect(lines.at(-2)).toBe("Not listed: 4 idle, 4 active, 16 queued, 4 backlog.");
  expect(text).not.toContain("The menu animation is right");
});

it("names each flag under its field, so the full read finds it", () => {
  const entry = {
    taskId: "3f9d11ab",
    key: "INF-88",
    title: "Fix the menu",
    status: "idle",
    branch: "b",
  };
  const line = (fact: Partial<CrewStatusEntry>) =>
    crewStatusLines([{ ...entry, ...fact } as CrewStatusEntry]).split("\n")[1];
  expect(line({ job: "running 1h 26m: pnpm test", checkBack: "in 20m: the unit tests" })).toBe(
    "INF-88 (3f9d11ab) idle: Fix the menu; job: running 1h 26m: pnpm test; checkBack: in 20m: the unit tests",
  );
  expect(line({ thread: "thread: 2 messages, last from captain" })).toBe(
    "INF-88 (3f9d11ab) idle: Fix the menu; thread: 2 messages, last from captain",
  );
});

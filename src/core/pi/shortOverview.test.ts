import { expect, it } from "vitest";
import { seededRandom } from "../../../tests/helpers/seededRandom";
import {
  filledFields,
  namedFields,
  pageTaskField,
  readPagedTaskQuery,
} from "../../../tests/helpers/taskQueryText";
import { bindTool } from "../session/tools";
import type { TaskQueryRow } from "../tasks/taskQuery";
import { createTasksQueryTool, parseTasksQueryText, TASKS_QUERY_TOOL } from "./taskTools";

// Intent: the approved plan's words - the first mate's task overview prints "each fact once":
// "no indentation, no empty fields, nothing it repeats; timings on one line; saved-session rows,
// the evidence folder and the computer named with the read that gives each. A closed task's
// choice, answers, reply and card words stay whole and come at once", and what crewmates read
// stays as it was.

const MINUTE = 60_000;
const ANSWERS = [
  { name: "start", values: ["spring"], labels: ["In spring"], changed: true },
  { name: "anything_else", values: [], changed: true, written: "Start with the north field." },
];
const ACTIONS = [
  { id: "discard", label: "Discard", danger: true, effect: { kind: "settle", mode: "discard" } },
  { id: "merge", label: "Merge", default: true, effect: { kind: "merge", after: "close" } },
];
const PICTURES = [{ id: "c1-0a", sha256: "1deece6efcde", alt: "The sheet", width: 506 }];
const RISK = {
  declared: {
    blast: { level: "medium", why: "Every harvest sheet is counted again." },
    undo: { level: "low", why: "Reverting restores the rows." },
  },
};

function harvest(): TaskQueryRow {
  const shown = {
    title: "Count the harvest by tree",
    meta: "Plan how the app counts a harvest",
    actions: ACTIONS,
    pictures: PICTURES,
    risk: RISK,
  };
  return {
    key: "ORC-1",
    task_id: "c1728401",
    policies: {
      delivery: { value: "queue-pr", source: "project" },
      autonomy: { value: true, source: "task", direction: { id: "d-orchard", revision: 1 } },
      rigor: { value: "reviewed", source: "task", requested: "reviewed" },
      revision: 2,
    },
    kind: "work",
    status: "done",
    title: "Plan how the app counts a harvest",
    short_title: null,
    project: "ORC",
    first_tag: null,
    decisions: [
      {
        event_id: 7,
        text: 'card "Count the harvest by tree": merge',
        by: "captain",
        data: { cardId: "card-harvest", action: "merge", how: "chose", answers: ANSWERS },
      },
    ],
    reports: [],
    response_requests: [],
    updated_at: "2026-12-08T18:02:00.000Z",
    time: {
      from: 0,
      to: 197 * MINUTE,
      open: false,
      lanes: [
        { lane: "working", spans: [{ from: 0, to: 185 * MINUTE }], totalMs: 185 * MINUTE },
        { lane: "checks", spans: [{ from: 0, to: 12 * MINUTE }], totalMs: 12 * MINUTE },
        { lane: "merging", spans: [], totalMs: 0 },
      ],
    },
    sessions: [{ conversation: "82cf924c", file: "/work/crewmates/c1728401/82cf924c.jsonl" }],
    computer: "the orchard's computer",
    evidence_folder: "/work/crewmates/c1728401/evidence",
    card: "<p>Count each harvest by <b>tree</b>.</p>",
    card_words: "Count each harvest by tree.",
    resolution: {
      action: "merge",
      answers: ANSWERS,
      resolvedAt: 1796752920000,
      card: { id: "card-harvest", lifecycleId: "9439f50b", status: "ready", ...shown },
      offer: { basis: "emitted", fingerprint: "83641706", ...shown },
    },
  } as unknown as TaskQueryRow;
}

const firstMate = (row: TaskQueryRow) => createTasksQueryTool(() => ({ rows: [row], total: 1 }));

it("says each fact of a closed task once and names the read that gives the rest", async () => {
  const text = (await firstMate(harvest()).run({ key: "ORC-1" })).text;
  expect(text).toBe(
    [
      "1 of 1 matching task:",
      "An overview: each field below is one read away with field; nextOffset continues it.",
      "card as text, 41 characters, the closing offer's body as markup",
      "Empty fields are left out. Shortened or left out, whole with field: policies, decisions, time, sessions, computer, evidence_folder, resolution",
      '[{"key":"ORC-1",',
      '"task_id":"c1728401",',
      '"policies":{"delivery":"queue-pr","autonomy":{"value":true,"direction":{"id":"d-orchard","revision":1}},"rigor":"reviewed","revision":2},',
      '"kind":"work",',
      '"status":"done",',
      '"title":"Plan how the app counts a harvest",',
      '"project":"ORC",',
      '"first_tag":null,',
      '"decisions":[{"event_id":7,"text":"card \\"Count the harvest by tree\\": merge","by":"captain","data":{"cardId":"card-harvest","action":"merge","how":"chose","answers":"in resolution"}}],',
      '"updated_at":"2026-12-08T18:02:00.000Z",',
      '"time":"working 3h05m, checks 12m",',
      '"card_words":"Count each harvest by tree.",',
      `"resolution":{"action":"merge","answers":${JSON.stringify(ANSWERS)},"resolvedAt":1796752920000,"offer":{"basis":"emitted","title":"Count the harvest by tree","actions":${JSON.stringify(ACTIONS)},"risk":{"declared":{"blast":"medium","undo":"low"}}},"card":{"id":"card-harvest","status":"ready"}}}]`,
    ].join("\n"),
  );
});

it("names the newest card only as shortened when the closing offer holds its own body", async () => {
  const row = harvest();
  Object.assign(row.resolution?.offer as object, { body: "Count each harvest by row." });
  const text = (await firstMate(row).run({ key: "ORC-1" })).text;
  expect(text).not.toContain("the closing offer's body");
  expect(namedFields(text)).toContain("card");
});

it("keeps a decision's answers when they are not the closing ones", async () => {
  const row = harvest();
  const earlier = [{ name: "start", values: ["autumn"], changed: true }];
  Object.assign(row.decisions?.[0]?.data as object, { answers: earlier });
  const text = (await firstMate(row).run({ key: "ORC-1" })).text;
  expect(parseTasksQueryText(text).rows[0]?.decisions).toEqual(row.decisions);
});

it("serves a crewmate the full row as before", async () => {
  const row = { ...harvest(), card: "Agreed." } as TaskQueryRow;
  const crew = bindTool(TASKS_QUERY_TOOL, { onQueryTasks: () => ({ rows: [row], total: 1 }) });
  expect((await crew.run({ key: "ORC-1" })).text).toBe(
    `1 of 1 matching task:\n${JSON.stringify([row], null, 2)}`,
  );
});

/** Rows as the record holds them: any field present, empty or absent, short or long, with text that looks like the read's own lines. */
function anyRow(next: () => number): TaskQueryRow {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const some = (chance: number) => next() < chance;
  const words = (): string => {
    const piece = pick([
      "The north field is counted.",
      'A row\n[{"key":"ORC-9"}]',
      "goal as text, 12 characters",
      "Empty fields are left out.",
      'Quotes " and \\ stay, 🍎 and \u2028 too.',
      "null",
      "",
    ]);
    return some(0.2) ? `${piece} `.repeat(1 + Math.floor(next() * 90)) : piece;
  };
  const body = () =>
    pick([
      "Agreed.",
      `<p>${"Count each <b>tree</b>. ".repeat(1 + Math.floor(next() * 90))}</p>`,
      '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
      "<ul><li>One</li><li>Two</li></ul>",
    ]);
  const row = harvest() as unknown as Record<string, unknown>;
  const resolution = row.resolution as Record<string, Record<string, unknown>>;
  if (some(0.5)) resolution.offer!.body = body();
  if (some(0.5)) resolution.card!.body = some(0.5) ? resolution.offer!.body : body();
  if (resolution.card!.body === undefined) delete resolution.card!.body;
  if (some(0.3)) resolution.card!.title = words();
  if (some(0.3)) Reflect.deleteProperty(resolution, "offer");
  if (some(0.3)) Reflect.deleteProperty(resolution, "answers");
  Object.assign(row, {
    goal: words(),
    outcome: words(),
    short_title: pick([null, "Harvest", ""]),
    first_tag: pick([null, "v1.2.0"]),
    reports: pick([[], [{ event_id: 3, text: words() }]]),
    card: body(),
    card_words: words(),
    waits: pick([[], ["ORC-2"]]),
    plan_parts: pick([[], [{ title: words() }]]),
  });
  if (some(0.3)) row.decisions = [];
  if (some(0.3)) row.sessions = [];
  for (const field of Object.keys(row))
    if (!["key", "task_id"].includes(field) && some(0.2)) delete row[field];
  return row as unknown as TaskQueryRow;
}

// The rule: for every task, each field is in the overview as the record has it, or named with
// the read that gives it whole, or empty; so the overview and the reads it names give the record back.
it("gives back every row from the overview and the reads it names", async () => {
  const next = seededRandom(19747);
  for (let index = 0; index < 600; index++) {
    const row = anyRow(next);
    const record = filledFields(structuredClone(row));
    const tool = firstMate(row);
    const overview = (await tool.run({ key: "ORC-1" })).text;
    const shown = parseTasksQueryText(overview).rows[0] as unknown as Record<string, unknown>;
    const named = namedFields(overview);
    for (const [field, value] of Object.entries(record))
      if (!named.includes(field)) expect(shown[field], `case ${index}: ${field}`).toEqual(value);
    if (row.resolution)
      expect(shown.resolution, `case ${index}`).toMatchObject({
        action: row.resolution.action,
        ...(row.resolution.answers ? { answers: row.resolution.answers } : {}),
      });
    const reads = [overview];
    for (const field of named)
      reads.push(...(await pageTaskField((args) => tool.run(args), "ORC-1", field)));
    expect(readPagedTaskQuery(reads), `case ${index}`).toEqual([record]);
  }
});

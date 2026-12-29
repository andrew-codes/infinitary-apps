/**
 * The list step's in-flight check (docs/outside-intake.md, "The list"): in-flight.mjs reads the
 * task record answers the list step saved with `infinitary-task-axi tasks ... > file` and names
 * the items live tasks marked `item:N` hold.
 * The intent is INF-13758: INF-13753's list grepped saved answers for `key:` lines, found no
 * in-flight task though 94 were live, and relisted 662 items. Every answer below has the shape
 * the command prints, with keys, statuses and items from the live record and goals cut to their
 * first lines.
 * What a finished step and a waiting task say of an item is INF-15909's approved plan, part
 * intake-send: a round lists items with news in the task record.
 */

import { describe, expect, it } from "vitest";
import { inFlightFrom, parseTaskAnswer } from "../scripts/intake/in-flight.mjs";

const answers = (files: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(files).map(([name, text]) => [name, parseTaskAnswer(text, name)]),
  );

const NONE = [
  "matching: 0",
  "tasks: 0 matching tasks",
  "help[1]: Run `infinitary-task-axi tasks --status live` to list open and active tasks",
].join("\n");

/**
 * Two asks and drafts follow-ups with the markers their proposer filed them with, and an idle picks
 * task, live but not `open`, that carries those of the asks follow-ups dropped into it.
 */
const MARKED_ROWS = [
  "shown: 3",
  "total: 3",
  "tasks[3]:",
  "  - key: INF-13649",
  "    status: open",
  "    title: Outside intake asks",
  '    waiting: "Waits for your Start · since Dec 14, 8:59 PM"',
  "    matching_markers[3]{marker}:",
  '      "item:1540"',
  '      "item:1541"',
  '      "item:1553"',
  "  - key: INF-13648",
  "    status: open",
  "    title: Outside intake drafts to send",
  '    waiting: "Waits for your Start · since Dec 14, 8:57 PM"',
  "    matching_markers[2]{marker}:",
  '      "item:1539"',
  '      "item:1540"',
  "  - key: INF-12293",
  "    status: idle",
  "    title: Outside intake picks",
  "    waiting: waiting on you",
  "    matching_markers[3]{marker,from}:",
  '      "item:803",INF-12159',
  '      "item:804",INF-12159',
  '      "item:768",INF-12128',
  "help[1]: Run `infinitary-task-axi tasks --key <KEY>` for a task's overview",
].join("\n");

const goal = (key: string, text: string) =>
  [
    "field: goal",
    "as: text",
    "offset: 1",
    `length: ${text.length}`,
    `value: ${JSON.stringify(text)}`,
    `help[1]: Run \`infinitary-task-axi tasks --key ${key}\` for the task overview`,
  ].join("\n");

const LISTS = { "tasks-items-1": NONE };

// INF-16593's approved plan, part intake-marker-in-flight: the list step reads the live tasks
// marked item:N, never titles or goals.
describe("in-flight.mjs, the items live intake tasks already hold", () => {
  it("names one list read first, of the live tasks marked with an item", () => {
    expect(inFlightFrom({}).reads).toEqual([
      {
        file: "tasks-items-1",
        command: "infinitary-task-axi tasks --status live --marker-prefix item: --limit 25",
      },
    ]);
  });

  it("holds the items the markers name, those carried from closed follow-ups too, with no other read", () => {
    const result = inFlightFrom(answers({ "tasks-items-1": MARKED_ROWS }));
    expect(result.reads).toEqual([]);
    expect(result.items).toEqual([768, 803, 804, 1539, 1540, 1541, 1553]);
    expect(result.tasks.map(({ key, items }) => ({ key, items }))).toEqual([
      { key: "INF-13649", items: [1540, 1541, 1553] },
      { key: "INF-13648", items: [1539, 1540] },
      { key: "INF-12293", items: [768, 803, 804] },
    ]);
  });

  // INF-13758: a list read as holding nothing relisted 662 items.
  it("refuses a list whose rows name no markers instead of holding nothing", () => {
    const unmarked = [
      "shown: 1",
      "total: 1",
      "tasks[1]{key,status,title,waiting}:",
      '  INF-13648,open,Outside intake drafts to send,"Waits for your Start · since Dec 14, 8:57 PM"',
    ].join("\n");
    expect(() => inFlightFrom(answers({ "tasks-items-1": unmarked }))).toThrow(
      "INF-13648's row in tasks-items holds no markers: read the list again",
    );
  });

  it("stops at the page where the finds holding the whole text end", () => {
    // INF-8383: after every task whose title or goal holds the text, a search lists the tasks
    // holding only some of its words, which can be most of the live record.
    const page = (snippet: string) =>
      [
        "shown: 2",
        "total: 944",
        "next: eyJjdXQiOiJkNzJkMDYyOSIsInNraXAiOjJ9",
        "tasks[2]:",
        "  - key: INF-15201",
        "    status: open",
        '    title: "Thank and close #1540"',
        "    match:",
        "      in: goal",
        '      snippet: "…by its section When the work ends, once merged…"',
        "  - key: INF-15202",
        "    status: open",
        '    title: "Thank and close #1541"',
        "    match:",
        "      in: goal",
        `      snippet: "${snippet}"`,
        "help[1]: Run `infinitary-task-axi tasks --key <KEY>` for a task's overview",
      ].join("\n");
    const files = (snippet: string) =>
      inFlightFrom(answers({ ...LISTS, "tasks-waiting-1": page(snippet) }), {
        waitingTasks: true,
      }).reads.map((read) => read.file);
    expect(files("…when the row's work stops, the spinner ends…")).toEqual([]);
    expect(files("…by its section When the work ends, once released…")).toEqual([
      "tasks-waiting-2",
    ]);
  });

  it("reads the next page a page names, and refuses a page whose read the app no longer keeps", () => {
    const token = "eyJjdXQiOiJkNzJkMDYyOS03MTA2LTQ4MTgtYjY1Yy1kODQ1MTE3MjMwOGQiLCJza2lwIjoyfQ";
    const first = MARKED_ROWS.replace("total: 3", `total: 40\nnext: ${token}`);
    expect(inFlightFrom(answers({ "tasks-items-1": first })).reads[0]).toEqual({
      file: "tasks-items-2",
      command: `infinitary-task-axi tasks --next ${token} --limit 25`,
    });
    const stale = answers({
      "tasks-items-1": first,
      "tasks-items-2":
        'result: "This list\'s earlier read is no longer retained. Read it again from its first page, without next."',
    });
    expect(() => inFlightFrom(stale)).toThrow(
      "tasks-items-2 holds no task list (This list's earlier read is no longer retained. Read it again from its first page, without next.): read it again from its first page",
    );
  });

  it("names items a finished step has news on, never one whose step merged", () => {
    const news = [
      "shown: 5",
      "total: 5",
      "tasks[5]{key,status,title,closed_reason,updated_at}:",
      '  INF-15101,done,Reproduce the blank card,answered,"2026-12-23T19:10:00.000Z"',
      '  INF-15102,done,Fix the frozen composer,merged,"2026-12-23T20:00:00.000Z"',
      '  INF-15103,done,Tidy the intake notes,answered,"2026-12-23T21:00:00.000Z"',
      // INF-17646: a welcomed bug's unstarted step is dropped, which must not list its issue again.
      '  INF-15104,dropped,Reproduce the slow list,,"2026-12-23T21:10:00.000Z"',
      '  INF-15105,done,Reproduce the wide sidebar,superseded,"2026-12-23T21:20:00.000Z"',
    ].join("\n");
    const newsSince = "2026-12-23T17:00:00Z";
    expect(inFlightFrom(answers(LISTS), { newsSince }).reads).toEqual([
      {
        file: "tasks-news-1",
        command: `infinitary-task-axi tasks --status closed --text "Outside request (#" --since ${newsSince} --limit 100`,
      },
    ]);
    const listed = { ...LISTS, "tasks-news-1": news };
    expect(inFlightFrom(answers(listed), { newsSince }).reads.map((read) => read.file)).toEqual([
      "goal-INF-15101",
      "goal-INF-15103",
    ]);
    const all = answers({
      ...listed,
      "goal-INF-15101": goal("INF-15101", "Outside request (#1602): the card stays blank."),
      "goal-INF-15103": goal("INF-15103", "Tidy the notes that name Outside request (#1603)."),
    });
    const result = inFlightFrom(all, { newsSince });
    expect(result.reads).toEqual([]);
    expect(result.news).toEqual([{ number: 1602, at: "2026-12-23T19:10:00.000Z" }]);
  });

  it("names the items live waiting tasks carry in their titles, and each task whose title names none", () => {
    const waiting = [
      "shown: 3",
      "total: 3",
      "tasks[3]{key,status,title}:",
      '  INF-15201,open,"Thank and close #1540 and #1541"',
      '  INF-15202,open,"Thank the reporter"',
      '  INF-15203,dropped,"Thank and close #1542"',
    ].join("\n");
    const result = inFlightFrom(answers({ ...LISTS, "tasks-waiting-1": waiting }), {
      waitingTasks: true,
    });
    expect(result.reads).toEqual([]);
    expect(result.waiting).toEqual([1540, 1541]);
    expect(result.unnamed).toEqual(["INF-15202"]);
  });

  it("leaves out a waiting task whose goal holds only some of the searched words", () => {
    // INF-16648: after its whole-text finds, a search now lists tasks holding only some of the
    // words, so a list that takes every row would name items nothing waits on.
    const row = (key: string, title: string, snippet: string) => [
      `  - key: ${key}`,
      "    status: open",
      `    title: "${title}"`,
      "    match:",
      "      in: goal",
      `      snippet: "${snippet}"`,
    ];
    const waiting = [
      "shown: 2",
      "total: 2",
      "tasks[2]:",
      ...row(
        "INF-15201",
        "Thank and close #1540",
        "…by its section When the work ends, once merged…",
      ),
      ...row(
        "INF-17904",
        "Fix the stuck row (#1602)",
        "…when the row's work stops, the spinner ends…",
      ),
    ].join("\n");
    const result = inFlightFrom(answers({ ...LISTS, "tasks-waiting-1": waiting }), {
      waitingTasks: true,
    });
    expect(result.reads).toEqual([]);
    expect(result.waiting).toEqual([1540]);
    expect(result.unnamed).toEqual([]);
  });

  it("refuses an answer the command refused", () => {
    expect(() =>
      parseTaskAnswer('error: "Unknown flag: --json"\ncode: VALIDATION_ERROR', "tasks-items-1"),
    ).toThrow("tasks-items-1 holds a refused read (Unknown flag: --json): read it again");
  });
});

// The approved plan's part for whose turn it is: the day's first round names each accepted item no
// open task holds (docs/outside-intake.md, "The list").
describe("in-flight.mjs, the accepted items no open task holds", () => {
  const UNHELD = [
    "columns[1]: item",
    "row_count: 2",
    "elapsed_ms: 198.91",
    "engine_cut: false",
    "rows[2]{item}:",
    "  371",
    "  1540",
  ].join("\n");
  const NONE_UNHELD =
    "columns[1]: item\nrow_count: 0\nelapsed_ms: 65.99\nengine_cut: false\nrows: 0 rows";

  it("asks the record about the accepted items alone, and only once given them", () => {
    const [read, ...others] = inFlightFrom(answers(LISTS), { accepted: [371, 1540] }).reads;
    expect(others).toEqual([]);
    expect(read!.file).toBe("tasks-unheld-1");
    expect(read!.command).toContain("json_each('[371,1540]')");
    for (const accepted of [null, []])
      expect(inFlightFrom(answers(LISTS), { accepted }).reads).toEqual([]);
  });

  it("names those the record found in no live task, less one a live task is marked with", () => {
    const from = (unheld: string) =>
      inFlightFrom(answers({ "tasks-items-1": MARKED_ROWS, "tasks-unheld-1": unheld }), {
        accepted: [371, 412, 1540],
      }).unheld;
    expect(from(UNHELD)).toEqual([371]);
    expect(from(NONE_UNHELD)).toEqual([]);
  });

  it("refuses an answer that holds no rows, so an unread record never reads as every item held", () => {
    expect(() =>
      inFlightFrom(answers({ ...LISTS, "tasks-unheld-1": "elapsed_ms: 3" }), { accepted: [371] }),
    ).toThrow("tasks-unheld-1 holds no rows");
  });
});

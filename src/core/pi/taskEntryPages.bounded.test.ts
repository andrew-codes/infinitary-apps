import { expect, it, vi } from "vitest";
import { renderAppToolReply } from "../axi/appToolCommands";
import type { TaskQueryRow } from "../tasks/taskQuery";
import { parseTaskEntries, TASK_ENTRIES_DEFAULT_CHARACTERS } from "./taskEntryPages";
import {
  createTasksQueryTool,
  LIST_PAGING_RESTART,
  parseTasksFieldPage,
  TASK_QUERY_PAGE_CHARACTERS,
} from "./taskTools";

// The 340 histories of both fields with 5 limits ran in under 10 s on a MacBook Pro.
vi.setConfig({ testTimeout: 60_000 });

// Intent: INF-17284, the approved plan's words - a by-key read of timeline or reports "honors
// --limit N: the newest N entries, newest first. With no limit it returns the newest entries that
// fit 8,000 characters and says how to read older ones." As rules:
// 1. following each page's `next` shows every entry of the first read's copy once, newest first,
//    and ends, whatever arrives meanwhile;
// 2. a page holds the limit asked for, or fewer only where one more would pass a page; with no
//    limit it stays within 8,000 characters, as the typed tool gives it and as a shell prints it,
//    unless its one entry alone is longer;
// 3. an entry's part left out for size is named, and the offset named beside it gives the entry,
//    on the first page and on every older one.
// Bounded check: every history of up to 4 entries, each short, past half the default page, past
// the default page or past a whole page, read as reports and as a timeline with no limit and with
// limits 1, 2, 3 and 100, with an entry arriving after every page; and 60 short entries, enough
// to fill a default page.

const PROSE = "The axis labels fit and the legend stays below the title. ";
const SIZES = [90, 4_500, 9_000, 60_000];
const LIMITS = [undefined, 1, 2, 3, 100];

const FIELDS = ["reports", "timeline"] as const;

type Report = {
  event_id: number;
  at: number;
  text: string;
  data?: { from: string; to: string; tags: string[] };
};

/** A history's entries differ in their parts, as a timeline's do, which a shell prints at more length. */
function report(id: number, chars: number): Report {
  return {
    event_id: id,
    at: 1798070000000 + id * 60_000,
    text: PROSE.repeat(Math.ceil(chars / PROSE.length)).slice(0, chars),
    ...(id % 2 === 0 ? { data: { from: "open", to: "active", tags: ["bug", "chart"] } } : {}),
  };
}

function printed(text: string, field: string): string {
  return renderAppToolReply(
    "infinitary-task-axi",
    "tasks",
    { kind: "answer", answer: { text } } as Parameters<typeof renderAppToolReply>[2],
    [],
    { params: { key: "INF-88", field }, toolName: "tasks" } as unknown as Parameters<
      typeof renderAppToolReply
    >[4],
  );
}

function histories(longest: number): number[][] {
  let grown: number[][] = [[]];
  const all: number[][] = [];
  for (let length = 1; length <= longest; length++) {
    grown = grown.flatMap((sizes) => SIZES.map((size) => [...sizes, size]));
    all.push(...grown);
  }
  return all;
}

function toolOver(reports: Report[], field: (typeof FIELDS)[number] = "reports") {
  const row = {
    key: "INF-88",
    task_id: "3f9d11ab",
    kind: "work",
    status: "active",
    title: "Check the chart preview",
    project: "INF",
    priority: 2,
    updated_at: "2026-12-23T18:00:00.000Z",
  } as TaskQueryRow;
  return createTasksQueryTool(() => ({
    rows: [{ ...row, [field]: [...reports] } as unknown as TaskQueryRow],
    total: 1,
  }));
}

it.each(FIELDS)(
  "shows every entry of %s once, newest first, across the pages each read names",
  async (field) => {
    let cutEntries = 0;
    let fullPages = 0;
    for (const sizes of [...histories(4), Array.from({ length: 60 }, () => 90)]) {
      for (const limit of LIMITS) {
        const saved = sizes.map((size, index) => report(index + 1, size));
        const live = [...saved];
        const tool = toolOver(live, field);
        const label = JSON.stringify({ field, sizes, limit });
        const seen: number[] = [];
        const asked = limit === undefined ? {} : { limit };
        let text = (await tool.run({ key: "INF-88", field, ...asked })).text;
        for (;;) {
          const page = parseTaskEntries(text);
          if (!page) throw new Error(`${label} is no page of entries: ${text.slice(0, 80)}`);
          const shown = page.entries as (Partial<Report> & { omitted?: string[] })[];
          expect(shown.length, label).toBeGreaterThan(0);
          expect(shown.length, label).toBeLessThanOrEqual(limit ?? saved.length);
          expect([page.from, page.to, page.total], label).toEqual([
            seen.length + 1,
            seen.length + shown.length,
            saved.length,
          ]);
          expect(Buffer.byteLength(text), label).toBeLessThanOrEqual(TASK_QUERY_PAGE_CHARACTERS);
          if (limit === undefined && shown.length > 1) {
            expect(text.length, label).toBeLessThanOrEqual(TASK_ENTRIES_DEFAULT_CHARACTERS);
            expect(printed(text, field).length, label).toBeLessThanOrEqual(
              TASK_ENTRIES_DEFAULT_CHARACTERS,
            );
          }
          if (limit !== undefined && page.to < saved.length && shown.length < limit) {
            // Short of the limit only where the next entry would pass a page or its shell's band.
            const next = saved[saved.length - page.to - 1]!;
            expect(text.length + JSON.stringify(next).length, label).toBeGreaterThan(29_000);
            fullPages++;
          }
          for (const entry of shown) {
            const whole = saved[saved.length - seen.length - 1]!;
            seen.push(entry.event_id!);
            if (!entry.omitted) {
              expect(entry, label).toEqual(whole);
              continue;
            }
            cutEntries++;
            expect(entry, label).not.toHaveProperty("text");
            const [, part, chars, offset] =
              /^(\w+) \((\d+) characters\): read this field with offset (\d+)$/.exec(
                entry.omitted[0]!,
              )!;
            expect([part, Number(chars)], label).toEqual([
              "text",
              JSON.stringify(whole.text).length,
            ]);
            const read = parseTasksFieldPage(
              (await tool.run({ key: "INF-88", field, offset: Number(offset) })).text,
            );
            expect(read?.text.startsWith(JSON.stringify(whole).slice(0, 2_000)), label).toBe(true);
          }
          live.push(report(live.length + 1, 90));
          if (!page.next) break;
          text = (await tool.run({ next: page.next })).text;
        }
        expect(seen, label).toEqual(saved.map(({ event_id }) => event_id).reverse());
      }
    }
    // The bound reaches entries longer than a page, and pages cut short of their limit.
    expect(cutEntries).toBeGreaterThan(0);
    expect(fullPages).toBeGreaterThan(0);
  },
);

it("answers a history with nothing in it, a limit beside an offset, and a next it no longer keeps", async () => {
  const empty = toolOver([]);
  expect((await empty.run({ key: "INF-88", field: "reports" })).text).toBe(
    "field reports, no entries",
  );
  const tool = toolOver([1, 2, 3].map((id) => report(id, 90)));
  const read = async (extra: object) =>
    (await tool.run({ key: "INF-88", field: "reports", ...extra })).text;
  expect(await read({ limit: 1, offset: 2 })).toMatch(/give one of them\.$/);
  // Both evening reads that gave the two gave offset 1 beside the limit they asked for.
  const newest = parseTaskEntries(await read({ limit: 1, offset: 1 }))!;
  expect([newest.from, newest.to, newest.total]).toEqual([1, 1, 3]);
  const next = parseTaskEntries(await read({ limit: 1 }))!.next!;
  // Its key and field may ride along, as a reader copies the whole call; another field may not.
  expect(parseTaskEntries(await read({ next }))?.from).toBe(2);
  expect((await tool.run({ key: "INF-88", field: "timeline", next })).text).toBe(
    "This next continues INF-88's reports; give it alone.",
  );
  for (let later = 0; later < 4; later++) await read({ limit: 1 });
  expect((await tool.run({ next })).text).toBe(LIST_PAGING_RESTART);
  expect(await read({ next })).toBe(LIST_PAGING_RESTART);
});

// INF-17524: one agent's read of a history of megabytes held the main thread, which every window
// and phone waits on, for as long as measuring and writing the whole of it took.
it("gives the turn back at least every eight entries of a long history, at a millisecond an entry", async () => {
  const entries = 400;
  const tool = toolOver(
    Array.from({ length: entries }, (_, index) => report(index + 1, 90)),
    "timeline",
  );
  let elapsed = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => ++elapsed);
  const turnsDuring = async (read: Promise<unknown>) => {
    let turns = 0;
    let reading = true;
    const beat = () => {
      turns++;
      if (reading) setImmediate(beat);
    };
    setImmediate(beat);
    await read;
    reading = false;
    return turns;
  };
  for (const asked of [{}, { limit: 100 }, { offset: 1 }]) {
    const turns = await turnsDuring(tool.run({ key: "INF-88", field: "timeline", ...asked }));
    expect(turns, JSON.stringify(asked)).toBeGreaterThanOrEqual(entries / 8);
  }
  clock.mockRestore();
});

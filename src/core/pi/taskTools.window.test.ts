import { decode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { SHELL_WHOLE_MAX_CHARACTERS } from "../axi/appToolAnswers";
import { renderAppToolReply } from "../axi/appToolCommands";
import { TASK_AXI_COMMAND } from "../axi/appToolRegistry";
import { UsageStore } from "../storage/usageStore";
import { seedTask } from "../tasks/seedTask";
import { queryTasksAsync } from "../tasks/taskQuery";
import { TaskService } from "../tasks/taskService";
import { createTasksQueryTool } from "./taskTools";
import { fitsWindowPage, packWindowPage, renderWindowTasks } from "./windowPages";

// INF-16678's approved plan, part review-window-reads: "a window read
// returns exactly the tasks ... inside it across page boundaries", each
// page within a size cap. The rule, in one sentence: following `next` from
// a window's first page to its last shows every task updated inside the
// window, both ends included, exactly once, newest first, and no other,
// even when tasks are updated or discarded while the pages are read.

/** A small seeded generator (mulberry32), so every run tries the same cases. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HOUR = 3_600_000;
const SINCE = Date.parse("2026-12-14T09:00:00.000Z");
const UNTIL = Date.parse("2026-12-21T09:00:00.000Z");
const MORE = /\nMore: read with next "([^"]*)" for the next page\.$/;

type Page = { heading: string; summary: boolean; keys: string[]; next?: string; text: string };

/** A window page as the crewmate reads it: heading, the first page's summary, rows, More. */
function readPage(text: string): Page {
  const more = MORE.exec(text);
  const body = more ? text.slice(0, more.index) : text;
  const lines = body.split("\n");
  const rowsAt = lines.findIndex((line) => line.startsWith("["));
  const rows = JSON.parse(lines.slice(rowsAt).join("\n")) as { key: string }[];
  return {
    heading: lines[0] ?? "",
    summary: lines[1]?.startsWith("summary: ") === true,
    keys: rows.map((row) => row.key),
    ...(more ? { next: more[1] } : {}),
    text,
  };
}

/** Every task updated from `since` to `until`, as a plain filter over what the test wrote. */
function expectedKeys(updated: Map<string, number>, keyOf: Map<string, string>): string[] {
  return [...updated]
    .filter(([, at]) => at >= SINCE && at <= UNTIL)
    .map(([id]) => keyOf.get(id) as string)
    .sort();
}

/** Newest first: each shown task updated no later than the one before, as the first page found them. */
function newestFirst(shown: string[], updated: Map<string, number>, keyOf: Map<string, string>) {
  const atOf = new Map([...updated].map(([id, at]) => [keyOf.get(id) as string, at]));
  return shown.every(
    (key, index) =>
      index === 0 || (atOf.get(key) ?? 0) <= (atOf.get(shown[index - 1] as string) ?? 0),
  );
}

function world() {
  const db = freshDatabase();
  let clock = SINCE;
  const tasks = new TaskService({ db, strict: true, now: () => clock });
  tasks.projects.ensureForRepo({ id: "infinitary", name: "Infinitary" }, "INF");
  const usage = new UsageStore(db);
  const tool = createTasksQueryTool((input) =>
    queryTasksAsync(tasks, input, undefined, undefined, undefined, {
      windowUsage: async (window) => usage.windowUsage(window),
    }),
  );
  const updated = new Map<string, number>();
  const keyOf = new Map<string, string>();
  const at = (moment: number) => {
    clock = moment;
  };
  const task = (id: string, moment: number, title = `Review the ${id} report`) => {
    at(moment);
    const record = seedTask(tasks, { id, title, repoId: "infinitary", status: "idle" });
    updated.set(id, (tasks.get(id) ?? record).updatedAt);
    keyOf.set(id, record.key ?? id);
  };
  const touch = (id: string, moment: number) => {
    at(moment);
    tasks.note(id, "A later check's result arrived.", { news: true });
    updated.set(id, tasks.get(id)?.updatedAt ?? moment);
  };
  const read = async (params: Record<string, unknown>) =>
    readPage((await tool.run(params as Parameters<typeof tool.run>[0])).text);
  return { db, tasks, usage, task, touch, read, updated, keyOf };
}

async function followPages(
  read: (params: Record<string, unknown>) => Promise<Page>,
  first: Record<string, unknown>,
  between?: (page: number, shown: readonly Page[]) => void,
): Promise<Page[]> {
  const pages = [await read(first)];
  for (let index = 1; pages.at(-1)?.next; index++) {
    between?.(index, pages);
    pages.push(await read({ next: pages.at(-1)?.next }));
    if (index > 500) throw new Error("the window's pages never ended");
  }
  return pages;
}

describe("a review window's task pages", () => {
  it("shows exactly the tasks updated inside the window, once each, newest first, across pages (seed 16693)", async () => {
    const next = seededRandom(16693);
    const CASES = 40;
    for (let run = 0; run < CASES; run++) {
      const { db, tasks, task, touch, read, updated, keyOf } = world();
      const gone = new Set<string>();
      try {
        const count = Math.floor(next() * 45);
        for (let index = 0; index < count; index++) {
          const roll = next();
          // The window's own ends, moments just outside them, and anywhere two days either side.
          const moment =
            roll < 0.08
              ? SINCE
              : roll < 0.16
                ? UNTIL
                : roll < 0.22
                  ? SINCE - 1
                  : roll < 0.28
                    ? UNTIL + 1
                    : roll < 0.4
                      ? SINCE + Math.floor(next() * 3) * HOUR
                      : SINCE - 48 * HOUR + Math.floor(next() * (UNTIL - SINCE + 96 * HOUR));
          task(`t${run}-${index}`, moment);
        }
        const want = expectedKeys(updated, keyOf);
        const before = new Map(updated);
        const limit = next() < 0.3 ? undefined : 1 + Math.floor(next() * 9);
        const ids = [...updated.keys()];
        const pages = await followPages(
          read,
          {
            since: new Date(SINCE).toISOString(),
            until: new Date(UNTIL).toISOString(),
            ...(limit !== undefined ? { limit } : {}),
          },
          // A task updated while the pages are read moves in the live order;
          // the window still shows each of its tasks once. A task discarded
          // while they are read shows no row, and the rest still show once.
          () => {
            const id = ids[Math.floor(next() * ids.length)];
            const roll = next();
            if (id && roll < 0.4) touch(id, UNTIL + HOUR);
            else if (id && roll < 0.55 && tasks.get(id)) {
              tasks.archive.discardFailedSpawn(id);
              gone.add(keyOf.get(id) as string);
            }
          },
        );
        const shown = pages.flatMap((page) => page.keys);
        expect(new Set(shown).size, `case ${run}`).toBe(shown.length);
        expect([...shown].sort(), `case ${run}`).toEqual(
          want.filter((key) => !gone.has(key) || shown.includes(key)),
        );
        expect(newestFirst(shown, before, keyOf), `case ${run}`).toBe(true);
        expect(pages[0]?.heading, `case ${run}`).toMatch(
          new RegExp(
            `^${want.length} tasks? updated from 2026-12-14T09:00:00.000Z to 2026-12-21T09:00:00.000Z`,
          ),
        );
        expect(pages[0]?.summary, `case ${run}`).toBe(true);
        expect(
          pages.slice(1).some((page) => page.summary),
          `case ${run}`,
        ).toBe(false);
        for (const page of pages) expect(fitsWindowPage(page.text), `case ${run}`).toBe(true);
      } finally {
        db.close();
      }
    }
  });

  it("keeps each page within the size cap when its rows would not fit one page", async () => {
    const { db, tasks, usage, task, read, updated, keyOf } = world();
    try {
      // Titles as long as a pasted report heading, each task run on several
      // models, so a hundred rows overflow one page.
      const models = [
        { provider: "anthropic", id: "claude-opus-5-5" },
        { provider: "anthropic", id: "claude-sonnet-5-6" },
        { provider: "openai-codex", id: "gpt-5.5-codex" },
        { provider: "xai", id: "grok-build-2" },
      ];
      for (let index = 0; index < 100; index++) {
        task(
          `long-${index}`,
          SINCE + index * HOUR,
          `Review the nightly audit of package versions and their changelogs ${"and release notes ".repeat(40)}${index}`,
        );
        for (const model of models)
          usage.record({
            taskId: `long-${index}`,
            model,
            at: SINCE + index * HOUR,
            usage: { input: 18_204 + index, output: 2_311, cacheRead: 120_448, cacheWrite: 9_876 },
          });
      }
      const want = expectedKeys(updated, keyOf);
      const idOf = new Map([...keyOf].map(([id, key]) => [key, id]));
      const gone = new Set<string>();
      const pages = await followPages(
        read,
        {
          since: new Date(SINCE).toISOString(),
          until: new Date(UNTIL).toISOString(),
          limit: 100,
        },
        // The task just past a full page's last row is discarded before the
        // next page reads it, so that page shows one row fewer than it read.
        (index, shown) => {
          const last = idOf.get(shown[index - 1]?.keys.at(-1) ?? "");
          const after = last ? `long-${Number(last.slice("long-".length)) - 1}` : undefined;
          if (!after || !tasks.get(after)) return;
          tasks.archive.discardFailedSpawn(after);
          gone.add(keyOf.get(after) as string);
        },
      );
      expect(pages.length).toBeGreaterThan(2);
      expect(gone.size).toBeGreaterThan(0);
      const shown = pages.flatMap((page) => page.keys);
      expect(new Set(shown).size).toBe(shown.length);
      expect([...shown].sort()).toEqual(want.filter((key) => !gone.has(key)));
      expect(newestFirst(shown, updated, keyOf)).toBe(true);
      for (const page of pages) expect(fitsWindowPage(page.text)).toBe(true);
      // A crewmate on commands reads each page through its shell, whose cut is the smaller band.
      for (const page of pages) {
        const printed = renderAppToolReply(
          TASK_AXI_COMMAND,
          "tasks",
          { kind: "answer", answer: { text: page.text } },
          [],
          { toolName: "tasks", params: { since: "7" } },
        );
        expect(printed.length).toBeLessThanOrEqual(SHELL_WHOLE_MAX_CHARACTERS);
        const shown = decode(printed) as { tasks: { key: string }[] };
        expect(shown.tasks.map((row) => row.key)).toEqual(page.keys);
      }
    } finally {
      db.close();
    }
  });

  // INF-17247's goal: a window read "holds the main thread under 50 ms per stretch". Each page
  // tried prints up to 100 rows for both readers, so two never share a turn of the event loop.
  it("tries each page in a turn of its own", async () => {
    let turn = 0;
    let beat = setImmediate(function next() {
      turn++;
      beat = setImmediate(next);
    });
    const drawn: number[] = [];
    try {
      const rows = Array.from({ length: 100 }, (_, index) => ({ key: `INF-${index}` }));
      const page = await packWindowPage(rows.length, (count) => {
        drawn.push(turn);
        return renderWindowTasks({
          window: { since: SINCE, until: UNTIL },
          total: 100,
          from: 0,
          rows: rows.slice(0, count),
        });
      });
      expect(page.count).toBe(100);
    } finally {
      clearImmediate(beat);
    }
    expect(drawn.length).toBeGreaterThan(1);
    expect(new Set(drawn).size).toBe(drawn.length);
  });

  it("refuses until without since, and since with a key, saying what passes", async () => {
    const { db, tool } = (() => {
      const made = world();
      const tool = createTasksQueryTool(() => {
        throw new Error("a refused window reads nothing");
      });
      return { db: made.db, tool };
    })();
    try {
      expect((await tool.run({ until: "1" })).text).toBe(
        "until ends a window that since starts; give since too.",
      );
      expect((await tool.run({ since: "7", key: "INF-1" })).text).toContain(
        "give them without key, field, projects or skip, and continue with next",
      );
      expect((await tool.run({ since: "last week" })).text).toContain(
        "is neither a number of days nor a time",
      );
    } finally {
      db.close();
    }
  });
});

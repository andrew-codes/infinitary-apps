import type { TaskBrowserFrame, TaskBrowserWatch } from "@shared/taskBrowser";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { type BrowserViewer, BrowserViews } from "./browserViews";
import type { PictureTimer } from "./pagePictures";

/**
 * Two rules of outside request #1382's approved plan, part 1, over every case
 * up to a bound (docs/task-browser.md, "Pictures for a small view"), on the
 * real views and browsers with a stand-in page.
 */

const clock: PictureTimer = (ms, fn) => {
  const handle = setTimeout(fn, ms);
  return () => clearTimeout(handle);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

async function twoPages() {
  const { browsers, pages } = harness({ timer: clock });
  for (const task of ["t1", "t2"])
    await Promise.all([
      browsers.forTask(task).navigate({ url: "http://localhost:5173/" }),
      vi.advanceTimersByTimeAsync(5_000),
    ]);
  const [one, two] = pages as [FakePage, FakePage];
  one.focused = { kind: "password" };
  two.focused = { kind: "password" };
  return {
    views: new BrowserViews(() => browsers, clock),
    pages: { t1: one, t2: two },
  };
}

function viewer() {
  const seen: TaskBrowserFrame[] = [];
  let go = (): void => undefined;
  const view: BrowserViewer = {
    show: (frame) => void seen.push(frame),
    onGone: (listener) => {
      go = listener;
    },
  };
  return { view, seen, gone: () => go() };
}

/** Every list of `length` picks from `all`. */
function* lists<T>(all: readonly T[], length: number): Generator<T[]> {
  if (length === 0) yield [];
  else for (const rest of lists(all, length - 1)) for (const next of all) yield [...rest, next];
}

// The rule: a page's pictures go only to a view that watches that page now,
// its field reading only to one that watches with options, and its still only
// to one whose options ask for it.
it("sends a page only to who watches it, after every three steps two views can take", async () => {
  const { views, pages } = await twoPages();
  const tasks = ["t1", "t2"] as const;
  const steps = ([0, 1] as const).flatMap((who) => [
    ...tasks.flatMap((task) =>
      (["plain", "paced", "still", "unwatch"] as const).map((does) => ({ who, task, does })),
    ),
    { who, task: "t1" as const, does: "gone" as const },
  ]);
  const options: Record<"plain" | "paced" | "still", TaskBrowserWatch | undefined> = {
    plain: undefined,
    paced: { everyMs: 100 },
    still: { everyMs: 100, still: true },
  };
  let cases = 0;
  for (const taken of lists(steps, 3)) {
    cases += 1;
    const viewers = [viewer(), viewer()] as const;
    const watching = [new Map<string, string>(), new Map<string, string>()] as const;
    for (const { who, task, does } of taken) {
      const { view, gone } = viewers[who];
      if (does === "gone") {
        gone();
        watching[who].clear();
      } else if (does === "unwatch") {
        views.unwatch(view, task);
        watching[who].delete(task);
      } else {
        views.watch(view, task, options[does]);
        watching[who].set(task, does);
      }
    }
    await vi.advanceTimersByTimeAsync(400);
    for (const { seen } of viewers) seen.length = 0;
    for (const task of tasks) {
      pages[task].stillAnswer = `still ${cases} of ${task}`;
      pages[task].paint(`${cases} of ${task}`);
    }
    await vi.advanceTimersByTimeAsync(400);
    for (const who of [0, 1] as const) {
      const got = viewers[who].seen
        .map(({ taskId, data, field, sharp }) => [taskId, data, field?.kind, sharp])
        .sort((a, b) => String(a).localeCompare(String(b)));
      const due = tasks
        .flatMap((task) => {
          const how = watching[who].get(task);
          if (!how) return [];
          if (how === "plain") return [[task, `${cases} of ${task}`, undefined, undefined]];
          const picture = [task, `${cases} of ${task}`, "password", undefined];
          if (how === "paced") return [picture];
          return [picture, [task, `still ${cases} of ${task}`, "password", true]];
        })
        .sort((a, b) => String(a).localeCompare(String(b)));
      expect(got, JSON.stringify(taken)).toEqual(due);
    }
    for (const { gone } of viewers) gone();
  }
  expect(cases).toBe(18 ** 3);
}, 60_000);

// The rule: a watch with options never gets two pictures closer than its
// interval, and always ends with the page's newest picture.
it("keeps the interval and ends on the newest, for every spacing of five pictures", async () => {
  const { views, pages } = await twoPages();
  let cases = 0;
  for (const everyMs of [100, 250])
    for (const writeMs of [0, 130])
      for (const gaps of lists([0, 40, 100, 260], 5)) {
        cases += 1;
        const started: number[] = [];
        const ended: number[] = [];
        let last = "";
        let gone = (): void => undefined;
        const view: BrowserViewer = {
          show: async (frame) => {
            started.push(Date.now());
            last = frame.data;
            if (writeMs) await new Promise<void>((resolve) => setTimeout(resolve, writeMs));
            ended.push(Date.now());
          },
          onGone: (listener) => {
            gone = listener;
          },
        };
        views.watch(view, "t1", { everyMs });
        // What the page drew for the last case comes first; it is a picture like any other.
        for (const [at, gap] of gaps.entries()) {
          await vi.advanceTimersByTimeAsync(gap);
          pages.t1.paint(`${cases}.${at}`);
        }
        await vi.advanceTimersByTimeAsync(1_500);
        const said = JSON.stringify({ everyMs, writeMs, gaps, started, ended });
        expect(last, said).toBe(`${cases}.4`);
        for (let at = 1; at < started.length; at += 1)
          expect((started[at] ?? 0) - (ended[at - 1] ?? 0), said).toBeGreaterThanOrEqual(everyMs);
        gone();
      }
  expect(cases).toBe(2 * 2 * 4 ** 5);
}, 60_000);

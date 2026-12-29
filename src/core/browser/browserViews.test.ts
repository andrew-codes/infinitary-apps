import type { TaskBrowserFrame, TaskBrowserWatch } from "@shared/taskBrowser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { workComputerBrowsers } from "../../../tests/helpers/workComputerBrowsers";
import { type BrowserViewer, BrowserViews } from "./browserViews";
import type { PictureTimer } from "./pagePictures";

/**
 * What each view of a task's page is sent (docs/task-browser.md, "Pictures
 * for a small view"; outside request #1382's approved plan, part 1): a phone
 * gets at most ten pictures a second, one sharp still of a resting page and
 * the focused field's kind, while a desktop window beside it keeps the
 * page's own stream. The rules that hold for every order of events are in
 * browserViews.bounded.test.ts.
 */

const PHONE: TaskBrowserWatch = { everyMs: 100, still: true };

const clock: PictureTimer = (ms, fn) => {
  const handle = setTimeout(fn, ms);
  return () => clearTimeout(handle);
};

function viewer() {
  const seen: (TaskBrowserFrame & { at: number })[] = [];
  let go = (): void => undefined;
  const view: BrowserViewer = {
    show: (frame) => void seen.push({ ...frame, at: Date.now() }),
    onGone: (listener) => {
      go = listener;
    },
  };
  return { view, seen, gone: () => go() };
}

/** The times between one picture and the next. */
const gaps = (seen: { at: number }[]): number[] =>
  seen.slice(1).map((frame, index) => frame.at - (seen[index]?.at ?? 0));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

async function opened() {
  const { browsers, pages } = harness({ timer: clock });
  await Promise.all([
    browsers.forTask("t1").navigate({ url: "http://localhost:5173/" }),
    vi.advanceTimersByTimeAsync(5_000),
  ]);
  return { browsers, page: pages[0] as FakePage, views: new BrowserViews(() => browsers, clock) };
}

/** A page that repaints 60 times a second, each picture its own. */
async function repaint(page: FakePage, ms: number): Promise<string[]> {
  const drawn: string[] = [];
  for (let at = 0; at < ms; at += 16) {
    drawn.push(`picture ${at}`);
    page.paint(`picture ${at}`);
    await vi.advanceTimersByTimeAsync(16);
  }
  return drawn;
}

describe("a small view beside a desktop window", () => {
  it("gets at most ten pictures a second while the window gets every one", async () => {
    const { page, views } = await opened();
    const phone = viewer();
    const desktop = viewer();
    views.watch(phone.view, "t1", PHONE);
    views.watch(desktop.view, "t1");
    const drawn = await repaint(page, 1_000);
    await vi.advanceTimersByTimeAsync(100);
    expect(desktop.seen.map((frame) => frame.data)).toEqual(drawn);
    expect(desktop.seen.every((frame) => !("field" in frame) && !("sharp" in frame))).toBe(true);
    expect(phone.seen.length).toBeGreaterThan(5);
    expect(Math.min(...gaps(phone.seen))).toBeGreaterThanOrEqual(100);
    expect(phone.seen.at(-1)?.data).toBe(drawn.at(-1));
  });

  it("gets one sharp still once the page rests, and no more for the same picture", async () => {
    const { page, views } = await opened();
    page.stillAnswer = "sharp";
    const phone = viewer();
    const desktop = viewer();
    views.watch(phone.view, "t1", PHONE);
    views.watch(desktop.view, "t1");
    page.paint("resting");
    await vi.advanceTimersByTimeAsync(1_000);
    // Taking the still makes Chrome draw the same picture again.
    page.paint("resting");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(phone.seen.map(({ data, sharp }) => ({ data, sharp }))).toEqual([
      { data: "resting", sharp: undefined },
      { data: "sharp", sharp: true },
    ]);
    expect(phone.seen[1]).toMatchObject({ width: 1280, height: 800 });
    expect(page.stills).toBe(1);
    expect(desktop.seen.map((frame) => frame.data)).toEqual(["resting", "resting"]);
  });

  it("asks for no still while the page keeps drawing, and drops one the page drew past", async () => {
    const { page, views } = await opened();
    page.stillAnswer = "sharp";
    const phone = viewer();
    views.watch(phone.view, "t1", PHONE);
    await repaint(page, 1_000);
    expect(page.stills).toBe(0);
    let answer = (_still: string): void => undefined;
    page.still = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    await vi.advanceTimersByTimeAsync(300);
    page.paint("moved on");
    answer("sharp of the older picture");
    page.still = async () => "sharp of the newer picture";
    await vi.advanceTimersByTimeAsync(1_000);
    const shown = phone.seen.map((frame) => frame.data);
    expect(shown).not.toContain("sharp of the older picture");
    expect(shown.slice(-2)).toEqual(["moved on", "sharp of the newer picture"]);
  });

  // The lab for #1382: a blinking text cursor alternates a resting page between two pictures.
  it("takes one still for each of the two pictures a blinking text cursor makes", async () => {
    const { page, views } = await opened();
    page.still = async () => {
      page.stills += 1;
      return `sharp ${page.stills}`;
    };
    const phone = viewer();
    views.watch(phone.view, "t1", PHONE);
    for (let blink = 0; blink < 10; blink += 1) {
      page.paint(blink % 2 ? "cursor on" : "cursor off");
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(page.stills).toBe(2);
    expect(phone.seen.slice(-2).map((frame) => frame.data)).toEqual(["sharp 1", "sharp 2"]);
  });

  it("says which kind of field has focus, and still sends pictures of a page that does not answer", async () => {
    const { page, views } = await opened();
    const phone = viewer();
    views.watch(phone.view, "t1", { everyMs: 100 });
    page.focused = { kind: "password", box: { x: 10, y: 20, width: 200, height: 30 } };
    page.paint("typing");
    await vi.advanceTimersByTimeAsync(200);
    page.focused = null;
    page.paint("left");
    await vi.advanceTimersByTimeAsync(200);
    page.field = () => new Promise(() => undefined);
    page.paint("stopped on a dialog");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(phone.seen.map(({ at: _at, ...frame }) => frame)).toEqual([
      {
        taskId: "t1",
        data: "typing",
        width: 1280,
        height: 800,
        field: { kind: "password", box: { x: 10, y: 20, width: 200, height: 30 } },
      },
      { taskId: "t1", data: "left", width: 1280, height: 800, field: null },
      { taskId: "t1", data: "stopped on a dialog", width: 1280, height: 800 },
    ]);
  });

  it("sends the page as it is now to a view that asks again, and keeps the room it gave the page", async () => {
    const { page, views } = await opened();
    const phone = viewer();
    views.watch(phone.view, "t1", { everyMs: 100 });
    views.size(phone.view, "t1", { width: 390, height: 640 });
    await vi.advanceTimersByTimeAsync(10);
    page.paint("resting");
    await vi.advanceTimersByTimeAsync(500);
    views.watch(phone.view, "t1", { everyMs: 200 });
    await vi.advanceTimersByTimeAsync(500);
    expect(phone.seen.map((frame) => frame.data)).toEqual(["resting", "resting"]);
    expect(page.size).toEqual({ width: 390, height: 640 });
    phone.gone();
    page.paint("unseen");
    await vi.advanceTimersByTimeAsync(500);
    expect(phone.seen).toHaveLength(2);
    expect(page.size).toEqual({ width: 1280, height: 800 });
  });

  // The page's own rule (docs/task-browser.md): a view that asks again is sent
  // the page as it is now, and the shortest interval any view asked for counts.
  it.each([
    { who: "the same view asks again", joins: false },
    { who: "a second view joins", joins: true },
  ])("sends the page now, not after the longer interval, when $who", async ({ joins }) => {
    const { page, views } = await opened();
    const slow = viewer();
    views.watch(slow.view, "t1", { everyMs: 60_000 });
    page.paint("first");
    await vi.advanceTimersByTimeAsync(1_000);
    page.paint("changed");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(slow.seen.map((frame) => frame.data)).toEqual(["first"]);
    const quick = joins ? viewer() : slow;
    const asked = Date.now();
    views.watch(quick.view, "t1", { everyMs: 100 });
    await vi.advanceTimersByTimeAsync(100);
    expect(quick.seen.at(-1)).toMatchObject({ data: "changed" });
    expect((quick.seen.at(-1)?.at ?? 0) - asked).toBeLessThanOrEqual(100);
    page.paint("later");
    await vi.advanceTimersByTimeAsync(100);
    expect(quick.seen.at(-1)?.data).toBe("later");
    // The view that asked for a minute between pictures still gets its own.
    if (joins) expect(slow.seen.map((frame) => frame.data)).toEqual(["first"]);
  });

  it("counts a shorter interval from the last picture, never from the asking", async () => {
    const { page, views } = await opened();
    const phone = viewer();
    views.watch(phone.view, "t1", { everyMs: 1_000 });
    page.paint("first");
    await vi.advanceTimersByTimeAsync(50);
    page.paint("changed");
    views.watch(phone.view, "t1", { everyMs: 200 });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(phone.seen.map((frame) => frame.data)).toEqual(["first", "changed"]);
    expect(gaps(phone.seen)).toEqual([200]);
  });
});

// Outside request #1382's plan: orders to a computer that runs work carry the
// same options, and one without the change sends its stream, paced at the home.
describe('a page on a computer that runs work (docs/task-browser.md, "On another computer")', () => {
  async function there(changes: string[]) {
    vi.useRealTimers();
    const world = await workComputerBrowsers({ url: "https://example.com/", changes });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    world.page.stillAnswer = "sharp";
    world.page.focused = { kind: "email" };
    const phone = viewer();
    const desktop = viewer();
    const views = new BrowserViews(() => world.home, clock);
    views.watch(phone.view, "t1", PHONE);
    views.watch(desktop.view, "t1");
    await vi.advanceTimersByTimeAsync(10);
    const drawn = await repaint(world.page, 1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    return { ...world, phone, desktop, drawn, views };
  }

  it("paces the phone's pictures there, with the field and the still, and streams to the window", async () => {
    const { page, phone, desktop, drawn, views } = await there(["paced-browser-pictures"]);
    expect(Math.min(...gaps(phone.seen))).toBeGreaterThanOrEqual(100);
    expect(phone.seen.every((frame) => frame.field?.kind === "email")).toBe(true);
    expect(phone.seen.slice(-2).map(({ data, sharp }) => ({ data, sharp }))).toEqual([
      { data: drawn.at(-1), sharp: undefined },
      { data: "sharp", sharp: true },
    ]);
    expect(desktop.seen.at(-1)?.data).toBe(drawn.at(-1));
    expect(desktop.seen.length).toBeGreaterThan(phone.seen.length);
    expect(desktop.seen.every((frame) => !("field" in frame) && !("sharp" in frame))).toBe(true);
    phone.gone();
    views.unwatch(desktop.view, "t1");
    await vi.advanceTimersByTimeAsync(10);
    expect(page.watcher).toBeUndefined();
  });

  it("paces a computer's plain stream at the home when it is without the change", async () => {
    const { page, phone, desktop, drawn } = await there([]);
    expect(phone.seen.length).toBeGreaterThan(5);
    expect(Math.min(...gaps(phone.seen))).toBeGreaterThanOrEqual(100);
    expect(phone.seen.at(-1)?.data).toBe(drawn.at(-1));
    expect(phone.seen.every((frame) => !("field" in frame) && !("sharp" in frame))).toBe(true);
    expect(desktop.seen.at(-1)?.data).toBe(drawn.at(-1));
    expect(page.stills).toBe(0);
  });
});

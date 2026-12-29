import { beforeEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import colors from "../../.claude/skills/infinitary-design/tokens/colors.css?raw";
import effects from "../../.claude/skills/infinitary-design/tokens/effects.css?raw";
import spacing from "../../.claude/skills/infinitary-design/tokens/spacing.css?raw";
import typography from "../../.claude/skills/infinitary-design/tokens/typography.css?raw";
import script from "../../src/renderer/src/plugins/builtin/observe/observe.frame.js?raw";
import html from "../../src/renderer/src/plugins/builtin/observe/observe.html?raw";
import {
  FIRSTMATE_SESSION_ID,
  type ObserveSessionDetail,
  type ObserveSessionSummary,
  type ObserveTurn,
  type ObserveUsageTotals,
} from "../../src/shared/observe";
import type { ReadName, ReadResult } from "../../src/shared/reads";
import { NOTES } from "./notesPanel";

/**
 * The Observe frame program and its stylesheet, the very text the app's own
 * panel imports, driven through its bridge contract in Chromium. Scroll
 * height, wrapping, resize, focus and node lifetime must be measured by a
 * layout engine, so these replaced the fake-DOM tests (docs/dev-observe.md).
 *
 * Each test draws the program in a frame of its own, as the app draws it in
 * a frame, so no test sees a document, listener or scroll another left.
 *
 * What the test publishes as the host has the Observe reads' own shapes
 * (`src/shared/observe.ts`, through `ReadResult`), so a session, turn or
 * usage field the host changes fails the typecheck here instead of leaving
 * the frame read a shape the host no longer sends (INF-2456, repairing the
 * hand-built stand-ins INF-2417's ledger found).
 */

const tokens = [colors, typography, spacing, effects].join("\n");
const main: ObserveSessionSummary = {
  id: FIRSTMATE_SESSION_ID,
  kind: "orchestrator",
  title: "First mate",
  taskId: "firstmate",
  repo: null,
  model: null,
  status: "streaming",
  startedAt: null,
  endedAt: null,
  usage: null,
  error: null,
  authFailure: false,
  backend: "pi",
  transcriptNote: null,
  routing: null,
};
const crew = (id: string): ObserveSessionSummary => ({
  ...main,
  id,
  taskId: id,
  title: `Crew ${id}`,
  kind: "crewmate",
});
const turns = (count: number): ObserveTurn[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `t${i}`,
    at: 1000 + i,
    kind: "assistant",
    text: `Message ${i}\n${"Wrapped evidence. ".repeat(i % 17)}`,
  }));
const detailOf = (session: ObserveSessionSummary, of: ObserveTurn[]): ObserveSessionDetail => ({
  ...session,
  turns: of,
  threads: [],
});

type Callback = (value: unknown) => void;
/** The frame's world as this test plays the host: each read's newest callback, and the one it replaced for a session. */
type ObserveWindow = Window & {
  inf: unknown;
  callbacks: Record<string, Callback>;
  oldDetail: Callback | undefined;
};

let frame: HTMLIFrameElement;
const view = () => frame.contentWindow as ObserveWindow;
const doc = () => frame.contentDocument as Document;
const one = (selector: string) => doc().querySelector<HTMLElement>(selector);
const scroller = () => one("[data-observe-transcript]") as HTMLElement;
const list = () => one("[data-observe-session-list]") as HTMLElement;
const words = (element: Element | null) => (element?.textContent ?? "").replace(/\s+/g, " ");

/** Windowing measures newly mounted rows, then fills the corrected range. */
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await new Promise((done) => view().requestAnimationFrame(done));
}

async function publish<N extends ReadName>(read: N, value: ReadResult<N>): Promise<void> {
  view().callbacks[read]?.(value);
  await settle();
}

function size(width: number, height: number): void {
  frame.style.width = `${width}px`;
  frame.style.height = `${height}px`;
}

/** Whether any of `element` shows in the frame's viewport, clipped by its scrollers, as an intersection observer reads it. */
function inViewport(element: Element | null | undefined): Promise<boolean> {
  if (!element) return Promise.resolve(false);
  return new Promise((done) => {
    const observer = new (view() as unknown as typeof globalThis).IntersectionObserver(
      ([entry]) => {
        observer.disconnect();
        done((entry?.intersectionRatio ?? 0) > 0);
      },
    );
    observer.observe(element);
  });
}

function transcriptRow(text: string): HTMLElement | undefined {
  return [...scroller().querySelectorAll<HTMLElement>("[data-observe-turn]")].find((row) =>
    words(row).includes(text),
  );
}

function visibleAnchor() {
  const el = scroller();
  const top = el.getBoundingClientRect().top;
  const row = [...el.querySelectorAll<HTMLElement>("[data-window-id]")].find(
    (row) => row.getBoundingClientRect().bottom > top,
  );
  return { id: row?.dataset.windowId, offset: (row?.getBoundingClientRect().top ?? 0) - top };
}

beforeEach(async () => {
  frame?.remove();
  frame = document.createElement("iframe");
  frame.style.border = "0";
  frame.srcdoc = `<!doctype html><style>${tokens}\n* { box-sizing: border-box; } body { margin: 0; font-family: var(--font-ui); background: var(--bg-0); color: var(--fg-1); }</style>${html}`;
  const loaded = new Promise((done) => frame.addEventListener("load", done, { once: true }));
  size(1000, 650);
  document.body.replaceChildren(frame);
  await loaded;
  const win = view();
  win.callbacks = {};
  win.inf = {
    subscribe(read: string, _args: unknown, onNext: Callback) {
      if (read === "observe.session") win.oldDetail = win.callbacks[read];
      win.callbacks[read] = onNext;
      return { ready: Promise.resolve(), unsubscribe: async () => {} };
    },
  };
  const program = doc().createElement("script");
  program.textContent = script;
  doc().body.append(program);
  await publish("observe.sessions", [main]);
});

test("follows the live bottom, keeps the reader's place through updates, and follows again only at the bottom", async () => {
  const history = turns(1000);
  await publish("observe.session", detailOf(main, history));
  await expect.poll(() => inViewport(transcriptRow("Message 999"))).toBe(true);
  await publish("observe.live", {
    id: main.id,
    text: "streaming answer",
    tools: [{ callId: "c1", toolName: "emit_card" }],
  });
  await expect.poll(() => inViewport(transcriptRow("streaming answer"))).toBe(true);
  // The reader scrolls up into history; what they read stays in view while
  // the answer grows and new turns land below.
  scroller().scrollTop = scroller().scrollHeight / 2;
  await settle();
  const { id } = visibleAnchor();
  await publish("observe.live", {
    id: main.id,
    text: "streaming answer with many more lines\n".repeat(30),
    tools: [],
  });
  await publish(
    "observe.session",
    detailOf(main, [...history, ...turns(2).map((t) => ({ ...t, id: `new-${t.id}` }))]),
  );
  await expect.poll(() => inViewport(one(`[data-window-id="${id}"]`))).toBe(true);
  // Back at the bottom, the live answer is followed again.
  scroller().scrollTop = scroller().scrollHeight;
  await settle();
  await publish("observe.live", { id: main.id, text: "finished answer", tools: [] });
  await expect.poll(() => inViewport(transcriptRow("finished answer"))).toBe(true);
});

test("keeps the reading anchor on resize, replaces history on compaction, and ignores an old session's late response", async () => {
  await publish("observe.session", detailOf(main, turns(1500)));
  scroller().scrollTop = scroller().scrollHeight / 2;
  await settle();
  const before = visibleAnchor();
  size(800, 600);
  await settle();
  const after = visibleAnchor();
  expect(after.id).toBe(before.id);
  await publish(
    "observe.session",
    detailOf(main, [{ id: "compact", kind: "compaction", at: 1000, text: "Compacted history" }]),
  );
  await expect.poll(() => words(scroller())).toContain("Compacted history");
  expect(doc().querySelectorAll("[data-observe-turn]")).toHaveLength(1);
  await publish("observe.sessions", [main, crew("other")]);
  // Switch while a replacement of the OLD transcript is queued for paint.
  // No old node or late read may survive under the new session's header.
  view().callbacks["observe.session"]?.(detailOf(main, turns(10)));
  one('[data-observe-session="other"]')?.click();
  await settle();
  await expect.poll(() => words(scroller())).toContain("Loading the transcript");
  view().oldDetail?.(detailOf(main, turns(10)));
  await expect.poll(() => words(scroller())).not.toContain("Message");
  await publish("observe.session", detailOf(crew("other"), []));
  await expect.poll(() => words(scroller())).toContain("No turns recorded yet");
  expect(scroller().querySelectorAll("[data-observe-turn]")).toHaveLength(0);
});

test("keeps the visible crew in view across prepends, and the keyboard reaches crew rows offscreen", async () => {
  const fleet = Array.from({ length: 500 }, (_, i) => crew(String(i)));
  await publish("observe.sessions", [main, ...fleet]);
  list().scrollTop = list().scrollHeight / 2;
  await settle();
  const top = list().getBoundingClientRect().top;
  const read = [...list().querySelectorAll("[data-observe-session]")]
    .find((row) => row.getBoundingClientRect().bottom > top)
    ?.getAttribute("data-observe-session");
  await publish("observe.sessions", [main, crew("new"), ...fleet]);
  // A crewmate joining above leaves the row the reader was at in view.
  const current = () => one(`[data-observe-session="${read}"]`);
  await expect.poll(() => inViewport(current())).toBe(true);
  current()?.focus();
  await expect.poll(() => doc().activeElement === current()).toBe(true);
  await userEvent.keyboard("{End}");
  await settle();
  await expect.poll(() => doc().activeElement?.getAttribute("data-observe-session")).toBe("499");
  // Select, then navigate in the SAME frame. The explicit Home must win
  // over the selected-row update's queued reading anchor in the crew group.
  const last = one('[data-observe-session="499"]') as HTMLButtonElement;
  last.click();
  // A key event of the frame's own realm, as the frame's own key would be.
  const { KeyboardEvent: FrameKeyboardEvent } = view() as unknown as typeof globalThis;
  last.dispatchEvent(new FrameKeyboardEvent("keydown", { key: "Home", bubbles: true }));
  await expect.poll(() => words(one("[data-observe-detail-header]"))).toContain("Crew 499");
  await settle();
  await expect
    .poll(() => doc().activeElement?.getAttribute("data-observe-session"))
    .toBe(FIRSTMATE_SESSION_ID);
});

test("unchanged pushes and unrelated summary changes leave the reader's text selection intact", async () => {
  const detail = detailOf(main, turns(1200));
  await publish("observe.session", detail);
  scroller().scrollTop = 0;
  await settle();
  const first = one("[data-observe-turn-text]") as HTMLElement;
  const range = doc().createRange();
  range.selectNodeContents(first);
  view().getSelection()?.removeAllRanges();
  view().getSelection()?.addRange(range);
  const selected = view().getSelection()?.toString();
  expect(selected).not.toBe("");
  for (let i = 0; i < 3; i++) {
    await publish("observe.sessions", [main, { ...crew("one"), title: `Changed ${i}` }]);
    await publish("observe.session", detail);
  }
  expect(view().getSelection()?.toString()).toBe(selected);
});

test("discloses category and price coverage without turning ledger rows into turns", async () => {
  const recorded: NonNullable<ObserveUsageTotals["models"]>[number] = {
    provider: "test",
    model: "historical",
    attribution: "historical",
    input: 47,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    cost: 0.000001,
    records: 3,
    priced: 1,
    reported: { input: 2, output: 1, cacheRead: 0, cacheWrite: 3 },
  };
  const usage: ObserveUsageTotals = {
    input: 47,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    cost: 0.000001,
    turns: 3,
    records: 3,
    priced: 1,
    reported: { input: 2, output: 1, cacheRead: 0, cacheWrite: 3 },
    models: [recorded],
  };
  const modelRows = () =>
    doc().querySelectorAll("[data-observe-detail-header] [data-observe-model-usage] > div");
  const modelChip = () => words(one("[data-observe-detail-header] [data-model-chip]"));
  const session: ObserveSessionSummary = { ...main, model: "test/transcript", usage };
  await publish("observe.sessions", [session]);
  await publish("observe.session", detailOf(session, []));
  const header = () => words(one("[data-observe-detail-header]"));
  const row = () => words(one(`[data-observe-session="${FIRSTMATE_SESSION_ID}"]`));
  for (const region of [header, row]) {
    await expect.poll(region).toContain("47 in (2/3 records)");
    expect(region()).toContain("0 out (1/3 records)");
    expect(region()).toContain("Not available cache read");
    expect(region()).toContain("0 cache write");
    expect(region()).toContain("Estimated <$0.0001 (1/3 records priced)");
    expect(region()).toContain("3 usage records");
    expect(region()).not.toContain("3 turns");
  }
  expect(modelChip()).toBe("Session model: test/transcript");
  expect(modelRows()).toHaveLength(1);
  expect(header()).toContain("test/historical (historical label; may combine models)");
  // One Claude reply served by two models, and a classifier's own record.
  const mixed: ObserveSessionSummary = {
    ...main,
    model: "anthropic-claude/opus",
    usage: {
      ...usage,
      models: [
        {
          ...recorded,
          provider: "anthropic-claude",
          model: "haiku",
          attribution: "served",
        },
        {
          ...recorded,
          provider: "anthropic-claude",
          model: "opus",
          attribution: "served",
        },
        { ...recorded, provider: "openai-codex", model: "luna", attribution: "requested" },
      ],
    },
  };
  await publish("observe.sessions", [mixed]);
  await publish("observe.session", detailOf(mixed, []));
  await expect.poll(modelRows).toHaveLength(3);
  expect(modelChip()).toBe("Session model: anthropic-claude/opus");
  const unknown: ObserveSessionSummary = {
    ...main,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      cost: 0,
      turns: 1,
      records: 1,
      priced: 0,
      reported: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    },
  };
  await publish("observe.sessions", [unknown]);
  await publish("observe.session", detailOf(unknown, []));
  await expect.poll(header).toContain("Not available in");
  expect(header()).toContain("Estimated Not available (0/1 records priced)");
  expect(header()).not.toContain("$0.0000");
  expect(one("[data-observe-detail-header] [data-model-chip]")).toBeNull();
  // An older producer has no coverage facts. Never infer completeness from its numeric zeroes.
  const legacy: ObserveSessionSummary = {
    ...main,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 3 },
  };
  await publish("observe.sessions", [legacy]);
  await publish("observe.session", detailOf(legacy, []));
  await expect.poll(header).toContain("coverage unknown");
  expect(header()).toContain("Usage record count unavailable");
  expect(header()).not.toContain("3 turns");
});

// The captain's ask: long crewmate sessions pay again to re-read their conversation.
test("shows a session's requests by kind and its re-reads after a pause by what woke the task", async () => {
  const session = crew("long-task");
  const at = new Date(2026, 10, 29, 18, 41, 2).getTime();
  const record = (input: number, cacheRead: number | undefined, cost?: number) => ({
    records: 1,
    input,
    output: 600,
    cacheRead: cacheRead ?? 0,
    cacheWrite: 0,
    reported: { input: 1, output: 1, cacheRead: cacheRead === undefined ? 0 : 1, cacheWrite: 0 },
    priced: cost === undefined ? 0 : 1,
    ...(cost === undefined ? {} : { cost }),
  });
  await publish("observe.sessions", [main, session]);
  doc().querySelector<HTMLElement>('[data-observe-session="long-task"]')?.click();
  await publish("observe.session", {
    ...detailOf(session, []),
    requests: {
      kinds: [
        {
          kind: "summary",
          records: 1,
          input: 96_000,
          output: 4_000,
          cacheRead: 0,
          cacheWrite: 0,
          reported: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
          priced: 1,
          cost: 0.25,
        },
        {
          kind: "turn",
          records: 14,
          input: 233_000,
          output: 9_000,
          cacheRead: 762_000,
          cacheWrite: 0,
          reported: { input: 14, output: 14, cacheRead: 12, cacheWrite: 0 },
          priced: 0,
        },
        // A model the person listed as free.
        { kind: "unmarked", ...record(1_200, 0, 0) },
      ],
      rereadsBy: [
        { wokenBy: "checks-finished", possible: false, ...record(82_000, 0, 0.00004) },
        { wokenBy: null, possible: false, ...record(26_000, undefined) },
        { wokenBy: "card-choice", possible: true, ...record(150_000, 0) },
      ],
      rereads: [
        {
          at,
          pauseMs: 14 * 60_000,
          wokenBy: "checks-finished",
          possible: false,
          ...record(82_000, 0, 0.00004),
        },
        {
          at: at - 3_600_000,
          pauseMs: 65 * 60_000,
          wokenBy: null,
          possible: false,
          ...record(26_000, undefined),
        },
        {
          at: at - 7_200_000,
          pauseMs: 9 * 60_000,
          wokenBy: "card-choice",
          possible: true,
          ...record(150_000, 0),
        },
      ],
    },
  });
  const requests = () => words(one("[data-observe-requests]"));
  await expect
    .poll(requests)
    .toContain(
      "turn · 233.0k in · 9.0k out · 762.0k cache read (12/14 requests) · Not available cache write · Estimated Not available (0/14 requests priced) · 14 requests",
    );
  expect(requests()).toContain(
    "summary · 96.0k in · 4.0k out · Not available cache read · Not available cache write · Estimated $0.2500 (1/1 requests priced) · 1 request",
  );
  expect(requests()).toContain("Requests by kind (unmarked: request kind not recorded):");
  expect(requests()).toContain(
    "unmarked · 1.2k in · 600 out · 0 cache read · Not available cache write · Estimated $0.0000 (1/1 records priced)",
  );
  expect(requests()).toContain("Re-reads after a pause: 2, by what woke the task:");
  expect(requests()).toContain(
    "checks-finished · 82.0k in · 600 out · 0 cache read · Not available cache write · Estimated <$0.0001 (1/1 requests priced)",
  );
  expect(requests()).toContain("wake not recorded · 26.0k in · 600 out · Not available cache read");
  expect(requests()).toContain("18:41:02 · after 14m · checks-finished · 82.0k in");
  expect(requests()).toContain("after 1h 5m · wake not recorded");
  // A re-read judged against an assumed cache lifetime is counted apart, as possible.
  expect(requests()).toContain(
    "1 possible re-read after a pause (the model lists no cache lifetime; five minutes assumed), by what woke the task:",
  );
  expect(requests()).toContain("card-choice · 150.0k in");
  expect(requests()).toContain("16:41:02 · possible · after 9m · card-choice");
});

test("keeps the transcript in view beside a session's twenty newest re-reads, whose lines the keyboard scrolls", async () => {
  size(900, 600);
  const session = crew("long-task");
  const at = new Date(2026, 10, 29, 18, 41, 2).getTime();
  const reread = (i: number) => ({
    records: 1,
    input: 150_000,
    output: 600,
    cacheRead: 0,
    cacheWrite: 0,
    reported: { input: 1, output: 1, cacheRead: 1, cacheWrite: 0 },
    priced: 0,
    wokenBy: `wake-${i}`,
    possible: false,
  });
  await publish("observe.sessions", [main, session]);
  doc().querySelector<HTMLElement>('[data-observe-session="long-task"]')?.click();
  await publish("observe.session", {
    ...detailOf(session, turns(40)),
    requests: {
      kinds: [],
      rereadsBy: Array.from({ length: 20 }, (_, i) => reread(i)),
      rereads: Array.from({ length: 20 }, (_, i) => ({
        at: at - i * 3_600_000,
        pauseMs: 14 * 60_000,
        ...reread(i),
      })),
    },
  });
  const header = one("[data-observe-header-scroll]") as HTMLElement;
  await expect.poll(() => header.scrollHeight > header.clientHeight).toBe(true);
  // The transcript keeps most of the pane, beside the header's own scroll.
  expect(scroller().clientHeight).toBeGreaterThan(200);
  await expect.poll(() => inViewport(transcriptRow("Message 39"))).toBe(true);
  header.focus();
  await expect.poll(() => doc().activeElement === header).toBe(true);
  await userEvent.keyboard("{PageDown}");
  await expect.poll(() => header.scrollTop).toBeGreaterThan(0);
});

// Outside issue #2052: Observe names an added panel's maker as its header does, and none as none.
test("says who made an added panel, and only that it was added when it names no maker", async () => {
  await publish("personal.mounts", {
    extensions: [
      { ...NOTES, id: "mine" },
      { ...NOTES, id: "nameless", source: "installed" },
      { ...NOTES, id: "named", source: "installed", by: "Acme" },
    ],
  });
  const badges = (id: string) => words(one(`[data-observe-mount="${id}"] .row-badges`));
  expect(badges("mine")).not.toContain("added");
  expect(badges("nameless")).toMatch(/added$/);
  expect(badges("named")).toMatch(/added · Acme$/);
});

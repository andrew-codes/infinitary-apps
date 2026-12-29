import { PageFeed } from "@core/browser/pagePictures";
import type { HostPageEvents } from "@core/host";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  AskGrants,
  type ProtocolPage,
  protocolCommands,
  protocolMessage,
  protocolState,
  screencast,
} from "./pageProtocol";

/**
 * One rule of docs/task-browser.md, "Pictures for a small view" (outside
 * request #1382's approved plan, part 1: "one sharp still once the page
 * rests"), over every case up to a bound, on the real feed and the real still
 * with a stand-in for the browser. INF-20325: a phone got one still twice,
 * both when the still was taken before the stream showed a page that loaded
 * slowly and when the stream caught the still's own drawing as the page's.
 */

const SIZE = { width: 1280, height: 800 };
/** The two frames a still waits for once it was taken. */
const FRAMES_MS = 30;
/** Between the browser having a frame and its picture being sent, stream stopped or not. */
const ENCODE_MS = 10;

type Timing = {
  /** Between a change of the page and its drawing. */
  drawMs: number;
  /** How long a screenshot takes. */
  shotMs: number;
  /** Between the stream's start and the first drawing it catches. */
  streamMs: number;
  /** Between a drawing the stream catches and the browser having the frame. */
  frameMs: number;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const after = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A page watched by a phone, in a browser that answers as the ones recorded
 * for INF-20325 did: a screenshot draws whatever the page holds by then at its
 * own scale, a stream running meanwhile catches that drawing, and each frame
 * is sized as the page is once the browser has it, not as it was drawn.
 */
function watchedPage({ drawMs, shotMs, streamMs, frameMs }: Timing) {
  let holds = "first";
  let drawn = "first";
  let stream = 0;
  let running = false;
  let shots = 0;
  const caught = async (): Promise<void> => {
    const [data, by] = [shots > 0 ? `${drawn} at the still's scale` : drawn, stream];
    if (!running) return;
    await after(frameMs);
    if (!running || by !== stream) return;
    const scale = shots > 0 ? 2 : 1;
    await after(ENCODE_MS);
    protocolMessage(shared, state, "Page.screencastFrame", {
      data,
      sessionId: stream,
      metadata: { deviceWidth: SIZE.width * scale, deviceHeight: SIZE.height * scale },
    });
  };
  const answer = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    if (method === "Page.startScreencast") {
      running = true;
      const started = stream;
      void after(streamMs).then(() => {
        if (started === stream) void caught();
      });
    }
    if (method === "Page.stopScreencast") {
      running = false;
      stream += 1;
    }
    if (method === "Page.getLayoutMetrics") return { cssVisualViewport: { pageX: 0, pageY: 0 } };
    if (method === "Page.captureScreenshot") {
      shots += 1;
      await after(shotMs / 2);
      drawn = holds;
      void caught();
      const data = `sharp ${drawn}`;
      await after(shotMs / 2);
      shots -= 1;
      void after(FRAMES_MS / 2).then(caught);
      return { data };
    }
    if (String(params.expression).includes("requestAnimationFrame")) await after(FRAMES_MS);
    return {};
  };
  const shared: ProtocolPage = {
    sendTo: async <T>(method: string, params: Record<string, unknown> = {}) =>
      (await answer(method, params)) as T,
    events: new Proxy({} as HostPageEvents, { get: () => () => undefined }),
    onRefused: () => undefined,
    allow: () => false,
    grants: new AskGrants(async () => undefined),
    alive: () => true,
    url: () => "https://shop.example/",
    clipboard: {
      readText: () => "",
      keep: () => undefined,
      clear: () => undefined,
      empty: () => true,
    },
  };
  const state = protocolState(shared, SIZE);
  const send = <T>(method: string, params?: Record<string, unknown>) =>
    shared.sendTo<T>(method, params);
  const got: string[] = [];
  const feed = new PageFeed(
    {
      watch: (onFrame) => {
        state.watcher = onFrame;
        screencast(send, state);
        return () => {
          state.watcher = undefined;
        };
      },
      still: protocolCommands(shared, state).still,
      field: async () => null,
    },
    () => ({ plain: false, paced: { everyMs: 100, still: true } }),
    (picture) => void got.push(picture.still ?? picture.data),
    (ms, fn) => {
      const handle = setTimeout(fn, ms);
      return () => clearTimeout(handle);
    },
  );
  return {
    got,
    end: () => feed.end(),
    change: (to: string) => {
      holds = to;
      setTimeout(() => {
        if (holds !== to || drawn === to) return;
        drawn = to;
        void caught();
      }, drawMs);
    },
  };
}

// The rule: a page gets its sharp still once, after its own ordinary picture,
// whenever it changed around the still of the page before it.
it("sends each page's still once and after that page's picture, for every moment a page changes twice", async () => {
  let cases = 0;
  for (const drawMs of [16, 120, 300])
    for (const shotMs of [40, 160])
      for (const streamMs of [4, 100, 600])
        for (let first = 0; first <= 600; first += 20)
          for (const gap of [40, 200, 360, 520, 5_000])
            for (const frameMs of [4, 60]) {
              cases += 1;
              const timing = { drawMs, shotMs, streamMs, frameMs };
              const page = watchedPage(timing);
              await vi.advanceTimersByTimeAsync(streamMs + first);
              page.change("second");
              await vi.advanceTimersByTimeAsync(gap);
              page.change("third");
              await vi.advanceTimersByTimeAsync(5_000);
              page.end();
              const said = JSON.stringify({ ...timing, first, gap, got: page.got });
              expect(page.got.slice(-2), said).toEqual(["third", "sharp third"]);
              expect(new Set(page.got).size, said).toBe(page.got.length);
              for (const [at, picture] of page.got.entries()) {
                expect(picture, said).not.toContain("still's scale");
                if (picture.startsWith("sharp "))
                  expect(`sharp ${page.got[at - 1]}`, said).toBe(picture);
              }
            }
  expect(cases).toBe(3 * 2 * 3 * 31 * 5 * 2);
}, 60_000);

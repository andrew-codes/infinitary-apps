import { EventEmitter } from "node:events";
import type { HostPageEvents } from "@core/host";
import type { BrowserWindow } from "electron";
import { describe, expect, it } from "vitest";
import { OpeningWindows } from "./openingWindows";
import {
  AskGrants,
  type ProtocolPage,
  prepareProtocolPage,
  protocolMessage,
  protocolState,
} from "./pageProtocol";

/**
 * Intent, INF-20197: in the built-in engine "a page that opens a window goes
 * on only once that window has its page guard", and the wait ends when the
 * opened window closes or fails; the page hears that it may have the window
 * before it goes on; Chrome holds each new window itself, and its pages are
 * never stopped.
 *
 * What a page tells of the window it opened, its stop and what becomes of each
 * window reach the host as separate events, so every order of them runs
 * through the host's own page and window wait. The window is a stand-in with
 * Electron's own events; the engine itself is in
 * `tests/e2e/task-browser-opened-window.spec.ts`.
 */

const ENDINGS = ["guarded", "closed", "process gone"] as const;
type Ending = (typeof ENDINGS)[number];
type Step =
  | { do: "open" | "end"; window: number }
  | { do: "tell"; session: string | undefined }
  | { do: "stop"; session: string | undefined };

function pageOf(windows: OpeningWindows | undefined) {
  const sent: { method: string; session: string | undefined; context: unknown }[] = [];
  const page: ProtocolPage = {
    sendTo: async <T>(method: string, params?: Record<string, unknown>, session?: string) => {
      sent.push({ method, session, context: params?.contextId });
      return {} as T;
    },
    events: new Proxy({} as HostPageEvents, { get: () => () => undefined }),
    onRefused: () => undefined,
    allow: () => false,
    grants: new AskGrants(),
    alive: () => true,
    url: () => "https://shop.example/",
    clipboard: { readText: () => "", keep: () => undefined, clear: () => {}, empty: () => true },
    ...(windows ? { windowsReady: () => windows.allReady() } : {}),
  };
  return { page, state: protocolState(page, { width: 800, height: 600 }), sent };
}

function windowStandIn() {
  const win = new EventEmitter() as EventEmitter & Record<string, unknown>;
  let destroyed = false;
  win.webContents = new EventEmitter();
  win.isDestroyed = () => destroyed;
  win.destroy = () => {
    destroyed = true;
    win.emit("closed");
  };
  return win as unknown as BrowserWindow;
}

/** Every order of the pairs' steps in which the first of a pair comes before its second. */
function* orders(pairs: readonly (readonly Step[])[]): Generator<Step[]> {
  if (pairs.every((pair) => pair.length === 0)) yield [];
  for (const [at, [step, ...rest]] of pairs.entries())
    if (step) for (const tail of orders(pairs.with(at, rest))) yield [step, ...tail];
}

function* endings(windows: number): Generator<Ending[]> {
  if (windows === 0) yield [];
  else for (const rest of endings(windows - 1)) for (const each of ENDINGS) yield [...rest, each];
}

const settled = async () => {
  for (let turn = 0; turn < 12; turn++) await Promise.resolve();
};

/** Runs one order, and answers each step after which a stopped page was on the wrong side of the rule. */
async function wrongIn(order: readonly Step[], ends: readonly Ending[]): Promise<string[]> {
  const windows = new OpeningWindows();
  const { page, state, sent } = pageOf(windows);
  const wins = ends.map(windowStandIn);
  const opening = new Set<number>();
  const waitsFor = new Map<string | undefined, Set<number>>();
  const wrong: string[] = [];
  for (const [at, step] of order.entries()) {
    if (step.do === "tell") {
      const told = {
        name: state.pickerBinding,
        payload: "opened 1",
        executionContextId: step.session ? 8 : 7,
      };
      protocolMessage(page, state, "Runtime.bindingCalled", told, step.session);
    } else if (step.do === "stop") {
      waitsFor.set(step.session, new Set(opening));
      protocolMessage(page, state, "Debugger.paused", {}, step.session);
    } else {
      const win = wins[step.window] as BrowserWindow;
      if (step.do === "open") {
        opening.add(step.window);
        windows.opened(win);
      } else {
        opening.delete(step.window);
        for (const waits of waitsFor.values()) waits.delete(step.window);
        const ending = ends[step.window];
        if (ending === "guarded") windows.guarded(win);
        else if (ending === "closed") win.destroy();
        else win.webContents.emit("render-process-gone");
      }
    }
    await settled();
    for (const [session, waits] of waitsFor) {
      const got = sent
        .filter((command) => command.session === session)
        .map(({ method, context }) => (context ? `${method} in ${context}` : method))
        .join(", ");
      const answered = `Runtime.evaluate in ${session ? 8 : 7}, Debugger.resume`;
      if (got !== (waits.size === 0 ? answered : ""))
        wrong.push(`${session ?? "page"} got "${got}" after step ${at + 1}`);
    }
  }
  return wrong;
}

describe("a page that opened a window", () => {
  // One page and up to three windows, then the page and a frame of it from another site with two.
  it.each([
    { windows: 1, stops: [undefined], cases: 18 },
    { windows: 2, stops: [undefined], cases: 810 },
    { windows: 3, stops: [undefined], cases: 68_040 },
    { windows: 2, stops: [undefined, "frame"], cases: 22_680 },
  ])(
    "is answered and goes on exactly when each window being opened is guarded or gone, in every order of $windows windows and $stops.length stops",
    async ({ windows, stops, cases }) => {
      const pairs: Step[][] = [
        ...Array.from({ length: windows }, (_, window): Step[] => [
          { do: "open", window },
          { do: "end", window },
        ]),
        ...stops.map((session): Step[] => [
          { do: "tell", session },
          { do: "stop", session },
        ]),
      ];
      let ran = 0;
      const failures: string[] = [];
      for (const order of orders(pairs))
        for (const ends of endings(windows)) {
          ran += 1;
          const wrong = await wrongIn(order, ends);
          if (wrong.length > 0) failures.push(`${JSON.stringify({ order, ends })}: ${wrong[0]}`);
        }
      expect(failures.slice(0, 3)).toEqual([]);
      expect(ran).toBe(cases);
    },
  );

  it("is never stopped in an engine that holds each new window itself", async () => {
    const stopped = async (windows: OpeningWindows | undefined) => {
      const { page, state, sent } = pageOf(windows);
      await prepareProtocolPage(page, state);
      return sent.some((command) => command.method === "Debugger.enable");
    };
    expect({
      chrome: await stopped(undefined),
      builtIn: await stopped(new OpeningWindows()),
    }).toEqual({ chrome: false, builtIn: true });
  });
});

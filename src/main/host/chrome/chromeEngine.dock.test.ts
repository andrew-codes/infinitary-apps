import { EventEmitter } from "node:events";
import { join } from "node:path";
import type { HostBrowserOpen, HostBrowserPage, HostPageEvents } from "@core/host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { createChromeEngine } from "./chromeEngine";

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn }));

/**
 * The task browser's windows and the Dock on a Mac, with a stand-in for
 * Chrome and macOS. How the stand-in's windows move is what macOS 26.6.2 and
 * Chrome 159 did in a virtual Mac (INF-19318, INF-19326): with Stage Manager
 * on, a window made minimized stays in the Dock, one that came out answers
 * ok to a minimize and stays out, and it goes back only while its app is
 * hidden. A Dock click brings out one minimized window and shows the app.
 */

type Message = { id: number; method: string; params?: Record<string, unknown> };
type Step = "click" | "second page" | "refused page" | "passkey" | "stage";

const STEPS: readonly Step[] = ["click", "second page", "refused page", "passkey", "stage"];
/** Longer than a Dock click's own 3 s, and than a window's way back to the Dock. */
const STEP_MS = 6_000;

const running = new Map<string, Mac>();

class Mac {
  handed = 0;
  hides = 0;
  private appHidden = false;
  private readonly windows: ("minimized" | "normal" | "closed")[] = [];
  private readonly out = new EventEmitter();
  private pages: HostBrowserPage[] = [];
  readonly engine;

  constructor(
    dir: string,
    private stage: boolean,
    private readonly canHide: boolean,
  ) {
    running.set(dir, this);
    this.engine = createChromeEngine({
      executable: () => dir,
      platform: "darwin",
      profileDir: join(dir, "profile"),
      downloadsDir: join(dir, "downloads"),
      env: () => ({}),
      clipboard: {
        readText: () => "",
        keep: () => undefined,
        clear: () => undefined,
        empty: () => true,
        read: () => ({ text: "", html: "", png: "" }),
        write: () => undefined,
      },
      log: () => undefined,
      ownBrowser: () => {
        this.handed += 1;
      },
      hideApp: async () => {
        this.hides += 1;
        if (!this.canHide) throw new Error("no such process");
        this.appHidden = true;
      },
    });
  }

  process(): unknown {
    const input = Object.assign(new EventEmitter(), {
      write: (text: string) => {
        const message = JSON.parse(text.slice(0, -1)) as Message;
        queueMicrotask(() => this.answer(message));
        return true;
      },
    });
    return Object.assign(new EventEmitter(), {
      pid: 4093,
      exitCode: 0,
      signalCode: null,
      stdio: [null, null, null, input, this.out],
      kill: () => true,
    });
  }

  private send(message: object): void {
    this.out.emit("data", Buffer.from(`${JSON.stringify(message)}\0`));
  }

  private answer({ id, method, params = {} }: Message): void {
    const at = Number(params.windowId);
    const asked = (params.bounds as { windowState?: string } | undefined)?.windowState;
    let result: object = {};
    if (method === "Browser.getVersion") result = { product: "Chrome/159.0.8154.113" };
    if (method === "Target.createBrowserContext") result = { browserContextId: "context" };
    if (method === "Browser.getWindowForTarget") {
      result = { windowId: Number(String(params.targetId).split("-")[0]) };
    }
    if (this.windows[at] === "closed") {
      this.send({ id, error: { code: -32000, message: "Browser window not found" } });
      return;
    }
    if (method === "Browser.getWindowBounds")
      result = { bounds: { windowState: this.windows[at] } };
    if (method === "Browser.setWindowBounds" && asked === "normal") this.bringOut(at);
    if (method === "Browser.setWindowBounds" && asked === "minimized") {
      if (!this.stage || this.appHidden) this.windows[at] = "minimized";
    }
    if (method === "Target.createTarget") {
      const targetId = `${this.windows.push("minimized") - 1}-first`;
      this.attach(targetId);
      result = { targetId };
    }
    this.send({ id, result });
  }

  private attach(targetId: string, opened: { openerId?: string; url?: string } = {}): void {
    const targetInfo = {
      targetId,
      type: "page",
      browserContextId: "context",
      url: "about:blank",
      ...opened,
    };
    this.send({
      method: "Target.attachedToTarget",
      params: { sessionId: `session-${targetId}`, targetInfo, waitingForDebugger: true },
    });
  }

  private bringOut(at: number): void {
    this.windows[at] = "normal";
    this.appHidden = false;
  }

  async open(): Promise<void> {
    this.pages.push(await this.engine.open(browserOpen()));
  }

  click(): void {
    const at = this.windows.indexOf("minimized");
    if (at >= 0) this.bringOut(at);
    this.appHidden = false;
  }

  /** A page opens another, which Chrome shows in the window its opener is in. */
  secondPage(url = "about:blank"): void {
    this.bringOut(0);
    this.attach(`0-second-${Date.now()}`, { openerId: "0-first", url });
  }

  passkey(at: number, shown: boolean): void {
    void this.pages[at]?.showWindow?.(shown);
  }

  close(at: number): void {
    this.pages[at]?.close();
    this.windows[at] = "closed";
  }

  do(step: Step): void {
    if (step === "click") this.click();
    if (step === "second page") this.secondPage();
    if (step === "refused page") this.secondPage("https://refused.example/");
    if (step === "passkey") {
      this.passkey(0, true);
      setTimeout(() => this.passkey(0, false), 1_000);
    }
    if (step === "stage") this.stage = !this.stage;
  }

  inDock(): boolean {
    return this.windows.every((state) => state !== "normal");
  }
}

function browserOpen(): HostBrowserOpen {
  const events: HostPageEvents = {
    onNavigated: () => undefined,
    onLoadFailed: () => undefined,
    onDialog: async () => ({ accept: false }),
    onFileChooser: () => undefined,
    onPicker: () => undefined,
    onPopup: (url) =>
      url === "about:blank"
        ? { events, viewport: { width: 800, height: 600 }, opened: () => undefined }
        : undefined,
    onPageError: () => undefined,
    onConsole: () => undefined,
    onNetwork: () => undefined,
    onGone: () => undefined,
    onClosed: () => undefined,
    onAsk: async () => false,
  };
  return {
    ...events,
    viewport: { width: 800, height: 600 },
    proxy: { host: "127.0.0.1", port: 9, username: "user", password: "password" },
    allow: () => true,
    onRefused: () => undefined,
    onDownload: () => undefined,
  };
}

const LOOK_MS = 100;
/** The clock moves for every stand-in at once; each slice's answers arrive before the next. */
async function pass(ms: number): Promise<void> {
  for (let gone = 0; gone < ms; gone += LOOK_MS) {
    vi.advanceTimersByTime(LOOK_MS);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function macs(settings: { stage: boolean; canHide: boolean }[]): Promise<Mac[]> {
  const dir = scratchDir("chrome-dock-");
  const made = settings.map(
    ({ stage, canHide }, at) => new Mac(join(dir, String(at)), stage, canHide),
  );
  await Promise.all(made.map((mac) => mac.open()));
  await pass(STEP_MS);
  return made;
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
  spawn.mockImplementation((dir: string) => running.get(dir)?.process());
});

afterEach(async () => {
  await Promise.all([...running.values()].map((mac) => mac.engine.stop()));
  running.clear();
  vi.useRealTimers();
  spawn.mockReset();
});

// Outside request #1554: with Stage Manager on, the person's own Chrome opened
// a blank window and took focus every 3 s, with nobody clicking the Dock.
describe("a task window Stage Manager keeps out of the Dock", () => {
  it.each([
    ["nothing when a page opens a second page", "second page", 0],
    ["nothing when a page's second page is refused", "refused page", 0],
    ["nothing when a passkey's window was shown and put back", "passkey", 0],
    ["one Dock click once", "click", 1],
  ] as const)("hands the person's own browser %s", async (_what, step, times) => {
    const [mac] = await macs([{ stage: true, canHide: false }]);
    mac?.do(step);
    await pass(12_000);
    expect(mac?.inDock()).toBe(false);
    expect(mac?.handed).toBe(times);
  });

  it("stays out while the captain has another task's window for a passkey, and goes back after", async () => {
    const [mac] = await macs([{ stage: true, canHide: true }]);
    await mac?.open();
    await pass(STEP_MS);
    mac?.passkey(1, true);
    mac?.do("second page");
    await pass(STEP_MS);
    expect(mac?.hides).toBe(0);
    mac?.passkey(1, false);
    await pass(STEP_MS);
    expect(mac?.inDock()).toBe(true);
    expect(mac?.handed).toBe(0);
  });

  it("goes back once the passkey's own browser closed with its window out", async () => {
    const [mac] = await macs([{ stage: true, canHide: true }]);
    await mac?.open();
    await pass(STEP_MS);
    mac?.passkey(1, true);
    mac?.do("second page");
    await pass(STEP_MS);
    mac?.close(1);
    await pass(STEP_MS);
    expect(mac?.inDock()).toBe(true);
    expect(mac?.handed).toBe(0);
  });
});

// Outside request #1044: a Dock click meant for the person's own Chrome opens
// it, one just after a task opened its page too.
it.each([
  { stage: true, after: 100 },
  { stage: true, after: 1_000 },
  { stage: false, after: 100 },
  { stage: false, after: 1_000 },
])(
  "hands over once for a Dock click $after ms after a page opened, with Stage Manager on: $stage",
  async ({ stage, after }) => {
    const mac = new Mac(join(scratchDir("chrome-dock-"), "0"), stage, true);
    await mac.open();
    await pass(after);
    mac.do("click");
    await pass(STEP_MS);
    expect(mac.handed).toBe(1);
    expect(mac.inDock()).toBe(true);
  },
);

// The rule (docs/task-browser.md, "The person's own browser on a Mac"): each
// Dock click opens the person's own browser once, and nothing else opens it.
describe("in every order of three steps", () => {
  const orders = STEPS.flatMap((a) => STEPS.flatMap((b) => STEPS.map((c) => [a, b, c])));

  it.each([
    { stage: true, canHide: true },
    { stage: true, canHide: false },
    { stage: false, canHide: true },
    { stage: false, canHide: false },
  ])(
    "hands over once for each Dock click and never otherwise, starting with Stage Manager on: $stage, Chrome hides: $canHide",
    async ({ stage, canHide }) => {
      expect(orders).toHaveLength(125);
      const made = await macs(orders.map(() => ({ stage, canHide })));
      const expected = orders.map(() => ({ stage, inDock: true, handed: 0 }));
      const wrong: string[] = [];
      for (let at = 0; at < 3; at += 1) {
        for (const [index, order] of orders.entries()) {
          const step = order[at] as Step;
          const due = expected[index];
          if (!due) continue;
          // A window that is out already has nothing a click could bring out.
          if (step === "click" && due.inDock) due.handed += 1;
          if (step === "stage") due.stage = !due.stage;
          due.inDock = !due.stage || canHide || (due.inDock && step === "stage");
          made[index]?.do(step);
        }
        await pass(STEP_MS);
        for (const [index, mac] of made.entries()) {
          const due = expected[index];
          if (mac.handed === due?.handed && mac.inDock() === due.inDock) continue;
          wrong.push(
            `${orders[index]?.slice(0, at + 1)}: ${mac.handed} for ${due?.handed}, in the Dock ${mac.inDock()}`,
          );
        }
      }
      expect(wrong).toEqual([]);
    },
  );
});

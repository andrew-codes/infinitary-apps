import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClipboardForms } from "../pageProtocol";
import { type ClipboardPage, ownClipboard } from "./ownClipboard";

/**
 * Formal verification, bounded check. The rule, from docs/task-browser.md,
 * "Installed browser engines":
 * - a page's copy the host was told of is on the computer's clipboard before
 *   it counts as done, and no copy it was not told of ever gets there;
 * - a paste, and a read the captain allowed, run with the computer's words,
 *   every copy told of before them included, and never wait for good;
 * - once nothing pastes or reads, Chrome's clipboard holds none of the
 *   computer's words.
 *
 * It holds under three conditions. A copy lands in Chrome within half a second
 * of the telling, on either side. One that lands while an earlier one is on its
 * way may go in its place, since Chrome then holds the newer one alone. And
 * where Chrome still holds a copy nobody told of, the next telling comes after
 * its own copy landed: until then the two look the same.
 *
 * Every order of up to `BOUND` events from the alphabet below runs on the real
 * `ownClipboard`, with Chrome's clipboard and the engine's page in it replaced
 * by stand-ins that run the host's own scripts;
 * `chromeEngine.linuxDesktop.integration.test.ts` drives the real ones.
 */

const EVENTS = [
  "land", // a page's copy lands in Chrome
  "tell", // the host is told of the newest copy, landed under half a second ago
  "early", // the host is told of a copy that lands 30 ms later, once the next event began
  "between", // a copy lands as Chrome next answers the engine's page, before the host's next ask, and is told of 1 ms later
  "computer", // the person copies in another program
  "paste", // the captain pastes: done as soon as the page pasted
  "read", // a read the captain allowed: the page keeps the clipboard for the whole second
  "crash", // every page the engine has open stops answering
  "wait", // two seconds pass; 20 ms pass after every other event
] as const;
type Event = (typeof EVENTS)[number];

const BOUND = 5;

/** What a page puts on a clipboard, as the scripts read it back. */
class Words {
  constructor(
    readonly parts: string[],
    readonly options?: { type: string },
  ) {}
  text = async () => this.parts.join("");
}
class ClipboardItem {
  constructor(readonly forms: Record<string, Words>) {}
}

const scripts = new Map<string, (...of: unknown[]) => Promise<unknown>>();
/** The host's script as the page runs it, compiled once for each expression. */
function run(expression: string, ...of: unknown[]): Promise<unknown> {
  let script = scripts.get(expression);
  if (!script) {
    script = new Function("navigator", "ClipboardItem", "Blob", `return ${expression}`) as never;
    scripts.set(expression, script as never);
  }
  return (script as (...of: unknown[]) => Promise<unknown>)(...of);
}

/** One Chrome and one computer, each clipboard holding words alone. */
function clipboards() {
  const chrome = { words: "" };
  const computer = { words: "computer 0" };
  const written: string[] = [];
  const pages: { answers: boolean; closed: boolean }[] = [];
  const state: { newPagesAnswer: boolean; answered?: (() => void) | undefined } = {
    newPagesAnswer: true,
  };
  const navigator = {
    clipboard: {
      write: async ([item]: ClipboardItem[]) => {
        chrome.words = item?.forms["text/plain"]?.parts.join("") ?? "";
      },
      read: async () => [{ types: ["text/plain"], getType: async () => new Words([chrome.words]) }],
    },
  };
  const open = async (): Promise<ClipboardPage> => {
    const page = { answers: state.newPagesAnswer, closed: false };
    pages.push(page);
    return {
      send: async <T>(_method: string, params?: Record<string, unknown>) => {
        if (!page.answers) return new Promise<T>(() => undefined);
        const value = await run(String(params?.expression), navigator, ClipboardItem, Words);
        const { answered } = state;
        state.answered = undefined;
        answered?.();
        return { result: { value } } as T;
      },
      close: () => {
        page.closed = true;
      },
    };
  };
  const own = ownClipboard(
    {
      read: (): ClipboardForms => ({ text: computer.words, html: "", png: "" }),
      write: ({ text }) => {
        computer.words = text;
        written.push(text);
      },
    },
    open,
  );
  return { own, chrome, computer, written, pages, state };
}

/** Lets `ms` pass, or all of the time anything waits for, with every answer in between heard. */
async function pass(ms?: number): Promise<void> {
  let over = false;
  if (ms !== undefined) setTimeout(() => (over = true), ms);
  await new Promise(setImmediate);
  while (!over && vi.getTimerCount() > 0) {
    vi.advanceTimersToNextTimer();
    await new Promise(setImmediate);
  }
}

beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => vi.useRealTimers());

/** Every order of one to `BOUND` events in which each telling has a copy to tell of, and no copy lands inside another's 30 ms. */
function* orders(before: Event[] = []): Generator<Event[]> {
  for (const event of EVENTS) {
    if (before.at(-1) === "early" && ["land", "early", "between"].includes(event)) continue;
    if (event === "tell") {
      const landed = before.lastIndexOf("land");
      if (landed < 0 || before.slice(landed).some((each) => each === "tell" || each === "wait"))
        continue;
    }
    const order = [...before, event];
    yield order;
    if (order.length < BOUND) yield* orders(order);
  }
}

/** Runs one order and answers what broke the rule, or undefined for an order outside its last condition. */
async function broken(order: Event[]): Promise<string[] | undefined> {
  const faults: string[] = [];
  const { own, chrome, computer, written, pages, state } = clipboards();
  /** The computer's words since each wait for them began. */
  const heard: Set<string>[] = [];
  /** The copies that may reach the computer: told of, or landed on one still on its way. */
  const due = new Set<string>();
  let landed = 0;
  let waiting = 0;
  /** Whether this told copy, or one that landed on it, is on the computer's clipboard. */
  const carried = (copy: number): boolean =>
    written.some((words) => Number(words.split(" ")[1]) >= copy);
  const underway = new Set<number>();
  const land = (): void => {
    landed += 1;
    chrome.words = `copy ${landed}`;
    if (underway.size > 0) due.add(chrome.words);
  };
  const tell = (copy: number): void => {
    due.add(`copy ${copy}`);
    waiting += 1;
    underway.add(copy);
    void own.collect().then(() => {
      waiting -= 1;
      underway.delete(copy);
      if (!carried(copy) && landed <= copy)
        faults.push(`copy ${copy} counted as done but never left Chrome`);
    });
  };
  const lend = (whole: boolean): void => {
    const since = new Set([computer.words]);
    heard.push(since);
    waiting += 1;
    const earlier = [...underway];
    void own
      .lend(async () => {
        for (const copy of earlier)
          if (!carried(copy)) faults.push(`a paste ran before copy ${copy} told of earlier`);
        since.add(computer.words);
        if (!since.has(chrome.words)) faults.push(`the page got "${chrome.words}"`);
        if (whole) await new Promise(() => undefined);
      })
      .then(() => {
        waiting -= 1;
      });
  };
  for (const [at, event] of order.entries()) {
    if (event === "land") land();
    else if (event === "tell") tell(landed);
    else if (event === "early") {
      if (state.answered || (chrome.words.startsWith("copy") && !due.has(chrome.words))) {
        await pass();
        return undefined;
      }
      tell(landed + 1);
      setTimeout(land, 30);
    } else if (event === "between") {
      state.answered = () => {
        land();
        const copy = landed;
        due.add(chrome.words);
        setTimeout(() => tell(copy), 1);
        // A paste already underway may paste it: it is the newest copy there is.
        for (const since of heard) since.add(chrome.words);
      };
    } else if (event === "computer") {
      computer.words = `computer ${at + 1}`;
      for (const since of heard) since.add(computer.words);
    } else if (event === "crash") for (const page of pages) page.answers = false;
    else if (event !== "wait") lend(event === "read");
    await pass(event === "wait" ? 2_000 : 20);
  }
  await pass();
  if (waiting > 0) faults.push("something waits for good");
  for (const words of written)
    if (!due.has(words)) faults.push(`"${words}" reached the computer untold`);
  if (chrome.words.startsWith("computer")) faults.push(`Chrome kept "${chrome.words}"`);
  return faults;
}

describe("a Chrome with its own clipboard", () => {
  it(`carries copies and pastes in every order of up to ${BOUND} events`, async () => {
    const failed: string[] = [];
    for (const order of orders()) {
      const faults = await broken(order);
      if (faults?.length) failed.push(`${order.join(", ")}: ${faults.join("; ")}`);
    }
    expect({ failed: failed.length, first: failed.slice(0, 5) }).toEqual({ failed: 0, first: [] });
  }, 60_000);

  it("lets a paste reach the page, with nothing of the computer's, when no page of the engine's answers", async () => {
    const { own, chrome, state, pages } = clipboards();
    state.newPagesAnswer = false;
    let pasted: string | undefined;
    const done = own.lend(async () => {
      pasted = chrome.words;
    });
    await pass();
    await done;
    expect(pasted).toBe("");
    expect(pages.every((page) => page.closed)).toBe(true);
  });
});

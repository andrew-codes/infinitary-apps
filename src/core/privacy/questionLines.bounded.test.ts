import { readFileSync } from "node:fs";
import { join } from "node:path";
import { computerLoadReadingSchema } from "@shared/load";
import type { ComputerResourcesView } from "@shared/resources";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PrivacyWaitNotices, QUESTION_ENDED_AGAIN_MS } from "../placed/privacyWaitNotices";
import {
  ENDED_CHECK_MS,
  HELD_AFTER_MS,
  QuestionWatch,
  STILL_HELD_CHECK_MAX_MS,
  STILL_HELD_CHECK_MS,
  UNSEEN_END_MS,
} from "./questionWatch";

/**
 * The rule (INF-18541's approved plan): every waiting line gets exactly one
 * closing line - answered, stopped, ended or no longer known - whatever order
 * the lines, a reader's end and a lost connection come in. A command the app
 * ended is named once, also when its wait had no line, and its crewmate is
 * woken at most once in ten minutes for one program and question. And no
 * reading, line or wake carries a file path.
 *
 * A bounded check: every order of up to four of the events below, repeats
 * included, on the real watch of a Mac that runs work and the real writer on
 * its home. After each event a task has its waiting lines and closing lines
 * in turn; once the Mac is back and its programs have ended, none is open.
 */
const FOLDERS = readFileSync(
  join(__dirname, "../../../tests/fixtures/privacy-log/folder-questions.ndjson"),
  "utf8",
)
  .split("\n")
  .filter(Boolean)
  // The log's JSON escapes each slash.
  .map((line) => line.replaceAll("\\/bin\\/ls", "/Users/person/Secret folder/ls"));
if (!FOLDERS.some((line) => line.includes("Secret folder"))) throw new Error("No path to look for");
const request = (id: string, answer: boolean) =>
  FOLDERS.filter(
    (line) =>
      line.includes(`msgID=${id},`) &&
      line.includes("AUTHREQ_RESULT") === answer &&
      // macOS repeats a waiting question's own lines when its turn comes.
      !line.includes("query=2"),
  );
const TASK = "tidy-notes";
const EVENTS = [
  "documents asked",
  "documents answered",
  "desktop asked",
  "desktop answered",
  "held behind",
  "program goes on",
  "programs end",
  "nobody there",
  "reader ends",
  "connection lost",
  "connection back",
  "helper restarts",
  "home restarts",
] as const;
type Event = (typeof EVENTS)[number];
const LONGEST = 4;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function world() {
  const kept = new Set<string>();
  const said: { state: string; text: string }[] = [];
  const readings: string[] = [];
  let ended = new Set<number>();
  let held = true;
  let someone = true;
  const named: string[] = [];
  const steered: string[] = [];
  const wakes: { what: string; at: number }[] = [];
  let inReach = true;
  const newWatch = () =>
    new QuestionWatch({
      self: 919,
      ownBundle: undefined,
      taskOf: async () => TASK,
      startedAt: async (pid) => `birth of ${pid}`,
      running: (pid) => !ended.has(pid),
      held: async () => held,
      someoneUsing: () => someone,
      onlyShown: async () => false,
      end: (pid) => ended.add(pid),
    });
  const newNotices = () =>
    new PrivacyWaitNotices({
      open: () => true,
      heard: (prefix) => [...kept].filter((name) => name.startsWith(prefix)),
      recordOnce: (once) => !kept.has(once) && !!kept.add(once),
      together: (write) => write(),
      progress: (_task, line, { state }) => said.push({ state, text: JSON.stringify(line) }),
      note: (_task, line) => named.push(JSON.stringify(line)),
      activity: () => {
        throw new Error("The task is open, so its lines are its own");
      },
      wokenAt: (_task, once) => wakes.filter(({ what }) => what === once).at(-1)?.at,
      recordWake: (_task, once) => wakes.push({ what: once, at: Date.now() }),
      steer: (_task, wake) => steered.push(JSON.stringify(wake)),
    });
  /** The ended commands the home has read of. */
  const toName = new Set<string>();
  let watch = newWatch();
  let notices = newNotices();
  let last: unknown[] = [];
  const observe = () => {
    if (inReach) last = watch.reading();
    readings.push(JSON.stringify(last));
    const view = {
      computers: [
        {
          computerId: "studio-mac",
          label: "Studio Mac",
          load: computerLoadReadingSchema.parse({
            status: inReach ? "fresh" : "unknown",
            runs: [],
            privacyWaits: last,
          }),
        },
      ],
    };
    notices.observe(view as unknown as ComputerResourcesView);
  };
  const act = async (event: Event) => {
    const hear = (lines: string[]) => {
      for (const line of lines) watch.heard(line);
    };
    if (event === "documents asked")
      hear([...request("154.51", false), ...request("154.52", false)]);
    if (event === "documents answered") hear(request("154.52", true));
    if (event === "desktop asked") hear([...request("154.54", false), ...request("154.56", false)]);
    if (event === "desktop answered") hear(request("154.56", true));
    if (event === "held behind") hear(requestsOf("154.53"));
    if (event === "program goes on") {
      held = false;
      await vi.advanceTimersByTimeAsync(STILL_HELD_CHECK_MS + ENDED_CHECK_MS);
      held = true;
    }
    if (event === "programs end") {
      ended = new Set([930, 966, 969]);
      await vi.advanceTimersByTimeAsync(2 * ENDED_CHECK_MS);
      ended = new Set();
    }
    if (event === "nobody there") {
      someone = false;
      await vi.advanceTimersByTimeAsync(UNSEEN_END_MS + STILL_HELD_CHECK_MAX_MS);
      someone = true;
      ended = new Set();
    }
    if (event === "reader ends") watch.unheard();
    if (event === "connection lost") inReach = false;
    if (event === "connection back") inReach = true;
    if (event === "helper restarts") {
      watch.stop();
      watch = newWatch();
    }
    if (event === "home restarts") {
      notices = newNotices();
      // Nothing is read yet from a Mac out of reach since the home started.
      last = [];
    }
    await vi.advanceTimersByTimeAsync(HELD_AFTER_MS);
    const before = said.length;
    observe();
    const ends = () => said.filter(({ state }) => state === "ended").length + named.length;
    for (const { id, state } of inReach ? watch.reading() : [])
      if (state === "ended") toName.add(id);
    if (ends() !== toName.size)
      throw new Error(`${event}: ${toName.size} commands ended, ${ends()} named`);
    if (!inReach && said.slice(before).some(({ state }) => state !== "waiting"))
      throw new Error(`${event}: a line closes for a Mac nobody can hear`);
  };
  return { said, named, steered, wakes, readings, act, stop: () => watch.stop() };
}

function requestsOf(id: string): string[] {
  return FOLDERS.filter((line) => line.includes(`msgID=${id},`));
}

function* orders(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const before of orders(length - 1)) for (const event of EVENTS) yield [...before, event];
}

it("closes every waiting line exactly once, in every order", { timeout: 120_000 }, async () => {
  const closings = new Set<string>();
  let waited = 0;
  let untold = 0;
  const ended = (said: { state: string }[]) => said.some(({ state }) => state === "ended");
  for (const order of orders(LONGEST)) {
    const { said, named, steered, wakes, readings, act, stop } = world();
    const inTurn = (at: string) =>
      said.forEach(({ state }, index) => {
        if ((state === "waiting") !== (index % 2 === 0))
          throw new Error(`${at}: ${said.map((line) => line.state).join(", ")}`);
      });
    for (const event of order) {
      await act(event);
      inTurn(`${order.join(", ")} at ${event}`);
    }
    await act("connection back");
    await act("programs end");
    inTurn(`${order.join(", ")}, then the end`);
    if (said.length % 2 !== 0) throw new Error(`${order.join(", ")}: a waiting line stays open`);
    for (const { state } of said) if (state !== "waiting") closings.add(state);
    waited += said.length / 2;
    untold += named.length;
    for (const [index, { what, at }] of wakes.entries()) {
      const next = wakes.slice(index + 1).find((wake) => wake.what === what);
      if (next && next.at - at < QUESTION_ENDED_AGAIN_MS)
        throw new Error(`${order.join(", ")}: its crewmate hears of ${what} again too soon`);
    }
    if (steered.length !== wakes.length || (ended(said) && steered.length === 0))
      throw new Error(`${order.join(", ")}: an ended command wakes nobody`);
    const written = JSON.stringify(said) + readings.join() + named.join() + steered.join();
    if (written.includes("Secret folder")) throw new Error(`${order.join(", ")}: a path is told`);
    stop();
  }
  // Every kind of end was reached, so none of the orders above passed by telling nothing.
  expect(waited).toBeGreaterThan(1_000);
  expect(untold).toBeGreaterThan(100);
  expect([...closings].sort()).toEqual([
    "allowed",
    "ended",
    "other",
    "refused",
    "stopped",
    "unheard",
  ]);
});

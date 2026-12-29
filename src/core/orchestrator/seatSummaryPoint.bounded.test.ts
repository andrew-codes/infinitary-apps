import { expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { SettingsStore } from "../storage/settingsStore";
import { SeatSummaryPoint } from "./seatSummaryPoint";

/**
 * INF-17701's approved plan, the rule to check in every order of events: "The
 * point is set again after each summary and never makes an open conversation
 * summarize sooner", and "no reload can cause summary after summary". And
 * INF-18587's: a late turn's cut "is no new start for the summary point".
 *
 * A bounded check: every order of up to BOUND events after a first turn, run
 * on the real `SeatSummaryPoint` over the real settings. `size` is what the
 * conversation holds, kept by the test as the provider would count it.
 */
const BOUND = 4;
const FLOOR = { maxContextTokens: 300_000, belowPriceStep: true } as const;
const CEILING = 500_000;
const ROOM = 250_000;
/** A small crew, the captain's crew on Dec 24, and one past the ceiling's full room. */
const RELOADS = [35_000, 158_000, 320_000] as const;

const EVENTS = [
  ...RELOADS.map((reload) => `summary-then-${reload}` as const),
  // A summary whose whole context the app quit before the model read.
  "summary-then-restart",
  "restart",
  "rewrite",
  "turn-30000",
  "turn-120000",
  "new-conversation",
  "late-cut",
] as const;
type Event = (typeof EVENTS)[number];

function* orders(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of orders(length - 1)) for (const event of EVENTS) yield [...rest, event];
}

it("sets the point again after each summary and lowers it on no open conversation", () => {
  const settings = new SettingsStore(freshDatabase());
  const faults: string[] = [];
  let cases = 0;
  for (const order of orders(BOUND)) {
    cases += 1;
    let conversations = 1;
    settings.setFirstmateReload(null);
    let point = new SeatSummaryPoint(settings);
    const conversation = () => `claude:session-${conversations}`;
    const prompt = () => point.rule(FLOOR).maxContextTokens ?? 0;
    const wholeContext = (size: number) => {
      point.wholeContextRead();
      point.requestHeld(size);
    };
    point.opened(conversation(), false);
    prompt();
    let size: number = RELOADS[1];
    wholeContext(size);
    let given = prompt();
    if (given !== 408_000) faults.push(`first turn: ${given}`);
    for (const [at, event] of order.entries()) {
      let reload: number | undefined;
      if (event === "new-conversation") {
        conversations += 1;
        point.opened(conversation(), false);
        const first = prompt();
        if (first !== given) faults.push(`${order.slice(0, at + 1)}: opened at ${first}`);
        size = RELOADS[0];
        wholeContext(size);
        reload = size;
      } else if (event === "summary-then-restart") {
        point.folded();
        point = new SeatSummaryPoint(settings);
        point.opened(conversation(), true);
        size = RELOADS[1];
        wholeContext(size);
        reload = size;
      } else if (event.startsWith("summary-then-")) {
        point.folded();
        // The request the summary cut short goes on without the whole context.
        point.requestHeld(20_000);
        size = Number(event.slice("summary-then-".length));
        wholeContext(size);
        reload = size;
      } else if (event === "restart" || event === "rewrite") {
        if (event === "restart") {
          point = new SeatSummaryPoint(settings);
          point.opened(conversation(), true);
        }
        const kept = prompt();
        if (kept < given) faults.push(`${order.slice(0, at + 1)}: ${given} fell to ${kept}`);
        size += RELOADS[0];
        wholeContext(size);
      } else if (event === "late-cut") {
        // Another id and a complete state, over a conversation half as long.
        conversations += 1;
        point.carried(conversation());
        point.opened(conversation(), true);
        size = Math.round(size / 2) + RELOADS[0];
        wholeContext(size);
      } else {
        size += Number(event.slice("turn-".length));
        point.requestHeld(size);
      }
      const now = prompt();
      const where = `${order.slice(0, at + 1).join(", ")}: ${given} to ${now} at ${size}`;
      if (now < FLOOR.maxContextTokens || now > CEILING) faults.push(`limits: ${where}`);
      if (reload !== undefined) {
        const room = Math.min(ROOM, CEILING - reload);
        if (now - reload < room) faults.push(`no room after a summary: ${where}`);
        if (now !== Math.min(CEILING, Math.max(FLOOR.maxContextTokens, reload + ROOM)))
          faults.push(`not the reload's point: ${where}`);
      } else if (now !== given) faults.push(`moved with no summary: ${where}`);
      given = now;
    }
    if (faults.length > 5) break;
  }
  expect(faults).toEqual([]);
  expect(cases).toBe(EVENTS.length ** BOUND);
});

// "A crew change never makes an open conversation summarize sooner": one long
// turn after the summary passes the lower point before any prompt could take it.
it("holds the earlier point for a conversation already past the lower one", () => {
  const settings = new SettingsStore(freshDatabase());
  const point = new SeatSummaryPoint(settings);
  point.opened("claude:one", false);
  point.wholeContextRead();
  point.requestHeld(158_000);
  expect(point.rule(FLOOR).maxContextTokens).toBe(408_000);
  point.folded();
  point.wholeContextRead();
  point.requestHeld(35_000);
  point.requestHeld(330_000);
  expect(point.rule(FLOOR).maxContextTokens).toBe(408_000);
  expect(point.moved()).toBe(false);
  point.folded();
  expect(point.rule(FLOOR).maxContextTokens).toBe(300_000);
});

// "Reopen the Claude conversation between turns when the point moved by 25,000 or more."
it.each([
  [74_999, false],
  [75_000, true],
])("a reload of %i after a floor of 300,000 asks for a reopen: %s", (reload, reopens) => {
  const point = new SeatSummaryPoint(new SettingsStore(freshDatabase()));
  point.opened("claude:one", false);
  point.rule(FLOOR);
  point.wholeContextRead();
  point.requestHeld(reload);
  expect(point.moved()).toBe(reopens);
  point.rule(FLOOR);
  expect(point.moved()).toBe(false);
});

// A changed first mate prompt starts a fresh conversation for the same crew,
// whose first turn would otherwise run, and could summarize, at the floor.
it("starts a fresh conversation at the last reload, and lets its own whole context lower it", () => {
  const point = new SeatSummaryPoint(new SettingsStore(freshDatabase()));
  point.opened("claude:one", false);
  point.wholeContextRead();
  point.requestHeld(158_000);
  point.opened("claude:two", false);
  expect(point.rule(FLOOR).maxContextTokens).toBe(408_000);
  point.wholeContextRead();
  point.requestHeld(100_000);
  expect(point.rule(FLOOR).maxContextTokens).toBe(350_000);
});

// A build that measured nothing left a long conversation: its restart's whole context is no reload.
it("keeps the floor for a resumed conversation with no saved reload until its next summary", () => {
  const point = new SeatSummaryPoint(new SettingsStore(freshDatabase()));
  point.opened("claude:one", true);
  point.wholeContextRead();
  point.requestHeld(280_000);
  expect(point.rule(FLOOR).maxContextTokens).toBe(300_000);
  point.folded();
  point.wholeContextRead();
  point.requestHeld(158_000);
  expect(point.rule(FLOOR).maxContextTokens).toBe(408_000);
});

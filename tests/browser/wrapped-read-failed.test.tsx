import * as m from "@shared/i18n/messages.generated";
import type { UsageWrapped, UsageWrappedQuery } from "@shared/usageWrapped";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

// INF-20929's approved plan, part wrapped-steps: "When a read still fails, the
// view tries once more by itself, then shows a Try again button and a plain
// reason the core gives as a typed fact". The first mate's Wrapped read had
// failed on a long record with no reason shown and no second read for ten minutes.

const DAY = 86_400_000;
/** The words of the record process's own refusal, which the view never shows. */
const REFUSED = "the record reader did not answer in time";

function numbers(query: UsageWrappedQuery): UsageWrapped {
  const at = new Date(2026, 11, 27, 23).getTime();
  const dates = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(at - (6 - index) * DAY);
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  });
  return {
    query,
    since: new Date(2026, 0, 1).getTime(),
    at,
    firstDay: dates[0] as string,
    lastDay: dates[6] as string,
    finished: 7,
    bestDay: 1,
    models: [],
    longestRunDays: 7,
    days: dates.map((date) => ({ date, finished: 1 })),
  };
}

const failed = () => document.querySelector<HTMLElement>("[data-wrapped-failed]");
const retry = () => document.querySelector<HTMLButtonElement>("[data-wrapped-retry]");
const drawn = () => document.querySelector("[data-wrapped-shown]");
const said = () => failed()?.querySelector('[role="alert"]')?.textContent;

test("a failed Wrapped read is asked once more by itself, then told with the home's reason and a Try again", async () => {
  /** How many of the next reads the home's record process refuses. */
  let refusals = Number.POSITIVE_INFINITY;
  let knowsReason = true;
  const home = freshHome();
  const summary = home["inf:usage:summary"];
  if (!summary) throw new Error("The home reads no usage summary");
  const bridge = fakeBridge(home);
  // Usage offers Wrapped from the first finished task, which a fresh home has none of.
  bridge.answer("inf:usage:summary", async (query) => ({
    ...(typeof summary === "function" ? await summary(query) : summary),
    finishedEver: 7,
  }));
  // Opening Wrapped saves the day and its options.
  bridge.answer("inf:settings:appearance:set", (appearance) => appearance);
  bridge.answer("inf:usage:wrapped", (query) => {
    if (refusals-- > 0) throw new Error(REFUSED);
    return numbers(query);
  });
  bridge.answer("inf:usage:wrapped-refusal", () => {
    if (!knowsReason) throw new Error("Unknown channel");
    return { reason: "slow" };
  });
  const reads = () => bridge.requests("inf:usage:wrapped").length;
  const reasonsAsked = () => bridge.requests("inf:usage:wrapped-refusal").length;

  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Usage", exact: true }));
  await expect.poll(() => document.querySelector("[data-usage-wrapped-open]")).not.toBeNull();
  await userEvent.click(document.querySelector("[data-usage-wrapped-open]") as Element);
  await expect.poll(() => failed()?.dataset.wrappedFailed).toBe("slow");
  expect(said()).toBe(m.settingsUsageWrappedReadFailed() + m.settingsUsageWrappedReasonSlow());
  expect(document.body.textContent).not.toContain(REFUSED);

  // Reads are counted from Try again on: React's development build mounts a
  // view twice, so opening it asks once more than the app does.
  let before = reads();
  let askedBefore = reasonsAsked();
  // By the keyboard: the button leaves with the failure, and focus stays in the view.
  retry()?.focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(reasonsAsked).toBe(askedBefore + 1);
  await expect.poll(() => failed()?.dataset.wrappedFailed).toBe("slow");
  expect(reads()).toBe(before + 2);
  expect(document.activeElement?.closest("[data-wrapped-view]")).not.toBeNull();

  // A read that fails once draws on the view's own second read, with nothing said.
  refusals = 1;
  before = reads();
  askedBefore = reasonsAsked();
  await userEvent.click(retry() as Element);
  await expect.poll(drawn).not.toBeNull();
  expect(reads()).toBe(before + 2);
  expect(failed()).toBeNull();
  expect(reasonsAsked()).toBe(askedBefore);

  // A first mate too old to say why: the reason is left out, and Try again stays.
  refusals = Number.POSITIVE_INFINITY;
  knowsReason = false;
  await userEvent.click(
    page.getByRole("radio", { name: m.settingsUsageWrappedPeriod30d(), exact: true }),
  );
  await expect.poll(reasonsAsked).toBe(askedBefore + 1);
  await expect.poll(said).toBe(m.settingsUsageWrappedReadFailed());
  expect(retry()).not.toBeNull();
  expect(bridge.unanswered).toEqual([]);
});

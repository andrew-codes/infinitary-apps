import type { PanelBatchRepo } from "@infinitary/contracts";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import BatchesDetails from "../../resources/runbooks/batches/panel/cards/details";
import panelCss from "../../resources/runbooks/batches/panel/panel.css?raw";
import { panelStylesheet } from "../../src/renderer/src/plugins/frames/frameStylesheet";
import { CANCELLED, FAILED, LATEST, NOW, openBatch, propsOf, repoOf } from "./batch3211";

// The panel's build reads its stylesheet as text (src/panels/stylesheet.d.ts);
// this page lays it out from the same file, read as text below.
vi.mock("../../resources/runbooks/batches/panel/panel.css", () => ({ default: "" }));

/**
 * The captain's ask on the enlarged Batches panel (INF-20942): "we should not need to display so
 * much details there. there's no way a user would actually read through that. and whenever we do
 * need to show a lot of info, it should not be rendered as a giant text blob". The card names the
 * check that failed first, and the rest of the 63 names on their picture, batch #3211's real ones,
 * stand behind counts that open.
 *
 * Layer: the card component in a page with the panel's stylesheet, with the app's reads as
 * stand-ins. How names are read and grouped is `src/shared/checkNames.test.ts`'s.
 */

let mounted: { host: HTMLElement; root: Root; style: HTMLStyleElement } | null = null;

afterEach(() => {
  mounted?.root.unmount();
  mounted?.host.remove();
  mounted?.style.remove();
  mounted = null;
});

async function draw(repo: PanelBatchRepo, width = 800): Promise<HTMLElement> {
  const style = document.createElement("style");
  style.textContent = `${panelStylesheet(true)}\n${panelCss}`;
  document.head.append(style);
  const host = document.createElement("div");
  host.style.inlineSize = `${width}px`;
  document.body.append(host);
  const root = createRoot(host);
  mounted = { host, root, style };
  flushSync(() => root.render(<BatchesDetails {...propsOf(repo)} />));
  // The reads answer in an effect after the mount, which React may run a task later.
  await expect.poll(() => host.querySelector("section")).not.toBeNull();
  return host;
}

/** The lead as it is drawn: a short name's whole one is read out beside it, and drawn on rest. */
const lead = (host: HTMLElement) =>
  host.querySelector("[data-batches-details-lead] > span > span")?.textContent ?? null;
const fold = (host: HTMLElement, which: "checks" | "changes") => {
  const button = host.querySelector<HTMLButtonElement>(`[data-batches-details-fold="${which}"]`);
  if (!button) throw new Error(`no ${which} fold drawn`);
  return button;
};
const counts = (host: HTMLElement) =>
  [...fold(host, "checks").querySelectorAll("[data-checks-count]")].map((each) => each.textContent);

test("batch #3211 opens on the check that failed first, its repair and two folds, no list of names", async () => {
  const host = await draw(repoOf());
  expect(lead(host)).toBe("Code checks and build (Linux) failed first");
  expect(host.querySelector("[data-batches-details-who]")?.textContent).toContain("INF-20921");
  const report = host.querySelector<HTMLElement>("[data-batches-details-report]");
  expect(report?.textContent).toBe(LATEST);
  const line = Number.parseFloat(getComputedStyle(report as HTMLElement).lineHeight);
  expect(report?.getBoundingClientRect().height).toBeLessThanOrEqual(line * 2 + 1);
  expect(counts(host)).toEqual(["2 failed", "61 cancelled", "88 passed"]);
  expect(fold(host, "changes").textContent).toContain("15");
  const open = host.querySelector("[data-batches-details-open]");
  // The first line reads its own check's whole name out once; no other name stands on the card.
  expect(open?.textContent?.split(FAILED[0] as string)).toHaveLength(2);
  for (const name of [...FAILED.slice(1), ...CANCELLED])
    expect(open?.textContent).not.toContain(name);
  expect(open?.querySelectorAll('[data-batches-stop^="member:"]')).toHaveLength(0);
});

test("the opened checks name the 2 failed and group the 61 cancelled into 15 kinds that open", async () => {
  const host = await draw(repoOf());
  const checks = fold(host, "checks");
  await userEvent.click(checks);
  const failed = [...host.querySelectorAll('[data-checks-list="failed"] [data-check]')];
  expect(failed.map((row) => row.getAttribute("data-check"))).toEqual([...FAILED]);
  const cancelled = host.querySelector<HTMLElement>('[data-checks-list="cancelled"]');
  expect(cancelled?.querySelector("h4")?.textContent).toBe("Cancelled before they finished");
  const rows = [...(cancelled?.querySelectorAll(":scope > ul > li") ?? [])];
  expect(rows).toHaveLength(15);
  const counted = rows.map((row) => {
    const kind = row.querySelector("[data-check-kind] > span:nth-child(2)");
    return kind ? Number(kind.textContent) : 1;
  });
  expect(counted.reduce((sum, count) => sum + count, 0)).toBe(61);
  expect(counted).toEqual([...counted].sort((a, b) => b - a));

  const journeys = cancelled?.querySelector<HTMLButtonElement>(
    '[data-check-kind="Desktop journeys"]',
  );
  if (!journeys) throw new Error("no row for the desktop journeys");
  await userEvent.click(journeys);
  const members = [...(journeys.closest("li")?.querySelectorAll("ul li") ?? [])];
  // In the order of their numbers: group 10 after group 9, never after group 1.
  expect(members.map((each) => Number(each.textContent?.match(/group (\d+)\//u)?.[1]))).toEqual([
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
  ]);
});

test("Tab reaches both folds, and Enter and Space open and close them with focus kept", async () => {
  const host = await draw(repoOf());
  const checks = fold(host, "checks");
  const changes = fold(host, "changes");
  checks.focus();
  await userEvent.keyboard("{Enter}");
  expect(checks.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(checks);
  await userEvent.keyboard("{Enter}");
  expect(checks.getAttribute("aria-expanded")).toBe("false");
  await userEvent.tab();
  expect(document.activeElement).toBe(changes);
  await userEvent.keyboard(" ");
  expect(changes.getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(changes);
  expect(host.querySelectorAll('[data-batches-stop^="member:"]')).toHaveLength(15);
});

// The approved plan's words for each reading; a cause that is not known is never named.
const hold = (more: Record<string, unknown>) =>
  openBatch({
    hold: {
      reason: "checks",
      at: NOW - 60_000,
      checks: [...FAILED, ...CANCELLED],
      cancelled: [...CANCELLED],
      firstFailed: FAILED[0],
      detail: null,
      ...more,
    } as never,
  });
test.each([
  [
    "no end times",
    hold({ firstFailed: undefined }),
    "2 checks failed",
    ["2 failed", "61 cancelled", "88 passed"],
  ],
  [
    "only cancelled checks",
    hold({ checks: [...CANCELLED], firstFailed: undefined }),
    "No check failed. 61 were cancelled before they finished.",
    ["61 cancelled", "88 passed"],
  ],
  [
    "a record from before the two were told apart",
    hold({ cancelled: undefined, firstFailed: undefined }),
    "63 checks did not pass",
    ["63 did not pass", "88 passed"],
  ],
])("with %s, the card says only what it knows", async (_name, open, said, counted) => {
  const host = await draw(repoOf(open));
  expect(lead(host)).toBe(said);
  expect(counts(host)).toEqual(counted);
});

test("the first line's short name is a Tab stop that shows the whole name, as the pointer's rest does", async () => {
  const host = await draw(repoOf());
  await userEvent.tab();
  const short = document.activeElement as HTMLElement;
  expect(short.closest("[data-batches-details-lead]")).not.toBeNull();
  await expect.poll(() => document.querySelector("[data-icon-label]")?.textContent).toBe(FAILED[0]);
  // The browser's own tooltip never shows for the keyboard (docs/keyboard.md, "Facts shown on rest").
  await userEvent.click(fold(host, "checks"));
  for (const kind of host.querySelectorAll<HTMLElement>("[data-check-kind]")) kind.click();
  await expect
    .poll(() => host.querySelectorAll("[data-checks-list] ul ul li").length)
    .toBeGreaterThan(40);
  expect(
    host.querySelectorAll("[data-batches-details-lead] [title], [data-checks-list] [title]"),
  ).toHaveLength(0);
});

test("once more checks failed, the card names the first and counts them while the rest still run", async () => {
  const three = [...FAILED, CANCELLED[2] as string];
  const running = hold({ checks: three, cancelled: [] });
  const checks = {
    head: running.head as string,
    at: NOW,
    passed: 30,
    failed: 3,
    cancelled: 0,
    running: 55,
    failedNames: three,
  };
  const host = await draw(repoOf({ ...running, checks }));
  expect(lead(host)).toBe("Code checks and build (Linux) failed first, and 2 more after it");
});

test("while the other checks still run, the card says so, draws their bar and counts them once", async () => {
  const running = hold({ checks: [FAILED[0]], cancelled: [] });
  const host = await draw(
    repoOf({
      ...running,
      checks: {
        head: running.head as string,
        at: NOW,
        passed: 30,
        failed: 1,
        cancelled: 0,
        running: 57,
        failedNames: [FAILED[0] as string],
      },
    }),
  );
  expect(lead(host)).toBe(
    "Code checks and build (Linux) failed. The other checks are still running.",
  );
  const bar = host.querySelector("[data-batches-details-checks]");
  expect(bar?.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(
    "30 passed · 1 failed · 57 running",
  );
  expect(bar?.textContent).toBe("");
  expect(counts(host)).toEqual(["1 failed", "30 passed", "57 running"]);
});

test("a fold's caret points at its label while closed and down while open, in either reading direction", async () => {
  // docs/i18n.md, "Right to left": a mark that points along the line turns with it.
  const page = document.documentElement;
  const before = page.getAttribute("dir");
  /** Where the caret's tip sits from the middle of its ends, in the page's own axes. */
  const pointing = (host: HTMLElement) => {
    const path = fold(host, "checks").querySelector<SVGPathElement>(
      'span[aria-hidden="true"] path',
    );
    const onPage = path?.getScreenCTM();
    if (!path || !onPage) throw new Error("no caret drawn");
    const at = (length: number) => path.getPointAtLength(length).matrixTransform(onPage);
    const whole = path.getTotalLength();
    const [from, tip, to] = [at(0), at(whole / 2), at(whole)];
    const across = tip.x - (from.x + to.x) / 2;
    const down = tip.y - (from.y + to.y) / 2;
    if (Math.abs(across) > Math.abs(down)) return across > 0 ? "right" : "left";
    return down > 0 ? "down" : "up";
  };
  try {
    for (const [dir, closed] of [
      ["ltr", "right"],
      ["rtl", "left"],
    ] as const) {
      page.setAttribute("dir", dir);
      const host = await draw(repoOf(openBatch()));
      expect(pointing(host), dir).toBe(closed);
      await userEvent.click(fold(host, "checks"));
      await expect.poll(() => pointing(host), { message: dir }).toBe("down");
      mounted?.root.unmount();
      mounted?.host.remove();
      mounted?.style.remove();
      mounted = null;
    }
  } finally {
    if (before === null) page.removeAttribute("dir");
    else page.setAttribute("dir", before);
  }
});

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import BatchesDetails from "../../resources/runbooks/batches/panel/cards/details";
import BatchesPanel from "../../resources/runbooks/batches/panel/panel";
import panelCss from "../../resources/runbooks/batches/panel/panel.css?raw";
import { panelStylesheet } from "../../src/renderer/src/plugins/frames/frameStylesheet";
import { propsOf, repoOf } from "./batch3211";

// The panel's build reads its stylesheet as text (src/panels/stylesheet.d.ts);
// this page lays it out from the same file, read as text below.
vi.mock("../../resources/runbooks/batches/panel/panel.css", () => ({ default: "" }));

/**
 * The same ask as `batches-details-checks.test.tsx` (INF-20942), on the card's lists: the changes
 * waiting and left out and the last day's batches show the five rows the captain picked, then a
 * button for the rest; a long reason shows two lines; a merged batch says its count and opens to
 * its changes' titles.
 *
 * Layer: the panel and its card in a page with the panel's stylesheet, with the app's reads as
 * stand-ins.
 */

let mounted: { host: HTMLElement; root: Root; style: HTMLStyleElement } | null = null;

afterEach(() => {
  mounted?.root.unmount();
  mounted?.host.remove();
  mounted?.style.remove();
  mounted = null;
});

async function draw(
  View: typeof BatchesDetails | typeof BatchesPanel,
  width: number,
): Promise<HTMLElement> {
  const style = document.createElement("style");
  style.textContent = `${panelStylesheet(true)}\n${panelCss}`;
  document.head.append(style);
  const host = document.createElement("div");
  host.style.inlineSize = `${width}px`;
  document.body.append(host);
  const root = createRoot(host);
  mounted = { host, root, style };
  flushSync(() => root.render(<View {...propsOf(repoOf())} />));
  // The reads answer in an effect after the mount, which React may run a task later.
  await expect.poll(() => host.querySelector("section")).not.toBeNull();
  return host;
}

const find = (host: HTMLElement, selector: string): HTMLElement => {
  const found = host.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`nothing drawn at ${selector}`);
  return found;
};

test.each([
  ["waiting", "more-line:repo-1", "[data-batches-details-line] tbody tr", 22, "Show 17 more"],
  ["left out", "more-left:repo-1", "[data-batches-details-left-out] li", 7, "Show 2 more"],
  ["last day", "more-done:repo-1", "[data-batches-finished-row]", 7, "Show 2 more"],
])(
  "the %s list shows five rows, and Show more opens the rest by keys with focus kept",
  async (_name, id, row, all, words) => {
    const host = await draw(BatchesDetails, 800);
    expect(host.querySelectorAll(row)).toHaveLength(5);
    const more = find(host, `[data-batches-details-more="${id}"]`);
    expect(more.textContent).toBe(words);
    more.focus();
    await userEvent.keyboard("{Enter}");
    expect(host.querySelectorAll(row)).toHaveLength(all);
    expect(document.activeElement).toBe(more);
    expect(more.textContent).toBe("Show fewer");
    await userEvent.keyboard("{Enter}");
    expect(host.querySelectorAll(row)).toHaveLength(5);
  },
);

test("the waiting heading counts the states its five rows leave out", async () => {
  const host = await draw(BatchesDetails, 800);
  expect(find(host, "[data-batches-details-line-practice]").textContent).toBe(
    "20 fit · 1 clashes with INF-20417 · 1 not checked yet",
  );
});

test("a long reason a change was left out shows two lines and opens whole; a short one has no button", async () => {
  const host = await draw(BatchesDetails, 800);
  const why = find(host, '[data-batches-details-why="t-left-0"]');
  const line = Number.parseFloat(getComputedStyle(why).lineHeight);
  expect(why.getBoundingClientRect().height).toBeLessThanOrEqual(line * 2 + 1);
  await expect
    .poll(() => host.querySelector('[data-batches-details-why-more="t-left-0"]')?.textContent)
    .toBe("Show the whole reason");
  expect(host.querySelector('[data-batches-details-why-more="t-left-1"]')).toBeNull();
  const more = find(host, '[data-batches-details-why-more="t-left-0"]');
  await userEvent.click(more);
  expect(why.scrollHeight).toBeLessThanOrEqual(why.clientHeight + 1);
  expect(why.getBoundingClientRect().height).toBeGreaterThan(line * 2 + 1);
  expect(more.textContent).toBe("Show less");
});

test("a merged batch says how many changes it held and opens to their titles", async () => {
  const host = await draw(BatchesDetails, 800);
  const row = find(host, '[data-batches-finished-row="3193"]');
  expect(row.textContent).toContain("23 changes");
  expect(find(host, "[data-batches-details-last-day]").textContent).not.toContain("INF-19158");
  await userEvent.click(row);
  const tasks = host.querySelectorAll('[data-batches-stop^="done:repo-1:3193:"]');
  expect(tasks).toHaveLength(23);
  expect(tasks[0]?.closest("li")?.textContent).toContain(
    "Split claudeRollingSession.ts along its owners",
  );
});

test("at a phone's width a waiting change is lines of its own, and nothing leaves the card", async () => {
  const host = await draw(BatchesDetails, 340);
  const row = find(host, "[data-batches-details-line] tbody tr");
  const box = (part: string) => find(row, `.fm-batches-details-${part}`).getBoundingClientRect();
  expect(box("state").top).toBeGreaterThanOrEqual(box("title").bottom - 1);
  expect(box("joins").top).toBeGreaterThanOrEqual(box("title").bottom - 1);
  expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth);
});

test("the small panel's changes left out stop at five too", async () => {
  const host = await draw(BatchesPanel, 300);
  await expect.poll(() => host.querySelectorAll('[data-batches-stop^="left:"]')).toHaveLength(5);
  const more = find(host, "[data-batches-left-out-more] button");
  expect(more.textContent).toBe("Show 2 more");
  await userEvent.click(more);
  expect(host.querySelectorAll('[data-batches-stop^="left:"]')).toHaveLength(7);
});

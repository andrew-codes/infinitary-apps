import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { labelSpot } from "../../src/renderer/src/design/core/iconLabel";
import { useRestLabel } from "../../src/renderer/src/design/core/restLabel";
import colors from "../../src/renderer/src/design/tokens/colors.css?inline";
import effects from "../../src/renderer/src/design/tokens/effects.css?inline";
import fonts from "../../src/renderer/src/design/tokens/fonts.css?inline";
import spacing from "../../src/renderer/src/design/tokens/spacing.css?inline";
import typography from "../../src/renderer/src/design/tokens/typography.css?inline";

/**
 * A rest label stays beside what it explains while that moves (the ask:
 * "While an icon's or value's explanation is open, it stays beside what it
 * explains when that moves"). The defect it guards: a task record's Use
 * value refreshes every few seconds, and a wider one pushes Spend onto the
 * next line while Spend's explanation shows, which stayed where Spend was.
 * The row here is that shape: a value whose width changes, and beside it in
 * one wrapping row a value that carries a fact shown on rest. The label
 * shows on keyboard focus, with the pointer resting away from the row: a
 * pointer the value moves out from under leaves it, which takes its label
 * away as any leave does.
 */

let root: Root | null = null;
let setUse: ((words: string) => void) | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  document.body.replaceChildren();
});

function Row() {
  const [use, changeUse] = useState("0.01 processors · 51 MB · 1 process");
  setUse = changeUse;
  const rest = useRestLabel("Estimate · Every part included · App limit", { fact: true });
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 16, width: 480, padding: 24 }}>
      <span
        data-elsewhere
        style={{ position: "fixed", right: 0, bottom: 0, width: 8, height: 8 }}
      />
      <span data-use>{use}</span>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a fact shown on rest is a Tab stop of its own */}
      <span data-spend tabIndex={0} {...rest}>
        $0 of $50
      </span>
    </div>
  );
}

function open() {
  const style = document.createElement("style");
  style.textContent = [colors, effects, fonts, spacing, typography].join("\n");
  document.head.append(style);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root?.render(<Row />));
}

/** Rests the pointer away from the row, then moves focus onto Spend from the keyboard, which shows its label. */
async function focusSpend(value: HTMLElement) {
  const elsewhere = document.querySelector<HTMLElement>("[data-elsewhere]");
  if (!elsewhere) throw new Error("The pointer's resting place is not drawn");
  await userEvent.hover(elsewhere);
  await userEvent.tab();
  expect(document.activeElement).toBe(value);
  await expect.poll(() => label()?.textContent).toBe("Estimate · Every part included · App limit");
}

const spend = () => document.querySelector<HTMLElement>("[data-spend]");
const label = () => document.querySelector<HTMLElement>("[data-icon-label]:not([hidden])");

/**
 * How far the place the app gave the label is from where it places it for
 * Spend's box as it is now, px: centred under Spend, kept inside the
 * window's edge. The label's own box is not read: its fade in moves it 2 px
 * while it plays.
 */
function misplaced(): number {
  const value = spend()?.getBoundingClientRect();
  const shown = label();
  if (!value || !shown) throw new Error("Spend or its label is not drawn");
  const size = { width: shown.offsetWidth, height: shown.offsetHeight };
  const spot = labelSpot(value, size, { width: window.innerWidth, height: window.innerHeight });
  return Math.max(
    Math.abs(Number.parseFloat(shown.style.left) - spot.x),
    Math.abs(Number.parseFloat(shown.style.top) - spot.y),
  );
}

test("the label beside a value follows it when a refresh beside it moves it to the next line", async () => {
  await page.viewport(800, 400);
  open();
  const value = spend();
  if (!value) throw new Error("Spend is not drawn");
  await focusSpend(value);
  const before = value.getBoundingClientRect();
  expect(misplaced()).toBe(0);

  flushSync(() =>
    setUse?.("0,01 процессора · 51,2 МБ в памяти · 1 процесс · 0,01 процессора · 51,2 МБ"),
  );
  const after = value.getBoundingClientRect();
  expect(after.top).toBeGreaterThan(before.bottom);
  expect(Math.abs(after.left - before.left)).toBeGreaterThan(100);

  await expect.poll(misplaced).toBe(0);
  expect(label()?.textContent).toBe("Estimate · Every part included · App limit");
});

test("the label beside a value follows it when the page scrolls under it", async () => {
  await page.viewport(800, 400);
  open();
  document.body.style.height = "2000px";
  const value = spend();
  if (!value) throw new Error("Spend is not drawn");
  await focusSpend(value);
  const was = Number.parseFloat(label()?.style.top ?? "");

  window.scrollTo(0, 40);
  await expect.poll(() => Number.parseFloat(label()?.style.top ?? "")).toBe(was - 40);
  expect(misplaced()).toBe(0);
});

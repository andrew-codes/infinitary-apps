import { themeRule, workOutTheme } from "@shared/colorThemes";
import { expect, onTestFinished, test } from "vitest";
import "../../src/renderer/src/design/styles.css";
import "../../src/renderer/src/phone/phone.css";
import "../../src/renderer/src/phone/settings/settings.css";

/**
 * docs/themes.md, "A theme's look": status dots stay round whatever corners a
 * look asks, and a field a person sees by its outline alone keeps one when the
 * look takes the lines away. This holds for the phone layout a phone's browser
 * draws, whose sheets came beside the look without seeing it.
 *
 * Data: an own theme asking square corners and no lines, the look a person
 * gets from "square corners, no lines".
 * Layer: the phone layout's own two sheets over the window's, on elements in
 * the shape its components draw.
 * Platform prerequisites: none.
 * Shared resources: none beyond the page this file draws in.
 */

const SEED = {
  background: "#1b1f2a",
  text: "#e6e8ee",
  accent: "#7fb4ff",
  hot: "#f2b35b",
  danger: "#ff6b6b",
  captain: "#c49bff",
};

function wear(look: Parameters<typeof workOutTheme>[1]): void {
  const worked = workOutTheme(SEED, look);
  const sheet = document.createElement("style");
  sheet.textContent = themeRule(worked.tokens, worked.look);
  document.head.append(sheet);
  onTestFinished(() => sheet.remove());
}

function draw(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  onTestFinished(() => host.remove());
  return host;
}

const DOTS = [
  [".phone-unread", `<span class="phone-unread"></span>`],
  [".phone-risk-rows i", `<ul class="phone-risk-rows"><li><i></i></li></ul>`],
  [".phone-activity-row > i", `<div class="phone-activity-row"><i></i><span>Ran</span></div>`],
  [".phone-segments label > i", `<div class="phone-segments"><label><i></i>Fast</label></div>`],
] as const;

test("a look's square corners leave the phone layout's status dots round", () => {
  wear({ corners: 0 });
  for (const [name, html] of DOTS) {
    const dot = draw(html).querySelector<HTMLElement>("i, .phone-unread");
    const { borderTopLeftRadius, width } = getComputedStyle(dot as HTMLElement);
    expect(parseFloat(borderTopLeftRadius), name).toBeGreaterThanOrEqual(parseFloat(width) / 2);
  }
  const seat = draw(`<div class="phone-account"><span class="phone-seat"></span></div>`);
  const stop = getComputedStyle(seat.querySelector(".phone-seat") as Element, "::after");
  expect(parseFloat(stop.borderTopLeftRadius), ".phone-seat::after").toBeGreaterThanOrEqual(
    parseFloat(stop.width) / 2,
  );
});

test("a look with no lines keeps the amount field's and an unused seat's outlines", () => {
  wear({ lines: 0 });
  const fieldLine = getComputedStyle(document.documentElement)
    .getPropertyValue("--field-line")
    .trim();
  expect(fieldLine, "the look owes an outline").not.toBe("");
  const probe = draw(`<i style="color: ${fieldLine}"></i>`).firstElementChild as Element;
  const outline = getComputedStyle(probe).color;

  const amount = draw(`<label class="phone-amount"><input value="20"></label>`);
  const input = getComputedStyle(amount.querySelector("input") as Element);
  expect(input.borderTopColor, ".phone-amount input").toBe(outline);

  const seat = draw(`<div class="phone-account"><span class="phone-seat"></span></div>`);
  const stop = getComputedStyle(seat.querySelector(".phone-seat") as Element, "::after");
  expect(stop.borderTopColor, ".phone-seat::after").toBe(outline);
});

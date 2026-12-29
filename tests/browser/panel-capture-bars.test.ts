import { expect, test } from "vitest";
import { buildCaptureHtml } from "../../src/main/host/panelCaptureDocument";
import styles from "../../src/renderer/src/design/styles.css?inline";
import { panelStylesheet } from "../../src/renderer/src/plugins/frames/frameStylesheet";

/**
 * The approved plan of INF-18568, part 1: no place in the app shows a track
 * or arrow buttons, the pictures `capture_panel` takes included. The picture
 * is a copy of one docked panel, so what draws its bars on the rail - the
 * root's mark and the rail around it - comes with the copy.
 */

/** The approved strip a bar takes, and what a rail keeps clear at its window edge without one. */
const STRIP = 12;
/** A docked panel's box where bars take room: a 300 px rail less 12 px on its inner side. */
const PANEL = 288;

const LONG = '<div style="height:120px;overflow-y:auto"><p style="height:600px">Tides</p></div>';

async function copyOf(rail: "left" | "right", dir: "ltr" | "rtl") {
  const html = buildCaptureHtml({
    css: styles,
    panelHtml: `<section data-side-panel="tides"><header>Tides</header><div data-side-panel-body="" style="overflow-y:auto;height:80px;scrollbar-gutter:stable"><div data-capture-frame="0"></div></div></section>`,
    frames: [{ css: panelStylesheet(true), bodyHtml: LONG, width: 244, height: 200 }],
    theme: "dark",
    width: PANEL,
    height: 120,
    place: { rail, barsTakeRoom: true, dir },
  });
  const holder = document.createElement("iframe");
  holder.style.cssText = `width:${PANEL}px;height:120px;border:0`;
  document.body.append(holder);
  try {
    await new Promise<void>((resolve) => {
      holder.addEventListener("load", () => resolve(), { once: true });
      holder.srcdoc = html;
    });
    const copy = holder.contentDocument as Document;
    const at = (selector: string) => copy.querySelector(selector) as HTMLElement;
    const header = at("header").getBoundingClientRect();
    const body = at("[data-side-panel-body]");
    const held = (body.firstElementChild as HTMLElement).getBoundingClientRect();
    const list = at("iframe") as HTMLIFrameElement;
    const inner = list.contentDocument?.querySelector("div") as HTMLElement;
    return {
      header: [header.left, header.right],
      bodyBar: body.offsetWidth - body.clientWidth,
      barAt: held.left > 0 ? "left" : "right",
      listBar: inner.offsetWidth - inner.clientWidth,
      language: getComputedStyle(body.firstElementChild as HTMLElement).direction,
    };
  } finally {
    holder.remove();
  }
}

test("a panel's picture draws the one bar, on its own rail's edge, in the panel and in its page", async () => {
  expect(await copyOf("right", "ltr")).toEqual({
    header: [0, PANEL - STRIP],
    bodyBar: STRIP,
    barAt: "right",
    listBar: STRIP,
    language: "ltr",
  });
  expect(await copyOf("left", "rtl")).toEqual({
    header: [STRIP, PANEL],
    bodyBar: STRIP,
    barAt: "left",
    listBar: STRIP,
    language: "rtl",
  });
});

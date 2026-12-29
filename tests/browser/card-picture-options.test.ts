import { FRAME_BRIDGE_VERSION } from "@shared/plugins/bridge";
import { frameCsp } from "@shared/plugins/containment";
import { buildFrameDocument } from "@shared/plugins/frameDocument";
import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import { cardStylesheet } from "../../src/renderer/src/cards/prototypeSrcdoc";

/**
 * INF-19235's approved plan, from a captain who wrote "i like 2" and meant the picture below it: a caption stands
 * nearer its own picture than the next one at every card width, and a picture offered as an option sits in its own box
 * under its number and words, which the full-screen view shows too. Through the real bridge script and card stylesheet
 * in a sandboxed frame, as the window draws a card.
 */

const FRAME = "picture-options-card";
/** A phone's card, the regular card, the wide one and a full one. */
const WIDTHS = [350, 510, 760, 1000];

const picture = (alt: string) =>
  `<img alt="${alt}" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='960' height='540'%3E%3Crect width='960' height='540' fill='%232a8fbd'/%3E%3C/svg%3E">`;

const CAPTIONED = `
  <figure>${picture("Plain")}<figcaption>A picture</figcaption></figure>
  <figure class="inf-pictures">${picture("Alone")}<figcaption>A group of one</figcaption></figure>
  <figure class="inf-pictures">${picture("Lead")}${picture("Second")}<figcaption>A group of two</figcaption></figure>
  <figure><svg viewBox="0 0 750 90" width="100%"><rect width="750" height="90"/></svg><figcaption>A drawing</figcaption></figure>
  <figure>${picture("Last")}</figure>`;

const OPTIONS = `
  <h3>Four covers</h3>
  <figure class="inf-option"><figcaption><b>1</b> Soup bowl</figcaption>${picture("Cover one")}</figure>
  <figure class="inf-option"><figcaption><b>2</b> Sail boat</figcaption>${picture("Cover two")}</figure>
  <figure class="inf-option"><figcaption><b>3</b> Bicycle</figcaption>${picture("Cover three")}</figure>
  <p>${picture("No option")}</p>`;

type Heard = { type: string; index?: number; pictures?: { alt: string; where?: string }[] };

function inFrame<T, A>(read: (argument: A) => T, argument: A): Promise<Awaited<T>> {
  return commands.evaluateInFrame(FRAME, read.toString(), argument) as Promise<Awaited<T>>;
}

async function mounted(html: string, width: number): Promise<Heard[]> {
  const heard: Heard[] = [];
  const frame = document.createElement("iframe");
  frame.name = FRAME;
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.cssText = `width:${width}px;height:2400px;border:0`;
  addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow) return;
    const data = event.data as Heard & { document?: unknown };
    heard.push(data);
    if (data.type !== "ready") return;
    const post = (message: object) =>
      frame.contentWindow?.postMessage({ fm: FRAME_BRIDGE_VERSION, ...message }, "*");
    post({ type: "keys", pictures: true, escape: false });
    post({ type: "initialize", document: data.document });
  });
  frame.srcdoc = buildFrameDocument({
    csp: frameCsp([]),
    theme: "dark",
    style: cardStylesheet(),
    html,
  });
  document.body.replaceChildren(frame);
  await expect
    .poll(() =>
      inFrame(() => {
        const pictures = [...document.querySelectorAll("img")];
        return (
          pictures.length > 0 &&
          pictures.every(
            (image) => image.naturalWidth > 0 && image.hasAttribute("data-inf-picture"),
          )
        );
      }, null),
    )
    .toBe(true);
  return heard;
}

test.each(WIDTHS)(
  "a caption stands 4 px from its picture and 24 px from the next at %i px",
  async (width) => {
    await mounted(CAPTIONED, width);
    const gaps = await inFrame(
      () =>
        [...document.querySelectorAll("figcaption")].map((caption) => {
          const figure = caption.parentElement as HTMLElement;
          const own = Math.max(
            ...[...figure.querySelectorAll("img, svg")].map(
              (shown) => shown.getBoundingClientRect().bottom,
            ),
          );
          const next = figure.nextElementSibling?.querySelector("img, svg") as Element;
          const words = caption.getBoundingClientRect();
          return [
            Math.round(words.top - own),
            Math.round(next.getBoundingClientRect().top - words.bottom),
          ];
        }),
      null,
    );
    expect(gaps).toEqual([
      [4, 24],
      [4, 24],
      [4, 24],
      [4, 24],
    ]);
  },
);

/** Each option's box, and how its number, words and picture stand in it. */
const boxes = () =>
  inFrame(
    () =>
      [...document.querySelectorAll(".inf-option")].map((option) => {
        const box = option.getBoundingClientRect();
        const heading = (option.querySelector("figcaption") as Element).getBoundingClientRect();
        const number = (option.querySelector("b") as Element).getBoundingClientRect();
        const shown = (option.querySelector("img") as Element).getBoundingClientRect();
        const next = option.nextElementSibling?.getBoundingClientRect();
        return {
          outlined: getComputedStyle(option).borderTopWidth,
          numberInHeading: number.top >= heading.top && number.bottom <= heading.bottom,
          headingAbovePicture: heading.bottom <= shown.top,
          pictureWhole:
            shown.left >= box.left && shown.right <= box.right && shown.bottom <= box.bottom,
          centered: Math.abs(shown.left + shown.right - box.left - box.right) <= 1,
          beforeNext: Math.round((next?.top ?? 0) - box.bottom),
        };
      }),
    null,
  );
const BOX = {
  outlined: "1px",
  numberInHeading: true,
  headingAbovePicture: true,
  pictureWhole: true,
  centered: true,
  beforeNext: 24,
};

test.each(WIDTHS)("each picture option is one box under its number at %i px", async (width) => {
  await mounted(OPTIONS, width);
  expect(await boxes()).toEqual([BOX, BOX, BOX]);
});

test("a maximized card's options grow with their pictures and cut none off", async () => {
  await mounted(OPTIONS, 1000);
  await inFrame(() => document.documentElement.setAttribute("data-inf-maximized", "reading"), null);
  expect(await boxes()).toEqual([BOX, BOX, BOX]);
  expect(
    await inFrame(
      () => document.querySelector(".inf-option img")?.getBoundingClientRect().height,
      null,
    ),
  ).toBeGreaterThan(360);
});

test("the full-screen view names an option by its number and words, and another picture by its heading", async () => {
  const heard = await mounted(OPTIONS, 760);
  await inFrame(
    () => (document.querySelectorAll(".inf-option img")[1] as HTMLElement).click(),
    null,
  );
  await expect.poll(() => heard.find((message) => message.type === "image")?.index).toBe(1);
  expect(
    heard.find((message) => message.type === "image")?.pictures?.map((shown) => shown.where),
  ).toEqual(["1 Soup bowl", "2 Sail boat", "3 Bicycle", "Four covers"]);
});

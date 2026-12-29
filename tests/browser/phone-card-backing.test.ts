import { beforeAll, beforeEach, expect, test } from "vitest";
import { page } from "vitest/browser";

/**
 * The captain's Start on INF-17201 ("the bg color is buggy?"): in a dark theme an Android card's body draws over the
 * card, not over a gray block. Chromium, which draws Android's web view, backs a frame whose color scheme differs from
 * its page's with an opaque #121212. The phones' own card page (`cardHost.ts`) draws here over a surface of one color,
 * as the web view lies over the card, and that color must show beside the body's words.
 */

/** Dark's card on the phone as the user's picture shows it; any color neither theme's backing has would do. */
const SURFACE = [22, 28, 48];
/** A mark drawn by the body's own scheme, so a picture says the frame painted, and in which scheme. */
const LIGHT_MARK = [255, 0, 0];
const DARK_MARK = [0, 0, 255];
const BODY = `<div style="width:60px;height:60px;background:light-dark(rgb(${LIGHT_MARK}),rgb(${DARK_MARK}))"></div>`;

const card = (theme: "dark" | "light", colorTheme?: string) => ({
  body: BODY,
  theme,
  ...(colorTheme ? { colorTheme } : {}),
  fill: [],
  readOnly: false,
  actions: [],
  width: "wide" as const,
});

beforeAll(async () => {
  window.webkit = {
    messageHandlers: {
      cardHost: { postMessage: async () => null },
    },
  };
  await import("../../ios/Infinitary/CardRuntime/cardHost");
});

beforeEach(() => {
  document.documentElement.style.colorScheme = "";
  document.body.style.cssText = `margin:0;background:rgb(${SURFACE})`;
});

/** Whether the frame's picture holds the mark, and the color at its right edge, where the body draws nothing. */
async function painted(mark: number[]) {
  const frame = document.querySelector("iframe");
  if (!frame) return { mark: false, beside: undefined };
  const picture = await page.screenshot({ element: frame, save: false });
  const image = new Image();
  image.src = `data:image/png;base64,${picture}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no drawing surface");
  context.drawImage(image, 0, 0);
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
  const at = (x: number, y: number) => {
    const start = (y * width + x) * 4;
    return [...data.slice(start, start + 3)];
  };
  let found = false;
  for (let i = 0; i < data.length && !found; i += 4)
    found = mark.every((channel, c) => data[i + c] === channel);
  return { mark: found, beside: at(width - 3, Math.floor(height / 2)) };
}

const clear = { mark: true, beside: SURFACE };

test.each([
  ["Dark", undefined],
  ["a dark color theme", "dracula"],
])("a card's body in %s paints nothing behind its words", async (_name, colorTheme) => {
  await window.phoneCard.mount(card("dark", colorTheme));
  await expect.poll(() => painted(DARK_MARK)).toEqual(clear);
});

test("a card open while the theme changes between light and dark still paints nothing behind its words", async () => {
  await window.phoneCard.mount(card("light"));
  await expect.poll(() => painted(LIGHT_MARK)).toEqual(clear);
  window.phoneCard.theme("dark");
  await expect.poll(() => painted(DARK_MARK)).toEqual(clear);
  window.phoneCard.theme("light");
  await expect.poll(() => painted(LIGHT_MARK)).toEqual(clear);
});

test("the Share preview in a dark theme paints nothing behind its words", async () => {
  await window.phoneCard.preview({ title: "The plant swap", html: BODY, theme: "dark" });
  await expect.poll(() => painted(DARK_MARK)).toEqual(clear);
});

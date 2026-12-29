import type { LinkPictureWords } from "@core/cardLinks/linkPreview";
import { LINK_PICTURE } from "@shared/cardLinks";
import { cssFamily, SCRIPT_FACES, scriptOrder } from "@shared/fonts";
import { textDirection } from "@shared/i18n/languages";

/**
 * The page that draws a shared link's own preview (docs/card-links.md, "Preview in posts and chats"), as plain text, so
 * it is read without a window. It draws on a canvas rather than photographing the window, so the picture is the same
 * pixels whatever the screen's scale. The design is the Invitation: the landing page's eclipse, Infinitary's mark, who
 * shared the card and what they ask, and when the link closes. A post draws the picture about 500 px wide, so nothing
 * is written under 44 px, and X lays its title over the lower left, which stays clear.
 */

/** The parts of Space Grotesk and the letters each draws, as `tokens/fonts.css` splits them. */
export const PREVIEW_FACES = [
  {
    file: "spacegrotesk-latin.woff2",
    range:
      "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
  },
  {
    file: "spacegrotesk-latin-ext.woff2",
    range:
      "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF",
  },
  {
    file: "spacegrotesk-vietnamese.woff2",
    range:
      "U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB",
  },
] as const;

/** Runs in the page; every value it reads is in `given`, and it touches nothing but its own canvas. */
const DRAW = `async (given) => {
  const { width, height, maxBytes, sky, faces, words, family, direction } = given;
  document.documentElement.lang = words.language;
  for (const face of faces) {
    const font = new FontFace("Space Grotesk", "url(" + face.url + ")", { weight: "300 700", unicodeRange: face.range });
    document.fonts.add(await font.load());
  }
  const picture = new Image();
  picture.src = sky;
  await picture.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  document.body.append(canvas);
  const c = canvas.getContext("2d", { alpha: false });
  c.fillStyle = "#05070d";
  c.fillRect(0, 0, width, height);
  c.drawImage(picture, -500, 0, 2200, 1400);
  for (const [rx, ry, x, y, strength] of [[440, 56, 600, 390, 0.78], [190, 60, 190, 76, 0.94], [640, 250, 600, 236, 0.94]]) {
    const shade = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    shade.addColorStop(0, "rgba(5,7,13," + strength + ")");
    shade.addColorStop(0.55, "rgba(5,7,13," + strength + ")");
    shade.addColorStop(1, "rgba(5,7,13,0)");
    c.save();
    c.translate(x, y);
    c.scale(rx, ry);
    c.fillStyle = shade;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }
  const letters = (text) => [...new Intl.Segmenter(words.language, { granularity: "grapheme" }).segment(text)].map((part) => part.segment);
  const spaced = (text) => !/[^\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}\\p{Script=Common}\\p{Script=Inherited}]/u.test(text);
  const way = (text) => {
    const first = /\\p{L}/u.exec(text)?.[0];
    return first ? (/[\\p{Script=Arabic}\\p{Script=Hebrew}\\p{Script=Syriac}\\p{Script=Thaana}\\p{Script=Nko}]/u.test(first) ? "rtl" : "ltr") : direction;
  };
  const set = (text, size, tight) => {
    c.font = "500 " + size + "px " + family;
    c.letterSpacing = tight && spaced(text) ? -0.05 * size + "px" : "0px";
    c.direction = way(text);
  };
  const cut = (text, size, tight, room) => {
    set(text, size, tight);
    if (c.measureText(text).width <= room) return text;
    const parts = letters(text);
    while (parts.length > 1 && c.measureText(parts.join("").trimEnd() + "\\u2026").width > room) parts.pop();
    return parts.join("").trimEnd() + "\\u2026";
  };
  const write = (text, size, tight, middle) => {
    set(text, size, tight);
    const box = c.measureText(text);
    c.textBaseline = "alphabetic";
    c.fillText(text, width / 2, middle + (box.fontBoundingBoxAscent - box.fontBoundingBoxDescent) / 2);
  };
  // The mark reads left to right in every language, as the app draws it.
  c.save();
  c.translate(56, 46);
  c.scale(58 / 824, 58 / 824);
  c.translate(-100, -100);
  c.lineJoin = "round";
  c.strokeStyle = "#3fb0ea";
  c.lineWidth = 42;
  c.stroke(new Path2D("M716 512 614 689H410L308 512 410 335H614Z"));
  c.strokeStyle = "#7fdcff";
  c.lineWidth = 60;
  c.stroke(new Path2D("M512 130 843 321V703L512 894 181 703V321Z"));
  c.fillStyle = "#7fdcff";
  c.beginPath();
  c.arc(512, 512, 46, 0, Math.PI * 2);
  c.fill();
  c.restore();
  c.fillStyle = "#eef2fb";
  c.font = '500 44px "Space Grotesk"';
  c.direction = "ltr";
  c.textAlign = "left";
  const own = c.measureText("Infinitary");
  c.fillText("Infinitary", 130, 75 + (own.fontBoundingBoxAscent - own.fontBoundingBoxDescent) / 2);
  c.textAlign = "center";
  const lines = [words.name, words.what];
  const tall = lines.every(spaced) ? 1.06 : 1.22;
  const fits = (size) => 2 * tall * size <= 232 && lines.every((line) => {
    set(line, size, true);
    return c.measureText(line).width <= 1080;
  });
  let size = 116;
  while (size > 60 && !fits(size)) size -= 2;
  // A title that shrank sits lower in its 232 px, so it stays with the line under it.
  const middle = 234 + (232 - 2 * tall * size) / 4;
  lines.forEach((line, index) => write(cut(line, size, true, 1080), size, true, middle + (index - 0.5) * tall * size));
  let small = 46;
  while (small > 44 && (set(words.foot, small, false), c.measureText(words.foot).width > 1080)) small -= 1;
  c.globalAlpha = 0.86;
  write(cut(words.foot, small, false, 1080), small, false, 396);
  for (let quality = 0.92; quality > 0.3; quality -= 0.08) {
    const jpeg = canvas.toDataURL("image/jpeg", quality).split(",")[1];
    if (jpeg && (jpeg.length / 4) * 3 <= maxBytes) return { ok: true, jpeg };
  }
  return { ok: false, reason: "the picture is too large" };
}`;

/** The script that draws `words`: `urls` are the eclipse, then each of `PREVIEW_FACES` in order. */
export function linkPictureScript(words: LinkPictureWords, urls: readonly string[]): string {
  const [sky, ...faces] = urls;
  const scripts = scriptOrder(words.language, []);
  // Every script's faces follow the language's own, so a name in another script still takes a face made for it.
  const order = [...scripts, ...Object.keys(SCRIPT_FACES).filter((one) => !scripts.includes(one))];
  const families = new Set([
    // i18n-exempt: a typeface name
    "Space Grotesk",
    ...order.flatMap((one) => SCRIPT_FACES[one]?.ui ?? []),
  ]);
  const given = {
    ...LINK_PICTURE,
    sky,
    faces: PREVIEW_FACES.map((face, index) => ({ url: faces[index], range: face.range })),
    words,
    // i18n-exempt: a font list, never shown as words
    family: `${[...families].map(cssFamily).join(", ")}, system-ui, sans-serif`,
    direction: textDirection(words.language),
  };
  return `(${DRAW})(${JSON.stringify(given)})`;
}

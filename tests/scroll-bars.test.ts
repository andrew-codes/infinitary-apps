import { expect, it } from "vitest";
import { SHEET, SKILL_SHEET, scrollBarProblems } from "../scripts/scroll-bars";

// The approved plan (INF-18568, part 1): one shared scroll bar for every
// scrolling place, and a repository check refuses a second style.

const shared = {
  [SHEET]: "::-webkit-scrollbar { width: 12px; }",
  [SKILL_SHEET]: "::-webkit-scrollbar { width: 12px; }",
};
const places = (files: Record<string, string>) =>
  scrollBarProblems({ ...shared, ...files }).map((problem) => problem.replace(/^(\S+:).*/, "$1"));

it("refuses a second scroll bar in a stylesheet, a page, an inline style and a markup string", () => {
  expect(
    places({
      "src/panels/now/panel.css":
        ".list {\n  overflow: auto;\n}\n.list::-webkit-scrollbar { width: 3px; }",
      "src/renderer/src/app/gate.css": ".gate {\n  scrollbar-width: thin;\n}",
      "src/renderer/src/plugins/builtin/observe/observe.html":
        "<style>\n.log { scrollbar-color: red blue; }\n</style>",
      "src/renderer/src/app/List.tsx": 'const s = {\n  scrollbarWidth: "thin",\n};',
      "src/core/secrets/askCard.ts": "const css = `\n  pre::-webkit-scrollbar { height: 4px }`;",
    }),
  ).toEqual([
    "src/panels/now/panel.css:4:",
    "src/renderer/src/app/gate.css:2:",
    "src/renderer/src/plugins/builtin/observe/observe.html:2:",
    "src/renderer/src/app/List.tsx:2:",
    "src/core/secrets/askCard.ts:2:",
  ]);
});

it("accepts a bar hidden on purpose, a kept gutter, and words about bars in a comment", () => {
  expect(
    places({
      "src/panels/now/board.css":
        "/* No ::-webkit-scrollbar here. */\n.chips { scrollbar-width: none; scrollbar-gutter: stable; }",
      "src/renderer/src/app/Row.tsx":
        '// scrollbar-width: thin would turn the shared bar off\nconst s = { scrollbarWidth: "none", scrollbarGutter: "stable" };',
      "tests/browser/card.test.tsx": "[data-card-body]::-webkit-scrollbar { width: 15px; }",
    }),
  ).toEqual([]);
});

it("refuses a design skill sheet that drifted from the app's", () => {
  expect(places({ [SKILL_SHEET]: "::-webkit-scrollbar { width: 8px; }" })).toEqual([
    `${SKILL_SHEET}:`,
  ]);
});

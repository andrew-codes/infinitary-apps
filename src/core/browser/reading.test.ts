import { describe, expect, it } from "vitest";
import type { BrowserNode } from "./outline";
import {
  applyMarks,
  applyScreen,
  applyTextLayout,
  fullPageClip,
  isPageNoise,
  marksFromSnapshot,
  screenFromSnapshot,
} from "./reading";

const strings = [
  "time",
  "datetime",
  "2026-10-08T21:52:52Z",
  "title",
  "Oct 8, 2026, 2:52 PM PDT",
  "div",
];

describe("marks read off a page", () => {
  it("reads a time element's datetime and a title tooltip, and ignores the rest", () => {
    const marks = marksFromSnapshot({
      strings,
      documents: [
        {
          nodes: {
            nodeName: [0, 5],
            backendNodeId: [40, 41],
            attributes: [
              [1, 2, 3, 4],
              [3, 4],
            ],
          },
        },
      ],
    });
    expect(marks.get(40)).toEqual({
      datetime: "2026-10-08T21:52:52Z",
      title: "Oct 8, 2026, 2:52 PM PDT",
    });
    expect(marks.get(41)).toEqual({ title: "Oct 8, 2026, 2:52 PM PDT" });
    expect(marks.has(99)).toBe(false);
  });

  it("copies a time onto the text inside it, which is what the outline names", () => {
    const marks = marksFromSnapshot({
      strings: ["time", "datetime", "2026-10-08T21:52:52Z", "#text"],
      documents: [
        {
          nodes: {
            nodeName: [0, 3],
            backendNodeId: [40, 80],
            attributes: [[1, 2], []],
            parentIndex: [-1, 0],
          },
        },
      ],
    });
    expect(marks.get(80)).toEqual({ datetime: "2026-10-08T21:52:52Z" });
  });

  it("copies those marks onto the accessibility node they belong to", () => {
    const nodes: BrowserNode[] = [
      {
        id: "1",
        role: "StaticText",
        name: "2 hours ago",
        ignored: false,
        childIds: [],
        target: 40,
        properties: {},
      },
    ];
    const marked = applyMarks(nodes, new Map([[40, { datetime: "2026-10-08T21:52:52Z" }]]));
    expect(marked[0]?.properties.datetime).toBe("2026-10-08T21:52:52Z");
    expect(nodes[0]?.properties.datetime).toBeUndefined();
  });
});

describe("a whole-page picture", () => {
  it("is at least as wide as the window, so the scrollbar is not left out", () => {
    expect(
      fullPageClip({ width: 1280, height: 800 }, { width: 1265, height: 2400 }, 8_000),
    ).toEqual({
      width: 1280,
      height: 2400,
    });
    expect(
      fullPageClip({ width: 1280, height: 800 }, { width: 2000, height: 9_000 }, 8_000),
    ).toEqual({
      width: 2000,
      height: 8_000,
    });
  });
});

describe("a page error that says nothing about the page", () => {
  it("leaves out a signed-out navigation payload 404, and keeps a real error", () => {
    expect(
      isPageNoise(
        "Failed to load resource: the server responded with a status of 404 () (https://github.com/_global-navigation/payloads.json)",
      ),
    ).toBe(true);
    expect(isPageNoise("TypeError: x is undefined")).toBe(false);
    expect(isPageNoise("Failed to load resource: 404 (https://example.com/missing)")).toBe(false);
  });
});

describe("which elements the window shows", () => {
  const viewport = { width: 1280, height: 800 };
  // Four laid-out elements on a page scrolled 1,000 pixels down; a fifth is not laid out.
  const snapshot = {
    documents: [
      {
        nodes: { backendNodeId: [10, 11, 12, 13, 14] },
        layout: {
          nodeIndex: [0, 1, 2, 3],
          bounds: [
            [0, 0, 1280, 3000],
            [8, 200, 600, 40],
            [8, 1200, 600, 40],
            [8, 1900, 600, 40],
          ],
        },
        scrollOffsetY: 1000,
      },
      // A frame's own document is not read.
      { nodes: { backendNodeId: [20] }, layout: { nodeIndex: [0], bounds: [[0, 0, 10, 10]] } },
    ],
  };

  it("reads an element on screen when its box meets the window once the scroll is taken off", () => {
    const screen = screenFromSnapshot(snapshot, viewport);
    expect([...screen.onScreen].sort()).toEqual([10, 12]);
    expect([...screen.laidOut].sort()).toEqual([10, 11, 12, 13]);
  });

  it("marks only the nodes the page lays out, leaving the rest to their parent", () => {
    const node = (target: number): BrowserNode => ({
      id: String(target),
      role: "StaticText",
      name: "",
      ignored: false,
      childIds: [],
      properties: {},
      target,
    });
    const marked = applyScreen(
      [node(11), node(12), node(14)],
      screenFromSnapshot(snapshot, viewport),
    );
    expect(marked.map((each) => each.onScreen)).toEqual([false, true, undefined]);
    expect(applyScreen([node(11)], screenFromSnapshot({}, viewport))[0]?.onScreen).toBeUndefined();
  });

  it("gives each element the window shows its box from the window's top left, for Point at", () => {
    const screen = screenFromSnapshot(snapshot, viewport);
    expect(screen.boxes?.get(12)).toEqual({ x: 8, y: 200, width: 600, height: 40 });
    expect(screen.boxes?.has(11)).toBe(false);
    expect(screen.boxes?.has(13)).toBe(false);
    const [shown, above] = applyScreen(
      [
        {
          id: "12",
          role: "link",
          name: "",
          ignored: false,
          childIds: [],
          properties: {},
          target: 12,
        },
        {
          id: "11",
          role: "link",
          name: "",
          ignored: false,
          childIds: [],
          properties: {},
          target: 11,
        },
      ],
      screen,
    );
    expect(shown?.box).toEqual({ x: 8, y: 200, width: 600, height: 40 });
    expect(above?.box).toBeUndefined();
  });
});

describe("where a page lays its text out", () => {
  // Read off the app's own browser: two texts in divs under a 3,000 pixel gap,
  // two side by side in inline boxes, and one in a frame. INF-17633: a key
  // shown there must not read as joined to its label, nor half a key as whole.
  const snapshot = {
    documents: [
      {
        nodes: { backendNodeId: [94, 95, 103, 104] },
        layout: {
          nodeIndex: [0, 1, 2, 3],
          bounds: [
            [8, 3267.40625, 58.359375, 18],
            [8, 3285.40625, 48.59375, 18],
            [8, 3357.40625, 39.984375, 18],
            [47.984375, 3357.40625, 41.546875, 18],
          ],
        },
      },
      {
        nodes: { backendNodeId: [124] },
        layout: { nodeIndex: [0], bounds: [[8, 26, 40.890625, 18]] },
      },
    ],
  };
  const text = (target: number): BrowserNode => ({
    id: String(target),
    role: "StaticText",
    name: "",
    ignored: false,
    childIds: [],
    properties: {},
    target,
  });

  it("gives text below the window and in a frame its place, and a text it lays out nowhere none", () => {
    const placed = applyTextLayout([95, 104, 124, 7].map(text), snapshot);
    expect(placed.map((one) => one.layout)).toEqual([
      { x: 8, y: 3285.40625, width: 48.59375, height: 18 },
      { x: 47.984375, y: 3357.40625, width: 41.546875, height: 18 },
      { x: 8, y: 26, width: 40.890625, height: 18 },
      undefined,
    ]);
  });
});

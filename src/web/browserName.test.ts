import { describe, expect, it } from "vitest";
import { browserName } from "./browserName";

/**
 * How a paired browser is listed in Settings -> Devices, from the approved
 * plan for notifications in a paired browser, which shows each browser's own
 * notifications there: the row says which device it is (docs/browser-door.md).
 */
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit";

describe("a paired browser's name", () => {
  it.each([
    ["Safari on iPhone", `${IPHONE} Version/26.0 Mobile/15E148 Safari/604.1`, 5],
    // The page on its Home Screen.
    ["Safari on iPhone", `${IPHONE} Mobile/15E148`, 5],
    ["Chrome on iPhone", `${IPHONE} CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1`, 5],
    ["Firefox on iPhone", `${IPHONE} FxiOS/146.0 Mobile/15E148 Safari/605.1.15`, 5],
    ["Edge on iPhone", `${IPHONE} Version/18.0 EdgiOS/143.0.0.0 Mobile/15E148 Safari/604.1`, 5],
    ["Safari on iPad", `${MAC}/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15`, 5],
    ["Safari on iPad", `${MAC}/605.1.15 (KHTML, like Gecko)`, 5],
    ["Safari on Mac", `${MAC}/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15`, 0],
    ["Chrome on Mac", `${MAC}/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36`, 0],
    [
      "Chrome on Android",
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
      5,
    ],
    [
      "Edge on Windows",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0",
      10,
    ],
    [
      "Firefox on Linux",
      "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0",
      0,
    ],
  ])("is %s", (name, said, touchPoints) => {
    expect(browserName(said, touchPoints)).toBe(name);
  });
});

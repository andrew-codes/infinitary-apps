import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { AskedLine } from "../../src/renderer/src/cards/AskedLine";
import { inspectScreen, speak } from "./languageSweep";

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

/**
 * A branch run seeded a card at 11:59 PM and swept it after midnight, so its
 * asked label read "· Dec 24, 11:59 PM" and the sweep's ledger, which names
 * "<local time>", failed with no word untranslated (INF-17714).
 */
test("a card label from yesterday reads as the sweep's local time, as today's does", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 25, 0, 1));
  speak("en-XA");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const asked = "Which of these can wait?";
  for (const at of [new Date(2026, 11, 24, 23, 59), new Date(2026, 11, 25, 0, 0)]) {
    flushSync(() => root.render(<AskedLine asked={{ at: at.getTime(), text: asked }} />));
    expect(inspectScreen(host, new Set([asked]))).toEqual([
      "data-card-asked-label text: <local time>",
    ]);
  }
  root.unmount();
});

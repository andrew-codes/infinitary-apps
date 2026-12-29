import type { PanelFeedLine, PanelProps } from "@infinitary/contracts";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import ActivityPanel from "../../src/panels/activity/panel";
import activityCss from "../../src/panels/activity/panel.css?raw";
import { FeedLine } from "../../src/renderer/src/design/panel/FeedLine";
import appFonts from "../../src/renderer/src/design/tokens/fonts.css?inline";
import { panelStylesheet } from "../../src/renderer/src/plugins/frames/frameStylesheet";
import { textDirection } from "../../src/shared/i18n/languages";
import * as m from "../../src/shared/i18n/messages.generated";
import { feedRelativeAge } from "../../src/shared/relativeAge";
import { speak } from "./languageSweep";

/**
 * Every age in the Activity panel, and in the `FeedLine` a panel people
 * build draws, reads in the window's language on one line, inside its row
 * and clear of the words beside it (the ask: the desktop's short ages in
 * every language). The defect it guards: a 32px column sized for English
 * `59m` broke German `59 Min.` over two lines and pushed French
 * `maintenant` out of the panel.
 *
 * Each line is one form of an age at the widest it gets before the next:
 * now, 59 minutes, 23 hours and 999 days, each half a unit past its start,
 * so a slow run never reaches the next.
 */

// The panel's build reads its stylesheet as text (src/panels/stylesheet.d.ts);
// this page lays it out from the same file, read as text above.
vi.mock("../../src/panels/activity/panel.css", () => ({ default: "" }));

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const AGES = [999 * DAY + 12 * HOUR, 23 * HOUR + 30 * MINUTE, 59 * MINUTE + 30 * SECOND, 0];
const WORDS = "Compared the harbor's tide chart with the readings its office sent this week.";
/** The room a side panel's page has in a window 1280px wide. */
const PANEL_WIDTH = 245;

let mounted: { host: HTMLElement; style: HTMLStyleElement; root: Root } | null = null;

afterEach(() => {
  mounted?.root.unmount();
  mounted?.host.remove();
  mounted?.style.remove();
  mounted = null;
  speak("en");
});

async function draw(what: React.ReactNode): Promise<HTMLElement> {
  const style = document.createElement("style");
  style.textContent = `${panelStylesheet()}\n${activityCss}\n${appFonts}`;
  document.head.append(style);
  const host = document.createElement("div");
  host.style.width = `${PANEL_WIDTH}px`;
  document.body.append(host);
  const root = createRoot(host);
  mounted = { host, style, root };
  flushSync(() => root.render(what));
  await expect.poll(() => host.textContent).toContain(WORDS);
  await document.fonts.ready;
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  return host;
}

function activity(lines: readonly PanelFeedLine[]) {
  const props = {
    id: "activity",
    reads: {
      subscribe: (name: string, ...rest: unknown[]) => {
        const listener = rest.find((each) => typeof each === "function") as (v: unknown) => void;
        if (name === "feed.recent") queueMicrotask(() => listener(lines));
        return () => {};
      },
    },
    rail: { summarize: () => {} },
    asks: { onFocus: () => () => {} },
    point: { peekLine: () => {} },
    view: { focusedProjectId: null, litTaskId: null },
  } as unknown as PanelProps;
  return <ActivityPanel {...props} />;
}

/** Each row's age: its text, its lines, and whether it stays in its row and clear of the words. */
function readAges(rows: Iterable<Element>, rtl: boolean) {
  return [...rows].map((row) => {
    const age = row.lastElementChild;
    const words = age?.previousElementSibling;
    if (!age || !words) throw new Error("a row draws no age beside its words");
    // The age's own text, not its box: an overrun draws past the box.
    const ink = document.createRange();
    ink.selectNodeContents(age);
    const at = ink.getBoundingClientRect();
    const beside = words.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    return {
      text: age.textContent,
      lines: new Set([...ink.getClientRects()].map((line) => Math.round(line.top))).size,
      clear: rtl ? at.right <= beside.left : at.left >= beside.right,
      // Half a pixel is the rounding of a text run's own width.
      inside: at.left >= box.left - 0.5 && at.right <= box.right + 0.5,
    };
  });
}

const oneLine = (text: string) => ({ text, lines: 1, clear: true, inside: true });

test.each(m.CATALOG_LANGUAGES)("ages read whole beside their words in %s", async (tag) => {
  speak(tag);
  const rtl = textDirection(tag) === "rtl";
  const expected = [
    m.recordAgeShortDays({ days: "999" }),
    m.recordAgeShortHours({ hours: "23" }),
    m.recordAgeShortMinutes({ minutes: "59" }),
    m.recordAgeShortNow(),
  ].map(oneLine);

  const now = Date.now();
  const lines = AGES.map((ago) => ({ kind: "info" as const, text: WORDS, at: now - ago }));
  const panel = await draw(activity(lines));
  expect(readAges(panel.querySelectorAll("[data-feed-row]"), rtl)).toEqual(expected);
  mounted?.root.unmount();
  mounted?.host.remove();
  mounted?.style.remove();

  const feed = await draw(
    <div>
      {AGES.map((ago) => (
        <FeedLine key={ago} kind="report" time={feedRelativeAge(now - ago, now)}>
          {WORDS}
        </FeedLine>
      ))}
    </div>,
  );
  expect(readAges(feed.firstElementChild?.children ?? [], rtl)).toEqual(expected);
});

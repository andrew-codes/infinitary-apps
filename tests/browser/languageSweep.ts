import { setCurrentLanguage } from "@shared/i18n/current";
import { textDirection } from "@shared/i18n/languages";
import { expect } from "vitest";
import { type ScreenGroups, screenLedger } from "../../scripts/languageDebt";
import ledger from "../../scripts/languageSites.json?raw";
import { pageLoadClock } from "./loadClock";

const { screens }: { screens: ScreenGroups } = JSON.parse(ledger);

export const languages = ["en-XA", "ar-XB", "pl"] as const;

/** Pseudo languages are preload overrides, not saved choices. The test setup has loaded every catalog. */
export function speak(tag: string) {
  document.documentElement.lang = tag;
  document.documentElement.dir = textDirection(tag);
  setCurrentLanguage(tag);
}

/** Mark the author's words, never the whole row that also carries app labels. */
export function inspectScreen(root: Element, authored: ReadonlySet<string> = new Set()) {
  const failures: string[] = [];
  const doc = root.ownerDocument;
  const checkWords = doc.documentElement.lang === "en-XA";
  const written = new WeakSet<Node>();
  // Mark only text nodes. The parent can also hold an app control, such as Chat.
  for (const node of root.querySelectorAll(
    [
      "[data-card-title]",
      "[data-card-meta]",
      "[data-last-turn-words]",
      "[data-last-turn] .status",
      "[data-card-choice]:not([data-note-done])",
      "[data-record-title]",
      "[data-record-card] > :nth-child(2)",
      "[data-card-files-names]",
      "[data-card-file-line] > span:first-child",
      ".fm-sent-gone-name",
      "[data-crew-model-name]",
      "[data-question-bubble-words]",
      "[data-voice-input-field]",
      "textarea",
      "[data-thread-message]:not([data-thread-message=host]) > div:nth-child(2) > span:first-child",
      "[data-revision-link]",
      // A key chord reads the same in every language.
      "[data-keyboard-call-mute-key]",
    ].join(","),
  )) {
    const walker = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let part = walker.nextNode(); part; part = walker.nextNode()) written.add(part);
  }
  for (const el of [root, ...root.querySelectorAll("*")]) {
    if (
      !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
      el.closest("[hidden], [inert]")
    )
      continue;
    const style = doc.defaultView?.getComputedStyle(el);
    if (!style) throw new Error("No layout window");
    // Accessible-only crew names are clipped to zero ink, even with a nonempty layout box.
    if (style.clipPath === "inset(50%)") continue;
    const key =
      Array.from(el.attributes).find((a) => a.name.startsWith("data-"))?.name ??
      el.classList.item(0) ??
      el.localName;
    if (el.clientWidth && el.scrollWidth > el.clientWidth)
      failures.push(`${key} horizontal overflow`);
    if (
      el.clientHeight &&
      el.scrollHeight > el.clientHeight &&
      !["scroll", "auto"].includes(style.overflowY)
    )
      failures.push(`${key} vertical overflow`);
    if (!checkWords) continue;
    const inspect = (value: string, kind: string) => {
      const text = value.trim();
      if (!text || authored.has(text)) return;
      // A catalog blank can itself hold a message. Only unbracketed runs count.
      let depth = 0;
      let raw = "";
      for (const ch of text) {
        if (ch === "[") depth++;
        else if (ch === "]" && depth) depth--;
        else if (!depth) raw += ch;
      }
      if (depth) raw = text;
      if (!/\p{L}/u.test(raw)) return;
      // A new scratch directory and a different wall clock are not new findings.
      // A run that crosses midnight draws an earlier time with its month and day.
      const valueKey =
        key === "data-projects-folder-path"
          ? "<project path>"
          : raw
              .trim()
              .replace(/(wait recorded )\d+:\d+ [AP]M [\w+:-]+$/, "$1<local time>")
              .replace(
                /^(?:· )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:, [A-Z][a-z]+ \d+,)? \d+:\d+ [AP]M(?: [A-Z]{2,5})?$|^(?:· )?(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d+, )?\d+:\d+ [AP]M$/,
                "<local time>",
              );
      failures.push(`${key} ${kind}: ${valueKey}`);
    };
    // One translated sentence around an element of its own: a duration's span, an offered version's link.
    if (el.matches("[data-time-whole], [data-update-line]")) {
      inspect(el.textContent ?? "", "text");
      continue;
    }
    for (const child of el.childNodes)
      if (child.nodeType === Node.TEXT_NODE && !written.has(child))
        inspect(child.textContent ?? "", "text");
    if (el.matches(":placeholder-shown"))
      inspect(el.getAttribute("placeholder") ?? "", "placeholder");
  }
  return failures.sort();
}

/** Frames in a row a screen changes nothing in before the sweep reads it. */
const STILL_FRAMES = 5;
/** The load time a screen gets to come to rest, inside a browser test's own limit and its hooks'. */
const REST_BUDGET_MS = 10_000;

/** A frame, then the work it queued: React commits what a frame's size observers decide in a task of its own. */
const nextTurn = (view: Window) =>
  new Promise<void>((resolve) =>
    view.requestAnimationFrame(() => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        resolve();
      };
      port2.postMessage(null);
    }),
  );

/** What the screen has started and not finished, or undefined when nothing is under way. */
function underWay(doc: Document): string | undefined {
  if (doc.fonts.status === "loading") return "a font is loading";
  // A card's body draws in a sandboxed frame, a process of its own, and then
  // tells its card how tall it is. The page stands still meanwhile, so no
  // count of still frames shows that a slow body is still to come.
  const body = doc.querySelector<HTMLIFrameElement>(
    "iframe[sandbox][srcdoc]:not([data-frame-drawn])",
  );
  if (body) return `${JSON.stringify(body.title)} has not drawn`;
  const ending = doc
    .getAnimations()
    .find(
      (each) =>
        each.playState === "running" && each.effect?.getComputedTiming().endTime !== Infinity,
    );
  return ending && `${(ending as CSSAnimation).animationName ?? "an animation"} is running`;
}

/**
 * Reads a screen once it is at rest, so the reading is the same on a fast and
 * a busy computer. A change of language draws the whole window again over
 * several frames: a crew name mounts after its character and fades in from
 * nothing, and a card's file list draws every file before its measured room
 * folds it to a counting row. A reading between two of those steps misses the
 * later one's overflow (INF-19214).
 *
 * A written attribute alone does not count as a change, since the crew's
 * painter writes some on every frame; what it changes on screen shows in the
 * readings, which must agree.
 */
async function inspectAtRest(root: Element, authored?: ReadonlySet<string>): Promise<string[]> {
  const doc = root.ownerDocument;
  const view = doc.defaultView;
  if (!view) throw new Error("No view");
  const clock = pageLoadClock() ?? performance;
  const end = clock.now() + REST_BUDGET_MS;
  let redrawn = false;
  const drawing = new MutationObserver(() => {
    redrawn = true;
  });
  drawing.observe(doc, { childList: true, characterData: true, subtree: true });
  try {
    let reading: string[] | undefined;
    for (let still = 0; still < STILL_FRAMES || !reading; ) {
      redrawn = false;
      await nextTurn(view);
      let change = redrawn ? "its elements or words changed" : underWay(doc);
      if (!change) {
        const last = reading?.join(", ");
        reading = inspectScreen(root, authored);
        if (reading.join(", ") !== last)
          change = `its findings changed from ${last} to ${reading.join(", ")}`;
      }
      still = change ? 0 : still + 1;
      if (change && clock.now() > end) throw new Error(`The screen never came to rest: ${change}.`);
    }
    return reading;
  } finally {
    drawing.disconnect();
  }
}

export function sweep() {
  const findings: string[] = [];
  const visited = new Set<string>();
  return {
    async read(screen: string, root: Element, authored?: ReadonlySet<string>) {
      const issues = await inspectAtRest(root, authored);
      const lang = root.ownerDocument.documentElement.lang;
      visited.add(`${lang} ${screen}`);
      for (const failure of issues) findings.push(`${lang} ${screen}: ${failure}`);
      return issues;
    },
    verify() {
      const platform = navigator.platform.startsWith("Mac")
        ? "mac"
        : navigator.platform.startsWith("Win")
          ? "windows"
          : "linux";
      const expected = Object.values(screenLedger(screens, platform, visited)).flat();
      expect(findings.sort()).toEqual(expected.sort());
    },
  };
}

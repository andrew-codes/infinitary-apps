import { availableParallelism, loadavg } from "node:os";
import { basename, join } from "node:path";
import type { CDPSession, Frame, Page } from "@playwright/test";
import type { WriteAsk } from "@shared/writeAsk";
import type { BrowserCommand, TestProject } from "vitest/node";
import type { readerApprovalCard as ReaderApprovalCard } from "../../src/core/orchestrator/forgeApprovalCard";
import type * as SecretApprovalCard from "../../src/core/secrets/approvalCard";
import type { HomePolicy, HomeRead, HomeSeed, holdLine, readHome } from "./browserFreshHome";
import type {
  LoadReading,
  ReducedMotion,
  ReducedTransparency,
  SecretUseCard,
  WordGesture,
} from "./browserProvided";
import { GRADES_BUDGETS } from "./budgets";
import { firstmateIdleReadings, layoutReadings } from "./journeyHelperPages";
import { processorShare } from "./loadClock";
import { pageGuardCopies } from "./pageGuardCopies";
import { pageGuardHolds } from "./pageGuardHolds";
import { pageGuardCaptures, pageGuardMedia } from "./pageGuardMedia";
import { pageGuardPasskeys } from "./pageGuardPasskeys";
import { pageGuardReads } from "./pageGuardReads";

/**
 * What a browser test asks of the page that holds it, beyond the runner's
 * own user events (docs/testing.md, "The browser layer"): the media a
 * person's Mac sets (Reduced motion, Reduce transparency), applied to the whole page as the
 * window's Chromium applies the system setting, a reading inside a
 * sandboxed frame the page cannot script, the page's cookies cleared, its
 * garbage collected, the answers of a home seeded for the test's story, and
 * the journeys' own Playwright helpers read on a plain page
 * (`journeyHelperPages.ts`), and the beat of the page's load clock.
 */
const emulateReducedMotion: BrowserCommand<[ReducedMotion]> = async (context, reducedMotion) => {
  await context.page.emulateMedia({ reducedMotion });
};

/**
 * Puts the page's Reduce transparency media at `value`, or back at the
 * computer's own setting with `null`. Playwright's `emulateMedia` has no such
 * feature, so the override goes through a CDP session of its own, kept while
 * the override holds: Chromium keeps each session's media overrides apart and
 * drops them when it detaches, so this leaves the motion override alone.
 */
const emulateReducedTransparency: BrowserCommand<[ReducedTransparency | null]> = async (
  { page },
  value,
) => {
  const held = transparencySessions.get(page);
  if (value === null) {
    transparencySessions.delete(page);
    await held?.detach();
    return;
  }
  const session = held ?? (await page.context().newCDPSession(page));
  transparencySessions.set(page, session);
  await session.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-transparency", value }],
  });
};

const transparencySessions = new WeakMap<Page, CDPSession>();

/**
 * Finds a frame of the test's page: the one named `frame`, or the one whose
 * element carries `frame.title`, as a card body's frame carries its card's.
 *
 * The test asks once its page shows the frame drawn, and that word reaches
 * this process over the runner's own connection, while the browser's word
 * that the frame exists comes over Playwright's: on a busy computer it may
 * still be unread, and Playwright's list of the page's frames then lacks a
 * frame the page already drew. A request on Playwright's connection is
 * answered only after every word the browser sent before it, so the list is
 * read once one has been answered.
 */
async function frameOf(page: Page, frame: string | { title: string }): Promise<Frame> {
  await page.mainFrame().evaluate("0");
  let found = typeof frame === "string" ? page.frame({ name: frame }) : null;
  if (typeof frame !== "string") {
    // More than one element may carry the title - a card leaving the stage
    // keeps its drawing a moment longer - so the one that shows wins.
    for (const candidate of page.frames()) {
      const element = await candidate.frameElement().catch(() => null);
      if (!element || (await element.getAttribute("title")) !== frame.title) continue;
      found ??= candidate;
      if (await element.isVisible()) {
        found = candidate;
        break;
      }
    }
  }
  if (!found) throw new Error(`The page has no frame ${JSON.stringify(frame)}`);
  return found;
}

/**
 * Runs a function, given as its source, in the frame `frameOf` finds and
 * answers what it returns. A card body draws in a sandboxed frame of its own
 * origin, which the page that holds it cannot script; the browser can, as the
 * journeys' frame locators did.
 */
const evaluateInFrame: BrowserCommand<
  [frame: string | { title: string }, source: string, argument?: unknown]
> = async ({ page }, frame, source, argument) => {
  const found = await frameOf(page, frame);
  // The function arrives as its source, so the frame evaluates a call of it.
  return found.evaluate(`(${source})(${JSON.stringify(argument ?? null)})`);
};

/** The DevTools session each page's finger went down through, until that finger lifts. */
const fingers = new WeakMap<Page, CDPSession>();

/**
 * A finger put down on the element `selector` finds in the frame named
 * `frame` and kept there until `releaseTouch`, through the browser's own
 * touch input (the DevTools protocol's touch events, which a page cannot
 * make), as a phone's press reaches a card body. It presses the element's
 * middle. A test that acts or reads while the finger is down releases it
 * itself: a hold of a fixed time can end first on a slow computer.
 *
 * A touch that lands anywhere else - off the page, on a scrollbar beside the
 * frame, on something drawn over it - reaches no element, and the press it
 * stood for would do nothing unseen. So the element is brought into view,
 * and its middle is followed out frame by frame to the page, each frame
 * checking that a point there reaches the element or the frame holding it;
 * a press that would land elsewhere fails here, naming what it would reach.
 */
const pressTouchInFrame: BrowserCommand<[frame: string, selector: string]> = async (
  { page },
  frame,
  selector,
) => {
  if (fingers.has(page)) throw new Error("The page already has a finger down");
  await page.mainFrame().evaluate("0");
  const found = page.frame({ name: frame });
  if (!found) throw new Error(`The page has no frame ${JSON.stringify(frame)}`);
  const target = found.locator(selector).first();
  await target.scrollIntoViewIfNeeded();
  // Where a press reaches, read in one frame: the element's own middle, which
  // must reach the element, or a point `inner` in the frame `element` holds,
  // which must reach that frame, as the frame is drawn - the runner's own
  // page draws a test's page scaled to fit. It names what it reaches instead.
  const reach = (element: Element, inner: { x: number; y: number } | null) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const drawn = element as HTMLElement;
    const x = inner
      ? rect.x +
        (element.clientLeft + Number.parseFloat(style.paddingLeft) + inner.x) *
          (rect.width / drawn.offsetWidth)
      : rect.x + rect.width / 2;
    const y = inner
      ? rect.y +
        (element.clientTop + Number.parseFloat(style.paddingTop) + inner.y) *
          (rect.height / drawn.offsetHeight)
      : rect.y + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (hit && (inner ? hit === element : element.contains(hit))) return { x, y, lands: null };
    return { x, y, lands: hit ? `${hit.localName}${hit.id ? `#${hit.id}` : ""}` : "nothing" };
  };
  let point: { x: number; y: number; lands: string | null } = await target.evaluate(reach, null);
  let at = found;
  let around = at.parentFrame();
  while (around && point.lands === null) {
    point = await (await at.frameElement()).evaluate(reach, point);
    at = around;
    around = at.parentFrame();
  }
  if (point.lands !== null) {
    const where = at === found ? frame : at.name() || at.url();
    throw new Error(`A press on ${selector} in ${frame} lands on ${point.lands} in ${where}`);
  }
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: point.x, y: point.y }],
    });
  } catch (error) {
    await session.detach();
    throw error;
  }
  fingers.set(page, session);
};

/** The release of the finger `pressTouchInFrame` put down, where it went down. */
const releaseTouch: BrowserCommand<[]> = async ({ page }) => {
  const session = fingers.get(page);
  if (!session) throw new Error("The page has no finger down");
  fingers.delete(page);
  try {
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await session.detach();
  }
};

/** A finger put down as `pressTouchInFrame` does and lifted after `holdMs`. */
const holdTouchInFrame: BrowserCommand<[frame: string, selector: string, holdMs: number]> = async (
  context,
  frame,
  selector,
  holdMs,
) => {
  await pressTouchInFrame(context, frame, selector);
  await new Promise((done) => setTimeout(done, holdMs));
  await releaseTouch(context);
};

/**
 * Where the first and last letters of `words` inside the element `selector`
 * finds, in the frame whose element carries `title`, sit on the test's page.
 * The runner draws the test's page scaled to fit, so a point read in the frame
 * is carried to the page through the element's drawn box.
 */
async function wordsOnPage(page: Page, title: string, selector: string, words: string) {
  const target = (await frameOf(page, { title })).locator(selector).first();
  await target.scrollIntoViewIfNeeded();
  const inner = await target.evaluate((element, words) => {
    const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const at = (node.textContent ?? "").indexOf(words);
      if (at < 0) continue;
      const letter = (offset: number) => {
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + 1);
        return range.getBoundingClientRect();
      };
      const first = letter(at);
      const last = letter(at + words.length - 1);
      const box = element.getBoundingClientRect();
      return {
        start: { x: first.left + 1 - box.x, y: first.top + first.height / 2 - box.y },
        end: { x: last.right - 1 - box.x, y: last.top + last.height / 2 - box.y },
        width: box.width,
        height: box.height,
      };
    }
    return null;
  }, words);
  if (!inner) throw new Error(`${selector} in ${title} holds no ${JSON.stringify(words)}`);
  const box = await target.boundingBox();
  if (!box) throw new Error(`${selector} in ${title} is not drawn`);
  const onPage = ({ x, y }: { x: number; y: number }) => ({
    x: box.x + x * (box.width / inner.width),
    y: box.y + y * (box.height / inner.height),
  });
  return { start: onPage(inner.start), end: onPage(inner.end) };
}

/**
 * The browser's own mouse pressed on the first letter of `words` in a frame
 * (`wordsOnPage`), dragged to their last letter and released, as a person
 * selects words. An overshoot moves past the last letter before releasing.
 */
const dragAcrossWordsInFrame: BrowserCommand<
  [title: string, selector: string, words: string, overshootPx?: number]
> = async ({ page }, title, selector, words, overshootPx = 0) => {
  const { start, end } = await wordsOnPage(page, title, selector, words);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  if (overshootPx) await page.mouse.move(end.x + overshootPx, end.y);
  await page.mouse.up();
};

/** The browser's own mouse clicked once on the first letter of `words` in a frame (`wordsOnPage`). */
const clickWordsInFrame: BrowserCommand<[title: string, selector: string, words: string]> = async (
  { page },
  title,
  selector,
  words,
) => {
  const { start } = await wordsOnPage(page, title, selector, words);
  await page.mouse.click(start.x, start.y);
};

/**
 * Holds the frame's timers from now until the returned release: a timer the
 * frame sets meanwhile starts counting its whole delay only at the release,
 * and clearing it works before and after. Each of the test's mouse steps is a
 * round trip to the browser, so on a busy runner a frame timer, such as a
 * diagram's wait for a second click, could otherwise end between two steps a
 * person's hand makes with nothing between them.
 */
async function holdFrameTimers(page: Page, title: string): Promise<() => Promise<void>> {
  const frame = await frameOf(page, { title });
  await frame.evaluate(() => {
    type Held = { run: (...rest: unknown[]) => void; delay?: number; rest: unknown[] };
    const realSet = window.setTimeout.bind(window);
    const realClear = window.clearTimeout.bind(window);
    const held = new Map<number, Held>();
    const started = new Map<number, number>();
    // Negative, so a held timer's number never meets one the browser gives.
    let next = -1;
    let holding = true;
    window.setTimeout = ((run: TimerHandler, delay?: number, ...rest: unknown[]) => {
      if (!holding || typeof run !== "function") return realSet(run, delay, ...rest);
      const id = next--;
      held.set(id, { run: run as Held["run"], delay, rest });
      return id;
    }) as typeof window.setTimeout;
    window.clearTimeout = ((id?: number) => {
      if (id !== undefined && held.delete(id)) return;
      if (id !== undefined && started.has(id)) {
        realClear(started.get(id));
        started.delete(id);
        return;
      }
      realClear(id);
    }) as typeof window.clearTimeout;
    (window as unknown as { releaseHeldTimers: () => void }).releaseHeldTimers = () => {
      holding = false;
      for (const [id, { run, delay, rest }] of held) {
        started.set(
          id,
          realSet(() => {
            started.delete(id);
            run(...rest);
          }, delay),
        );
      }
      held.clear();
    };
  });
  return async () => {
    await frame.evaluate(() =>
      (window as unknown as { releaseHeldTimers: () => void }).releaseHeldTimers(),
    );
  };
}

/**
 * The browser's own mouse making `gestures` on words in a frame one after
 * another, as a person's hand does with nothing between them: each clicks the
 * first letter of its words `clicks` times in a row, or drags from that letter
 * to their last one and releases (`wordsOnPage`). Every place is read before
 * the first gesture, twice, since reading one can scroll the frame and leave a
 * place read before it stale. The frame's timers are held through the
 * gestures (`holdFrameTimers`), so however slow the runner, no time passes for
 * the frame between them.
 */
const wordGesturesInFrame: BrowserCommand<[title: string, gestures: WordGesture[]]> = async (
  { page },
  title,
  gestures,
) => {
  const read = async () => {
    const places = [];
    for (const { selector, words } of gestures)
      places.push(await wordsOnPage(page, title, selector, words));
    return places;
  };
  await read();
  const places = await read();
  const release = await holdFrameTimers(page, title);
  try {
    for (const [at, gesture] of gestures.entries()) {
      const { start, end } = places[at] as (typeof places)[number];
      if ("drag" in gesture) {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: 8 });
        await page.mouse.up();
      } else await page.mouse.click(start.x, start.y, { clickCount: gesture.clicks });
    }
  } finally {
    await release();
  }
};

/**
 * The browser's own mouse clicked once on the element `selector` finds in the
 * frame whose element carries `title`, at `at`: a share of its drawn box's
 * width and height from its top left corner, so a point on a shape misses the
 * words drawn over its middle.
 */
const clickInFrame: BrowserCommand<
  [title: string, selector: string, at: { x: number; y: number }]
> = async ({ page }, title, selector, at) => {
  const target = (await frameOf(page, { title })).locator(selector).first();
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error(`${selector} in ${title} is not drawn`);
  await page.mouse.click(box.x + box.width * at.x, box.y + box.height * at.y);
};

/**
 * Where each point, given as shares of the box of the element `selector`
 * finds in the frame named `frame`, sits on the test's page;
 * a share outside 0 to 1 lies beside the element.
 */
async function pointsOnPage(
  page: Page,
  frame: string,
  selector: string,
  points: { x: number; y: number }[],
) {
  const target = (await frameOf(page, frame)).locator(selector).first();
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error(`${selector} in ${frame} is not drawn`);
  return points.map((at) => ({ x: box.x + box.width * at.x, y: box.y + box.height * at.y }));
}

/**
 * The browser's own mouse moved through `points` over the element `selector`
 * in a card body, one move per point, pressed from the first point to the
 * last when `pressed`, as a person's hover or drag over a Before and After
 * pair is (INF-16998).
 */
const mousePathInFrame: BrowserCommand<
  [frame: string, selector: string, points: { x: number; y: number }[], pressed?: boolean]
> = async ({ page }, frame, selector, points, pressed) => {
  const path = await pointsOnPage(page, frame, selector, points);
  for (const [index, point] of path.entries()) {
    await page.mouse.move(point.x, point.y);
    if (pressed && index === 0) await page.mouse.down();
  }
  if (pressed) await page.mouse.up();
};

/**
 * A finger put down at the first of `points` over the element `selector` in a
 * card body, moved through the rest and lifted, through the browser's own
 * touch input (the DevTools protocol's touch events, which a page cannot
 * make), as a phone's drag across a Before and After pair is (INF-16998).
 */
const touchPathInFrame: BrowserCommand<
  [frame: string, selector: string, points: { x: number; y: number }[]]
> = async ({ page }, frame, selector, points) => {
  const path = await pointsOnPage(page, frame, selector, points);
  const session = await page.context().newCDPSession(page);
  try {
    for (const [index, point] of path.entries()) {
      await session.send("Input.dispatchTouchEvent", {
        type: index === 0 ? "touchStart" : "touchMove",
        touchPoints: [{ x: point.x, y: point.y }],
      });
    }
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await session.detach();
  }
};

/**
 * The browser's own mouse pressed on the middle of the element `selector`
 * finds in the test's own page, and held there until `releaseMouse`, so
 * whatever the page draws between a press and its release can be read.
 */
const pressMouseOn: BrowserCommand<[selector: string]> = async (context, selector) => {
  const target = (await context.frame()).locator(selector).first();
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error(`${selector} is not drawn`);
  await context.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await context.page.mouse.down();
};

/** The release of the press `pressMouseOn` holds, where the pointer went down. */
const releaseMouse: BrowserCommand<[]> = async ({ page }) => {
  await page.mouse.up();
};

/**
 * The browser's own mouse moved just outside the page, where nothing a test
 * draws or scrolls can come under it; a card can cover the page's corner. The
 * mouse otherwise stays where the last test left it, and the browser says it
 * entered a thing drawn under it only a moment later, which can be after the
 * test's first key: a pair's line then left the key's place for the mouse's
 * (INF-18484).
 */
const parkMouse: BrowserCommand<[]> = async ({ page }) => {
  await page.mouse.move(-1, -1);
};

/**
 * Clears every cookie of the page's browser context, as a fresh window
 * profile has none; a page cannot reach a cookie its script may not read.
 */
const clearCookies: BrowserCommand<[]> = async (context) => {
  await context.page.context().clearCookies();
};

/**
 * Collects the page's garbage, as a fresh window holds none. Each file's
 * window draws in a frame the runner drops when the file ends, and what it
 * drew holds the browser's shared memory until a collection finds the frame
 * gone. The script heap that would prompt one stays small, so without this
 * the drawings of file after file pile up. On Linux the page's Chromium
 * keeps that memory in files under the temp folder, so the pile fills the
 * disk.
 */
const collectGarbage: BrowserCommand<[]> = async ({ page }) => {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("HeapProfiler.collectGarbage");
  } finally {
    await session.detach();
  }
};

/** The fresh home's module as this project loads it, which keeps the one boot line. */
function freshHomeModule(project: TestProject) {
  return project.import<{ readHome: typeof readHome; holdLine: typeof holdLine }>(
    join(project.config.root, "tests/helpers/browserFreshHome.ts"),
  );
}

/**
 * How many seeded homes each page - by its session - has waiting in line
 * behind another page's boot: one core boots at a time (./browserFreshHome.ts),
 * so on a busy computer a page may wait for several boots before its own starts.
 */
const homesInLine = new Map<string, number>();

/**
 * The home a browser test's story starts in, read from a real core booted on
 * a data folder its seed wrote first: the seed is the test's own module under
 * ./browserHomes/, named as the test file is (card-place.test.tsx seeds from
 * browserHomes/card-place.ts), whose default export writes the home through
 * the core's own stores from the `input` the test passes - the words its
 * story reads back, so they have one owner - and whose `asked` names any
 * read with arguments the window sends it.
 */
const seededHome: BrowserCommand<[input?: unknown]> = async (
  { project, testPath, sessionId },
  input,
) => {
  if (!testPath) throw new Error("A seeded home is asked from a test file, which names its seed");
  const name = basename(testPath).replace(/\.test\.tsx?$/, "");
  const root = project.config.root;
  const seed = await project.import<{
    default: HomeSeed;
    asked?: HomeRead[];
    policy?: HomePolicy;
  }>(join(root, "tests/helpers/browserHomes", `${name}.ts`));
  const home = await freshHomeModule(project);
  return home.readHome(
    seed.default,
    input,
    seed.asked,
    (inLine) => {
      const waiting = (inLine ? 1 : -1) + (homesInLine.get(sessionId) ?? 0);
      if (waiting > 0) homesInLine.set(sessionId, waiting);
      else homesInLine.delete(sessionId);
    },
    seed.policy,
  );
};

/**
 * The beat of the page's load clock (tests/browser/loadClock.ts): the page
 * asks for it on every tick, so while this process - the one that answers
 * every command, a seeded home's boot among them - is stalled, the beat waits
 * and the page's limits stop counting. It answers whether the run grades
 * budgets, which keeps the wall clock, and the share of a processor this
 * computer's load leaves: none while the page's seeded home waits in line
 * behind another page's boot, as its test does not run then (INF-4644).
 */
const loadReading: BrowserCommand<[]> = ({ sessionId }): LoadReading => ({
  grades: GRADES_BUDGETS,
  share: homesInLine.has(sessionId) ? 0 : processorShare(loadavg()[0] ?? 0, availableParallelism()),
});

/**
 * Holds the line of seeded homes' boots for `milliseconds`, as another page's
 * boot holds it, with this process free to answer meanwhile, so a test shows
 * its seeded home's wait in line does not count (tests/browser/load-clock.test.ts).
 */
const holdBootLine: BrowserCommand<[milliseconds: number]> = async ({ project }, milliseconds) => {
  (await freshHomeModule(project)).holdLine(milliseconds);
};

/**
 * Holds this process for `milliseconds`, its event loop blocked as a read
 * from a starved disk blocks it, so a test shows its limit does not count
 * the time (tests/browser/load-clock.test.ts).
 */
const holdCommandProcess: BrowserCommand<[milliseconds: number]> = (_context, milliseconds) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
};

/**
 * The body of the approval card the host raises for an unsafe data reader's
 * held writes, built by the core's own builder in this process, since that
 * builder reaches Node modules the page cannot load.
 */
const readerApprovalCardBody: BrowserCommand<[asks: WriteAsk[], joined: string[]]> = async (
  { project },
  asks,
  joined,
) => {
  const { readerApprovalCard } = await project.import<{
    readerApprovalCard: typeof ReaderApprovalCard;
  }>(join(project.config.root, "src/core/orchestrator/forgeApprovalCard.ts"));
  return readerApprovalCard(
    asks,
    { id: "task", title: "Outside intake round" },
    { joined: new Set(joined) },
  ).body;
};

/**
 * The body of a Secrets use card for this computer's task ask, built by the
 * core's own builder in this process for the same reason, followed by the
 * rule another Mac's window adds when it offers less (`macApprover.ts`).
 */
const secretUseCardBody: BrowserCommand<
  [card: SecretUseCard, offers: "once" | "none" | undefined]
> = async ({ project }, card, offers) => {
  const { secretAllowLinesHidden, secretApprovalBody } = await project.import<
    typeof SecretApprovalCard
  >(join(project.config.root, "src/core/secrets/approvalCard.ts"));
  const body = secretApprovalBody(card.use, card.ask, card.identities, undefined, true);
  return offers ? `${body}<style>${secretAllowLinesHidden(offers)}</style>` : body;
};

export const browserCommands = {
  emulateReducedMotion,
  emulateReducedTransparency,
  evaluateInFrame,
  holdTouchInFrame,
  pressTouchInFrame,
  releaseTouch,
  dragAcrossWordsInFrame,
  clickWordsInFrame,
  wordGesturesInFrame,
  clickInFrame,
  mousePathInFrame,
  touchPathInFrame,
  pressMouseOn,
  releaseMouse,
  parkMouse,
  clearCookies,
  collectGarbage,
  seededHome,
  layoutReadings,
  firstmateIdleReadings,
  pageGuardCopies,
  pageGuardHolds,
  pageGuardCaptures,
  pageGuardMedia,
  pageGuardPasskeys,
  pageGuardReads,
  loadReading,
  holdCommandProcess,
  holdBootLine,
  readerApprovalCardBody,
  secretUseCardBody,
};

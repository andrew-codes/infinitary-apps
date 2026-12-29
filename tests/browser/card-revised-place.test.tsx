import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, test } from "vitest";
import "../../src/renderer/src/design/styles.css";
import { type FakeBridge, fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";

/**
 * INF-21472: a card revised while the captain reads it keeps their reading
 * place, however slowly its new page is read. A busy computer can draw a
 * frame of a page it has read only part of, and the page reports that part's
 * height; the card's frame took it, so the browser cut the card's scroll to
 * fit and the place was gone before the whole page's height came.
 */

/** Where the captain reads: past the end of the half-read part and of the short revision. */
const PLACE = 1_500;
/** Less than the place, as the long card's half-read pages were on main (90,856 of its 359,512 px). */
const HALF_READ = 600;
const TITLE = "What the club desk sends";

const letters = (count: number, latest: string) =>
  `<p>${latest}</p>${Array.from(
    { length: count },
    (_, i) =>
      `<h3>Guest ${i + 1}</h3><p>The summer party moved from Friday to Saturday, 14 June, because the hall is being painted. It starts at six in the evening in the garden behind the club, and the kitchen serves until nine.</p><p>Please write back by Monday if you can no longer come, so we can offer your seat to someone else.</p>`,
  ).join("")}`;
const FIGURE =
  '<figure aria-label="Replies so far"><svg viewBox="0 0 510 40" width="100%"><rect x="0" y="8" width="200" height="24"/></svg><script>document.currentScript.parentElement.dataset.replies = "12";</script></figure>';

type Resize = { type: "resize"; height: number; width: number; initialized: boolean };

let bridge: FakeBridge;
let Card: (props: { id: string; body: string }) => React.ReactNode;

beforeAll(async () => {
  bridge = fakeBridge(freshHome());
  Object.defineProperty(window, "infinitary", { value: bridge.api, configurable: true });
  const { HtmlCardBody } = await import("../../src/renderer/src/cards/PrototypeBody");
  const { useCardReadingPlace } = await import("../../src/renderer/src/cards/cardReadingPlace");
  // The shown card's scroller and the body in it, as `StackedCard` draws them.
  Card = ({ id, body }) => {
    const ref = useCardReadingPlace(id);
    return (
      <div ref={ref} data-card-body="" style={{ width: 640, height: 400, overflowY: "auto" }}>
        <HtmlCardBody
          body={body}
          theme="light"
          title={TITLE}
          declaredActionIds={[]}
          onAction={() => Promise.resolve()}
        />
      </div>
    );
  };
});

let root: Root | undefined;
afterEach(() => {
  root?.unmount();
  root = undefined;
  document.body.replaceChildren();
});

const scroller = () => document.querySelector("[data-card-body]") as HTMLElement;
const frame = () => document.querySelector("[data-card-body] iframe") as HTMLIFrameElement;

async function frames(count = 4): Promise<void> {
  for (let i = 0; i < count; i++) await new Promise((done) => requestAnimationFrame(done));
}

/** A shown card the captain has read down to `PLACE`; `revise` gives it its next body. */
async function reading(id: string) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const revise = (body: string) => flushSync(() => root?.render(<Card id={id} body={body} />));
  revise(letters(20, "First draft."));
  await expect.poll(() => frame().hasAttribute("data-frame-drawn")).toBe(true);
  scroller().scrollTop = PLACE;
  await frames();
  expect(scroller().scrollTop).toBe(PLACE);
  return { revise };
}

/**
 * Holds back every height the shown frame's page reports until `release`, as
 * a page slow to be read reports late; `say` gives the card one meanwhile,
 * over the window's own message channel.
 */
function slowPage() {
  const page = frame().contentWindow;
  const held: Resize[] = [];
  const hold = (event: MessageEvent<Resize>) => {
    if (event.source !== page || event.data?.type !== "resize") return;
    event.stopImmediatePropagation();
    held.push(event.data);
  };
  window.addEventListener("message", hold, true);
  const say = (data: Resize) => {
    window.removeEventListener("message", hold, true);
    window.dispatchEvent(new MessageEvent("message", { data, source: page }));
    window.addEventListener("message", hold, true);
  };
  return {
    say,
    whole: async (): Promise<Resize> => {
      const read = () => held.findLast((report) => report.initialized);
      await expect.poll(read).toBeDefined();
      return read() as Resize;
    },
    release: () => {
      for (const report of held.splice(0)) say(report);
      window.removeEventListener("message", hold, true);
    },
  };
}

test("a revised card keeps its place while only part of its new page is read, then takes its height", async () => {
  const { revise } = await reading("half-read");
  const page = slowPage();
  revise(letters(24, "Four more guests."));
  const whole = await page.whole();
  page.say({ ...whole, height: HALF_READ, initialized: false });
  await frames();
  expect(scroller().scrollTop).toBe(PLACE);
  page.release();
  await frames();
  expect(frame().offsetHeight).toBe(Math.ceil(whole.height));
  expect(scroller().scrollTop).toBe(PLACE);
});

test("a card revised to a figure with a script, and back to words, keeps its place while each new frame is made", async () => {
  const { revise } = await reading("new-frame-kind");
  bridge.answer("inf:frames:mount", () => new Promise<never>(() => {}));
  revise(`${FIGURE}${letters(24, "Twelve replies.")}`);
  await expect.poll(() => document.querySelector("[data-frame-mount-pending]")).not.toBeNull();
  await frames();
  expect(scroller().scrollTop).toBe(PLACE);
  revise(letters(24, "Thirteen replies."));
  await frames(1);
  expect(scroller().scrollTop).toBe(PLACE);
  await expect.poll(() => frame().hasAttribute("data-frame-drawn")).toBe(true);
  await frames();
  expect(scroller().scrollTop).toBe(PLACE);
});

test("a card revised to fewer words is as short as they are once they are read", async () => {
  const { revise } = await reading("fewer-words");
  const page = slowPage();
  revise(letters(3, "Three guests are left."));
  const whole = await page.whole();
  page.release();
  await frames();
  expect(whole.height).toBeLessThan(PLACE);
  expect(frame().offsetHeight).toBe(Math.ceil(whole.height));
});

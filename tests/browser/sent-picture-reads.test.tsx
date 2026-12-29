import type { SentPictureOwner, SentPictureRead, SentPictures } from "@shared/attachments";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import {
  KEPT_BYTES,
  keptReads,
  readPicture,
  SentPictureRow,
} from "../../src/renderer/src/cards/SentRows";

/**
 * INF-7521's approved plan, part 2: a picture the captain sent opens in the
 * viewer on a press and the arrows page the others; only a copy the computer
 * says is gone draws as gone. Each picture here is a real PNG the browser
 * encodes, read through a stand-in for `inf:pictures:sent` that answers when
 * the test says, as a slow or failing computer would.
 */

type Asked = {
  owner: SentPictureOwner;
  number: number;
  answer: (read: SentPictureRead) => void;
  fail: () => void;
};

const bridge = window as unknown as { infinitary?: unknown };
const before = bridge.infinitary;
let mounted: (() => void) | undefined;

afterEach(() => {
  mounted?.();
  mounted = undefined;
  bridge.infinitary = before;
});

/** Every read the row asks for, answered only when the test answers it. */
function slowComputer(): Asked[] {
  const asked: Asked[] = [];
  bridge.infinitary = {
    conversation: {
      sentPicture: (owner: SentPictureOwner, number: number) =>
        new Promise<SentPictureRead>((resolve, reject) =>
          asked.push({
            owner,
            number,
            answer: resolve,
            fail: () => reject(new Error("The computer did not answer.")),
          }),
        ),
    },
  };
  return asked;
}

/** A real PNG of one color, as the browser encodes it. */
function png(color: string): SentPictureRead {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 100;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no canvas");
  context.fillStyle = color;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const data = canvas.toDataURL("image/png").slice("data:image/png;base64,".length);
  return { state: "ready", mimeType: "image/png", data };
}

function sentWith(id: number, names: string[]): SentPictures {
  return {
    owner: { kind: "card-message", id },
    pictures: names.map((name, index) => ({
      id: `${id}-${index}`,
      name,
      mimeType: "image/png",
      bytes: 1,
    })),
  };
}

/** The row alone at the top of the page, in place of any drawn before. */
function mount(sent: SentPictures): HTMLElement {
  mounted?.();
  const host = document.createElement("div");
  host.style.paddingBottom = "4000px";
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => root.render(<SentPictureRow sent={sent} />));
  mounted = () => {
    root.unmount();
    host.remove();
  };
  return host;
}

/** Whether `element` is in view, as the browser last said. */
function watchView(element: Element | null): { now: boolean | undefined } {
  if (!element) throw new Error("no row");
  const seen: { now: boolean | undefined } = { now: undefined };
  const observer = new IntersectionObserver((entries) => {
    seen.now = entries.at(-1)?.isIntersecting;
  });
  observer.observe(element);
  const unmount = mounted;
  mounted = () => {
    observer.disconnect();
    unmount?.();
  };
  return seen;
}

const tile = (host: HTMLElement, number: number) =>
  host.querySelector<HTMLButtonElement>(`[data-sent-picture="${number}"]`);
const viewerSrc = () => document.querySelector("[data-picture-image]")?.getAttribute("src");

test("keeps the pressed picture open while an earlier one arrives, then pages to it", async () => {
  const asked = slowComputer();
  const host = mount(sentWith(901, ["dock.png", "meter.png"]));
  await expect.poll(() => asked.length).toBe(2);
  const red = png("#c0392b");
  const blue = png("#2471a3");
  asked[1]?.answer(blue);
  await expect.poll(() => tile(host, 2)?.disabled).toBe(false);
  tile(host, 2)?.focus();
  await userEvent.keyboard("{Enter}");
  const blueSrc = `data:image/png;base64,${blue.state === "ready" ? blue.data : ""}`;
  await expect.poll(viewerSrc).toBe(blueSrc);
  // The first picture arrives while the second is open.
  asked[0]?.answer(red);
  await expect.poll(() => tile(host, 1)?.disabled).toBe(false);
  expect(viewerSrc()).toBe(blueSrc);
  await userEvent.keyboard("{ArrowLeft}");
  await expect
    .poll(viewerSrc)
    .toBe(`data:image/png;base64,${red.state === "ready" ? red.data : ""}`);
});

test("leaves a picture whose read failed unread, not gone, and reads it again when it comes back into view", async () => {
  const asked = slowComputer();
  const host = mount(sentWith(902, ["dock.png"]));
  await expect.poll(() => asked.length).toBe(1);
  asked[0]?.fail();
  await expect.poll(() => tile(host, 1)?.disabled).toBe(true);
  expect(host.querySelector("[data-sent-picture-gone]")).toBeNull();
  // The row leaves the view and comes back.
  const inView = watchView(host.querySelector("[data-sent-pictures]"));
  window.scrollTo(0, 3000);
  await expect.poll(() => inView.now).toBe(false);
  window.scrollTo(0, 0);
  await expect.poll(() => asked.length).toBe(2);
  asked[1]?.answer(png("#1e8449"));
  await expect.poll(() => tile(host, 1)?.disabled).toBe(false);
  // A copy the computer says is gone draws as gone.
  const goneHost = mount(sentWith(903, ["meter.png"]));
  await expect.poll(() => asked.length).toBe(3);
  asked[2]?.answer({ state: "gone" });
  await expect.poll(() => goneHost.querySelector("[data-sent-picture-gone]")).not.toBeNull();
});

test("keeps the window's pictures under its bound, dropping the least recently shown", async () => {
  const asked = slowComputer();
  // Four pictures, each a little over a quarter of the bound: three fit at once, never four.
  const big: SentPictureRead = {
    state: "ready",
    mimeType: "image/png",
    data: "A".repeat(KEPT_BYTES / 4 + 1),
  };
  const owner: SentPictureOwner = { kind: "card-message", id: 904 };
  const readNew = async (number: number) => {
    const read = readPicture(owner, number);
    asked.at(-1)?.answer(big);
    await read;
  };
  for (const number of [1, 2, 3]) await readNew(number);
  // The first read is shown again, so the second is now the least recently shown.
  await readPicture(owner, 1);
  expect(asked).toHaveLength(3);
  await readNew(4);
  expect(keptReads().bytes).toBeLessThanOrEqual(KEPT_BYTES);
  // Every picture but the second is still kept, so showing it again reads nothing.
  for (const number of [1, 3, 4]) void readPicture(owner, number);
  expect(asked.map((each) => each.number)).toEqual([1, 2, 3, 4]);
  await readNew(2);
  expect(asked.map((each) => each.number)).toEqual([1, 2, 3, 4, 2]);
});

// Review of the sent rows: a row scrolled past must not keep its full pictures.
test("lets a row's pictures go once it leaves view, and draws them again from the kept reads on its return", async () => {
  const asked = slowComputer();
  const host = mount(sentWith(905, ["dock.png"]));
  await expect.poll(() => asked.length).toBe(1);
  const green = png("#1e8449");
  asked[0]?.answer(green);
  const greenSrc = `data:image/png;base64,${green.state === "ready" ? green.data : ""}`;
  const image = () => tile(host, 1)?.querySelector("img")?.getAttribute("src");
  await expect.poll(image).toBe(greenSrc);
  const inView = watchView(host.querySelector("[data-sent-pictures]"));
  window.scrollTo(0, 3000);
  await expect.poll(() => inView.now).toBe(false);
  await expect.poll(image).toBeUndefined();
  window.scrollTo(0, 0);
  await expect.poll(image).toBe(greenSrc);
  // The kept read drew it again: the computer was asked once.
  expect(asked).toHaveLength(1);
});

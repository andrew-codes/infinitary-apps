import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import integrationsUrl from "../../docs-site/public/pictures/integrations-dark.webp?url";
import settingsUrl from "../../docs-site/public/pictures/settings-dark.webp?url";
import { motionToken } from "../../src/renderer/src/design/motion";
import {
  WAITING_PICTURES_CARD as CARD_ID,
  WAITING_PICTURES_CARD_TITLE as CARD_TITLE,
  WAITING_PICTURES_TASK as TASK_ID,
} from "../fixtures/waitingPictures";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { messageBox, messageBoxLocator, pastePictures } from "./prompt";
import { inShown, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * INF-14048 (the plan "see what is attached before sending", its Mac part): a user forgot which
 * screenshot an unsent message held, since every paste reads image.png and showed as a 32 px crop.
 * Each waiting picture's chip shows it at its own shape, peeks larger on a mouse rest or Tab, and
 * opens in the viewer titled Pictures not sent yet, which pages the box's pictures and removes one
 * from the message. The main message box, a card's reply row and the Crewmate tab box draw it.
 */

/** A real screenshot of the app, re-encoded as PNG as a paste from the clipboard gives it. */
async function screenshot(url: string): Promise<{ png: Uint8Array<ArrayBuffer>; shape: number }> {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return {
    png: new Uint8Array(await blob.arrayBuffer()),
    shape: bitmap.width / bitmap.height,
  };
}

const viewer = () => document.querySelector<HTMLElement>("[data-picture-viewer]");
const viewerCount = () => viewer()?.querySelector("[data-picture-count]")?.textContent;
const peek = () => document.querySelector<HTMLElement>("[data-waiting-picture-peek]");
const thumbs = (scope: string) => [
  ...document.querySelectorAll<HTMLButtonElement>(`${scope} [data-waiting-picture-open]`),
];
/** The peek's left edge as the plan places it: lined up with its thumbnail, inside the window. */
const peekLeftFor = (thumb: HTMLElement, width: number) =>
  Math.min(Math.max(8, thumb.getBoundingClientRect().left), window.innerWidth - width - 8);
const removeInViewer = () =>
  page.getByRole("button", { name: m.uiPictureViewerRemove(), exact: true });

test("the main message box's waiting pictures show at their shape, peek on rest and Tab, open at 2 / 2, return focus on Esc and leave from the viewer", async () => {
  const home = subscribed(await seededHome());
  // The Crewmate tab re-reads its transcript each second, naming the revision it holds; this home
  // answers that re-read with the whole transcript, as one without held answers does (reads.ts).
  const transcript = home["inf:tasks:crewmate"] as (taskId: string) => unknown;
  home["inf:tasks:crewmate"] = ((taskId: string) =>
    transcript(taskId)) as (typeof home)["inf:tasks:crewmate"];
  const bridge = fakeBridge(home);
  bridge.answer("inf:cards:seen-update", { ok: true });
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => messageBox()?.disabled).toBe(false);
  const settings = await screenshot(settingsUrl);
  const integrations = await screenshot(integrationsUrl);
  const field = messageBox() as HTMLTextAreaElement;
  const box = "[data-voice-input-shell]";
  // A picture joins the box when its own read ends, so each paste waits for the one before it:
  // pasted together, a later picture whose read ends first takes the earlier one's place.
  pastePictures(field, settings.png, [{ name: "image.png" }]);
  await expect.poll(() => thumbs(box).length).toBe(1);
  pastePictures(field, integrations.png, [{ name: "image.png" }]);
  await expect.poll(() => thumbs(box).length).toBe(2);
  const [first, second] = thumbs(box) as [HTMLButtonElement, HTMLButtonElement];
  await expect.poll(() => first.querySelector("img")?.naturalWidth ?? 0).toBeGreaterThan(0);
  await expect.poll(() => second.querySelector("img")?.naturalWidth ?? 0).toBeGreaterThan(0);

  // Section: each thumbnail is 48 px tall at its picture's own shape, held between 32 and 88 px
  // wide, named as a button that opens it, with its name and size beside it.
  for (const [thumb, shape] of [
    [first, settings.shape],
    [second, integrations.shape],
  ] as const) {
    const drawn = thumb.getBoundingClientRect();
    expect(drawn.height).toBe(48);
    // The picture inside its 1 px hairline keeps its shape: 46 px tall, its width to match.
    expect(drawn.width).toBeCloseTo(Math.min(88, Math.max(32, 46 * shape + 2)), 0);
    expect(thumb.getAttribute("aria-label")).toBe("Open image.png");
    expect(thumb.closest("[data-voice-input-attachment]")?.textContent).toMatch(/image\.png\d+ KB/);
  }

  // Section: a key pressed while the mouse rests, before the peek's wait is over, cancels it, so
  // it never appears in the middle of typing.
  await userEvent.hover(first);
  await userEvent.keyboard("{Shift}");
  const wait = motionToken(first, "--delay-label");
  await new Promise((done) => window.setTimeout(done, wait + 250));
  expect(peek()).toBeNull();
  await userEvent.hover(messageBoxLocator());

  // Section: a mouse resting on a thumbnail shows the peek above the message box, fitted within
  // 320 x 240 px with its name and how to open it; it takes no pointer and is hidden from
  // assistive technology. Moving off takes it away.
  await userEvent.hover(first);
  await expect.poll(peek).not.toBeNull();
  await expect.poll(() => peek()?.getBoundingClientRect().height ?? 0).toBeGreaterThan(0);
  const shown = peek() as HTMLElement;
  expect(shown.getAttribute("aria-hidden")).toBe("true");
  expect(getComputedStyle(shown).pointerEvents).toBe("none");
  expect(shown.textContent).toBe(`image.png${m.composerPicturePeekHint()}`);
  const picture = shown.querySelector("img") as HTMLImageElement;
  expect(picture.getBoundingClientRect().width).toBeLessThanOrEqual(320);
  expect(picture.getBoundingClientRect().height).toBeLessThanOrEqual(240);
  expect(picture.getAttribute("src")).toBe(first.querySelector("img")?.getAttribute("src"));
  await expect
    .poll(() => shown.getBoundingClientRect().bottom)
    .toBeLessThanOrEqual((document.querySelector(box) as HTMLElement).getBoundingClientRect().top);
  // A scroll elsewhere that leaves the thumbnail where it was keeps the peek in its place.
  const placed = shown.getBoundingClientRect().left;
  document.querySelector("[data-stage]")?.dispatchEvent(new Event("scroll"));
  window.dispatchEvent(new Event("scroll"));
  await new Promise((done) => requestAnimationFrame(done));
  expect(peek()).toBe(shown);
  expect(shown.getBoundingClientRect().left).toBe(placed);
  await userEvent.hover(messageBoxLocator());
  await expect.poll(peek).toBeNull();

  // Section: Tab reaching a thumbnail shows its peek at once; Esc takes it away and leaves the
  // focus where it was.
  await userEvent.click(messageBoxLocator());
  for (let stop = 0; stop < 6 && document.activeElement !== second; stop++)
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  expect(document.activeElement).toBe(second);
  await expect
    .poll(() => peek()?.querySelector("img")?.getAttribute("src"))
    .toBe(second.querySelector("img")?.getAttribute("src"));
  await userEvent.keyboard("{Escape}");
  await expect.poll(peek).toBeNull();
  expect(document.activeElement).toBe(second);

  // Section: Enter opens the viewer titled Pictures not sent yet at that picture, 2 / 2; the
  // arrows page the box's pictures; Esc on another picture closes it with the focus back on the
  // thumbnail that opened it and both pictures still waiting.
  await userEvent.keyboard("{Enter}");
  await expect.poll(viewer).not.toBeNull();
  expect(viewer()?.textContent).toContain(m.composerPicturesNotSent());
  await expect.poll(viewerCount).toBe("2 / 2");
  await userEvent.keyboard("{ArrowLeft}");
  await expect.poll(viewerCount).toBe("1 / 2");
  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(viewerCount).toBe("2 / 2");
  await userEvent.keyboard("{ArrowLeft}");
  await expect.poll(viewerCount).toBe("1 / 2");
  await userEvent.keyboard("{Escape}");
  await expect.poll(viewer).toBeNull();
  expect(document.activeElement).toBe(second);
  expect(peek()).toBeNull();
  expect(thumbs(box)).toHaveLength(2);

  // Section: Remove from message takes the shown picture out and shows the next; the last one
  // closes the viewer with the focus in the message box.
  await userEvent.click(first);
  await expect.poll(viewerCount).toBe("1 / 2");
  await userEvent.click(removeInViewer());
  await expect.poll(() => thumbs(box).length).toBe(1);
  await expect
    .poll(() => viewer()?.querySelector("[data-picture-image]")?.getAttribute("src"))
    .toBe(second.querySelector("img")?.getAttribute("src"));
  await userEvent.click(removeInViewer());
  await expect.poll(viewer).toBeNull();
  expect(thumbs(box)).toHaveLength(0);
  expect(document.activeElement).toBe(messageBox());

  // Section: with more pictures than the chip row shows, Tab reaching a cut-off thumbnail scrolls
  // the row to it, and the peek shows beside the thumbnail where it now sits.
  for (let shot = 0; shot < 5; shot++) {
    pastePictures(field, settings.png, [{ name: `shot-${shot}.png` }]);
    await expect.poll(() => thumbs(box).length).toBe(shot + 1);
  }
  const row = document.querySelector<HTMLElement>("[data-voice-input-chips]") as HTMLElement;
  expect(row.scrollWidth).toBeGreaterThan(row.clientWidth);
  const last = thumbs(box)[4] as HTMLButtonElement;
  await expect.poll(() => last.querySelector("img")?.naturalWidth ?? 0).toBeGreaterThan(0);
  expect(last.getBoundingClientRect().right).toBeGreaterThan(row.getBoundingClientRect().right);
  for (let stop = 0; stop < 4 && document.activeElement !== last; stop++)
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  expect(document.activeElement).toBe(last);
  await expect.poll(() => row.scrollLeft).toBeGreaterThan(0);
  await expect.poll(() => peek()?.getBoundingClientRect().width ?? 0).toBeGreaterThan(0);
  await new Promise((done) => requestAnimationFrame(done));
  const beside = peek() as HTMLElement;
  expect(beside.textContent).toBe(`shot-4.png${m.composerPicturePeekHint()}`);
  expect(beside.getBoundingClientRect().left).toBeCloseTo(
    peekLeftFor(last, beside.getBoundingClientRect().width),
    0,
  );
  // Scrolling the row back moves the thumbnail, and the peek follows it.
  const before = beside.getBoundingClientRect().left;
  row.scrollLeft = 0;
  await expect
    .poll(() => beside.getBoundingClientRect().left)
    .toBeCloseTo(peekLeftFor(last, beside.getBoundingClientRect().width), 0);
  expect(beside.getBoundingClientRect().left).not.toBe(before);
  expect(peek()).toBe(beside);
  await userEvent.keyboard("{Escape}");
  await expect.poll(peek).toBeNull();
  for (const image of thumbs(box)) {
    const chip = image.closest("[data-voice-input-attachment]") as HTMLElement;
    const name = image.getAttribute("aria-label")?.replace(/^Open /, "") ?? "";
    await userEvent.click(page.getByRole("button", { name: `Remove ${name}`, exact: true }));
    await expect.poll(() => chip.isConnected).toBe(false);
  }
  expect(bridge.requests("inf:converse")).toEqual([]);

  // Section: a card's reply row draws the same chip; its peek sits above the reply, Esc returns
  // focus to the thumbnail, Remove from message is off while the reply sends, and on again after.
  const reply = () => inShown(`[data-card-reply="${CARD_ID}"]`);
  await expect.element(page.getByRole("region", { name: CARD_TITLE, exact: true })).toBeVisible();
  pastePictures(reply().querySelector("textarea") as HTMLElement, settings.png, [
    { name: "image.png" },
  ]);
  const inReply = `[data-card-reply="${CARD_ID}"] [data-card-reply-picture]`;
  await expect.poll(() => thumbs(inReply).length).toBe(1);
  const replyThumb = thumbs(inReply)[0] as HTMLButtonElement;
  await userEvent.hover(replyThumb);
  await expect.poll(() => peek()?.getBoundingClientRect().height ?? 0).toBeGreaterThan(0);
  await expect
    .poll(() => peek()?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY)
    .toBeLessThanOrEqual(reply().getBoundingClientRect().top);
  await userEvent.click(replyThumb);
  await expect.poll(viewer).not.toBeNull();
  expect(viewer()?.textContent).toContain(m.composerPicturesNotSent());
  await userEvent.keyboard("{Escape}");
  await expect.poll(viewer).toBeNull();
  expect(document.activeElement).toBe(replyThumb);
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.setState((s) => ({ sendingReplies: { ...s.sendingReplies, [CARD_ID]: true } }));
  await userEvent.click(replyThumb);
  await expect.element(removeInViewer()).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  await expect.poll(viewer).toBeNull();
  useShellStore.setState((s) => {
    const { [CARD_ID]: _sent, ...rest } = s.sendingReplies;
    return { sendingReplies: rest };
  });
  await userEvent.click(replyThumb);
  await userEvent.click(removeInViewer());
  await expect.poll(viewer).toBeNull();
  expect(thumbs(inReply)).toHaveLength(0);
  expect(document.activeElement).toBe(reply().querySelector("textarea"));
  expect(bridge.requests("inf:cards:reply")).toEqual([]);

  // Section: the Crewmate tab's box draws the same chip, which opens the same viewer.
  useShellStore.getState().openCrewmateView(TASK_ID);
  await expect.poll(() => document.querySelector("[data-task-crewmate] textarea")).not.toBeNull();
  await stageAtRest();
  pastePictures(
    document.querySelector("[data-task-crewmate] textarea") as HTMLElement,
    integrations.png,
    [{ name: "image.png" }],
  );
  const inCrew = "[data-task-crewmate] [data-card-reply-picture]";
  await expect.poll(() => thumbs(inCrew).length).toBe(1);
  const crewThumb = thumbs(inCrew)[0] as HTMLButtonElement;
  // The transcript following its newest line scrolls without moving the thumbnail, and the peek
  // stays where it was.
  await expect.poll(() => crewThumb.querySelector("img")?.naturalWidth ?? 0).toBeGreaterThan(0);
  await userEvent.hover(crewThumb);
  await expect.poll(() => peek()?.getBoundingClientRect().height ?? 0).toBeGreaterThan(0);
  const crewPeek = peek() as HTMLElement;
  const crewPlaced = crewPeek.getBoundingClientRect().left;
  document.querySelector("[data-crew-log]")?.dispatchEvent(new Event("scroll"));
  await new Promise((done) => requestAnimationFrame(done));
  expect(peek()).toBe(crewPeek);
  expect(crewPeek.getBoundingClientRect().left).toBe(crewPlaced);
  await userEvent.click(crewThumb);
  await expect.poll(viewer).not.toBeNull();
  expect(viewer()?.textContent).toContain(m.composerPicturesNotSent());
  await userEvent.keyboard("{Escape}");
  await expect.poll(viewer).toBeNull();
  expect(document.activeElement).toBe(crewThumb);
  expect(thumbs(inCrew)).toHaveLength(1);
  expect(bridge.requests("inf:task:steer")).toEqual([]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
  // Five times its fastest run on the Linux check, 11.6 s, rounded up to a whole 5 s
  // (docs/test-cohorts.md, "Budgets").
}, 60_000);

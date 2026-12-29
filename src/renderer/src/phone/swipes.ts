import { cardStage } from "../app/cardStage";
import { stackOf } from "../app/stack";
import { useShellStore } from "../app/store";
import { motionEase, motionToken } from "../design/motion";
import { phoneLayoutNow } from "./phoneLayout";

/**
 * Turning the cards by a finger on the phone layout (design skill PhoneView):
 * the shown card moves with the finger and leans about its foot; past 35% of
 * its width, or on a quick flick, the next card comes, and less glides back.
 * The page hears its own touches here, and a card's body says its own from
 * inside its frame (`@shared/browserSwipes`), by the same rules.
 */
const TURN_SHARE = 0.35;
/** A flick: a whole swipe this short in time, ms, and at least this long, px. */
const FLICK_MS = 250;
const FLICK_PX = 24;
const LEAN_DEGREES = 3;

/** The card a swipe is moving; one at a time. */
let moving: HTMLElement | null = null;

const stillness = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function writing(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement;
}

function turnable(card: HTMLElement | null | undefined): card is HTMLElement {
  return (
    card !== null &&
    card !== undefined &&
    card.isConnected &&
    phoneLayoutNow() &&
    // The phone's keyboard is up while the person writes: only the chevrons turn cards then.
    !writing() &&
    cardStage() !== null &&
    stackOf(useShellStore.getState()).length > 1
  );
}

const shownCard = (from: Element): HTMLElement | null =>
  from.closest<HTMLElement>('[data-stage-entry="shown"]');

function place(card: HTMLElement, dx: number): { translate: string; rotate: string } {
  const lean = Math.max(-1, Math.min(1, dx / Math.max(1, card.offsetWidth))) * LEAN_DEGREES;
  return { translate: `${dx}px 0`, rotate: `${lean}deg` };
}

function move(from: Element, dx: number): void {
  const card = moving ?? shownCard(from);
  if (!turnable(card)) return;
  moving = card;
  if (stillness()) return;
  card.style.transformOrigin = "50% 100%";
  Object.assign(card.style, place(card, dx));
}

function letGo(dx: number, took: number, turn: boolean): void {
  const card = moving;
  moving = null;
  if (!card) return;
  const at = place(card, dx);
  card.style.translate = "";
  card.style.rotate = "";
  card.style.transformOrigin = "";
  const far = Math.abs(dx) > card.offsetWidth * TURN_SHARE;
  const flicked = took < FLICK_MS && Math.abs(dx) > FLICK_PX;
  const turns = turn && (far || flicked);
  const duration = stillness() ? 0 : motionToken(card, "--dur-page");
  if (duration > 0)
    // A turned card goes on the way it was thrown while the stage brings the next one in.
    card.animate([at, turns ? place(card, dx * 1.5) : { translate: "0 0", rotate: "0deg" }], {
      duration,
      easing: motionEase(card),
    });
  if (turns) cardStage()?.page(dx < 0 ? 1 : -1);
}

const channels = new WeakMap<HTMLIFrameElement, MessagePort>();

/** The mount was pointed at a new document, whose script brings a channel of its own. */
export function expectSwipes(at: { readonly current: HTMLIFrameElement | null }): void {
  const frame = at.current;
  if (!frame) return;
  channels.get(frame)?.close();
  channels.delete(frame);
}

/** Takes the channel a document's swipe script sent. Only the first counts: a body's script can send another. */
export function hearSwipes(frame: HTMLIFrameElement, port: MessagePort): void {
  if (channels.has(frame) || !phoneLayoutNow()) return;
  channels.set(frame, port);
  port.onmessage = ({ data }) => {
    const [word, dx, took] = data as [string, number, number];
    if (word === "move") move(frame, dx);
    else if (word === "end") letGo(dx, took, true);
    else letGo(0, 0, false);
  };
  port.postMessage(true);
}

const OWN = "input, textarea, select, video, audio, canvas, [draggable=true], iframe";

function ownsSideways(target: Element, card: Element): boolean {
  if (target.closest(OWN)) return true;
  for (let at: Element | null = target; at && at !== card; at = at.parentElement)
    if (
      at.scrollWidth > at.clientWidth + 1 &&
      /auto|scroll/.test(window.getComputedStyle(at).overflowX)
    )
      return true;
  return false;
}

/** Follows swipes on the card's own parts: its head, its thread and its foot. */
export function followSwipes(): () => void {
  let held: { from: Element; x: number; y: number; last: number; since: number } | null = null;
  let taken = false;
  const drop = () => {
    if (taken) letGo(0, 0, false);
    held = null;
    taken = false;
  };
  const start = (event: TouchEvent) => {
    drop();
    const touch = event.touches[0];
    const from = event.target;
    if (!touch || event.touches.length !== 1 || !(from instanceof Element)) return;
    const card = shownCard(from);
    if (!card || ownsSideways(from, card)) return;
    const { screenX: x, screenY: y } = touch;
    held = { from, x, y, last: x, since: event.timeStamp };
  };
  const drag = (event: TouchEvent) => {
    const touch = event.touches[0];
    if (!held || !touch) return;
    if (event.touches.length !== 1) return drop();
    const dx = touch.screenX - held.x;
    const dy = touch.screenY - held.y;
    if (!taken) {
      if (event.defaultPrevented) return drop();
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dx) <= Math.abs(dy)) return drop();
      taken = true;
    }
    event.preventDefault();
    held.last = touch.screenX;
    move(held.from, dx);
  };
  const end = (event: TouchEvent) => {
    if (held && taken) letGo(held.last - held.x, event.timeStamp - held.since, true);
    held = null;
    taken = false;
  };
  window.addEventListener("touchstart", start, { passive: true });
  window.addEventListener("touchmove", drag, { passive: false });
  window.addEventListener("touchend", end, { passive: true });
  window.addEventListener("touchcancel", drop, { passive: true });
  return () => {
    window.removeEventListener("touchstart", start);
    window.removeEventListener("touchmove", drag);
    window.removeEventListener("touchend", end);
    window.removeEventListener("touchcancel", drop);
  };
}

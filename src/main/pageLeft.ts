/**
 * A page of this program that left before its window is destroyed: the
 * card overlay's panel, which hides at once as it goes and is destroyed
 * once its page settled its words (docs/card-overlay.md, "Going back").
 * What a page holds for as long as it is there - a call above all, which
 * ends whenever the overlay hides (docs/live-voice/in-the-card-overlay.md) - hears it here as it
 * hears the page being destroyed.
 */
const listeners = new WeakMap<object, (() => void)[]>();

/** Hears `page` leave, once. */
export function onPageLeft(page: object, listener: () => void): void {
  const heard = listeners.get(page);
  if (heard) heard.push(listener);
  else listeners.set(page, [listener]);
}

/** `page` left: each listener hears it once. */
export function pageLeft(page: object): void {
  const heard = listeners.get(page);
  if (!heard) return;
  listeners.delete(page);
  for (const listener of heard) listener();
}

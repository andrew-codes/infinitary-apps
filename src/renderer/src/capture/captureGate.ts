import { trimTrailingUrlPunctuation, URL_IN_TEXT } from "@shared/linkify";
import type { FrameMessage, FrameRequest } from "@shared/plugins/bridge";

/**
 * What a card that has used the camera or microphone needs before its frame's
 * messages do anything (docs/live-prototype-security.md, "Camera and
 * microphone"): nothing captured leaves the card without a press. `press` is
 * the person's own press in this card, used up by the send; `held` is that
 * press, left for the send it leads to, since a card's button fills in an
 * answer and then sends it; `address` is a press and an address the card held
 * as it was sent; `none` carries nothing out of this window.
 *
 * Both tables name every message, so a new one does not compile until someone
 * decides here. Neither may be called `MESSAGES`: the phone's bundle holds this
 * module beside the word catalog, whose own `MESSAGES` the bundler would then
 * rename, and the catalog's merge check finds the list by that name.
 */
export type SendNeeds = "press" | "held" | "address" | "none";

const REQUEST_NEEDS: Record<FrameRequest["verb"], SendNeeds> = {
  action: "press",
  // A read's words and the store's keys go to the first mate's computer.
  subscribe: "press",
  store: "press",
  fetch: "press",
  unsubscribe: "none",
  // Each answers only a file the body names.
  data: "none",
  bytes: "none",
  capture: "none",
};

const MESSAGE_NEEDS: Record<Exclude<FrameMessage["type"], "request">, SendNeeds> = {
  // The card's unsent answers are kept on the first mate's computer and shown on the person's others.
  answers: "held",
  draft: "press",
  copy: "press",
  link: "address",
  // Pictures, words and state another part of this window draws; what leaves from there is the person's own press.
  annotate: "none",
  image: "none",
  expand: "none",
  // Each names one of the body's own kept files, task keys or knowledge entries, checked against the body.
  demo: "none",
  sound: "none",
  log: "none",
  task: "none",
  entry: "none",
  // A key the main process saw the person press.
  key: "none",
  send: "none",
  // Where the document stands: sizes, places and yes or no.
  ready: "none",
  resize: "none",
  pong: "none",
  interaction: "none",
  focused: "none",
  pressed: "none",
  typing: "none",
  asking: "none",
  escape: "none",
  "private-shown": "none",
  "private-hide": "none",
  "point-exit": "none",
  "visual-exit": "none",
  "visual-moved": "none",
  "selection-cleared": "none",
  "pointer-down": "none",
  revealed: "none",
  questioned: "none",
  found: "none",
  "section-found": "none",
  // Words the window searches for the person's own find.
  "find-text": "none",
};

export const requestNeeds = (verb: FrameRequest["verb"]): SendNeeds => REQUEST_NEEDS[verb];
export const messageNeeds = (type: Exclude<FrameMessage["type"], "request">): SendNeeds =>
  MESSAGE_NEEDS[type];

function addressOf(value: string): string | null {
  try {
    return new URL(value).href;
  } catch {
    return null;
  }
}

/** The addresses a body holds as it was sent: those its links name, and those its text writes. */
export function sentAddresses(body: string): ReadonlySet<string> {
  const plain = body.replaceAll("&amp;", "&");
  const written = [
    ...[...plain.matchAll(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map(
      (match) => match[1] ?? match[2] ?? "",
    ),
    ...[...plain.matchAll(new RegExp(URL_IN_TEXT, "gi"))].flatMap(([raw]) => [
      raw,
      trimTrailingUrlPunctuation(raw).url,
    ]),
  ];
  return new Set(written.map(addressOf).filter((address) => address !== null));
}

export const wasSent = (body: string, href: string): boolean => {
  const address = addressOf(href);
  return address !== null && sentAddresses(body).has(address);
};

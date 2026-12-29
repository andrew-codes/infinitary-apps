import {
  type FrameAnnotationTarget,
  type FramePicture,
  frameMessageSchema,
} from "@shared/plugins/bridge";
import { FRAME_SANDBOX } from "@shared/plugins/containment";
import { buildFrameDocument, type FrameTheme } from "@shared/plugins/frameDocument";
import {
  FRAME_VOTE_SCRIPT,
  type FrameVoteMessage,
  type FrameVoteState,
  frameVoteMessageSchema,
} from "@shared/plugins/frameVoteScript";
import type { SharedCard } from "@shared/share/sharedCard";
import { FRAME_SHELL_PATH, scriptHash, shareFrameCsp } from "@shared/share/shareFrame";
import { PRESS_KEPT_SCRIPT } from "./pressKept";

/**
 * The card in its frame (docs/card-links.md, "The card's frame"). The card is a stranger's page: it runs in an
 * `<iframe sandbox="allow-scripts">` loaded from a second address, so it shares nothing with this page, and the
 * document it is written into carries the app's own frame policy - nothing loads from anywhere, every script runs by
 * its hash - with fonts and pictures carried inside it. Nothing a person types goes into the frame: notes, names and
 * reports are typed on this page.
 */

/** The page's own code in the card: the votes' drawing, and what keeps a press on them. */
const CARD_SCRIPT = `${FRAME_VOTE_SCRIPT}\n${PRESS_KEPT_SCRIPT}`;

/** Every browser feature a card could ask for, refused in the frame whatever the browser's defaults are. */
const FRAME_FEATURES_REFUSED = [
  "accelerometer",
  "ambient-light-sensor",
  "autoplay",
  "bluetooth",
  "camera",
  "clipboard-read",
  "clipboard-write",
  "display-capture",
  "encrypted-media",
  "fullscreen",
  "geolocation",
  "gyroscope",
  "hid",
  "idle-detection",
  "magnetometer",
  "microphone",
  "midi",
  "payment",
  "publickey-credentials-get",
  "screen-wake-lock",
  "serial",
  "usb",
  "web-share",
  "xr-spatial-tracking",
]
  .map((feature) => `${feature} 'none'`)
  .join("; ");

const FONT_URL = /url\(\s*['"]?app-frame:\/\/fonts\/([a-z0-9-]+\.woff2)['"]?\s*\)/g;
const fonts = new Map<string, Promise<string | undefined>>();

/** One of the design system's typefaces as a `data:` address, read from this page's own copy. */
function fontData(file: string, fontBase: string): Promise<string | undefined> {
  let pending = fonts.get(file);
  if (!pending) {
    pending = fetch(`${fontBase}${file}`, { credentials: "omit" })
      .then((answer) => (answer.ok ? answer.arrayBuffer() : undefined))
      .then((bytes) => {
        if (!bytes) return undefined;
        let binary = "";
        const view = new Uint8Array(bytes);
        for (let at = 0; at < view.length; at += 0x8000)
          binary += String.fromCharCode(...view.subarray(at, at + 0x8000));
        return `data:font/woff2;base64,${btoa(binary)}`;
      })
      .catch(() => undefined);
    fonts.set(file, pending);
  }
  return pending;
}

/** Passes the clean may take before markup that keeps changing is refused as damaged; real cards settle in two. */
const CLEAN_PASSES = 4;

/**
 * The card's stylesheet with its typefaces carried inside it: the app names them at its own frame scheme, which a
 * browser cannot reach, so each becomes this page's copy as a `data:` address. A typeface the page has no copy of is
 * dropped, and the text falls back to the next face its stack names.
 */
export async function withFontsInside(style: string, fontBase: string): Promise<string> {
  const files = [
    ...new Set(Array.from(style.matchAll(FONT_URL), (match) => match[1] ?? "")),
  ].filter(Boolean);
  const data = new Map(
    await Promise.all(files.map(async (file) => [file, await fontData(file, fontBase)] as const)),
  );
  return style.replaceAll(FONT_URL, (_match, file: string) => {
    const address = data.get(file);
    return address ? `url(${address})` : "url(data:,)";
  });
}

export type FrameEvents = {
  /** The card drew; its height in CSS pixels. */
  drawn: (height: number) => void;
  /** The card asks to open an address: the page asks the person first. */
  link: (href: string) => void;
  /** A picture was pressed: the page opens its viewer. */
  picture: (index: number, pictures: FramePicture[]) => void;
  /** Words were selected, or a part picked while pointing. `focus` says the person asked to write a note now. */
  annotate: (
    target: FrameAnnotationTarget,
    focus: boolean,
    box: { top: number; bottom: number; left: number; right: number },
  ) => void;
  /** A press in the card, or its selection cleared, which closes the page's "Add a note" offer. */
  pressed: () => void;
  /** Pointing ended in the card (Escape). */
  pointExit: () => void;
  /** The card's vote script found its questions, or a person pressed an option or a line's own button. */
  votes: (message: FrameVoteMessage) => void;
};

export type CardFrameOptions = {
  card: SharedCard;
  theme: FrameTheme;
  /** The address the frame loads from, never this page's own. */
  frameOrigin: string;
  /** Where this page keeps its copy of the typefaces, ending in `/`. */
  fontBase: string;
  events: FrameEvents;
};

/** One card in its frame, and the page's half of the frame's bridge. */
export class CardFrame {
  readonly element: HTMLIFrameElement;
  private documentId: string | undefined;
  private written = false;
  private votes: FrameVoteState | undefined;
  private annotation: {
    mode: boolean;
    queued: FrameAnnotationTarget[];
    current?: FrameAnnotationTarget;
  } = {
    mode: false,
    queued: [],
  };
  private readonly listener = (event: MessageEvent) => this.heard(event);

  private constructor(
    private readonly options: CardFrameOptions,
    private readonly document: string,
  ) {
    this.element = window.document.createElement("iframe");
    this.element.setAttribute("sandbox", FRAME_SANDBOX);
    this.element.setAttribute("allow", FRAME_FEATURES_REFUSED);
    this.element.setAttribute("referrerpolicy", "no-referrer");
    this.element.setAttribute("scrolling", "no");
    this.element.title = options.card.title;
    this.element.className = "card-frame";
    this.element.src = `${options.frameOrigin}${FRAME_SHELL_PATH}`;
    window.addEventListener("message", this.listener);
  }

  /**
   * The card's markup without its `<link>` elements, or undefined when it does not settle. A preconnect or DNS hint
   * opens a connection that no content policy governs, and every other kind of link the frame's policy refuses anyway.
   * Three places hide a link from a search yet give one to the frame, so they go too: `noscript`, which this parse
   * reads as markup but the frame, which runs scripts, reads as text; `template`, whose content a search does not enter
   * but whose `shadowrootmode` the frame draws; and `srcdoc`, a document written from an attribute, cleaned the same
   * way. Neither of the first two draws anything in a frame that runs scripts and never runs the card's.
   *
   * Markup can parse into another tree once it is written out and read again (a form inside MathML is one known
   * shape), so the clean repeats until a pass gives back exactly what it read: the frame then reads the same tree this
   * parse searched. Each pass parses as a whole document, as the frame does; a template's fragment parse lets through
   * nested forms that a document's parse drops.
   */
  static withoutLinks(html: string): string | undefined {
    let current = html;
    for (let pass = 0; pass < CLEAN_PASSES; pass++) {
      const next = CardFrame.cleanOnce(current);
      if (next === current) return current;
      current = next;
    }
    return undefined;
  }

  private static cleanOnce(html: string): string {
    const { body } = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html");
    for (const element of body.querySelectorAll("link, noscript, template")) element.remove();
    for (const element of body.querySelectorAll("[srcdoc]")) {
      const inner = CardFrame.withoutLinks(element.getAttribute("srcdoc") ?? "");
      if (inner === undefined) element.removeAttribute("srcdoc");
      else element.setAttribute("srcdoc", inner);
    }
    return body.innerHTML;
  }

  /** Builds the card's document and a frame that will write it; undefined when its markup does not settle. */
  static async open(options: CardFrameOptions): Promise<CardFrame | undefined> {
    const { card } = options;
    const html = CardFrame.withoutLinks(card.html);
    if (html === undefined) return undefined;
    // The policy names only the app's own scripts, never the card's: in every engine measured a framed script can
    // still reach another computer through WebRTC (tests/share-page/containment.spec.ts).
    const document = buildFrameDocument({
      csp: shareFrameCsp([await scriptHash(CARD_SCRIPT)]),
      theme: options.theme,
      title: card.title,
      style: await withFontsInside(card.style, options.fontBase),
      html,
      script: CARD_SCRIPT,
      language: card.language,
    });
    return new CardFrame(options, document);
  }

  close(): void {
    window.removeEventListener("message", this.listener);
    this.element.remove();
  }

  theme(theme: FrameTheme): void {
    this.send({ type: "theme", theme });
  }

  /** Draws votes on the card's questions; kept and sent again once the card is ready. */
  drawVotes(state: FrameVoteState): void {
    this.votes = state;
    if (this.documentId) this.element.contentWindow?.postMessage(state, "*");
  }

  /** Lights the notes' places in the card, the one being written (`current`) apart, and whether pointing is on. */
  annotate(state: {
    mode: boolean;
    queued: FrameAnnotationTarget[];
    current?: FrameAnnotationTarget;
    clear?: boolean;
  }): void {
    this.annotation = state;
    if (this.documentId)
      this.send({
        type: "annotation",
        document: this.documentId,
        mode: state.mode,
        queued: state.queued,
        ...(state.current ? { current: state.current } : {}),
        // Clear alone, as the app's annotation bridge sends it: `focus` would pull the caret into
        // the card while the note box keeps it through a post.
        ...(state.clear ? { clear: true } : {}),
      });
  }

  /** Turns the selected words into a note now, as the app's Annotate does. */
  annotateSelection(): void {
    if (this.documentId) this.send({ type: "annotate-selection", document: this.documentId });
  }

  private send(message: Record<string, unknown>): void {
    this.element.contentWindow?.postMessage({ fm: 2, ...message }, "*");
  }

  private heard(event: MessageEvent): void {
    if (event.source !== this.element.contentWindow || event.source === null) return;
    const data: unknown = event.data;
    if (!this.written) {
      // The frame's first page asks for the document once; nothing else it says is read.
      if (
        typeof data === "object" &&
        data !== null &&
        (data as { infShell?: unknown }).infShell === 1
      ) {
        this.written = true;
        this.element.contentWindow?.postMessage({ infShell: 1, document: this.document }, "*");
      }
      return;
    }
    if (typeof data === "object" && data !== null && "infVotes" in data) {
      const vote = frameVoteMessageSchema.safeParse(data);
      if (vote.success) this.options.events.votes(vote.data);
      return;
    }
    const parsed = frameMessageSchema.safeParse(data);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.type === "ready") {
      if (this.documentId || !message.document) return;
      this.documentId = message.document;
      // Typing fields stay the card's look but take nothing: the vote script makes them read-only.
      this.send({ type: "form", fill: [], readOnly: false });
      this.send({ type: "keys", pictures: true, escape: false, expand: false, addresses: true });
      this.send({ type: "width", width: this.options.card.width });
      this.send({ type: "initialize", document: this.documentId, latePictures: true });
      if (this.votes) this.element.contentWindow?.postMessage(this.votes, "*");
      this.annotate(this.annotation);
      return;
    }
    if (
      !this.documentId ||
      ("document" in message && message.document && message.document !== this.documentId)
    )
      return;
    switch (message.type) {
      case "resize":
        this.element.style.height = `${Math.max(48, Math.min(1_000_000, Math.ceil(message.height)))}px`;
        if (message.initialized) this.options.events.drawn(message.height);
        break;
      case "link":
        this.options.events.link(message.href);
        break;
      case "image":
        this.options.events.picture(message.index, message.pictures);
        break;
      case "annotate":
        this.options.events.annotate(message.target, message.focus, message.box);
        break;
      case "pointer-down":
      case "selection-cleared":
        this.options.events.pressed();
        break;
      case "point-exit":
        this.options.events.pointExit();
        break;
      case "request":
        // A card here acts on nothing: every request its script makes is refused.
        this.send({
          type: "response",
          document: this.documentId,
          id: message.id,
          ok: false,
          error: { code: "action_not_declared", message: "A shared card cannot do that." },
        });
        break;
    }
  }
}

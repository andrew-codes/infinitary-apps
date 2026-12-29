import { BODY_PART_START } from "@shared/cardNotes";
import { isInsideOpenFence } from "@shared/enterKeys";
import { setCurrentLanguage } from "@shared/i18n/current";
import { formatNumber, formatTime } from "@shared/i18n/format";
import { resolveLanguage, textDirection } from "@shared/i18n/languages";
import * as m from "@shared/i18n/messages.generated";
import type { FrameAnnotationTarget, FramePicture } from "@shared/plugins/bridge";
import type { FrameTheme } from "@shared/plugins/frameDocument";
import type { FrameVoteMessage } from "@shared/plugins/frameVoteScript";
import { cardCarriesScripts } from "@shared/share/cardScripts";
import { typedName } from "@shared/share/names";
import {
  fromBase64url,
  type ShareKeys,
  sealJson,
  shareKeys,
  unseal,
  unsealJson,
} from "@shared/share/sealing";
import {
  readShareLink,
  SHARED_NAME_MAX,
  SHARED_NOTE_MAX,
  type SharedCard,
  type SharedNote,
  type SharedPlace,
  sharedCardSchema,
  sharedDecisionSchema,
} from "@shared/share/sharedCard";
import { CardFrame } from "./cardFrame";
import { linkVerdict } from "./links";
import { noteEnter, noteFieldHeight } from "./noteBox";
import { type NoteThread, noteThreads, type OpenNote, openNote } from "./notes";
import { pressHold } from "./pressHold";
import {
  type CardGone,
  Live,
  type LiveEnd,
  type LiveMessage,
  type LiveSend,
  liveAddress,
  REPORT_REASONS,
  type ReportReason,
  readCard,
  report,
} from "./service";
import { dropStrayTaps } from "./strayTap";
import { askTurnstile } from "./turnstile";
import { keepViewerName, keptViewerKey, viewerKey, viewerName } from "./viewer";
import {
  type Ballot,
  buttonState,
  pressed,
  type Tally,
  type VoteBook,
  voteBook,
  voteState,
} from "./votes";
import "./page.css";

/**
 * The page a shared card's link opens (INF-14427, docs/card-links.md). It reads the sealed card from the share
 * service, opens it here with the key after `#`, which never leaves the browser, and draws it in its frame beside the
 * notes; votes and notes go to the service sealed or as digests, live.
 */

/** What the release build writes into the page (scripts/build-share-page.ts); a test build writes its own. */
const config = {
  service: meta("inf-service") || location.origin,
  frameOrigin: meta("inf-frame-origin"),
};

function meta(name: string): string {
  return document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? "";
}

type Child = Node | string | false | undefined;
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | boolean | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === false) continue;
    if (name === "class") element.className = String(value);
    else element.setAttribute(name, value === true ? "" : value);
  }
  for (const child of children) if (child !== false && child !== undefined) element.append(child);
  return element;
}

function button(
  label: string,
  action: () => void,
  attributes: Record<string, string | boolean | undefined> = {},
): HTMLButtonElement {
  const made = el("button", { type: "button", ...attributes }, label);
  made.addEventListener("click", action);
  return made;
}

/** A line icon in the app's style (Lucide's shapes on a 24-unit grid), drawn for the eye alone. */
function icon(size: number, ...shapes: [string, Record<string, string>][]): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [name, value] of Object.entries({
    width: String(size),
    height: String(size),
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.5",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  }))
    svg.setAttribute(name, value);
  for (const [tag, attributes] of shapes) {
    const shape = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
    svg.append(shape);
  }
  return svg;
}

/** Stands where a name goes while a catalog sentence is split around it; no catalog sentence holds it. */
const NAME_SLOT = "\uFFFC";

/**
 * A catalog sentence around a name, where a typed name sits in its own <bdi>: the name lays out in its own direction
 * and never moves the sentence's words, such as the "(name not checked)" after it (INF-15133). Markup isolates where
 * the page builds its own elements; isolate characters would ride along when a person copies the words.
 */
function named(sentence: (name: string) => string, name: string | Node): Child[] {
  return sentence(NAME_SLOT)
    .split(NAME_SLOT)
    .flatMap((words, i) =>
      i === 0
        ? [words]
        : [typeof name === "string" ? el("bdi", {}, name) : name.cloneNode(true), words],
    );
}

/** The page's language: the browser's first one the catalog has, else English. */
function speak(): void {
  const language = resolveLanguage(
    navigator.languages ?? [navigator.language],
    m.CATALOG_LANGUAGES,
  );
  setCurrentLanguage(language);
  document.documentElement.lang = language;
  document.documentElement.dir = textDirection(language);
}

const light = matchMedia("(prefers-color-scheme: light)");
const touch = matchMedia("(pointer: coarse)");
/** Wide enough for the notes column beside the card; page.css draws the same 760 px line. */
const wide = matchMedia("(min-width: 760px)");
/** The copy key as this computer names it, shown on Copy as the app shows it. */
const COPY_KEY = /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘C" : "Ctrl+C";
/** How long Copy reads Copied after its press, as in the app. */
const COPIED_MS = 1500;
/** The most of a selection's words the card's frame sends (`frameAnnotationTargetSchema`). */
const FRAME_EXCERPT_MAX = 240;
const theme = (): FrameTheme => (light.matches ? "light" : "dark");

/** A whole-page state in place of the card: why it cannot be shown, and what, if anything, to do. */
function statePage(heading: string, said: string, ...more: Child[]): void {
  document.title = heading;
  document.body.replaceChildren(
    el(
      "main",
      { class: "state" },
      el("h1", {}, heading),
      el("p", {}, said),
      ...more,
      footer(undefined),
    ),
  );
}

/** `author` is the name the sharer typed, when the page opened their card and they gave one. */
function gonePage(
  gone: CardGone | "damaged" | "incomplete" | "uncontained",
  author?: string,
): void {
  if (gone === "ended") statePage(m.shareEndedHeading(), m.shareEndedSaid());
  else if (gone === "paused") statePage(m.sharePausedHeading(), m.sharePausedSaid());
  else if (gone === "incomplete") statePage(m.shareIncompleteHeading(), m.shareIncompleteSaid());
  else if (gone === "damaged") statePage(m.shareDamagedHeading(), m.shareDamagedSaid());
  else if (gone === "uncontained")
    statePage(
      m.shareUncontainedHeading(),
      m.shareUncontainedSaid(),
      el(
        "p",
        {},
        ...(author
          ? named((name) => m.shareUncontainedAskName({ name }), author)
          : [m.shareUncontainedAsk()]),
      ),
    );
  else
    statePage(
      m.shareUnavailableHeading(),
      m.shareUnavailableSaid(),
      button(m.shareTryAgain(), () => location.reload()),
    );
}

/** The foot of every page: who decides, Report, and what made it. */
function footer(onReport: (() => void) | undefined, author?: string): HTMLElement {
  return el(
    "footer",
    { class: "foot" },
    author !== undefined && el("p", {}, ...named((name) => m.shareDecidesNote({ name }), author)),
    onReport && button(m.shareReport(), onReport, { class: "quiet" }),
    el(
      "p",
      { class: "made" },
      el(
        "a",
        { href: "https://getinfinitary.com/", target: "_blank", rel: "noopener noreferrer" },
        m.shareMadeWith(),
      ),
    ),
  );
}

type Draft = { at?: FrameAnnotationTarget; place?: SharedPlace; parent?: string };

class SharedPage {
  private frame: CardFrame | undefined;
  private live: Live | undefined;
  private verified = false;
  private guest: number | undefined;
  private closed = false;
  private decision: string | undefined;
  private tallies = new Map<string, Tally>();
  private book: VoteBook = { options: new Map(), buttons: new Map(), many: new Map() };
  private notes = new Map<string, OpenNote>();
  private waiting: LiveSend[] = [];
  private verifying = false;
  private draft: Draft = {};
  private pointing = false;
  /** The notes column folded back into the card by its Collapse; this page's view only, never sent. */
  private collapsed = false;
  /** Below 760 px the notes take the body's place in the card while this is `notes`. */
  private view: "card" | "notes" = "card";
  private banner = el("div", { class: "banner", role: "status", hidden: true });
  private toast = el("div", { class: "toast", role: "status", "aria-live": "polite" });
  private panel = el("article", { class: "card", "aria-labelledby": "card-title" });
  private cardBox = el("div", { class: "card-body" });
  private foot = el("div", { class: "card-foot" });
  private notesColumn = el("aside", { class: "notes-column", "aria-labelledby": "notes-heading" });
  private threadFoot = el("div", { class: "notes-foot" });
  private list = el("div", { class: "notes" });
  private latest = el("button", { type: "button", class: "latest" });
  private views = el("div", { class: "views", role: "group" });
  private cardView = el("button", { type: "button" }, m.shareCardView());
  private notesView = el("button", { type: "button" });
  private composer = el("form", { class: "composer" });
  private choicesHeading = el("h2", { id: "choices-heading" }, m.shareWhatWouldYouDo());
  private choices = el("div", {
    class: "choices",
    role: "group",
    "aria-labelledby": "choices-heading",
  });
  private under = el("p", { class: "under" });
  /** What a person who voted may do next (name themselves, say why, take the vote back), under the ballot's rows. */
  private voteActs = el("p", { class: "vote-acts" });
  private ballotHead = el("div", { class: "ballot-head" }, this.choicesHeading, this.under);
  private anchor = el("div", { class: "anchor", hidden: true });
  private text = el("textarea", {
    rows: "1",
    maxlength: String(SHARED_NOTE_MAX),
    "aria-label": m.shareNoteLabel(),
    placeholder: m.shareNotePlaceholder(),
  });
  private name = el("input", {
    type: "text",
    maxlength: String(SHARED_NAME_MAX),
    autocomplete: "nickname",
    "aria-label": m.shareNameLabel(),
    placeholder: m.shareNamePlaceholder(),
  });
  /** Post, drawn as the app's Chat under a card's reply field: its speech bubble, and ⏎, which posts from the field. */
  private postButton = el(
    "button",
    { type: "submit", class: "chat" },
    icon(14, ["path", { d: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" }]),
    m.sharePost(),
    el("span", { class: "key", "aria-hidden": "true" }, "⏎"),
  );
  /** Copy and Annotate under selected words, as the app offers them on a card. */
  private copyButton = el("button", { type: "button" });
  private annotateButton = el(
    "button",
    { type: "button", "aria-keyshortcuts": "Enter" },
    m.cardNoteAnnotate(),
    el("span", { class: "key", "aria-hidden": "true" }, "⏎"),
  );
  private offer = el("div", { class: "offer", hidden: true }, this.copyButton, this.annotateButton);
  private copied: ReturnType<typeof setTimeout> | undefined;
  private placeholderBox = el("div", { class: "note-measure", "aria-hidden": "true" });
  /** The field's draw waiting for the page's type to land, so a draw made while it loads is redone once. */
  private fontWait: Promise<void> | undefined;
  /** The selected words Copy and Annotate are offered for, while the offer shows. */
  private pending: FrameAnnotationTarget | undefined;
  /** Point at, the first button in the card's head as in the app, its outline pointer arrow. */
  private pointButton = el(
    "button",
    {
      type: "button",
      class: "icon",
      "aria-pressed": "false",
      "aria-label": m.sharePointAt(),
      "data-label": m.sharePointAt(),
    },
    icon(16, ["path", { d: "m4 4 7.07 17 2.51-7.39L21 11.07 4 4z" }]),
  );
  private collapseButton = el(
    "button",
    {
      type: "button",
      class: "icon",
      "aria-label": m.shareNotesCollapse(),
      "data-label": m.shareNotesCollapse(),
    },
    icon(
      16,
      ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2" }],
      ["path", { d: "M15 3v18" }],
      ["path", { d: "m11 15-3-3 3-3" }],
    ),
  );
  private viewing: { pictures: FramePicture[]; index: number } | undefined;
  private hearing: Promise<void> = Promise.resolve();
  /** Resolves once no press on the page is under way; what other people sent is drawn after it. */
  private readonly pressOver = pressHold(window);
  /**
   * The note this browser is sending, from the press until the service sends it back or refuses it; `sealed` once it
   * is sealed. Its words stay in the box until the service takes it.
   */
  private posting: { sealed?: string } | undefined;
  private parsed: { html: string; document: Document } | undefined;

  constructor(
    private readonly id: string,
    private readonly linkKey: string,
    private readonly keys: ShareKeys,
    private card: SharedCard,
    private version: number,
    private readonly viewer: string,
  ) {}

  private get author(): string {
    return this.card.author ?? m.shareTheAuthor();
  }

  async start(): Promise<void> {
    document.title = this.card.title;
    dropStrayTaps(window);
    this.drawShell();
    if (!(await this.openFrame())) return;
    this.connect();
    light.addEventListener("change", () => {
      document.documentElement.dataset.theme = theme();
      this.frame?.theme(theme());
    });
  }

  private drawShell(): void {
    this.name.value = viewerName() ?? "";
    const nameLabel = el(
      "label",
      { class: "name" },
      icon(
        14,
        ["path", { d: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" }],
        ["circle", { cx: "12", cy: "7", r: "4" }],
      ),
      this.name,
    );
    // The captain's pick among the foot's designs, "Ballot, then note": the card's buttons as rows of a ballot under
    // its question and the votes' line, then the note box, then the name and Post on one row. One form, so it moves
    // between the card's foot and the notes column whole, its words and focus kept.
    this.composer.replaceChildren(
      this.ballotHead,
      this.choices,
      this.voteActs,
      this.anchor,
      this.text,
      el("div", { class: "post-row" }, nameLabel, this.postButton),
    );
    this.notesColumn.replaceChildren(
      el(
        "div",
        { class: "notes-head" },
        el("h2", { id: "notes-heading" }, m.shareNotesHeading()),
        this.collapseButton,
      ),
      this.list,
      this.threadFoot,
    );
    this.pointButton.addEventListener("click", () => this.point(!this.pointing));
    this.collapseButton.addEventListener("click", () => this.collapse(true));
    this.latest.addEventListener("click", () => this.collapse(false));
    this.views.replaceChildren(this.cardView, this.notesView);
    this.cardView.addEventListener("click", () => this.show("card"));
    this.notesView.addEventListener("click", () => this.show("notes"));
    this.composer.addEventListener("submit", (event) => {
      event.preventDefault();
      // The caret goes back to the note's words, as a post by Enter leaves it there.
      this.text.focus();
      void this.post();
    });
    this.text.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      // Every Enter is decided here, never by the browser's default, so a line is only added on purpose
      // (docs/composer.md, "Keys"); keyCode 229 marks a keydown an input method is still working on.
      event.preventDefault();
      const action = noteEnter(
        {
          shift: event.shiftKey,
          alt: event.altKey,
          meta: event.metaKey,
          ctrl: event.ctrlKey,
          composing: event.isComposing || event.keyCode === 229,
          inFence: isInsideOpenFence(this.text.value, this.text.selectionStart),
          repeat: event.repeat,
        },
        touch.matches,
      );
      if (action === "newline") this.typeLine();
      else if (action === "send") void this.post();
    });
    this.text.addEventListener("input", () => this.drawField());
    // The field's lines depend on its width, which changes as it moves into the notes column or the window turns.
    let width = 0;
    new ResizeObserver(([entry]) => {
      const now = entry?.contentRect.width ?? 0;
      if (now !== width) {
        width = now;
        this.drawField();
      }
    }).observe(this.text);
    this.name.addEventListener("change", () => keepViewerName(this.name.value));
    // A press on the offer leaves the focus, and so the selection, in the card's frame.
    this.offer.addEventListener("mousedown", (event) => event.preventDefault());
    // A press elsewhere on the page closes the offer, as a press outside the app's offer does; a press in the card's
    // frame closes it through the frame's own message.
    document.addEventListener("pointerdown", (event) => {
      if (
        !this.offer.hidden &&
        !(event.target instanceof Node && this.offer.contains(event.target))
      )
        this.hideOffer();
    });
    this.copyButton.addEventListener("click", () => void this.copySelection());
    this.annotateButton.addEventListener("click", () => this.frame?.annotateSelection());
    this.drawCopy(false);
    wide.addEventListener("change", () => this.drawNotes());
    const top = el(
      "header",
      { class: "top" },
      el(
        "p",
        {},
        ...(this.card.author
          ? named((name) => m.shareSharedBy({ name }), this.card.author)
          : [m.shareSharedCard()]),
      ),
    );
    this.panel.dataset.width = this.card.width;
    this.panel.replaceChildren(
      el(
        "div",
        { class: "card-col" },
        el(
          "header",
          { class: "card-head" },
          el("h1", { id: "card-title" }, this.card.title),
          this.views,
          this.pointButton,
        ),
        this.cardBox,
        this.foot,
      ),
      this.notesColumn,
    );
    document.body.replaceChildren(
      el(
        "div",
        { class: "page" },
        top,
        this.banner,
        el("main", { class: "main" }, this.panel),
        footer(() => this.reportDialog(), this.author),
      ),
      this.offer,
      this.toast,
    );
    this.drawNotes();
    this.drawFoot();
  }

  /**
   * Draws the card in its frame; false when the card cannot be shown here and the page became the warning or the
   * damaged-link page.
   */
  private async openFrame(): Promise<boolean> {
    // No engine keeps a framed card's own scripts from reaching another computer (WebRTC gets out of every sandbox
    // and policy; docs/card-links.md), so a card that carries any is not drawn here at all.
    if (cardCarriesScripts(this.card.html)) {
      this.gone("uncontained");
      return false;
    }
    this.frame?.close();
    const frame = await CardFrame.open({
      card: this.card,
      theme: theme(),
      frameOrigin: config.frameOrigin,
      fontBase: new URL("/fonts/", location.origin).toString(),
      events: {
        drawn: () => this.cardBox.removeAttribute("aria-busy"),
        link: (href) => this.askLink(href),
        picture: (index, pictures) => this.openPicture(index, pictures),
        annotate: (target, focus, box) => this.annotated(target, focus, box),
        pressed: () => this.hideOffer(),
        pointExit: () => this.point(false),
        votes: (message) => void this.heardVotes(message),
      },
    });
    if (!frame) {
      this.gone("damaged");
      return false;
    }
    this.frame = frame;
    this.cardBox.setAttribute("aria-busy", "true");
    this.cardBox.replaceChildren(frame.element);
    return true;
  }

  private connect(): void {
    this.live = new Live(
      liveAddress(config.service, this.id),
      this.viewer,
      (message) => {
        // One message at a time: a note arriving while the welcome still opens its notes must land after it.
        this.hearing = this.hearing.then(() => this.heard(message)).catch(() => undefined);
      },
      (end) => this.ended(end),
    );
  }

  private async heard(message: LiveMessage): Promise<void> {
    switch (message.t) {
      case "welcome": {
        this.verified = message.verified === true;
        this.guest = message.guest;
        this.closed = message.closed === true;
        this.tallies = new Map(message.votes.map(({ q, ...tally }) => [q, tally]));
        if (message.decision) this.decision = await this.openDecision(message.decision);
        const opened = await Promise.all(message.notes.map((note) => openNote(this.keys, note)));
        this.notes = new Map(opened.flatMap((note) => (note ? [[note.id, note]] : [])));
        if (message.version !== this.version) await this.newVersion(message.version, false);
        this.drawAll();
        if (this.closed) this.showBanner(this.decidedWords());
        break;
      }
      case "votes": {
        await this.pressOver();
        const { t: _t, q, ...tally } = message;
        this.tallies.set(q, tally);
        this.drawVotes();
        break;
      }
      case "note": {
        const own =
          message.note.mine &&
          this.posting?.sealed !== undefined &&
          message.note.sealed === this.posting.sealed;
        if (own) this.posted();
        const note = await openNote(this.keys, message.note);
        if (!note) break;
        await this.pressOver();
        this.notes.set(note.id, note);
        // A new note opens a folded notes column, as a new line opens a card's thread, so nothing written goes
        // unseen; on a narrow screen only this browser's own note turns the card to its notes, since anyone's would
        // take the card away from whoever is reading it.
        this.collapsed = false;
        if (own) this.view = "notes";
        this.drawNotes();
        if (own) this.noteInView(note.id);
        break;
      }
      case "unnote":
        await this.pressOver();
        this.notes.delete(message.id);
        this.drawNotes();
        break;
      case "version":
        await this.newVersion(message.version, true);
        break;
      case "closed":
        this.closed = true;
        if (message.decision) this.decision = await this.openDecision(message.decision);
        await this.pressOver();
        this.showBanner(this.decidedWords());
        this.drawAll();
        break;
      case "verified":
        this.verified = true;
        this.verifying = false;
        if (message.guest !== undefined) this.guest = message.guest;
        for (const waiting of this.waiting.splice(0)) this.live?.send(waiting);
        this.drawVotes();
        break;
      case "error":
        this.refused(message.error);
        break;
      case "paused":
        break;
    }
  }

  private async openDecision(sealed: string): Promise<string | undefined> {
    const parsed = sharedDecisionSchema.safeParse(await unsealJson(this.keys.decision, sealed));
    return parsed.success ? parsed.data.said : undefined;
  }

  private decidedWords(): Child[] {
    const said = this.decision;
    return said
      ? named((name) => m.shareDecidedSaid({ name, said }), this.author)
      : named((name) => m.shareDecided({ name }), this.author);
  }

  private refused(error: string): void {
    this.stopPosting();
    if (error === "verify-failed" || error === "not-configured") {
      this.verifying = false;
      this.waiting = [];
      this.say(m.shareVerifyFailed());
    } else if (error === "verify-first") {
      this.verified = false;
      this.say(m.shareVerifyAgain());
    } else if (error === "full") this.say(m.shareFull());
    else if (error === "voting-closed") this.say(m.shareVotingClosed());
    else if (error === "notes-full") this.say(m.shareNotesFull());
    else if (error === "questions-full") this.say(m.shareQuestionsFull());
    else if (error === "votes-per-minute" || error === "notes-per-minute")
      this.say(m.shareTooFast());
    else this.say(m.shareNotSent());
    // What the service refused is drawn as it says it is, not as the press hoped.
    this.drawVotes();
  }

  /** The page gives way to a whole-page state: its live connection closes with it. */
  private gone(why: Parameters<typeof gonePage>[0]): void {
    this.live?.close();
    this.live = undefined;
    gonePage(why, this.card.author);
  }

  private ended(end: LiveEnd): void {
    if (end === "ended" || end === "paused") {
      this.gone(end);
      return;
    }
    const words: Record<Exclude<LiveEnd, "ended" | "paused">, string> = {
      busy: m.shareLiveBusy(),
      "too-fast": m.shareLiveTooFast(),
      idle: m.shareLiveIdle(),
      day: m.shareLiveDay(),
      refused: m.shareLiveRefused(),
      lost: m.shareLiveLost(),
    };
    this.live = undefined;
    this.stopPosting();
    this.showBanner(
      words[end],
      end === "day" || end === "refused" ? undefined : [m.shareReconnect(), () => this.reconnect()],
    );
  }

  private reconnect(): void {
    this.hideBanner();
    this.connect();
  }

  /** The author updated the card: the page draws the new version, its votes matched by question name and option. */
  private async newVersion(version: number, live: boolean): Promise<void> {
    const read = await readCard(config.service, this.id, false);
    if ("gone" in read) return this.gone(read.gone);
    const card = await openCard(this.keys, read.sealed);
    if (!card) return this.gone("damaged");
    await this.pressOver();
    this.card = card;
    this.version = read.version;
    this.draft = {};
    document.title = card.title;
    const title = document.getElementById("card-title");
    if (title) title.textContent = card.title;
    if (!(await this.openFrame())) return;
    this.drawAll();
    if (live || version !== this.version)
      this.showBanner(named((name) => m.shareUpdated({ name }), this.author));
  }

  private showBanner(words: string | readonly Child[], action?: [string, () => void]): void {
    this.banner.replaceChildren(
      el("p", {}, ...(typeof words === "string" ? [words] : words)),
      action ? button(action[0], action[1]) : "",
    );
    this.banner.hidden = false;
  }

  private hideBanner(): void {
    this.banner.hidden = true;
  }

  private say(words: string): void {
    this.toast.textContent = words;
    this.toast.dataset.shown = "";
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => delete this.toast.dataset.shown, 5_000);
  }
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  private drawAll(): void {
    this.drawVotes();
    this.drawNotes();
  }

  // Votes

  private async heardVotes(message: FrameVoteMessage): Promise<void> {
    if (message.type === "questions") {
      this.book = await voteBook(this.keys, message.questions, this.card.buttons);
      this.drawVotes();
      return;
    }
    if (message.type === "press") {
      const ballot = this.book.options.get(message.name)?.get(message.value);
      if (ballot) this.vote(ballot);
      return;
    }
    const options = this.book.options.get(message.name);
    if (!options) return;
    if (message.act === "unvote") {
      for (const ballot of options.values()) {
        const tally = this.tallies.get(ballot.q);
        if (tally && "counts" in tally && tally.mine === ballot.o)
          this.send({ t: "unvote", q: ballot.q });
      }
    } else if (message.act === "name") {
      this.name.focus();
    } else if (message.act === "why") {
      this.draft = { at: message.part, parent: undefined };
      this.drawNotes();
      this.text.focus();
    }
  }

  private vote(ballot: Ballot): void {
    if (this.closed) {
      this.say(m.shareVotingClosed());
      return;
    }
    this.send(pressed(this.book, this.tallies, ballot));
  }

  /** Sends what needs a person: before this browser's first vote or note, it passes the bot check once. */
  private send(message: LiveSend): void {
    if (!this.live) {
      this.stopPosting();
      this.say(m.shareLiveLost());
      return;
    }
    if (this.verified) {
      this.live.send(message);
      return;
    }
    this.waiting.push(message);
    if (this.verifying) return;
    this.verifying = true;
    void askTurnstile(
      config.frameOrigin,
      m.shareVerifyHeading(),
      m.shareVerifySaid(),
      m.shareCancel(),
    ).then((check) => {
      if (!("token" in check)) {
        this.verifying = false;
        this.waiting = [];
        this.stopPosting();
        if (check.failed) this.say(m.shareVerifyFailed());
        this.drawVotes();
        return;
      }
      this.live?.send({ t: "verify", token: check.token });
    });
  }

  private counter() {
    const name = viewerName();
    return {
      ...(name ? { name } : {}),
      ...(this.guest !== undefined ? { guest: this.guest } : {}),
    };
  }

  private drawVotes(): void {
    this.frame?.drawVotes(voteState(this.book, this.tallies, this.closed, this.counter()));
    this.drawFoot();
  }

  /**
   * "What would you do?": the card's buttons, each a vote, never anything that acts. They are a ballot's rows above the
   * note box, each with its mark, and once the split shows its count and a bar as long as its share of the votes; a
   * press carries the box's words as a note, as a card's button carries its field's words with the choice.
   */
  private drawFoot(): void {
    const plain = this.card.buttons.length === 0;
    this.ballotHead.hidden = plain;
    if (plain) {
      this.choices.replaceChildren();
      this.under.replaceChildren();
      this.voteActs.replaceChildren();
      return;
    }
    const state = buttonState(this.book, this.tallies, this.closed, this.counter());
    const total = [...state.counts.values()].reduce((sum, count) => sum + count, 0);
    this.choices.replaceChildren(
      ...this.card.buttons.map((choice) => {
        const ballot = this.book.buttons.get(choice.id);
        const count = state.counts.get(choice.id) ?? 0;
        const made = el(
          "button",
          {
            type: "button",
            class: "choice",
            "aria-pressed": String(state.mine === choice.id),
            disabled: this.closed || !ballot,
          },
          el("span", { class: "pick", "aria-hidden": "true" }),
          el("span", { class: "label" }, choice.label),
          state.shown && el("span", { class: "count" }, formatNumber(count)),
        );
        if (state.shown && total > 0)
          made.style.setProperty("--share", `${(count / total) * 100}%`);
        made.addEventListener("click", () => {
          if (!ballot) return;
          this.vote(ballot);
          if (this.text.value.trim()) void this.post();
        });
        return made;
      }),
    );
    const acts = state.acts.map((act) =>
      button(
        act.label,
        () => {
          if (act.act === "unvote") {
            const ballot = state.mine ? this.book.buttons.get(state.mine) : undefined;
            if (ballot) this.send({ t: "unvote", q: ballot.q });
          } else if (act.act === "name") this.name.focus();
          else this.text.focus();
        },
        { class: "link" },
      ),
    );
    this.under.replaceChildren(state.line);
    this.voteActs.replaceChildren(...acts);
  }

  // Notes

  private partText(start: number): string | undefined {
    // A card can be large, so it is parsed once per version, not once for each note that asks.
    if (this.parsed?.html !== this.card.html)
      this.parsed = {
        html: this.card.html,
        document: new DOMParser().parseFromString(this.card.html, "text/html"),
      };
    const { document } = this.parsed;
    const part =
      start === BODY_PART_START
        ? document.body
        : document.querySelector(`[data-inf-target="${start}"],[data-inf-words="${start}"]`);
    return part?.textContent ?? undefined;
  }

  private drawNotes(): void {
    const { now, earlier } = noteThreads([...this.notes.values()], this.version, (start) =>
      this.partText(start),
    );
    const count = this.notes.size;
    this.list.replaceChildren(
      ...now.map((thread) => this.thread(thread)),
      ...(earlier.length
        ? [
            el("h3", { class: "earlier" }, m.shareEarlierVersion()),
            ...earlier.map((thread) => this.thread(thread, true)),
          ]
        : []),
    );
    // Before the first note there is no notes column, as a card has no thread before its first message. From 760 px
    // the notes sit beside the card in the same box and the note box moves under them, with the card's buttons;
    // folded, they leave a latest line above the box at the card's foot. Narrower, the card's head switches its body
    // for its notes in place, and the box stays at the card's foot.
    if (count === 0) this.view = "card";
    const open = count > 0 && !this.collapsed && wide.matches;
    this.panel.dataset.thread = count === 0 ? "none" : this.collapsed ? "collapsed" : "open";
    this.panel.dataset.view = this.view;
    this.views.hidden = count === 0;
    this.notesView.textContent = m.shareNotesTab({ count: count || 1 });
    this.cardView.setAttribute("aria-pressed", String(this.view === "card"));
    this.notesView.setAttribute("aria-pressed", String(this.view === "notes"));
    this.latest.hidden = !(count > 0 && this.collapsed && wide.matches);
    if (!this.latest.hidden) this.drawLatest(count);
    if (this.latest.parentElement !== this.foot) this.foot.prepend(this.latest);
    this.placeReply(open ? this.threadFoot : this.foot);
    this.foot.hidden = open;
    this.frame?.annotate({
      mode: this.pointing,
      queued: now.flatMap((thread) => (thread.note.note.at ? [thread.note.note.at] : [])),
      ...(this.draft.at ? { current: this.draft.at } : {}),
    });
    this.drawAnchor();
  }

  /** The folded notes' latest line: who wrote last, what they wrote, and how many notes there are. */
  private drawLatest(count: number): void {
    const newest = [...this.notes.values()].reduce((last, note) =>
      note.at > last.at ? note : last,
    );
    this.latest.setAttribute(
      "aria-label",
      m.shareNotesShow({ notes: m.shareNotesCount({ count }) }),
    );
    this.latest.replaceChildren(
      el("span", { class: "who" }, ...this.who(newest)),
      el("span", { class: "said" }, newest.note.text),
      el("span", { class: "total" }, m.shareNotesCount({ count })),
      icon(
        14,
        ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2" }],
        ["path", { d: "M15 3v18" }],
        ["path", { d: "m8 9 3 3-3 3" }],
      ),
    );
  }

  /** Moves the note box to the card's foot or the notes column's, keeping its words, focus and caret. */
  private placeReply(home: HTMLElement): void {
    if (this.composer.parentElement === home) return;
    const focused = document.activeElement;
    const kept =
      focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement
        ? focused
        : undefined;
    const caret = kept ? [kept.selectionStart, kept.selectionEnd] : undefined;
    const had =
      focused instanceof HTMLElement && this.composer.contains(focused) ? focused : undefined;
    home.append(this.composer);
    if (!had) return;
    had.focus({ preventScroll: true });
    if (had === kept && caret) kept.setSelectionRange(caret[0] ?? null, caret[1] ?? null);
  }

  /** Folds the notes column into the card, or opens it again. */
  private collapse(folded: boolean): void {
    const typing = this.composer.contains(document.activeElement);
    this.collapsed = folded;
    this.drawNotes();
    // The box keeps the focus through either move; otherwise it goes to the control that undoes the move.
    if (!typing) (folded ? this.latest : this.collapseButton).focus();
  }

  /** Below 760 px: the card's body, or its notes in the body's place. */
  private show(view: "card" | "notes"): void {
    this.view = view;
    if (view === "notes" && this.pointing) this.pointing = false;
    this.pointButton.setAttribute("aria-pressed", String(this.pointing));
    this.drawNotes();
  }

  private noteInView(id: string): void {
    this.list
      .querySelector<HTMLElement>(`[data-note="${CSS.escape(id)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }

  private who(note: OpenNote): Child[] {
    if (note.guest === 0) return named((name) => m.shareAuthorNote({ name }), this.author);
    return note.note.name
      ? named((name) => m.shareNameUnchecked({ name }), note.note.name)
      : [m.shareGuest({ guest: formatNumber(note.guest) })];
  }

  private thread(thread: NoteThread, earlier = false): HTMLElement {
    const one = (note: OpenNote, reply: boolean) => {
      const at = note.note.at;
      const item = el(
        "article",
        { class: reply ? "note reply" : "note", "data-note": note.id },
        el(
          "header",
          {},
          el(
            "span",
            { class: "face", "aria-hidden": "true" },
            (note.note.name ?? "#").slice(0, 1).toUpperCase(),
          ),
          el("b", {}, ...this.who(note)),
          el("time", { datetime: new Date(note.at).toISOString() }, formatTime(note.at)),
        ),
        !reply &&
          at &&
          el(
            "blockquote",
            { class: "at" },
            note.note.place ? m.sharePlaceIn({ excerpt: at.excerpt }) : at.excerpt,
          ),
        el("p", { class: "words" }, note.note.text),
      );
      const actions = el("div", { class: "note-actions" });
      if (!reply && !earlier)
        actions.append(button(m.shareReply(), () => this.replyTo(note), { class: "link" }));
      if (note.mine)
        actions.append(
          button(m.shareDelete(), () => this.send({ t: "unnote", id: note.id }), { class: "link" }),
        );
      if (actions.childElementCount) item.append(actions);
      return item;
    };
    return el(
      "div",
      { class: "thread" },
      one(thread.note, false),
      ...thread.replies.map((reply) => one(reply, true)),
    );
  }

  private replyTo(note: OpenNote): void {
    this.draft = { parent: note.id };
    this.drawAnchor();
    this.text.focus();
  }

  private drawAnchor(): void {
    const parent = this.draft.parent ? this.notes.get(this.draft.parent) : undefined;
    const words: Child[] | undefined = parent
      ? named((name) => m.shareReplyingTo({ name }), el("span", {}, ...this.who(parent)))
      : this.draft.at
        ? [
            this.draft.place
              ? m.sharePlaceIn({ excerpt: this.draft.at.excerpt })
              : this.draft.at.excerpt,
          ]
        : undefined;
    this.anchor.hidden = words === undefined;
    this.anchor.replaceChildren(
      ...(words === undefined
        ? []
        : [
            el("span", {}, ...words),
            button(
              m.shareClearAnchor(),
              () => {
                this.draft = {};
                this.drawNotes();
              },
              { class: "quiet", "aria-label": m.shareClearAnchorLabel() },
            ),
          ]),
    );
  }

  private async post(): Promise<void> {
    const text = this.text.value.trim();
    if (!text) return this.text.focus();
    // Enter posts, so a second press before the service takes the first note would post it twice.
    if (this.posting) return;
    const posting: { sealed?: string } = {};
    this.posting = posting;
    this.drawField();
    keepViewerName(this.name.value);
    const name = viewerName();
    const note: SharedNote = {
      text: text.slice(0, SHARED_NOTE_MAX),
      ...(name ? { name } : {}),
      ...(this.draft.at && !this.draft.parent ? { at: this.draft.at } : {}),
      ...(this.draft.place && !this.draft.parent ? { place: this.draft.place } : {}),
      version: this.version,
    };
    const sealed = await sealJson(this.keys.note, note);
    // A refusal or a cancelled check while it was sealing ended this press.
    if (this.posting !== posting) return;
    posting.sealed = sealed;
    this.send({ t: "note", sealed, ...(this.draft.parent ? { parent: this.draft.parent } : {}) });
  }

  /** The service took this browser's note: only now do its words and place leave the box. */
  private posted(): void {
    this.posting = undefined;
    this.text.value = "";
    this.draft = {};
    this.frame?.annotate({ mode: false, queued: [], clear: true });
    this.drawNotes();
    this.drawField();
  }

  /** The note on its way will not arrive: its words stay in the box, and Post can send them again. */
  private stopPosting(): void {
    this.posting = undefined;
    this.drawField();
  }

  /** A line at the caret, as typing one would, in the browser's own undo where it keeps one. */
  private typeLine(): void {
    if (document.execCommand?.("insertText", false, "\n")) return;
    this.text.setRangeText("\n", this.text.selectionStart, this.text.selectionEnd, "end");
    this.drawField();
  }

  /**
   * The field as the app's reply field draws it: as tall as its words up to five lines, then scrolling; and Post lit
   * while there are words to post and no note on its way.
   */
  private drawField(): void {
    const field = this.text;
    const style = getComputedStyle(field);
    const line = Number.parseFloat(style.lineHeight);
    if (Number.isFinite(line) && line > 0 && field.clientWidth > 0) {
      // Setting the height to auto moves the caret in some engines; it is put back, or a line typed mid-note would
      // land at its end.
      const { selectionStart, selectionEnd } = field;
      field.style.height = "auto";
      const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
      const { height, scrolls } = noteFieldHeight({
        line,
        padding,
        border:
          Number.parseFloat(style.borderTopWidth) + Number.parseFloat(style.borderBottomWidth),
        // An empty field is as tall as its placeholder's lines, so the placeholder, which says who sees a note, is
        // never cut off; engines differ on whether the placeholder counts in scrollHeight, so it is measured apart.
        scrollHeight:
          field.value === "" ? this.placeholderHeight(field, style) + padding : field.scrollHeight,
      });
      field.style.height = `${height}px`;
      field.style.overflowY = scrolls ? "auto" : "hidden";
      if (document.activeElement === field) field.setSelectionRange(selectionStart, selectionEnd);
      // The words' lines are measured in the page's own type, which can land after the first draw and wraps the
      // placeholder on a phone. WebKit fires no loadingdone for a stylesheet's fonts, so a draw made while they load is
      // redone once the font set is ready.
      if (document.fonts.status === "loading" && !this.fontWait)
        this.fontWait = document.fonts.ready.then(() => {
          this.fontWait = undefined;
          this.drawField();
        });
    }
    this.postButton.toggleAttribute("data-lit", field.value.trim() !== "" && !this.posting);
  }

  /** The height of the field's placeholder laid out at the field's width in the field's type. */
  private placeholderHeight(field: HTMLTextAreaElement, style: CSSStyleDeclaration): number {
    const box = this.placeholderBox;
    box.textContent = field.placeholder;
    box.style.width = `${field.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)}px`;
    for (const name of [
      "fontFamily",
      "fontSize",
      "fontWeight",
      "lineHeight",
      "letterSpacing",
    ] as const)
      box.style[name] = style[name];
    if (!box.isConnected) document.body.append(box);
    return box.getBoundingClientRect().height;
  }

  /** Point at on or off; on, the card shows its body, as the app's press turns an in-place thread back to the card. */
  private point(on: boolean): void {
    this.pointing = on;
    this.pointButton.setAttribute("aria-pressed", String(on));
    if (on) {
      this.view = "card";
      this.hideOffer();
    }
    this.drawNotes();
  }

  /** The card said words were selected or a part picked: offer Copy and Annotate, or start a note when asked. */
  private annotated(
    target: FrameAnnotationTarget,
    focus: boolean,
    box: { top: number; bottom: number; left: number; right: number },
  ): void {
    const existing = [...this.notes.values()].find(
      (note) =>
        !note.parent &&
        note.note.at?.start === target.start &&
        JSON.stringify(note.note.at.span) === JSON.stringify(target.span),
    );
    if (existing && !this.pointing && focus) {
      this.collapsed = false;
      if (!wide.matches) this.view = "notes";
      this.drawNotes();
      this.noteInView(existing.id);
      return;
    }
    if (!focus && target.span) {
      // Words selected: Copy and Annotate under them, below the frame's own box and inside the window.
      const frame = this.frame?.element.getBoundingClientRect();
      if (!frame) return;
      this.pending = target;
      // The frame sends at most 240 characters of the words, so Copy shows only for words it sent whole; the
      // browser's own copy key still copies a longer selection in the card.
      this.copyButton.hidden = target.excerpt.length >= FRAME_EXCERPT_MAX;
      this.drawCopy(false);
      this.offer.hidden = false;
      const room = document.documentElement.clientWidth - this.offer.offsetWidth - 8;
      this.offer.style.top = `${Math.round(frame.top + box.bottom + scrollY + 6)}px`;
      this.offer.style.left = `${Math.round(Math.max(8, Math.min(frame.left + Math.max(0, box.left), room)) + scrollX)}px`;
      return;
    }
    this.hideOffer();
    this.draft = { at: target };
    this.point(false);
    this.text.focus();
  }

  private hideOffer(): void {
    this.offer.hidden = true;
    this.pending = undefined;
  }

  /** Copy's face: Copy with the copy key, or Copied for a moment after a press. */
  private drawCopy(copied: boolean): void {
    this.copyButton.replaceChildren(
      copied ? m.cardNoteCopied() : m.cardNoteCopy(),
      el("span", { class: "key", "aria-hidden": "true" }, COPY_KEY),
    );
  }

  /** Copies the selected words whole, leaving the selection and the frame's focus as they are. */
  private async copySelection(): Promise<void> {
    const words = this.pending?.excerpt;
    if (!words) return;
    try {
      await navigator.clipboard.writeText(words);
    } catch {
      // Refused: Copy never turns to Copied, so it never claims words it did not copy.
      return;
    }
    this.drawCopy(true);
    clearTimeout(this.copied);
    this.copied = setTimeout(() => this.drawCopy(false), COPIED_MS);
  }

  // Links, pictures and reports

  private askLink(href: string): void {
    if (document.querySelector("dialog[open]")) return;
    const verdict = linkVerdict(href);
    const safe = verdict === "opens";
    const dialog = el(
      "dialog",
      { class: "ask", "aria-labelledby": "link-heading" },
      el("h2", { id: "link-heading" }, safe ? m.shareLinkHeading() : m.shareLinkRefusedHeading()),
      el(
        "p",
        {},
        ...(safe
          ? named((name) => m.shareLinkSaid({ name }), this.author)
          : [verdict === "own-computer" ? m.shareLinkOwnRefusedSaid() : m.shareLinkRefusedSaid()]),
      ),
      el("p", { class: "address" }, href),
    );
    const close = () => {
      dialog.close();
      dialog.remove();
    };
    const row = el("div", { class: "row" }, button(m.shareCancel(), close));
    if (safe)
      row.append(
        button(
          m.shareOpenLink(),
          () => {
            window.open(href, "_blank", "noopener,noreferrer");
            close();
          },
          { class: "primary" },
        ),
      );
    dialog.append(row);
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }

  private openPicture(index: number, pictures: FramePicture[]): void {
    const picture = pictures[index];
    if (
      !picture ||
      !/^(data:image\/|blob:)/.test(picture.src) ||
      document.querySelector("dialog[open]")
    )
      return;
    this.viewing = { pictures, index };
    const image = el("img", { src: picture.src, alt: picture.alt });
    const marks = el("div", { class: "marks" });
    const stage = el("div", { class: "stage" }, image, marks);
    const hint = el(
      "p",
      { class: "muted small" },
      picture.part === undefined ? "" : m.cardNoteMarkHintBox(),
    );
    const dialog = el(
      "dialog",
      { class: "viewer", "aria-label": picture.alt || m.sharePicture() },
      stage,
      hint,
      el(
        "div",
        { class: "row" },
        button(m.shareClose(), () => dialog.close()),
      ),
    );
    dialog.addEventListener("close", () => {
      dialog.remove();
      this.viewing = undefined;
    });
    const scale = () => (image.naturalWidth ? image.clientWidth / image.naturalWidth : 1);
    const drawMarks = () => {
      marks.replaceChildren();
      for (const note of this.notes.values()) {
        const place = note.note.place;
        if (
          !place ||
          note.note.at?.start !== picture.part ||
          (place.picture ?? undefined) !== picture.of
        )
          continue;
        const s = scale();
        marks.append(
          el("span", {
            class: "mark",
            title: note.note.text,
            style: `left:${place.box.x * s}px;top:${place.box.y * s}px;width:${place.box.width * s}px;height:${place.box.height * s}px`,
          }),
        );
      }
    };
    image.addEventListener("load", drawMarks);
    if (picture.part !== undefined) {
      const part = picture.part;
      // A place is a box in the picture's own pixels; it is drawn and moved in the picture's shown pixels.
      const box = el("span", { class: "mark drawing", hidden: true });
      marks.append(box);
      let shown: { x: number; y: number; width: number; height: number } | undefined;
      const drawBox = () => {
        if (!shown) return;
        box.hidden = false;
        box.style.cssText = `left:${shown.x}px;top:${shown.y}px;width:${shown.width}px;height:${shown.height}px`;
      };
      const fit = (next: { x: number; y: number; width: number; height: number }) => {
        const width = Math.max(4, Math.min(image.clientWidth, next.width));
        const height = Math.max(4, Math.min(image.clientHeight, next.height));
        shown = {
          x: Math.max(0, Math.min(image.clientWidth - width, next.x)),
          y: Math.max(0, Math.min(image.clientHeight - height, next.y)),
          width,
          height,
        };
        drawBox();
      };
      // A press on a spot, without a drag, marks a small box around it, as the app's own notes do.
      const spot = (x: number, y: number) => {
        const side = Math.max(24, Math.round(Math.min(image.clientWidth, image.clientHeight) / 8));
        fit({ x: x - side / 2, y: y - side / 2, width: side, height: side });
      };
      const place = () => {
        if (!shown) return;
        const s = scale();
        this.draft = {
          at: {
            start: part,
            kind: "picture",
            excerpt: (picture.alt || picture.where || m.sharePicture()).slice(0, 240),
          },
          place: {
            ...(picture.of ? { picture: picture.of } : {}),
            box: {
              x: Math.round(shown.x / s),
              y: Math.round(shown.y / s),
              width: Math.max(1, Math.round(shown.width / s)),
              height: Math.max(1, Math.round(shown.height / s)),
            },
          },
        };
        dialog.close();
        this.drawNotes();
        this.text.focus();
      };
      let from: { x: number; y: number } | undefined;
      const at = (event: PointerEvent) => {
        const rect = image.getBoundingClientRect();
        return {
          x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
          y: Math.max(0, Math.min(rect.height, event.clientY - rect.top)),
        };
      };
      stage.addEventListener("pointerdown", (event) => {
        from = at(event);
        stage.setPointerCapture(event.pointerId);
        event.preventDefault();
      });
      stage.addEventListener("pointermove", (event) => {
        if (!from) return;
        const { x, y } = at(event);
        shown = {
          x: Math.min(x, from.x),
          y: Math.min(y, from.y),
          width: Math.abs(x - from.x),
          height: Math.abs(y - from.y),
        };
        drawBox();
      });
      stage.addEventListener("pointerup", (event) => {
        if (!from) return;
        const start = from;
        from = undefined;
        const { x, y } = at(event);
        if (Math.abs(x - start.x) < 4 || Math.abs(y - start.y) < 4) spot(x, y);
        else
          fit({
            x: Math.min(x, start.x),
            y: Math.min(y, start.y),
            width: Math.abs(x - start.x),
            height: Math.abs(y - start.y),
          });
        place();
      });
      // From the keyboard: the arrows move a box, Shift with them sizes it, and Enter writes the note there.
      stage.tabIndex = 0;
      stage.setAttribute("role", "application");
      stage.setAttribute("aria-label", m.cardNoteMarkHintBox());
      stage.addEventListener("keydown", (event) => {
        const step = event.altKey ? 1 : 10;
        const move: Record<string, [number, number]> = {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, -step],
          ArrowDown: [0, step],
        };
        const by = move[event.key];
        if (by) {
          event.preventDefault();
          if (!shown) spot(image.clientWidth / 2, image.clientHeight / 2);
          else if (event.shiftKey)
            fit({ ...shown, width: shown.width + by[0], height: shown.height + by[1] });
          else fit({ ...shown, x: shown.x + by[0], y: shown.y + by[1] });
        } else if (event.key === "Enter" && shown) {
          event.preventDefault();
          place();
        }
      });
    }
    document.body.append(dialog);
    dialog.showModal();
  }

  private reportDialog(): void {
    if (document.querySelector("dialog[open]")) return;
    const reasons: Record<ReportReason, string> = {
      scam: m.shareReasonScam(),
      malware: m.shareReasonMalware(),
      harmful: m.shareReasonHarmful(),
      copyright: m.shareReasonCopyright(),
      private: m.shareReasonPrivate(),
      other: m.shareReasonOther(),
    };
    const form = el(
      "form",
      { method: "dialog" },
      el(
        "fieldset",
        {},
        el("legend", {}, m.shareReportQuestion()),
        ...REPORT_REASONS.map((reason) =>
          el(
            "label",
            { class: "reason" },
            el("input", { type: "radio", name: "reason", value: reason, required: true }),
            reasons[reason],
          ),
        ),
      ),
    );
    const dialog = el(
      "dialog",
      { class: "ask", "aria-labelledby": "report-heading" },
      el("h2", { id: "report-heading" }, m.shareReportHeading()),
      el("p", {}, m.shareReportSaid()),
      form,
    );
    const send = el("button", { type: "submit", class: "primary" }, m.shareReportSend());
    form.append(
      el(
        "div",
        { class: "row" },
        button(m.shareCancel(), () => dialog.close()),
        send,
      ),
    );
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const reason = new FormData(form).get("reason");
      if (typeof reason !== "string" || !(REPORT_REASONS as readonly string[]).includes(reason))
        return;
      send.disabled = true;
      dialog.close();
      void askTurnstile(
        config.frameOrigin,
        m.shareVerifyHeading(),
        m.shareVerifySaid(),
        m.shareCancel(),
      ).then(async (check) => {
        if (!("token" in check)) {
          if (check.failed) this.say(m.shareVerifyFailed());
          return;
        }
        const taken = await report(
          config.service,
          this.id,
          this.linkKey,
          reason as ReportReason,
          check.token,
        );
        this.say(taken ? m.shareReportTaken() : m.shareReportFailed());
      });
    });
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }
}

/**
 * Opens the sealed card with the link's card key, its author's name as the page draws it; undefined when the key does
 * not open it or it is not a card.
 */
async function openCard(keys: ShareKeys, sealed: Uint8Array): Promise<SharedCard | undefined> {
  const bytes = await unseal(keys.card, sealed);
  if (!bytes) return undefined;
  try {
    const parsed = sharedCardSchema.safeParse(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    );
    if (!parsed.success) return undefined;
    const { author, ...card } = parsed.data;
    const typed = typedName(author);
    return typed ? { ...card, author: typed } : card;
  } catch {
    return undefined;
  }
}

async function boot(): Promise<void> {
  speak();
  document.documentElement.dataset.theme = theme();
  const link = readShareLink(location.pathname, location.hash);
  if ("incomplete" in link) return gonePage("incomplete");
  const keyBytes = fromBase64url(link.key);
  if (!keyBytes) return gonePage("incomplete");
  // The key never goes to the service: the address bar keeps the part after # to itself.
  const keys = await shareKeys(keyBytes);
  // Asked before the read and made only after it, so a link that is gone or damaged leaves no key in this browser.
  const read = await readCard(config.service, link.id, keptViewerKey(link.id) === undefined);
  if ("gone" in read) return gonePage(read.gone);
  const card = await openCard(keys, read.sealed);
  if (!card) return gonePage("damaged");
  const page = new SharedPage(link.id, link.key, keys, card, read.version, viewerKey(link.id));
  await page.start();
}

void boot();

import { type CardAnswer } from "../../../src/shared/cardAnswers";
import { type Card, cardAnswersSchema, cardQuestionsSchema, isPlayableBody, splitSettleFacts, takesTaskFacts } from "../../../src/shared/cards";
import { decodedPiece, readCardLibraryPieces } from "../../../src/shared/cardLibraryRead";
import { cardDataName, cardDataNames, cardLibraryName, demoSources, isReadableLogSource, logSources, parseCardLibraryFileName, playableSoundKind, soundSources, viewablePictures } from "../../../src/shared/cardPictures";
import { ACTION_VALUE_MAX_BYTES, frameMessageSchema, frameRequestSchema, type FrameAnswers, type FrameMessage } from "../../../src/shared/plugins/bridge";
import { FRAME_SANDBOX, frameCsp } from "../../../src/shared/plugins/containment";
import { buildFrameDocument, type FrameTheme } from "../../../src/shared/plugins/frameDocument";
import { cardLibraryNames, guardFrameScripts } from "../../../src/shared/plugins/frameBodyGuard";
import { isSafeCardHref } from "../../../src/shared/linkify";
import { taskKeysIn } from "../../../src/shared/taskKeys";
import { cardBodyHtml, cardBodyMarkup, cardStylesheet, expandedStamp } from "../../../src/renderer/src/cards/prototypeSrcdoc";
import { type CardNote, cardNoteSchema, cardNotesSchema } from "../../../src/shared/cardNotes";
import { noteTarget, pickedNote } from "../../../src/shared/cardNoteTargets";
import { cardNoteParts, type NavigationPart } from "../../../src/shared/cardParts";
import { setCurrentLanguage } from "../../../src/shared/i18n/current";
import { wordSaidBody } from "../../../src/shared/i18n/said";
import { appBodyOf } from "../../../src/shared/welcome";
import { frameReads } from "../../../src/shared/reads";
import { type FrameReadDeclaration, type FrameReadRefusal, FrameSubscriptions } from "../../../src/renderer/src/plugins/frames/frameSubscriptions";
import { cardLinkInputSchema, type CardLinkInput } from "../../../src/shared/cardLinkInput";
import { FRAME_VOTE_AUTHOR_SCRIPT, FRAME_VOTE_AUTHOR_SHA256, frameVoteMessageSchema } from "../../../src/shared/plugins/frameVoteScript";
import { authorVoteState } from "../../../src/renderer/src/cards/share/authorVotes";
import { sharePreviewPage } from "../../../src/renderer/src/cards/share/previewPage";
import { pageScheme } from "./pageScheme";
import { phoneReads } from "./phoneReads";
import { phonePressRule } from "./pressRule";
import { sha256Hex, sha256Pin } from "./sha256";
import { phoneTextRule, textScale } from "./textSize";
import { type PhoneColorTheme, phoneThemeRule } from "./themeRule";

/** INF-64 piece 4: trusted WK parent, never the agent-authored frame. Native chrome owns effects. */
interface NativeHost { postMessage(value: unknown): Promise<unknown> }
declare global {
  interface Window {
    webkit: { messageHandlers: { cardHost: NativeHost } };
    phoneCard: {
      mount(input: Input): Promise<void>; collect(): Promise<FrameAnswers>; theme(value: FrameTheme, colorTheme?: PhoneColorTheme): void; ping(seq: number): void;
      annotate(state: Annotation): void; annotateSelection(): void; reveal(note: unknown): Promise<Revealed>;
      question(ask: QuestionAsk): Promise<Questioned>; questionKey(key: string, shift: boolean): void;
      expanded(index: number, state: string): void; textScale(value: number): void; pressMoved(): void;
      fill(answers: unknown): boolean;
      reads(value: CardReads): void; push(channel: string, payload: unknown): void; resync(): void;
      privateSites(sites: string[]): void;
      votes(value: unknown): void; preview(value: Preview): Promise<void>; stylesheet(): string;
    };
  }
}
/**
 * INF-1524: `marks` are the starts of the parts new since the captain last saw the card, `keys` the recorded tasks, the
 * card's own included, and `card` what decides whether the body's last fact strip stands apart, as on the Mac.
 */
type Input = {
  /** The phone's language, which a body the app wrote and a body's saved facts are worded in, as on the Mac. */
  language?: string;
  body: string; theme: FrameTheme;
  /** The phone's color theme on that base (`phoneThemeRule`). */
  colorTheme?: PhoneColorTheme;
  fill: unknown; readOnly: boolean; actions: string[]; width: "regular" | "wide" | "full";
  marks?: number[]; keys?: string[]; card?: Pick<Card, "actions" | "reviewTaskId" | "risk">;
  /**
   * INF-3881: this page is the full-screen cover of one of the body's parts (the map), drawn live. The same body is
   * mounted read-only with the part's index and where it stood stamped on it, and the frame fills the cover.
   */
  expanded?: { index: number; state: string };
  /** The device's Text Size as a factor of the Mac's sizes (docs/ios.md, "Text size"); 1 draws them as the Mac does. */
  textScale?: number;
  /**
   * Android's WebView can keep stale parts of a page's accessibility tree once the page is built, so this page and the
   * body each have theirs rebuilt once as the body first reports drawn (docs/android.md, "Home").
   */
  rebuildsAccessibility?: boolean;
  /**
   * The card is shared as a link (docs/card-links.md, "What came in from the link"): its document also runs the
   * author's vote drawing, as the Mac's does, and `phoneCard.votes` hands it the counts.
   */
  votes?: boolean;
  /**
   * #660: the captain's Private sites list as the phone heard it from the computer, so plain http to a name it covers
   * links and opens from the body, as on the Mac (src/shared/linkify.ts); `phoneCard.privateSites` hands each change.
   */
  privateSites?: string[];
} & CardReads;
/**
 * The Share panel's finished page (docs/card-links.md, "Sharing from a phone"): the copy the computer built, drawn as the
 * Mac's panel draws it, with no script of the card's own. Selected words go to native code, which hides them on a press.
 */
type Preview = { revision?: number; title: string; html: string; theme: FrameTheme; colorTheme?: PhoneColorTheme; language?: string; textScale?: number };
/**
 * INF-5531 piece 2: the live reads and views the open card's crewmate declared, which its body's own script may
 * subscribe to through `inf.subscribe`, as on the Mac (docs/ui-plugins.md, "A card's reads"). Native code passes them
 * only while the card is open, and none to a past card, a fact strip or a cover.
 */
type CardReads = { reads?: string[]; sql?: string[] };
/**
 * INF-3296's phone piece: what the native chrome holds about the card's notes. The frame hears only targets and
 * offsets, never a comment (docs/card-threads.md, "Pointing at a card").
 */
/** `clear` drops the words selected in the body, as a text note just queued from them leaves no selection behind. */
type Annotation = { mode: boolean; queued: unknown[]; current?: unknown; clear?: boolean };
/** Where a revealed note sits in the body, or why it cannot show. */
type Revealed = { top: number; height: number } | "missing" | "unavailable";
/**
 * A step through the body's questions from the footer's stepper or a key (docs/keyboard.md, "Moving between a card's
 * questions"): `unpicked` goes to the next question with no answer, and `keyboard` moves focus to the question.
 */
type QuestionAsk = { step: 1 | -1; unpicked: boolean; keyboard: boolean };
/** Where a step went: the box of the question now marked, `end` past the last one, or `none` when the body asks none. */
type Questioned = { top: number; height: number } | "end" | "none";
/** A code library or binary file the body names, a piece at a time through native code, from the computer's kept copy. */
const library = (name: string) => readCardLibraryPieces(async (offset) =>
  decodedPiece(await native({ type: "library", name, offset }) as { size: number; data: string }));
/**
 * Each code library a body runs, by name (docs/card-authoring.md, "Code and binary files by reference"). Its bytes must be
 * the ones its name was minted from, as on the Mac (`cardLibraryTexts`), so what this page pins is what the computer checked.
 */
async function libraryTexts(names: readonly string[]): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  for (const name of names) {
    const bytes = await library(name);
    if (sha256Hex(bytes).slice(0, 32) !== parseCardLibraryFileName(name)?.hex) throw fail("This card's code could not be read.");
    texts.set(name, new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  }
  return texts;
}
/** Counts the mounts, so one that waited for a library never draws over a newer one. */
let mounts = 0;
/** The phone's own stamp, which the bridge's reveal asks for, as the Mac's revision navigation writes its offer. */
const OFFER = "phone";
const native = (message: unknown) => window.webkit.messageHandlers.cardHost.postMessage(message);
let frame: HTMLIFrameElement | undefined;
let documentID: string | undefined;
let input: Input;
/** The Share panel's page is on screen instead of a card's body: the frame takes only its size and selected words. */
let previewRevision: number | undefined;
/** The shared card's counts from its link, which the author's vote drawing draws once the frame names its questions. */
let voteInput: CardLinkInput | undefined;
// A host that rebuilds its accessibility (Android) has the vote drawing rebuild each row it drew, whose radio's name the
// count changed.
const sendVotes = () => {
  if (!voteInput || !input?.votes) return;
  const state = authorVoteState(voteInput);
  frame?.contentWindow?.postMessage(input.rebuildsAccessibility ? { ...state, rebuildAccessibility: true } : state, "*");
};
/**
 * Where a part's cover left it (`expanded`), handed back before the body first drew. Android draws the card's body
 * again after a turn or a theme change while the cover stays open, so Done can reach a body whose frame is not ready;
 * the bridge finds the part, and the part listens for its place, only once the body is in, which its first drawing
 * comes after.
 */
let handedBack: { index: number; state: string } | undefined;
let bodyDrawn = false;
let linked: string[] = [];
let privateSites: string[] = [];
/** The body whose first drawing had this page's accessibility tree rebuilt (`rebuildsAccessibility`). */
let rebuiltFor: string | undefined;
/**
 * Any change to aria-hidden makes Chromium drop the element's whole accessibility subtree and build it again from the
 * document, as the body's bridge does for its own (`rebuildAccessibility` in frameScript.ts); "false" hides nothing,
 * and the attribute is back as it was before anything draws.
 */
function rebuildAccessibility(element: HTMLElement) {
  const was = element.getAttribute("aria-hidden");
  element.setAttribute("aria-hidden", "false");
  if (was === null) element.removeAttribute("aria-hidden");
  else element.setAttribute("aria-hidden", was);
}
/** The factor the body draws at now: the mount's, then each Text Size change since. */
let scale = 1;
/** The body's parts as the frame draws them, the card's own body and the map from its offsets to the drawn ones. */
let notes: { parts: NavigationPart[]; source: string; toRendered: (start: number) => number; queued: CardNote[] } | undefined;
/**
 * The card's own page can post a pick itself, so a pick counts only when the phone asked for it: a whole part while
 * Point at is on, selected words once right after the phone's own Annotate.
 */
let pointing = false;
let selectionAsked = false;
const reveals = new Map<number, (revealed: Revealed) => void>();
const questionings = new Map<number, (questioned: Questioned) => void>();
const questioned = (message: { end?: boolean; top?: number; height?: number }): Questioned =>
  message.end === true ? "end" : message.top === undefined || message.height === undefined ? "none" : { top: message.top, height: message.height };
/** The captain's own press in the body, as a picture's viewer asks: only then does a link, draft or key leave it. */
const pressed = () => document.hasFocus() && navigator.userActivation.isActive;
let next = 0;
const collections = new Map<number, { resolve: (answers: FrameAnswers) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
const send = (message: object) => frame?.contentWindow?.postMessage({ fm: 2, ...message }, "*");
const fail = (message: string) => new Error(message);
/**
 * The card's reads, through the same read catalog and executor a panel's page on the phone uses (phoneReads.ts): each
 * ask goes to native code, which passes only a read's channel, and the computer's pushes come back through it.
 */
const reads = phoneReads((channel, args) => native({ type: "ask", channel, args }));
/** Whether the body's document reuses its last value (`ready`'s `reuseReads`), as the desktop's controller reads it. */
let reuseReads = false;
const subscriptions = new FrameSubscriptions(reads.executor, (message) => frame?.contentWindow?.postMessage(message, "*"), () => reuseReads);
/**
 * The documents this mount's frame showed before its current one, so a message an old document queued before its reload
 * never takes the frame back; bounded, as the Mac's frame controller bounds its own.
 */
const retired = new Set<string>();
/** The answers the body last reported, which a document the body's own code reloaded starts from instead of the mount's. */
let heard: CardAnswer[] | undefined;
function reborn(gone: string) {
  retired.add(gone);
  const oldest = retired.size > 32 ? retired.values().next().value : undefined;
  if (oldest !== undefined) retired.delete(oldest);
  subscriptions.drop();
}
/** What the body may read now: the mount's declaration, then each the card's changes hand it. */
let declaration: FrameReadDeclaration = declared({});
function declared(value: CardReads): FrameReadDeclaration {
  return { pluginId: "host", ...frameReads(value.reads ?? [], value.sql ?? []) };
}

window.addEventListener("message", (event: MessageEvent) => {
  if (!frame || event.source !== frame.contentWindow) return;
  // The vote drawing's own envelope: the frame drew its questions, so the counts go to it, as on the Mac.
  const vote = frameVoteMessageSchema.safeParse(event.data);
  if (vote.success) { if (vote.data.type === "questions") sendVotes(); return; }
  const parsed = frameMessageSchema.safeParse(event.data);
  if (!parsed.success) return;
  const message = parsed.data;
  if (previewRevision !== undefined) { previewHeard(message); return; }
  if (message.type === "ready") {
    if (!message.document || message.document === documentID || retired.has(message.document)) return;
    // The body's own code can reload its frame, as a Restart button does: the new document is the one that answers from
    // here on, as the Mac's frame controller takes it, so the old one's reads end and the captain's picks so far fill it.
    if (documentID) reborn(documentID);
    documentID = message.document;
    reuseReads = message.reuseReads === true;
    // INF-1338: the body can answer a ping from here on, so the native watchdog starts counting its own answers.
    void native({ type: "ready" }).catch(() => {});
    send({ type: "form", fill: heard ?? cardAnswersSchema.parse(input.fill ?? []), readOnly: input.readOnly });
    // INF-3881: a part such as the map opens live in a cover of its own (`inf.expand`); inside the cover the same call
    // only tells the phone where the part now stands.
    // A card that may still be answered plays its sound clips in the strip under its body, so the bridge draws their
    // Listen buttons there; a past card and a part's cover draw the caption alone (docs/card-authoring.md "Sound clips").
    // INF-7045: a card body's addresses written as words are links, as on the Mac.
    send({ type: "keys", pictures: true, escape: false, expand: true, addresses: true, ...(input.readOnly || input.expanded ? {} : { sound: true }) });
    send({ type: "width", width: input.width });
    // A Text Size change while the body loaded reaches it before it draws.
    send({ type: "text-scale", scale });
    send({ type: "sites", sites: privateSites });
    if (linked.length > 0) send({ type: "tasks", keys: linked });
    // INF-1562: a picture comes over the connection and waits while the computer is out of reach, so the body draws
    // and takes its height without it; WebKit's fonts.ready alone would wait for every picture.
    send({ type: "initialize", document: documentID, latePictures: true, ...(input.rebuildsAccessibility ? { rebuildAccessibility: true } : {}) });
    return;
  }
  if (!documentID || ("document" in message && message.document && message.document !== documentID)) return;
  switch (message.type) {
    case "answers": {
      if (message.steps !== undefined && message.steps > message.of) return;
      const { questions: raw, ...reading } = message;
      const questions = cardQuestionsSchema.safeParse(raw);
      const answers = { ...reading, ...(questions.success ? { questions: questions.data } : { questionsGap: "invalid" as const }) };
      void native({ type: "answers", reading: answers }).catch(() => {});
      const kept = cardAnswersSchema.safeParse(reading.answers);
      if (kept.success) heard = kept.data;
      if (message.seq !== undefined) {
        const collection = collections.get(message.seq);
        if (collection) { clearTimeout(collection.timer); collections.delete(message.seq); collection.resolve(answers); }
      }
      break;
    }
    case "resize":
      if (message.initialized && input.rebuildsAccessibility && rebuiltFor !== documentID) {
        rebuiltFor = documentID;
        rebuildAccessibility(window.document.documentElement);
      }
      // The phone owns one scrolling WebView. The iframe grows within it, not a second scroller. A cover's frame fills
      // the cover instead, so its drawn height only says it drew.
      if (input.expanded) { if (message.initialized) void native({ type: "drawn", height: message.height }).catch(() => {}); break; }
      frame.style.height = `${Math.max(48, Math.min(1_000_000, message.height))}px`;
      if (message.initialized) {
        void native({ type: "drawn", height: message.height }).catch(() => {});
        bodyDrawn = true;
        if (handedBack) send({ type: "expanded", document: documentID, ...handedBack });
        handedBack = undefined;
      }
      break;
    case "pong": void native({ type: "pong", seq: message.seq }).catch(() => {}); break;
    case "request": {
      const request = frameRequestSchema.safeParse(message);
      const reply = (ok: boolean, value: unknown) => send({ type: "response", document: documentID, id: message.id,
        ...(ok ? { ok, result: value } : { ok, error: { code: "refused", message: String(value) } }) });
      // A live read the open card declared (INF-5531 piece 2), answered as the Mac's frame controller answers it.
      const answerRead = (refusal: FrameReadRefusal | undefined) => send({ type: "response", document: documentID, id: message.id,
        ...(refusal ? { ok: false, error: refusal } : { ok: true }) });
      if (request.success && request.data.verb === "subscribe") { answerRead(subscriptions.subscribe(declaration, request.data)); break; }
      if (request.success && request.data.verb === "unsubscribe") { answerRead(subscriptions.unsubscribe(request.data.sub)); break; }
      // A data file the body names (docs/card-authoring.md, "Data by reference"): its text, read from the Mac's copy.
      if (request.success && request.data.verb === "data") {
        const name = cardDataName(request.data.src);
        if (!name || !cardDataNames(input.body).includes(name)) { reply(false, "This card names no such data file."); return; }
        void native({ type: "data", name }).then((text) => reply(true, text), (error) => reply(false, error));
        break;
      }
      // A binary file the body names, its bytes in a buffer of the frame's own.
      if (request.success && request.data.verb === "bytes") {
        const name = cardLibraryName(request.data.src, "bin");
        if (!name || !cardLibraryNames(input.body).binary.includes(name)) { reply(false, "This card names no such binary file."); return; }
        const asked = documentID;
        void library(name).then((bytes) => { if (documentID === asked) reply(true, bytes.buffer); }, (error) => reply(false, error));
        break;
      }
      if (!request.success || request.data.verb !== "action" || input.readOnly || !input.actions.includes(request.data.action)) {
        reply(false, "This card cannot do that."); return;
      }
      const value = request.data.value;
      if (value !== undefined && new TextEncoder().encode(JSON.stringify(value)).length > ACTION_VALUE_MAX_BYTES) { reply(false, "The answer is too large."); return; }
      // No chrome source, arbitrary request channel, close, reply, or navigation can cross this bridge.
      void native({ type: "action", id: request.data.action, value: value ?? null })
        .then((result) => reply(true, result), (error) => reply(false, error));
      break;
    }
    case "image": {
      if (!document.hasFocus() || !navigator.userActivation.isActive) return;
      // INF-3107: a tapped diagram comes as a picture of its own; a playable preview's drawings open
      // nothing from a tap, only when its own script asks (`inf.picture`).
      const set = viewablePictures(message.index, message.pictures, message.asked === true || !isPlayableBody(input.body));
      if (set) void native({ type: "image", ...set }).catch(() => {});
      break;
    }
    case "expand":
      // INF-3881: in a card, a press on the part opens its cover; in the cover, the part says where it now stands, which
      // goes back to the card on Done. Neither carries more than the part's own place.
      if (!input.expanded && !pressed()) return;
      void native({ type: "expand", index: message.index, state: message.state }).catch(() => {});
      break;
    case "demo":
      if (document.hasFocus() && navigator.userActivation.isActive && demoSources(input.body).has(message.src) && viewablePictures(0, [message.poster]))
        void native({ type: "demo", src: message.src, poster: message.poster, caption: message.caption, play: message.play }).catch(() => {});
      break;
    // A sound clip plays in the native strip under the body: only a clip this card's body names, on the captain's own press.
    case "sound":
      if (pressed() && !input.readOnly && !input.expanded && playableSoundKind(message.src) && soundSources(input.body).has(message.src))
        void native({ type: "sound", src: message.src, caption: message.caption, durationMs: message.durationMs }).catch(() => {});
      break;
    // INF-3887: a merge card's proof log opens in the phone's log reader, only a log the card names.
    case "log":
      if (pressed() && isReadableLogSource(message.src) && logSources(input.body).has(message.src))
        void native({ type: "log", src: message.src, name: message.name, bytes: message.bytes }).catch(() => {});
      break;
    // INF-1524: a link opens in the phone's own browser, a draft goes to the message box and a key opens its record.
    case "link":
      if (pressed() && isSafeCardHref(message.href, privateSites)) void native({ type: "link", href: message.href }).catch(() => {});
      break;
    case "draft":
      if (pressed()) void native({ type: "draft", text: message.text }).catch(() => {});
      break;
    // A block's Copy whose copy the web view refused: the device's clipboard takes its text on the captain's own press.
    case "copy":
      if (pressed()) void native({ type: "copy", text: message.text }).catch(() => {});
      break;
    case "task":
      if (message.gesture === "open" && linked.includes(message.key)) void native({ type: "task", key: message.key }).catch(() => {});
      break;
    case "entry":
      void native({ type: "mac-only" }).catch(() => {}); break;
    case "annotate": {
      // A selection the captain has not asked to annotate yet only lit itself: the phone's Annotate in its menu asks.
      const asked = message.target.span ? message.focus === true && selectionAsked : pointing;
      if (message.target.span && message.focus) selectionAsked = false;
      if (!notes || !asked) { if (notes) native({ type: "annotation-idle" }).catch(() => {}); break; }
      const note = pickedNote({ picked: message.target, parts: notes.parts, source: notes.source, queued: notes.queued, originalToRendered: notes.toRendered });
      if (note) void native({ type: "annotate", note, box: message.box }).catch(() => {});
      break;
    }
    case "point-exit": void native({ type: "point-exit" }).catch(() => {}); break;
    // A step's answer, or the body's own Enter or Shift+Enter on a question, which the card's scroller follows.
    case "questioned": {
      if (message.seq === undefined) { void native({ type: "questioned", where: questioned(message) }).catch(() => {}); break; }
      const done = questionings.get(message.seq);
      if (!done) break;
      questionings.delete(message.seq);
      done(questioned(message));
      break;
    }
    case "revealed": {
      const done = reveals.get(message.seq);
      if (!done) break;
      reveals.delete(message.seq);
      done(message.top === undefined || message.height === undefined ? "missing" : { top: message.top, height: message.height });
      break;
    }
  }
});

/**
 * The Share panel's page, as the Mac's PreviewFrame hears it: notes stay off, and the bridge's report of selected words
 * is all native code takes, the words the author may hide (`preview-selection`, empty once the selection clears).
 */
function previewHeard(message: FrameMessage) {
  if (message.type === "ready") {
    if (documentID || !message.document) return;
    documentID = message.document;
    send({ type: "initialize", document: documentID, latePictures: true });
    send({ type: "annotation", document: documentID, mode: false, queued: [] });
    return;
  }
  if (!documentID || ("document" in message && message.document && message.document !== documentID)) return;
  if (message.type === "resize") {
    if (message.width === 0 || !frame) return;
    frame.style.height = `${Math.max(48, Math.min(1_000_000, message.height))}px`;
    if (message.initialized) void native({ type: "drawn", revision: previewRevision, height: message.height }).catch(() => {});
  } else if (message.type === "annotate" && message.target.span) {
    void native({ type: "preview-selection", text: message.target.excerpt.trim() }).catch(() => {});
    send({ type: "annotation", document: documentID, mode: false, queued: [] });
  } else if (message.type === "selection-cleared") {
    void native({ type: "preview-selection", text: "" }).catch(() => {});
  }
}

/** Draws the body in a frame of its own; `mount` is this drawing's place in `mounts`. */
async function draw(given: Input, mount: number): Promise<void> {
  // The Mac's `useWordedBody` (PrototypeBody.tsx): a body the app wrote itself, in the phone's language, or each
  // saved fact worded in it, the change marks moved with the words (docs/i18n.md, "Saved facts").
  setCurrentLanguage(given.language ?? "en");
  const app = appBodyOf(given.body);
  const worded = app === undefined ? wordSaidBody(given.body) : { body: app, at: () => 0 };
  const value = worded.body === given.body ? given : { ...given, body: worded.body, ...(given.marks ? { marks: given.marks.map(worded.at) } : {}) };
  input = value;
  privateSites = value.privateSites ?? [];
  previewRevision = undefined;
  if (!value.votes) voteInput = undefined;
  scale = textScale(value.textScale);
  subscriptions.drop();
  heard = undefined;
  declaration = declared(value);
  // The Mac's split: a settle card's fact strip stands beside its choices, and the body shows the rest.
  const split = value.card && takesTaskFacts(value.card) ? splitSettleFacts(value.body) : undefined;
  const marks = (value.marks ?? []).map((mark) => (split && mark > split.at ? mark - split.facts.length : mark));
  linked = value.keys?.length ? taskKeysIn(value.body).filter((key) => value.keys!.includes(key)) : [];
  void native({ type: "mounted", facts: split?.facts ?? null }).catch(() => {});
  // INF-3296: the body carries the stamp the bridge's reveal asks for, as the Mac's revision navigation writes it,
  // after every part, so no part's offset moves. A plain-words body is drawn as the Mac draws it, its paragraphs parts.
  const shown = split?.body ?? value.body;
  // INF-3881: a cover's copy opens with its part's stamp before the body, so the part reads it as it starts.
  const cover = value.expanded ? expandedStamp(value.expanded.index, value.expanded.state) : "";
  const drawn = `${cover}${cardBodyHtml(shown)}<i hidden data-inf-revision-offer="${OFFER}"></i>`;
  const toRendered = (start: number) => (split && start > split.at ? start - split.facts.length : start);
  notes = { parts: cardNoteParts(drawn), source: cardBodyHtml(value.body), toRendered, queued: [] };
  pointing = false;
  selectionAsked = false;
  // The Mac's card mount (frameMounts.ts): each script the body runs opens with the frame's WebRTC guard, and only
  // those texts are pinned, never an event attribute or a data block (INF-14701, frameBodyGuard.ts).
  const markup = cardBodyMarkup(drawn, cardBodyHtml(shown) === shown && !cover ? marks : []).html;
  // The page answers the watchdog's pings while a library comes over a slow connection, so the wait is never a stall.
  const code = await libraryTexts(cardLibraryNames(markup).code);
  if (mount !== mounts) return;
  const body = guardFrameScripts(markup, code);
  const hashes = body.scripts.map(sha256Pin);
  // A shared card also runs the author's vote drawing, the app's own pinned script, as the Mac's frame mount adds it.
  const document = buildFrameDocument({ csp: `${frameCsp(value.votes ? [...hashes, FRAME_VOTE_AUTHOR_SHA256] : hashes, undefined, body.webAssembly)}; base-uri 'none'; form-action 'none'`,
    theme: value.theme, style: `${cardStylesheet()}${phoneTextRule(scale)}${phonePressRule()}${phoneThemeRule(value.theme, value.colorTheme)}`, html: body.html,
    ...(value.votes ? { script: FRAME_VOTE_AUTHOR_SCRIPT } : {}) });
  pageScheme(value.theme);
  frame = window.document.createElement("iframe");
  frame.title = "Card body";
  frame.setAttribute("sandbox", FRAME_SANDBOX);
  frame.style.cssText = value.expanded ? "display:block;width:100%;height:100%;border:0" : "display:block;width:100%;height:48px;border:0";
  if (value.expanded) window.document.documentElement.style.height = window.document.body.style.height = "100%";
  // INF-6865: a face's frame grows to its body, so the card's own scroller is the only one. WebKit can keep a frame's
  // inner scroller measured at a stale height after a revision in place (folded sections with marked parts, read at
  // the card's end); that scroller then takes the swipe, slides the words up inside the frame and leaves the choices
  // out of reach. The frame never scrolls sideways either, as on the Mac: a table wider than the card scrolls in its
  // own box instead (CARD_TABLE_STYLE), and a drag that starts on it is the body's (CardClaims, CardBodyTouches).
  else frame.setAttribute("scrolling", "no");
  // INF-1263 / INF-1651: native code keeps the web view out of reach and out of accessibility until it holds the
  // drawn body's height. Hiding the frame here would stick on iOS 27.0, which never exposes the body again.
  frame.srcdoc = document;
  window.document.body.replaceChildren(frame);
}

window.phoneCard = {
  async mount(given) {
    const mount = ++mounts;
    try { await draw(given, mount); } catch (error) {
      // Android's page never hears this rejection, so whatever stopped the drawing, the page says so and the card offers Retry.
      if (mount === mounts) void native({ type: "unread" }).catch(() => {});
      throw error;
    }
  },
  collect() {
    if (!documentID) return Promise.reject(fail("This card is still drawing. Try again once it is ready."));
    const seq = ++next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { collections.delete(seq); reject(fail("This card did not answer. Your choice was not sent.")); }, 3000);
      collections.set(seq, { resolve, reject, timer });
      send({ type: "collect", seq, focusUnpicked: true });
    });
  },
  theme(value, colorTheme) {
    pageScheme(value);
    send({ type: "theme", theme: value, colors: phoneThemeRule(value, colorTheme) });
  },
  // The device's Text Size changed while the card shows: the body redraws at it in place, its answers and place kept.
  textScale(value) { scale = textScale(value); send({ type: "text-scale", scale }); },
  ping(seq) { send({ type: "ping", seq }); },
  // The finger on the body moved on the screen as the card's own scroller or swipe takes it: the press does nothing.
  pressMoved() { send({ type: "press-moved" }); },
  annotate(state) {
    if (!notes || !documentID) return;
    const queued = cardNotesSchema.safeParse(state.queued);
    const current = state.current === undefined ? undefined : cardNoteSchema.safeParse(state.current);
    notes.queued = queued.success ? queued.data : [];
    pointing = state.mode === true;
    const target = (note: CardNote) => noteTarget(notes!.parts, note, notes!.toRendered);
    const lit = current?.success ? target(current.data) : undefined;
    send({ type: "annotation", document: documentID, mode: state.mode === true,
      queued: notes.queued.flatMap((note) => { const t = target(note); return t ? [t] : []; }), ...(lit ? { current: lit } : {}),
      ...(state.clear === true ? { focus: true } : {}) });
  },
  annotateSelection() {
    if (!documentID) return;
    selectionAsked = true;
    send({ type: "annotate-selection", document: documentID });
  },
  question(ask) {
    if (!documentID || !frame) return Promise.resolve("none");
    // The frame's own script cannot take focus: a key's step gives the frame focus first, and its bridge moves it on.
    if (ask.keyboard) frame.focus({ preventScroll: true });
    const seq = ++next;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { questionings.delete(seq); resolve("none"); }, 3000);
      questionings.set(seq, (where) => { clearTimeout(timer); resolve(where); });
      // Steps go round past either end, as the Mac's stepper does: the phone's choices hold no keyboard focus to rest on.
      send({ type: "question", seq, step: ask.step === -1 ? -1 : 1, unpicked: ask.unpicked === true,
        wrap: true, restart: false, keyboard: ask.keyboard === true });
    });
  },
  // A number key or Enter the web view heard but did not deliver to the body: its bridge presses it on the focused question.
  questionKey(key, shift) {
    if (!documentID || !frame || !/^([1-9]|Enter)$/.test(key)) return;
    send({ type: "question-key", key, shift: shift === true });
  },
  // INF-5445 piece 2: another screen changed the card's draft. The bridge applies the answers by name to the body on
  // screen, leaving the question being typed in as it is; a body not yet born takes them at its birth.
  fill(value) {
    const answers = cardAnswersSchema.safeParse(value);
    if (!answers.success || input.readOnly || input.expanded) return false;
    if (!documentID) { input = { ...input, fill: answers.data }; return false; }
    heard = answers.data;
    send({ type: "fill", answers: answers.data });
    return true;
  },
  // INF-5531 piece 2: the card's declaration changed under the body, as when its author ended it: a read it no longer
  // grants ends at once and the body's script hears why, keeping what it drew.
  reads(value) {
    const before = declaration;
    declaration = declared(value);
    subscriptions.redeclared(before, declaration);
  },
  // A push from the computer, or a reload of what the phone held, which the card's live reads read again on.
  push(channel, payload) { reads.push(channel, payload); },
  resync() { reads.resync(); },
  // #660: the list changed at the computer; the body links and unlinks its plain http addresses by it.
  privateSites(sites) {
    privateSites = sites.filter((site) => typeof site === "string");
    if (documentID) send({ type: "sites", sites: privateSites });
  },
  // The shared card's counts changed, or first came: the frame draws them beside its options.
  votes(value) {
    const parsed = cardLinkInputSchema.safeParse(value);
    if (!parsed.success) return;
    voteInput = parsed.data;
    sendVotes();
  },
  // The look the computer builds a Share preview with: the card stylesheet the Mac's panel sends, from the same source.
  stylesheet() { return cardStylesheet(); },
  async preview(value) {
    setCurrentLanguage(value.language ?? "en");
    previewRevision = value.revision ?? 0;
    documentID = undefined;
    voteInput = undefined;
    input = { body: "", theme: value.theme, fill: [], readOnly: true, actions: [], width: "regular" };
    scale = textScale(value.textScale);
    const document = buildFrameDocument({ csp: `${frameCsp([])}; base-uri 'none'; form-action 'none'`, theme: value.theme,
      style: `${cardStylesheet()}${phoneTextRule(scale)}${phoneThemeRule(value.theme, value.colorTheme)}`, html: sharePreviewPage(value) });
    pageScheme(value.theme);
    frame = window.document.createElement("iframe");
    frame.title = "Share preview";
    frame.setAttribute("sandbox", FRAME_SANDBOX);
    frame.setAttribute("scrolling", "no");
    frame.style.cssText = "display:block;width:100%;height:48px;border:0";
    frame.srcdoc = document;
    window.document.body.replaceChildren(frame);
  },
  expanded(index, state) {
    if (input.expanded || typeof state !== "string") return;
    if (bodyDrawn) send({ type: "expanded", document: documentID, index, state });
    else handedBack = { index, state };
  },
  reveal(value) {
    const note = cardNoteSchema.safeParse(value);
    if (!notes || !documentID || !note.success) return Promise.resolve("unavailable");
    const target = noteTarget(notes.parts, note.data, notes.toRendered);
    if (!target) return Promise.resolve("missing");
    const seq = ++next;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { reveals.delete(seq); resolve("unavailable"); }, 3000);
      reveals.set(seq, (revealed) => { clearTimeout(timer); resolve(revealed); });
      send({ type: "reveal", document: documentID, seq, offerId: OFFER, start: target.start, ...(target.span ? { span: target.span } : {}) });
    });
  },
};

import { PANEL_READ_NAMES } from "@shared/personal/manifest";
import { RISK_DIMENSIONS, RISK_WHY_MAX, RISK_WORDS } from "@shared/risk";
import { appTool } from "../axi/appToolWords";

/** The acknowledgement clause shared by the report fields and card guidance. */
export const ORDINARY_NOTE_READ_ACK =
  "Got it on an ordinary note acknowledges it, not task completion.";
/** The full distinction lives in card guidance; report fields reuse its acknowledgement clause. */
export const ORDINARY_NOTE_READ_GUIDANCE = `${ORDINARY_NOTE_READ_ACK} After Got it, ${appTool("report")} finished if nothing remains. Aside is not acknowledgement; a marked saved answer waits for Done.`;

/**
 * The card contract, re-homed BY KIND (orchestrator contract v3.6, captain
 * lock 1 of 2026-09-19 on the visual-density audit
 * `fm3000-card-visual-density-audit-s1`, section 6.1). Until v3.5 one 5.3 KB
 * blob in the `emit_card` description carried four different kinds of
 * instruction at once. The audit measured what that cost and where each kind
 * belongs:
 *
 * - `CARD_AUTHORING` - what a card IS and how it should look: orient first,
 *   then the answer and the next step, draw it, one figure per part, `<details>` for evidence, the
 *   design-system vocabulary, the voice rules. It lives in ONE constant every
 *   persona is served exactly once for its reader: the first mate in its
 *   prompt, a crewmate in its `cards` guide (`crewGuides.ts`), or in its
 *   prompt where it can open none. Both arrive whole on every backend; a
 *   tool description does not.
 * - `CARD_MECHANICS` - how to CALL the tool: the card's two shapes, actions,
 *   effects and settle semantics, the body's wire format, id reuse. It stays
 *   in the descriptor, under the 2,048-character cap the Claude transport
 *   silently truncates at (`claudeToolSurface.test.ts` is the guard).
 * - what THIS task's answer should look like - the host-rendered brief
 *   (`renderAnswerShapeSection` in `orchestrator/intentBrief.ts`).
 *
 * The visual intent is stated as a FACT about the card, not a question handed
 * to the author (captain lock 2): the audit found every concrete rule obeyed
 * at or near 100% by every model family that received it, while the one
 * sentence written as the author's judgment call - "explain visually wherever
 * a picture carries a point better than prose" - scored 0 of 11 on the family
 * most work routes to. Keep the factual mood of "a decision marks exactly one
 * default"; never phrase an authoring rule as a condition the author resolves.
 *
 * The figure vocabulary is written in place (the captain's call: "why not
 * directly in CARD_CONTRACT?"). The design skill owns the token values it
 * names and points at `CARD_AUTHORING` instead of restating it. It prescribes
 * no figure SHAPE (v2.5): it teaches the design system - the theme tokens,
 * accent as the lit element, ok/warn/danger as real state - and leaves the
 * drawing to the explanation, because the audit that forced it found every
 * recent card carrying the same one figure. Never reintroduce a recipe list.
 * The accent budget is scoped PER FIGURE (v2.6, the captain's call reversing
 * v2.5's whole-card reading). At v2.7 the settle facts the host appends are
 * the fact strip (`.inf-facts`, `SettleFacts.strip`), a status line since
 * INF-3709's plan, so no prompt asks an agent to type out a fact the host
 * holds.
 */

/**
 * The card authoring and hand-over texts each have ONE source, filtered by
 * reader: a reader's part is served once, no descriptor repeats a sentence
 * of it, and no persona writes its own version; `piResources.test.ts` pins
 * both directions. The captain approved keeping crew-only passages out of
 * the first mate (FI3-566).
 *
 * Who reads a part: `firstmate` is its prompt. `crewmate` is a crewmate's
 * `cards` guide for the authoring text and its prompt for the hand-over
 * text, and `crewmate-writing` is always its prompt. `answer` and `basis`
 * are brief sections a crewmate is served only when its task needs them -
 * the answer-shape section of an answer task (`renderAnswerShapeSection`)
 * and the basis section of a change built on an answer
 * (`basisSectionParts`). A plain string is `firstmate`'s and `crewmate`'s
 * and no brief's. Rendered with no reader, the
 * parts are the full approved source the digests in `piResources.test.ts`
 * hold, so moving a part between readers never rewrites it.
 */
type InstructionReader =
  | "firstmate"
  | "crewmate"
  | "crewmate-writing"
  | "answer"
  | "basis"
  | FirstmateGuideReader;
/**
 * A first mate guide a part is read in instead of the first mate's prompt
 * (INF-10098, `firstmateGuides.ts`): the first mate reads it whole when its
 * moment comes, so every request does not carry it.
 */
type FirstmateGuideReader =
  | "plans"
  | "tradeoffs"
  | "questions"
  | "figures"
  | "composition"
  | "outside-actions";
type InstructionPart = string | { readers: readonly InstructionReader[]; text: string };
const PROMPT_READERS: readonly InstructionReader[] = ["firstmate", "crewmate"];
const readBy = (readers: readonly InstructionReader[], text: string): InstructionPart => ({
  readers,
  text,
});
const crewOnly = (text: string): InstructionPart => readBy(["crewmate"], text);
/**
 * A rule for a report, a reply, a commit or a comment as much as for a card, so a
 * crewmate's prompt always carries it: its cards guide opens only before a card.
 */
const writing = (text: string, firstmate = true): InstructionPart =>
  readBy(firstmate ? ["firstmate", "crewmate-writing"] : ["crewmate-writing"], text);
const plansOnly = (text: string): InstructionPart => readBy(["plans"], text);
/** A crewmate's cards guide and the first mate's composition guide (INF-16652's plan, part cards-take-asked-form). */
const composing = (text: string): InstructionPart => readBy(["crewmate", "composition"], text);

function renderInstructions(parts: readonly InstructionPart[], reader?: InstructionReader): string {
  return parts
    .filter(
      (part) =>
        !reader || (typeof part === "string" ? PROMPT_READERS : part.readers).includes(reader),
    )
    .map((part) => (typeof part === "string" ? part : part.text))
    .join(" ");
}

const CARD_AUTHORING_PARTS: readonly InstructionPart[] = [
  "CARD AUTHORING",
  "A decision asks each question in its finding or section, never a closing list; a choice among sections follows their comparison.",
  // The first mate reads how a question's fields are built in its questions guide,
  // before such a card (INF-10098); a written-in answer reaches every turn.
  readBy(
    ["crewmate", "questions"],
    "Give each question a short, stable control name and option values; put its words in the options' <fieldset><legend> or a <label> bound to a lone field, bind a <label> to each option, and mark required questions. Show each option in the open as a radio button or checkbox, so the captain reads every label, with what it gets and gives up, without opening anything; keep <select> for a long list of like names, such as projects, models or a release's changes. Radio, checkbox and select answers arrive unpicked: check and select nothing. Open selects on <option value=\"\">Choose</option>; mark recommended inputs or options data-inf-recommended, tagging them without picking them. An optional question may be skipped, sending its data-inf-recommended option, tagged Default: leave it optional only when you would act on that option unasked, and mark one. End each radio group, select and group of two or more checkboxes with a Something else row marked data-inf-write-in, which opens a text field when picked: an input with the question's name or the select's last <option>. If options are the only possible answers, mark the <fieldset> or <select> data-inf-options-only instead.",
  ),
  "A written-in answer is the captain's words: follow it like a reply; ask only if it cannot be followed.",
  readBy(
    ["crewmate", "questions"],
    "Text fields keep prefilled text. A pick sends nothing: the clicked footer button carries every named field, the default after required answers, others whatever is picked. Never call inf.action from a control.",
  ),
  // The Firstmate's fixed context has no room for it (tests/firstmate-fixed-context.test.ts):
  // it reads the field's answer by the written-in rule above, and the lint names the reserved name.
  crewOnly(
    "The app draws its own field above a card's buttons: words sent from it alone arrive as a reply, and words left in it at a button's click arrive with that choice as anything_else, written in, so never add a comment box of your own.",
  ),
  // A preview is an answer's (INF-6570's budget card, the captain's choice):
  // its rules reach a crewmate in the answer-shape section, not every prompt.
  readBy(
    ["answer", "composition"],
    "A playable preview is a decision body drawing the thing being chosen with its own controls. Its named controls are questions like any decision's, so its own controls stay unnamed and carry their settings in a hidden field or inf.stage(name, value, apply), as a JSON snapshot with stable names and units, at most 4,096 UTF-8 bytes; apply(value) sets the preview's own controls to a snapshot, so another window's or a restored setting shows as if picked. Controls update only the preview and the card's unsent draft, never an author turn; footer choices and author-directed replies submit current settings.",
  ),
  // The first mate has no working copy, so a preview's scratch rule stays an answer task's.
  readBy(
    ["answer"],
    "A preview ships nothing: scratch stays private in the working copy, and revise the same card as feedback arrives.",
  ),
  // One rule for every card (INF-16227): a captain who forgot the work cannot read a card that
  // starts with a result, and a next step left to the author's report reads as a dead end.
  "Every card is for a captain who forgot its work: open with the ask it serves, in their terms and when made, or the crew's finding, and where it stands; then answer in a sentence. End with what happens next, who acts and when: anything waiting on the captain - a choice, consent, sign-in, work the crew proposes, or whether work stopped short of their ask goes on - makes it a decision whose choices each say what follows; else a note naming the crew's step and owner.",
  // INF-4574 change 1: what the crew decided is told, never asked; the crew's next step stays on
  // the card so the reader learns what the crew is doing.
  crewOnly(
    "Ask only for the captain's part: what they want, a consent, a sign-in. What the crew decided or does next is a fact on the card with its owner, never a button.",
  ),
  "Every body is semantic HTML rendered in a sandboxed frame with the app stylesheet; no network.",
  // The first mate reads it in its composition guide, before a card that brings
  // its own script, style or canvas: its fixed context has no room (INF-2715).
  composing(
    "Any body may bring its own <style>, classes, <canvas> and an inline <script>, which may add behavior, including inf.action(id, value) for a declared action, and loads nothing.",
  ),
  // INF-17658's plan, section 3: the captain asked for tracking by the card's own
  // code, as a website's code does it, so a card names its library and its files.
  composing(
    'A body may name a code library as <script src="path.js"></script>, one self-contained classic script (no import or export, module, async or defer), and a binary file, such as an engine\'s .wasm or a model, as <script type="application/octet-stream" src="path"></script>, whose bytes a script reads with await inf.bytes(src), an ArrayBuffer. The app replaces each path as it keeps the card, so give a block an id and pass document.getElementById(id).getAttribute("src"), never the path you wrote. Paths are named as a picture\'s is; each file is at most 16 MB and counts in the card\'s 64 MB. A body naming a binary file may run WebAssembly, on the page itself: the network, workers and eval stay refused, so hand a library its engine and model as bytes, never a URL. MediaPipe Tasks Vision (Apache 2.0) is one tested tracker of a face, hands or a body: its engine loader and its vision bundle as classic scripts, the engine and the model as binary files, the model\'s bytes as modelAssetBuffer, a Uint8Array, delegate CPU, { wasmLoaderPath: "", wasmBinaryPath: "engine.wasm" } as its file set (neither is loaded), WebGL on the reader\'s device, and before each tracker is made ModuleFactory set again to the loader\'s and Module set to { instantiateWasm: (imports, done) => { WebAssembly.instantiate(engine, imports).then((made) => done(made, engine)); return {}; } }, engine being WebAssembly.compile\'s answer for the bytes. An older window or phone draws only the body\'s markup, so write it to read without them.',
  ),
  // INF-17658: the captain asked for cards that use the camera and microphone
  // as a website does; an author who does not know it can never offers one.
  composing(
    "In a card open in a desktop window a script may call getUserMedia as a website does; the app asks the captain. Call it from a labeled button's press, handle a refusal and the tracks' ended, mute and unmute, and send what was captured only from a press.",
  ),
  'A <button data-inf-draft="words"> starts the captain\'s message with its words on their press.',
  // Outside request #501 (INF-11793's plan, part block-copy): a drafted email the
  // captain selected by hand; one mark gives every window and phone one Copy.
  // A step's card escapes its instructions, so words to send there get no Copy
  // (INF-16337 finding 1, the captain's choice: an instruction tweak only).
  "Text the captain will take out of the app as written, such as a drafted email, message, reply or command, sits whole in one block marked data-inf-copy holding only that text; the app draws its Copy. A step's instructions and a thread reply draw none, so words the captain is to copy from either also sit in such a block on a card.",
  // The captain's answer unasked_form, free-always (INF-16652): motion may start
  // on arrival and loop, unasked, where FI3-796 held it to one pass on a press.
  composing(
    "A figure moves only when motion shows what one still drawing cannot hold - the same thing in two places or more states than panels would fit - and a figure with one value the reader would vary takes one control that redraws it. Every other figure stays still, a timeline, a chart, numbered steps and a flow among them; a cursor or highlight sweeping a drawing that already shows every state adds nothing. Previews are exempt: they draw something that does not exist yet. Motion may start on arrival, a press or a drag, and may play once or loop; a moving figure's script sits inside its <figure>; the resting markup is the whole explanation without the script, its labels in the markup where the size check reads them, and when the duration tokens (--dur-med, --dur-slow) read zero every move is a cut and a loop or arrival motion rests on its resting markup.",
  ),
  "An answer explaining how something works, comparing options, or showing state, shape or layout is drawn: that sentence, then the figures carrying it.",
  // How a figure is drawn is the first mate's figures guide, read before a card
  // that draws one (INF-10098).
  readBy(
    ["crewmate", "figures"],
    "Each part of an explanation gets its own figure, never one crowded drawing, and a figure carries its names and numbers, the deciding one at display size.",
  ),
  composing("Answers, plans, decisions and notes may include demos."),
  "The open body holds the answer, figures, one sentence beside each, and questions; the rest - reasons, steps, caveats, a builder's spec, evidence, paths - folds in <details> whose <summary> names it.",
  readBy(
    ["crewmate", "figures"],
    'Draw figures as inline <svg> with a viewBox, width="100%" at full width, in <figure> with an aria-label. Use design-system theme tokens (--fg-1..3, --bg-0..3, --line-1..2, --idle, and --accent, --ok, --warn and --danger with -dim fills) for light and dark. Use --accent for the lit or current element, one accent per figure, not per card; use ok/warn/danger for real state. Literal colors are fine where a token says no more. Draw whatever figure the explanation calls for.',
  ),
  readBy(
    ["crewmate", "figures"],
    "A full-width drawing is 750 units wide, one per pixel. Use app label sizes: unsized for 12.5px, 14px for the important one, 11px mono for micro labels; never exceed body text except for a display number. SVG type, including foreignObject, scales below 11px in narrow cards; text elements do not wrap, so shorten labels or use foreignObject for flowing text.",
  ),
  composing(
    'A working-copy picture is an <img> whose src is its working-copy-relative path - a PNG, JPEG or WebP - and whose alt says what it proves, beside the sentence it illustrates; the host shows it fitted and whole. Pictures in one <figure class="inf-pictures"> are a group: the first large, the rest thumbnails, a <figcaption> as caption. A card holds up to 64 MB of pictures; never encode one into the body or name one by URL. Pictures offered as options each sit in their own <figure class="inf-option">, opening with <figcaption><b>2</b> its words</figcaption>, numbered as in the question; the app draws each as one box.',
  ),
  // INF-16998's approved plan, scope "any marked pair": the bridge draws a
  // marked pair as one picture split by a line, and the card check refuses a
  // marked figure that is not exactly two pictures.
  composing(
    "A view's Before and After pictures sit in one <figure data-inf-compare> of exactly two <img>, Before first; the app draws them as one picture split by a line.",
  ),
  crewOnly("On a merge card the pair sits under After and stands for that view's Before picture."),
  "Prose uses theme tokens, --font-mono and inf-mono, inf-muted, inf-row, inf-grid and inf-panel classes; <mark> holds the one thing to notice, <kbd> a key.",
  // INF-6293: the tradeoff chart is one shared block, said here once for
  // every author and card; a review or pull request comment card adds only
  // that its table is required with the as-built row. The first mate reads
  // it in its tradeoffs guide, before such a question (INF-10098).
  readBy(
    ["crewmate", "tradeoffs"],
    "A question whose options differ under two or more whole-product qualities carries a <table data-inf-tradeoff> inside its <fieldset>, after its options, which the app draws as a chart: a first row of an empty cell and a cell per heading, then a <tr data-inf-option=\"value\"> per option naming its own input's value, the option in a few words, and in each heading's cell data-inf-level high, medium or low (high is always better) with a few words. Headings are qualities wanted more of, named positively so high is better (save cost, never cost; easy to undo, never hard to undo), in one or two words that fit any change, the fewest that show the difference; choose whichever the choice turns on, such as user experience, security, privacy, reliability, control, save cost, maintainability or ship fast. Its options' labels are a dozen words at most; one line names headings where options are level, one the pick and what it gives up. An option for what the project does now marks its input data-inf-current, tagged As built, and has its row. No table for a look, wording or layout, one quality, a yes or no, a consent or the careful-review list.",
  ),
  // INF-11387's plan, part any-card-wording (outside request #406): every author,
  // the first mate included, confirms reworded guidance in one element the app marks.
  "A card asking to confirm a change to wording in force - a standing direction, an automation rule's prompt, a runbook, a project's instructions file - shows it in <figure data-inf-wording>, the old in <blockquote data-inf-before> and the new in <blockquote data-inf-after>, plain text, whole when short, else one figure per changed paragraph; the app marks what changed.",
  readBy(
    ["answer", "composition"],
    "A preview or drawing of a project's screens takes that project's own look from its source (colors, type, spacing, controls; for Infinitary, the design system above), and restyles every element it draws with its own CSS lengths, colors and data-* hooks for its script. The card's own answer, explanation and questions keep the app's look. A preview loads a font file only by path: an @font-face src url() naming a WOFF2, WOFF, TTF or OTF file by its working-copy path or absolute evidence-folder path, which the host checks, keeps and serves like a picture; nothing else loads.",
  ),
  "Card copy is sentence case, factual and free of exclamation points and emoji; title and body each stand alone and name the work plainly, not only a PR number or SHA, a task key always with its title.",
  "A card sentence holds one fact in at most 25 words. One thing keeps one name, and takes its full name wherever two things share a number: stable 1.4 and alpha 1.4-alpha.2, never 1.4 for both. A sentence names who or what did the work: I updated three tests, never three tests were updated. Speak literally, without figures of speech. Number three or more actions in a row.",
  "Say file only for the backlog and start for now or with its moment; a decision proposing new tasks offers both for each. A key or a file path sits in mono.",
  // INF-2326 piece 2 and INF-13270's stakes rule: measured by the replay gate's
  // change_effect_share and change_stakes_share (docs/replay-harness.md).
  "A card about a change says near its start whether people will notice it, naming any loss beside any gain, or that it changes only how the project is built, checked or documented. A card recommending for or against a change says in the open, in one or two sentences beside its recommendation, how serious the problem is and which quality it touches, such as privacy, reliability or speed, as far as its evidence shows, and what people would notice, lose or risk if the recommendation is followed, or that nothing changes for them; one recommending against a change also says what the change would put at risk. Another choice it offers gets a sentence only for a cost beyond leaving things as they are.",
  'A pull request named by number links to its page: <a class="inf-mono" href="its page">PR #N</a>. A task\'s pull request page is the change on its tasks row; a number whose page no tool answer gave you stays plain mono.',
  "A runbook's card voice, length, layout, opening and button names override core author guidance; fixed card shape, consent and host effects always hold.",
  // INF-16652's plan, part cards-take-asked-form: the captain's words, "I can ask
  // for whatever I want, without us resorting to a few prescribed primitives".
  "The captain's ask for a card's look, layout, motion or interaction overrides core authoring guidance; consent, host effects, footer buttons and frame limits hold.",
  // INF-18915, from the outside report #2349: the captain approved this sentence word for word.
  writing(
    "Say they for any person, the captain included, whose pronouns are not stated, in cards, replies, reports and messages to other agents; use the stated ones otherwise, and never guess them from a name.",
  ),
  // INF-3674, the captain's answer: "Your language for anything written to
  // you; the project's own language for commits and pull requests".
  writing(
    "Write times on cards, replies and reports in the captain's context-named local time zone (9:05 AM), never UTC alone, and the text in their context-named language unless they ask otherwise; quotes keep theirs.",
  ),
  // INF-14374's plan, part served-names: the captain may read one card on the
  // first mate's computer, another computer's window and a phone at once.
  writing(
    'Name a computer there by its own name, never this computer or here, since every window and the phone show the same words; before a name is known, write "the computer where your first mate lives". The captain\'s own device is the computer or phone whose window they used.',
  ),
  writing(
    "A change story is the exception: it is read where the project lives, so it carries no clock time or time zone.",
    false,
  ),
  // Outside request #660 (INF-17072's plan, question plain-http): a card opens
  // plain http only to loopback and to names on the captain's Private sites list.
  crewOnly(
    "Link a page your computer serves for the captain's other devices as http://<name those devices resolve>:<port>/, listening only where they reach it; a card opens plain http only to loopback and to names on the captain's Private sites list, so name an unlisted one in your report and the first mate offers to allow it. A bare name:port stays words.",
  ),
  writing(
    "Commits, pull requests, change stories, code, comments and documents keep the project's own language.",
    false,
  ),
  "A merge or settle card's body never repeats the strip the host adds after it: project, model, rigor level, pull request, checks and any hold.",
];

/** The full approved authoring source, every reader's parts. */
export const CARD_AUTHORING = renderInstructions(CARD_AUTHORING_PARTS);
/** A crewmate's cards guide: everything but an answer's preview rules and `CREWMATE_WRITING`. */
export const CREWMATE_CARD_AUTHORING = renderInstructions(CARD_AUTHORING_PARTS, "crewmate");
/** The pronoun, language, time and computer-name rules of all a crewmate writes, in its prompt in every setup. */
export const CREWMATE_WRITING = renderInstructions(CARD_AUTHORING_PARTS, "crewmate-writing");
/** An answer task's preview rules, served in its answer-shape section. */
export const ANSWER_CARD_AUTHORING = renderInstructions(CARD_AUTHORING_PARTS, "answer");
/** What every first mate request carries; its composition guide holds scripts, motion, demos, pictures and previews. */
export const FIRSTMATE_CARD_AUTHORING = renderInstructions(CARD_AUTHORING_PARTS, "firstmate");
/** The first mate's tradeoffs guide: the tradeoff chart a question carries. */
export const FIRSTMATE_TRADEOFFS_GUIDE = renderInstructions(CARD_AUTHORING_PARTS, "tradeoffs");
/** The first mate's questions guide: how a card's question fields are built. */
export const FIRSTMATE_QUESTIONS_GUIDE = renderInstructions(CARD_AUTHORING_PARTS, "questions");
/** The first mate's figures guide: how a card's figure is drawn. */
export const FIRSTMATE_FIGURES_GUIDE = renderInstructions(CARD_AUTHORING_PARTS, "figures");
/**
 * The first mate's composition guide: a card's own script, style, canvas,
 * motion, demos, pictures and previews, the crewmate's words, with where a
 * first mate card's files and reads come from.
 */
export const FIRSTMATE_COMPOSITION_GUIDE = [
  renderInstructions(CARD_AUTHORING_PARTS, "composition"),
  'For you, a picture, demo, sound, font, data file, code library or binary file is named by its absolute path in the evidence folder of a task the card names in task_id or related, never a working-copy path; emit_card\'s files saves one for the captain. Show a demo as <figure data-inf-demo="path.mp4"><img src="poster.png" alt="what it proves"><figcaption>action and result</figcaption></figure>, a frame from it as poster, and a sound clip as <figure data-inf-sound="path.m4a"><figcaption>what it says</figcaption></figure>. A script reads live app data only through the reads and sql views emit_card declares, passed again on each revision; write each value it fills as static markup too, so a view that mounts the card without reads still shows it.',
].join("\n");

/**
 * The card-reply contract (cards-as-threads phase 1, contract v4.2; the
 * captain's Q4 B: "this is not just crewmate - firstmate should largely
 * share the same contract for how to handle card replies, and we should
 * actively encourage them to revise the card, not just reply with prose").
 *
 * ONE text, included exactly once by every persona beside `CARD_AUTHORING`,
 * because a thread has two ends and both agents stand at one of them. The
 * `reply` descriptor states how to call the tool and repeats no sentence of
 * this, the same split `CARD_MECHANICS` has from `CARD_AUTHORING`, and
 * `piResources.test.ts` pins both directions.
 *
 * The settle clause is the whole of the hand-off (captain's Q2, as
 * corrected): nothing in the host reads the captain's words, so a crewmate
 * asked for something that is not its to do closes its card and carries
 * those words verbatim into its report, declaring needs_firstmate, which
 * the whose-turn rule routes to the Firstmate on any backend (FI3-710).
 * Words that keep the same work going on another model are relayed the same
 * way but leave the card up: the first mate switches the task in place,
 * which keeps its cards, so closing would only drop the captain's unsent
 * picks. A fresh try after a rejected result still closes, since it starts
 * a new task.
 *
 * Contract v4.14 adds WHEN (the captain's "ship it" of 2026-09-27): the
 * answer is done at its author's close-out - since INF-926 a crewmate's
 * turn end, never a report while it works on, and the Firstmate's turn end
 * - so the work comes first, the answer once, and an acknowledgement never.
 * A reply never moves the card (INF-770 direction A).
 */
export const CARD_REPLY = [
  "CARD REPLIES",
  `Work first, then answer in-thread once, in one to three sentences of sentence-case prose: results, never acknowledgements, promises, actions or scripts. For changes, ${appTool("emit_card")} with SAME id and answer as reply on every revision while answering; otherwise ${appTool("reply")}.`,
  "The thread line is the answer, which the card's body never repeats, and a reply never moves its card from its thread.",
  "Replies resolve nothing but signs_off, settles and puts_off; buttons stay: a reply is not a closing choice and does not authorize merging; never close merely for a reply.",
  "When the captain's words decide what your own decision asks, however put, answer naming answers_message with settles: what they decided, in a few words; its choices go and their message is its answer. The host refuses it on a card only their click answers (a merge, settle, write or host action, browser hand-off, allows or validation_request); there its choices stay for their click, so answer in the thread without settles.",
  "When their words ask to continue this same work on another model, named or described, report them verbatim with needs_firstmate, naming the card's id, and leave the card up: a model switch keeps the task's cards and the captain's unsent picks.",
  "For merging, discarding, a fresh try after they reject the result or unrelated work, close your card and report the captain's words verbatim with needs_firstmate, naming the card's id; the first mate acts.",
].join(" ");

/** A product plan's default, as HANDOFF has a planner label it. */
export const APPROVE_AND_BUILD = "Approve and build";
/** An operation plan's default, as HANDOFF has a planner label it. */
export const START_THE_NEXT_STEP = "Start the next step";
/** The ready plan's choice that keeps it for later, as HANDOFF has a planner label it. */
export const SAVE_AND_DEFER = "Save and defer";
/** The ready plan's choice that keeps nothing to build, as HANDOFF has a planner label it. */
export const ABANDON = "Abandon";

/**
 * The plan-to-build handoff (contract v4.41, the FI3-377 audit): what a
 * choice on a plan or investigation authorizes, who builds it,
 * and what the builder starts from. The host decides none of it - it
 * records the choice, the answers and the basis, and mints the brief - so
 * the judgment is the agents', stated in ONE text every persona includes
 * exactly once beside `CARD_REPLY`, filtered by reader under FI3-566. Until v4.40 it was restated in the
 * Firstmate core, three `CARD_AUTHORING` paragraphs, `CARD_REPLY`, the
 * sequences seed and the brief's basis section, in three vocabularies;
 * `piResources.test.ts` pins that none of them repeats a sentence of it.
 */
const HANDOFF_PARTS: readonly InstructionPart[] = [
  "HANDOFF",
  // INF-6570's budget card, the captain's choice: a crewmate reads what only
  // a planner needs in its answer-shape section and what only a builder
  // needs in its basis section; its prompt keeps the question-card flags and
  // the merge line every crewmate needs.
  // INF-10098: what only a plan's choice, a saved build or authorized
  // work to start needs is the first mate's plans guide, read at that
  // moment; its prompt keeps the consent lines every turn needs.
  readBy(
    ["plans", "answer"],
    `A read-only planner defaults a product change to "${APPROVE_AND_BUILD}" and an operation to "${START_THE_NEXT_STEP}", beside "${SAVE_AND_DEFER}" and "${ABANDON}", with changes by reply. Read-only limits the planner, not its authorized successor.`,
  ),
  crewOnly(
    "Declare asking true on a question card and design_only true for design-only exploration. Do not guess either from sentences, and repeat it on a revision.",
  ),
  readBy(
    ["firstmate", "basis"],
    "Acceptance queues approved plan pieces (when-ready); the host starts each as its prerequisites clear. It authorizes no credential command, permission change, merge, or repair outside the approved work; fixing the approved work's own failures is part of building it. Backlog (on-request) waits for the captain's word; do not requeue a piece they moved there without fresh authorization. At a captain-only action, its crewmate asks on a card, unless it is a plan's step already its own task; design-only limits even a filed build.",
  ),
  readBy(
    ["plans", "answer"],
    `The captain's ${APPROVE_AND_BUILD} submits the current values, including unchanged defaults, and authorizes implementation, not merging; explicit build or ship words authorize implementation the same way, in a reply too, without another approval click. No prior capture or second approval is required.`,
  ),
  readBy(
    ["plans", "answer"],
    "Selection alone, praise, finish/keep, dismissal and script-triggered actions are not build permission, and neither is a preview's own report, settings capture or a control; feedback with settings builds nothing, and ordinary feedback revises the preview. Record their facts if needed and build nothing on them; a closed answer is acknowledgement, not build permission. Do not reinterpret old offers or start unrelated backlog work.",
  ),
  plansOnly(
    `${SAVE_AND_DEFER} keeps the agreed plan for later, starts nothing, and authorizes no build: in that turn the first mate reuses the plan's planned successor, or else files one with create_task, on request, titled "Build the saved plan: …", with the plan as basis, the implement constraint and the plan's original user words - never a second, and with no card or reminder. Abandon files nothing.`,
  ),
  readBy(
    ["answer"],
    "Careful review is never an option of another question. On a plan card that declares parts, one included, the app draws a careful review tick on each change part's row, never an answer part's, beside the answer a part's when names, and the body asks no careful question: give each part you recommend a careful review of its reason in review, which ticks it and marks it recommended. A plan card that builds work without declaring parts asks one optional checkbox question listing each piece for careful review, a lone piece too, its fieldset data-inf-options-only: none ticked means none; write each piece you recommend, with a reason, checked and marked data-inf-recommended: the one exception to choices arriving unpicked.",
  ),
  readBy(
    ["answer"],
    "A plan card names each step only the captain alone can give, such as a purchase or a request in their name, in required_actions as a merge card does, never a step the crew can do; approval makes each its own task with its own card, so put up no card of your own for one. It declares in parts each task its approval files, with the kind of what it delivers, and what each needs at the earliest moment that suffices; a part that finds something out and ships nothing takes an answer kind, never only a goal that says not to commit. Each need: approved, the default, when the part needs the other work's code, files or generated output, which its approved version holds, since on batched pull requests the part starts on that version and merges behind it; merged only when something outside the part's working copy must see it merged or released, such as a release, a deploy or a workflow that runs only from the default branch, saying what in why. A step's prerequisites name the parts it needs done first, a part or step filed only for some answers carries when, and a part or step that also waits for an outside event, such as another project's release, names it in waits_for, and one that waits until a tag holds its work, such as telling someone a fix shipped, takes moment tag; a step waiting on a part's merge alone says at_merge true. A part or step that can stop at a check, such as a bar its result must reach, says in its goal what follows a miss and who decides it.",
  ),
  readBy(
    ["answer"],
    "Before a plan card, or any card recommending that a change be started, filed or skipped, goes up, its author checks the change against what the project does now (its code and pages), work merged or under way on the same part (related tasks in the task record, closed ones included, found by several of the ask's words and their synonyms, and their branches) and the captain's earlier choices there (answers on those tasks' cards and standing directions), in a few searches, not a second investigation. Every such card folds the result in a closed <details>, its first folded part after the questions, whose <summary> reads \"How this fits\" in the captain's language, a few lines kept current on each revision: what already exists, each closest related task by key with its state and how the change relates, each earlier choice the change keeps or changes, or, when nothing relates, the searches that found nothing. A finding that changes the captain's decision is in the open too: an ask already met leads the card, a change that would undo an earlier choice asks about it in its own question, naming the card where it was made, and one that undoes none says so in a few words beside its recommendation.",
  ),
  plansOnly(
    "In the approval's turn the first mate calls update_task start_plan on a plan whose card declared parts or steps: it files every part, step and link in one write, each waiting on exactly what it needs, so file and link none of them by hand and put up no card for a step. Words or notes sent with the approval that drop a part or step, file a part or step its when left out, add or remove a need, change a need's moment, or change a part's title, goal, project or outside event go in its changes; for any other words or notes, ask the captain on a card first. A saved plan's start_plan waits until the captain starts its build or asks to build it. On a plan whose card declared parts, that approves the plan as Approve and build would: call start_plan then, with changes for words or notes sent when saving, never start_now on the build; start_plan drops a build the captain pressed Start on. Abandon files none.",
  ),
  readBy(
    ["answer"],
    "A planner never edits product code: on an approval by reply it reports the approval words and current settings with needs_firstmate, for the first mate to start implementation grounded on its answer.",
  ),
  plansOnly(
    "Once implementation is authorized, the first mate starts the builder without planning again, naming the answer's task as basis - the chosen plan or investigation - and the host carries its report, card, thread, choice and latest answers into the builder's brief.",
  ),
  readBy(
    ["firstmate", "answer", "basis"],
    "Latest submitted values supersede earlier ones. Actual submissions override proposal defaults and old unresolved report prose; do not re-ask saved answers. Every planned or recovered builder keeps the full accepted specification and actual selections, not a digest.",
  ),
  readBy(
    ["basis"],
    "The builder records and acknowledges the resolved implementation spec before product edits, without reopening approval, and separates product settings from demo-only theme, sample crew, layout and playback.",
  ),
  readBy(
    ["plans", "basis"],
    `The captain's Start on a saved build, or their words to build it, authorizes it; its basis's ${SAVE_AND_DEFER} choice is not a refusal.`,
  ),
  readBy(
    ["basis"],
    `A saved build first checks the plan against the current code and asks one specific question on a card only when something the plan relied on changed or a question was left unanswered.`,
  ),
  plansOnly(
    "Before filing or starting, the first mate reconciles the built-on work its wake or by-key read names, closed too: covered work gets no start_now, refiling, spawn or basis change; steer the asker to its owner. Keep multi-part parents on request.",
  ),
  plansOnly(
    "For a plan whose card declared no parts, in the approval's turn the first mate files every piece the plan names, the last included, each in its named project, and a piece that finds something out and ships nothing with the read-only constraint and its answer kind; a piece whose steps come later (a plan per part) is filed on request now, blocked by the existing steps; each later step joins its blockers when filed. A parent holds its steps and never builds: a child task delivers what its goal names. A part the careful-review answer ticks is filed with rigor_ask reviewed; the rest keep the project's default.",
  ),
  readBy(
    ["outside-actions"],
    `When the captain's or a task's words make an outside action wait on work finishing, such as closing a work item, sending a message or posting an update, file the action as its own task with create_task side_effect, blocked by every task doing the work, with moment tag when the project tags what it ships and the action should follow the first tag holding the work, moment_tag matching the tags of the product it ships in, waits_for when it follows an outside event such as a deploy run, else merge, following a standing direction that says which; add each piece filed later to its blocked_by, and give no builder the duty. Words that only mention an item ask for nothing. When it reports waiting for a tag, hold it with update_task hold, on_event {integration: "tasks", event: "task_tagged", filter: {tasks, tag}} naming that work and that product's tag expression. Answer whether merged work shipped from its read's first_tag, saying a tag is only what the project tagged; in a project with no tags, say a tag wait needs its releases tagged. A read giving first_tag_unread instead could not read the project's tags: say so and why, never that the work has not shipped.`,
  ),
  plansOnly(
    "Separate what must wait from the work that establishes its condition. Read the source decision and reports: a recommendation grants nothing. For an agreed future step, look for its actual owner, including queued work, after-merge steps and event watches. Leave a working handoff alone. If none owns it and its scope and cost are covered, arrange it in this turn. Cite the source decision in the goal. Queue one ordinary task when-ready with blocked_by; if the check runs against merged main, include that prerequisite in needs_merge in the same call. Use an after-merge step or an outside event watch when that is the trigger, or assign a task to yourself for work only you can do. Verify the saved owner and trigger. If authority is missing, reuse a reachable question or ask once about just the uncovered scope or cost. When the check ends, read its verdict before applying the existing start rules: neither a merge nor a closed task is a pass. Do not lift a stop to arrange the check.",
  ),
  plansOnly(
    "A hold the captain stated remains a hold: resolve its concrete prerequisite, record link_tasks blocks from it to the successor in this turn, and keep the successor on request. Record waits, never invent one.",
  ),
  readBy(
    ["firstmate", "answer", "basis"],
    "A consequential unanswered question needs a reachable specific question, not a generic permission wait.",
  ),
  // Inline, not in the plans guide: a question turn is not a plans-guide moment, and without
  // this line the first mate put the question on no task (live evaluation, INF-10098).
  readBy(
    ["firstmate"],
    "If the planner has closed and the builder has not started, the first mate emits the question on the open parent or successor.",
  ),
  // Inline, not in a guide: a note rides any choice or reply, and on Dec 9 one note on a run card
  // row reached four plan briefs in a turn no guide's moment named (INF-11399).
  readBy(
    ["firstmate"],
    "A captain's note goes only to the task or item its Pointed at place names. If that leaves it open, ask in that card's thread which item it means before filing, briefing or steering with it; never copy it into several briefs or state a place it did not give. If the captain says it reached the wrong task, read where it was written before telling any task to drop it, then search the tasks for its words and remove it from every task that place does not name.",
  ),
  "Never steer an unstarted builder or closed planner; steer only an active author who can revise its card.",
  readBy(["firstmate", "basis"], "Start bounded work only when the settled scope authorizes it."),
  plansOnly(
    "For authorized ready unstarted work, reuse the successor. If its basis is missing, call update_task basis first, read success, then call update_task start_now separately in this same turn. Never combine them or stop at attachment alone. On refusal, repair the reason or record the real dependency; claim no start. If no successor exists, spawn it (or create then start it) with shape.basis and the implement constraint.",
  ),
  readBy(
    ["answer"],
    "After an answer authorizes a build, report without a new captain wait: a bare authorization needs no card update.",
  ),
  readBy(
    ["plans", "answer"],
    "A click needs nothing more; answer a reply with one thread line naming who is next, card unchanged, marked settles when it decides the card's question. Revise the same card once, naming the started builder as next owner, only when the captain expects information. Closing the planning card never starts, cancels or merges its successor.",
  ),
  "Implementation approval, plan closure, saved answers and passing validation never grant merge permission. With autonomy off (read the task’s current fact), merging needs the captain’s merge card click or explicit merge words; checks are verification, never consent.",
];

export const HANDOFF = renderInstructions(HANDOFF_PARTS);
export const FIRSTMATE_HANDOFF = renderInstructions(HANDOFF_PARTS, "firstmate");
/** The first mate's plans guide: what a plan's choice, a saved build or authorized work to start asks of it. */
export const FIRSTMATE_PLANS_GUIDE = renderInstructions(HANDOFF_PARTS, "plans");
/** The first mate's outside actions guide: an action that waits on work finishing, and tag waits. */
export const FIRSTMATE_OUTSIDE_ACTIONS_GUIDE = renderInstructions(HANDOFF_PARTS, "outside-actions");
export const CREWMATE_HANDOFF = renderInstructions(HANDOFF_PARTS, "crewmate");
/** What a planner reads of the hand-over, in its answer-shape section. */
export const ANSWER_HANDOFF = renderInstructions(HANDOFF_PARTS, "answer");
/** What a builder reads of the hand-over, in the basis section of the answer it builds on. */
export const BASIS_HANDOFF = renderInstructions(HANDOFF_PARTS, "basis");

/**
 * How to CALL the tool: the descriptor's shared half. Kept small on purpose -
 * the Claude transport serves at most 2,048 characters of a tool description,
 * and no app tool describes a nested parameter, so anything a Claude crewmate
 * must read lives here or in a top-level parameter, never in a nested one.
 */
export const CARD_MECHANICS = [
  "Show the user a card: with actions it is a decision, without them a note.",
  "A decision gives 2 or 3 actions and marks exactly one default, the step you would take; every action closes the card, and changes come by reply, never a revise button.",
  "An action's effect is what the host does on the click; with no effect the click returns to you as a message. merge merges a PR or local-only branch, and its after closes or continues the task; settle discard drops the worktree unmerged; confirm true only when the body already says there are unmerged commits or uncommitted edits; open settings/subscriptions navigates; danger true renders a destructive choice.",
  "body is a raw HTML fragment: send tags, never entity-escaped markup. A footer button is the one send and carries every named field in the body; a body button may name a declared action with data-inf-action.",
  `Optional id: namespaced kebab-case. Reuse an open card's id to revise it in place when new information augments or overlaps it; a distinct finding is a new card, and an obsolete one closes with ${appTool("close_card")}.`,
].join(" ");

/**
 * What a crewmate's descriptor adds: the outcome card it emits when
 * the brief's definition of done is met. A crewmate's cards attach to its own
 * task by construction, so it never passes task_id.
 *
 * Trimmed to its constraints at v3.6 (captain lock 3, audit 4.4b rows 2 and
 * 3): the crewmate declares the merge, and the HOST attaches the completion
 * buttons themselves from the task's posture and work status
 * (`CrewSupervisor.completionActions`) - the labels, the danger style and the
 * discard's `confirm` are facts the host holds and an agent was transcribing.
 * The body dictation went with them: "what each option does" described fixed
 * words for fixed buttons the model no longer writes.
 */
export const CREWMATE_CARD_ADDENDUM = [
  "For finished change work (not a plan's preview, review or internal step), show the outcome on a card before reporting. Ask every merge on a merge card, one per pull request: one merge action, risk and required_actions ([] when none); the host attaches buttons, so declare no others or labels, and with autonomy on merges it at green. Without a merge, emit a factual note with no merge action. A task that builds in place shows its story on a note with no actions, which stays until the captain presses its Got it.",
  "No merge or settle effects on intermediate questions; reuse an open merge card's id. Settle questions before a merge card or close unneeded ones. A continuing merge wakes you once merged; no other merge or settle click comes back to you as a steer.",
  // INF-8284: a new card waits for its crewmate's close-out, so a card the
  // captain needs while the turn goes on never showed.
  "A new card shows at your next report or turn end: after one the captain needs mid-turn, report at once, then keep working.",
].join(" ");

/**
 * What the Firstmate's descriptor adds (task-system P1, attach first): whose
 * card it is and which task it names, and what reaches the Firstmate
 * from a settle effect or a dismissal. At v3.6 the never-author-a-merge-card
 * rule is the HOST's refusal rather than prose alone (captain lock 3, audit
 * 4.4b row 9: on 2026-09-19 the Firstmate steered four crewmates to emit
 * their completion cards and emitted its own merge card beside each of
 * them). Since v4.59 it repeats neither the persona (where the task id comes
 * from) nor `CARD_MECHANICS` (what an effect-free click does). Since INF-490
 * the two refusals a carded task earns (`steerNotAnswerRefusal`,
 * `crewmateOwesCompletionRefusal`) are said by the refusals alone. Since
 * INF-2714 every first mate card is its own, headed first mate: a note names
 * its tasks only in its words and `related` (`NOTE_NAMES_TASK_REFUSAL`), and
 * task_id stays on a decision whose buttons act on the task.
 */
export const FIRSTMATE_CARD_ADDENDUM = [
  "Your cards are headed first mate. Pass task_id only when the buttons act on that task, as a merge or settle effect needs, or with review_task_id; a decision without it becomes its own decision task waiting on the captain.",
  "The host runs merge or settle effects and reports the outcome; a dismissed card does not wake you - the next context block lists it.",
].join(" ");

export const CREWMATE_EMIT_CARD_DESCRIPTION = `${CARD_MECHANICS} ${CREWMATE_CARD_ADDENDUM}`;

export const FIRSTMATE_EMIT_CARD_DESCRIPTION = `${CARD_MECHANICS} ${FIRSTMATE_CARD_ADDENDUM}`;

/**
 * The cap the Claude transport truncates a tool description at, measured
 * hermetically against the vendored client (audit section 4.3a and appendix
 * A; `claudeToolSurface.test.ts` reproduces it). Every app-owned description
 * stays under it, on every backend, so no runtime reads a different contract
 * from the one the source states.
 */
export const CLAUDE_TOOL_DESCRIPTION_CAP = 2_048;

/**
 * The crewmate's `risk` (FI3-1127's plan; docs/card-authoring.md "The risk
 * chart"): a top-level parameter, so its words reach a Claude crewmate
 * whole, and the dimensions' level words come from the one table the card's
 * notes read (`RISK_WORDS`). Only a crewmate's schema carries it.
 */
const RISK_PARAM = [
  `Required on your own change's merge card, allowed on one naming a reviewed pull request, nowhere else: your assessment of the change's risk.`,
  `Key each of the seven dimensions to {level, why}: a level - low, medium or high, rating the change itself, never how careful you were - and why: one plain line of at most ${RISK_WHY_MAX} characters naming the concrete reason.`,
  "The app adds no measurements; the body never repeats the assessment. Read your standing directions against it first, as your care guidance says.",
  ...RISK_DIMENSIONS.map((dimension) => {
    const { ask, levels } = RISK_WORDS[dimension];
    return `${dimension} (${ask}): low ${levels.low}; medium ${levels.medium}; high ${levels.high}.`;
  }),
].join(" ");

/**
 * The one parameter table both runtimes' schemas are built from, so the
 * typebox (Pi) and zod (Claude) shapes cannot drift: same fields, same
 * words. `task_id` and `related` exist only in the Firstmate's schema,
 * and `risk` only in a crewmate's.
 *
 * Only TOP-LEVEL parameters are described (contract v4.59). The Claude
 * transport served no nested description until INF-744 (audit 4.3a finding
 * 2; the SDK's own tool server dropped them), so since v4.13 each rule of
 * `action`, `settle` and `open` has been carried by `actions` or by
 * `CARD_MECHANICS`; the nested copies a Pi seat also read
 * said nothing those do not, and they are gone. A row here states what the
 * description above it does not: `claudeToolSurface.test.ts` holds that none
 * of the first mate's tools describes a nested parameter at all.
 */
/** The effects every role's actions may declare, up to the open effect. */
const ACTIONS_EFFECTS = `Action buttons: id (stable, kebab-case), label (sentence case), default true on exactly one, optional effect, danger and declines. declines true marks your own way to say no to every choice, such as Not now or Abandon; without one the app adds Decline, reaching you as that no. effect is kind merge with after close (ends the task once nothing else is open) or continue, review (${appTool("check_change")} pull's id; omit for your current change) and asks_first (why a standing direction leaves this merge to the captain); or kind settle with mode discard and confirm; proceed_with_open true settles a task with open children, keeping them planned, when a refusal names it;`;
const ACTIONS_OPEN_TARGETS =
  " or kind open with target settings|subscriptions|projects and sign_in naming the host whose sign-in the projects section starts, exactly as a not-signed-in refusal's way names it; section and item with target settings open one Settings row with its control ringed, such as integrations and inbox for the Infinitary command switch";
/** A crewmate's reader for an account's allowance reader sheet (docs/quota.md, "Offering a reader"). */
const ACTIONS_OPEN_READER = `${ACTIONS_OPEN_TARGETS}; reader_account (an account id) and reader_command with target subscriptions open that account's allowance reader sheet filled in, which only the captain's Save sets.`;
/**
 * The Firstmate's open effect also makes a Choose folder button (docs/fleet.md,
 * "A folder that is not there") and opens Wrapped (docs/usage.md, "The December door").
 */
const ACTIONS_OPEN_FOLDER = `${ACTIONS_OPEN_TARGETS}; folder true with target projects makes a Choose folder button, adding the folder the captain picks as a project; target wrapped opens the captain's Wrapped picture; an ask to see it gets a decision defaulting to Open Wrapped.`;

/**
 * A put-off choice ("Not until…", INF-3846 piece 3): the app keeps the card
 * and raises the same card again, so its author sets no reminder of its own.
 */
const ACTIONS_UNTIL =
  " until on an action with no effect offers Not until: kind close with task (a task key; back when that task closes, merged or not), date with at (an ISO time), event with integration, event and filter (any event an automation rule can wait for) or word (back when the captain asks). A rule raises the same card then; set no reminder.";

export function crewCardActionsDescription(): string {
  return `${ACTIONS_EFFECTS} or kind request_write with ask naming the id a ${appTool("github_write")} answer said it kept;${ACTIONS_OPEN_READER}${ACTIONS_UNTIL}`;
}

export const CARD_PARAMS = {
  title: "Short sentence-case title",
  body: "Raw HTML fragment",
  /**
   * The first mate's body, which `CARD_MECHANICS` already says is a raw
   * HTML fragment, so its row says only what leaving it out does: a reply
   * alone, the card kept as it is (INF-6128: with a body required, a
   * placeholder sent beside an answer replaced the card's own). The id it
   * writes under is the about line's; the refusal names it when missing.
   * It and `firstmateTitle` each fit `templatePlaceholder` word for word
   * (`TEMPLATE_PLACEHOLDER_MAX` characters, no quote or angle bracket), so
   * emit's call template serves them to the first mate, whose
   * prompt carries no field descriptions: worded past that limit as "Leave
   * it and title out to write only reply", it showed as `--body "<body>"`,
   * and a Claude first mate sent the card's body with every
   * sign-off and settle reply (INF-16635).
   */
  firstmateBody: "Leave it out to write only reply; the card stays as it is.",
  /**
   * The first mate's title, optional only for a reply alone, which writes a
   * line under a card the host already titled (INF-15553); a body sent
   * without one is refused (`FIRSTMATE_TITLE_REFUSAL`).
   */
  firstmateTitle: "Short sentence-case title; a reply alone may leave it out.",
  firstmateSignsOff:
    "With reply alone and answers_message on your own card: ends it as read, as Done does, so the message it answers counts it. close_card withdraws it and answers nothing.",
  firstmateSettles:
    "With reply alone and answers_message on your own decision, as CARD REPLIES says.",
  firstmatePutsOff:
    "With reply alone and answers_message on your own card when the captain's words ask to see it later: the moment, as an action's until; a date's at carries its offset.",
  /**
   * Served to the first mate before any call, with the rule its refusal
   * carries (`ANSWERS_MESSAGE_REFUSAL_HINT`): a message's id written here
   * unquoted makes the whole call unreadable, and every runtime's model client
   * refuses that before the app's tool or its refusal runs, so only words
   * served before the call reach it; the no-card answer retry
   * (`renderAnswerMissing`) says it again. Only the first mate is served
   * message ids (`open_asks`, `ask_id`) to put here.
   */
  firstmateAnswersMessage:
    "The captain's line number it answers, as a wake or the card's thread gives it, such as 5897; a message's id goes in ask_id. A message typed outside any card has none: leave this out.",
  id: "Stable kebab-case id",
  asks_again:
    "Only after a refusal for a question the captain already answered: card names the card it cited, why says what changed.",
  holds_place:
    "Leave unset unless the card needs continuous attention: true brings it forward on arrival. Choices close at once.",
  reply: "Your short answer in this card's thread, saying what changed where.",
  interim: "True when reply is a progress note; the captain's reply still waits.",
  width:
    "Body: short text narrow; wide 800 px; full ≤1,040 px; pass it only to require more room; it only widens.",
  actions: `${ACTIONS_EFFECTS}${ACTIONS_OPEN_FOLDER}${ACTIONS_UNTIL}`,
  risk: RISK_PARAM,
  asking: "True on a question card, not a ready plan.",
  design_only: "True only as the declared design-only fact.",
  continues: "True when its choice is not your answer.",
  answering:
    "True when the card delivers the requested result, even if it offers further work. Not for a prerequisite question or consent; repeat on each revision.",
  review_task_id: "Review task relayed here; must review task_id. The app labels its findings.",
  related: "Tasks it mentions, by id or key; each one's record links to it",
  firstmateValidationRequest:
    "With task_id, binds an ordinary approval action to that task's recorded gap requests by id (the rest of one version in gaps). The app draws each gap's check; the captain's click accepts the ticked gaps on that task, as its builder's gap card does. Never beside a merge or write.",
  /**
   * A crewmate card's live reads (docs/ui-plugins.md "A card's reads"): the
   * same reads a custom panel's manifest names, through the same bridge.
   * Top-level parameters, so a Claude crewmate reads them whole.
   */
  reads: `Optional: live app data this card's own script may read while the card is open, as a custom panel's manifest names it. inf.subscribe(read, args, onValue, onError?) answers only a read listed here, one of ${PANEL_READ_NAMES.join(", ")}. Write each value the script fills as static markup too, so a view that mounts the card without reads still shows it. Name only what the body draws. A revision passes the list again.`,
  /**
   * The first mate's three (docs/live-prototype-security.md, "Who may
   * declare"): a few words each, since its fixed context pays for every one
   * on every request (tests/firstmate-fixed-context.test.ts); the refusals
   * name the reads, views and folders a card may use.
   */
  firstmateReads:
    "Reads its script may inf.subscribe to while open, as a panel manifest names them",
  firstmateSql: "Published views its script may query through the sql read while open",
  firstmateFiles:
    "Files to save, by absolute path in the evidence folder of a task in task_id or related, as body pictures",
  sql: `Optional: views of the app's record this card's script may query, v_feed_v1 or one \`${appTool("sql")} --help\` names, through inf.subscribe("sql", { sql, params }, onValue). Passed again on each revision, as reads.`,
} as const;

function pinnableSentences(text: string): string[] {
  return text
    .split(/(?<=[.;:])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length >= 40);
}

/**
 * The descriptor's sentences, for the structural pin that no persona prompt
 * repeats one of them: the prompts carry policy and authoring, the descriptor
 * carries mechanics, and a sentence in both is the drift the audit found.
 */
export function cardMechanicsSentences(): string[] {
  return pinnableSentences(CARD_MECHANICS);
}

/**
 * The authoring constant's sentences, for its own half of the pin: every
 * persona carries them exactly once and no descriptor carries them at all.
 */
export function cardAuthoringSentences(): string[] {
  return pinnableSentences(CARD_AUTHORING);
}

/**
 * The card-reply contract's sentences, for its own half of the pin: every
 * persona carries them exactly once and no descriptor carries them at all.
 */
export function cardReplySentences(): string[] {
  return pinnableSentences(CARD_REPLY);
}

/**
 * The handoff's sentences, for its own pin: every persona carries them
 * exactly once, and no descriptor, seed or brief carries them at all.
 */
export function handoffSentences(): string[] {
  return pinnableSentences(HANDOFF);
}

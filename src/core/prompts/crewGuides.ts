import { COMPLETION_CARD_HEADINGS } from "@shared/cardHeadings";
import { appTool, renderAppToolMentions } from "../axi/appToolWords";
import { careRadarGuide } from "../runbooks/fallback.generated";
import { CREWMATE_CARD_AUTHORING } from "./cardContract";

/**
 * A crewmate's own guides (docs/orchestrator-contract.md, "Guides a crewmate
 * opens"): rules only some of its work needs, read whole through
 * `infinitary-task-axi guide <name>` when the moment its prompt names comes,
 * so every request does not carry them. The first mate's are
 * `firstmateGuides.ts`.
 *
 * Each text moves out of the prompt word for word and has one author here,
 * which both the guide and a session that cannot open one read: such a
 * session carries the text whole where the moment's sentence would stand
 * (`crewPassage`), so no setup loses a rule. A sentence that decides consent,
 * what reaches the captain, merges, tests, private data or deleted files
 * stays in the prompt (docs/testing.md, "The protected sentences").
 */
export const CREW_GUIDE_NAMES = ["cards", "demos", "evidence", "keychain", "risk-radar"] as const;

export type CrewGuideName = (typeof CREW_GUIDE_NAMES)[number];

export const CREW_GUIDE_TOOL_NAME = "guide";

/** A task's own folders, which a guide opened by that task names in full. */
export type CrewFolders = {
  evidenceDir?: string | undefined;
  tempDir?: string | undefined;
  cardBodiesDir?: string | undefined;
};

/** What a finished-work card or note opens with. */
export const COMPLETION_CARD_SHAPE = `For finished code work, the merge card or note has its answer in the title alone (no body lead) and opens with four headed sections in order: ${COMPLETION_CARD_HEADINGS[0]} (the ask or defect; prefer the captain's original intent or wording, paraphrased faithfully, quoting only exact words; otherwise factual motivation), ${COMPLETION_CARD_HEADINGS[1]} (what the change does for people using the project, or that it changes only how the project is built, checked or documented), ${COMPLETION_CARD_HEADINGS[2]} (one sentence on how it stood, then a picture of each changed view as it stood) and ${COMPLETION_CARD_HEADINGS[3]} (how it is now, with each result picture beside the sentence it describes, and what was checked); a view in both sections keeps the same order and caption; something new sits in a figure marked data-inf-new, which needs no Before picture; a change a person cannot see carries one sentence saying why in an element marked data-inf-no-picture, and a task at the quick rigor level is exempt; a demo recording stands in for a view's pictures in either section, its poster the picture; what is left folds in <details>, while answer cards, previews included, keep their own shape.`;

/** Kept after crewmates put pictures they had not looked at on cards (FI3-1101). */
export const PICTURE_INSPECTION =
  "Before putting any picture or demo poster on a card, open it with your image-reading tool and look twice. As author, does it show your intent whole? Retake one mostly blank, half-drawn or cut off unless intentional; if intentional, say so in its alt text. Then as a person using this view who has never seen your change: look for overlapping or covered words, clipping, crowding, uneven or missing spacing, misalignment. Fix every fault your change caused, retake it and give the new take both looks. Leave pre-existing faults; the captain's words or approved plan's choices are not faults. Write alt text from the file, not the capture script's intent. If you cannot inspect it, leave it off the card and report the gap, not a claim it proves the result. A revision answering a picture complaint, or saying it is replaced, replaces or removes it.";

const KEYCHAIN_STAND_INS =
  "Prefer reproducing keychain or signing behavior under a scratch HOME with stand-in security and codesign commands and a scratch signing folder inside it; a scratch HOME alone does not isolate the keychain search list.";

/** What a card names a kept picture by, with the folder when the reader's is known. */
function pictureOnCard(evidence: string): string {
  return `To show a picture on a card, name it by its absolute path in your evidence folder, e.g. <img src="${evidence}/poster.png" alt="what it proves">.`;
}

const DEMOS = `Use a demo when showing behavior over time helps: H.264 MP4 (yuv420p, -movflags +faststart), 5–15 s, ~1280 × 720 at 24 fps (max 30 s, 16 MB, 1920 × 1080 at 30 fps). Keep demos silent (-an) unless they are about something that needs to be heard, such as a new alert or voice-over; then use one AAC track (-c:a aac). With DIR your evidence folder's absolute path, use <figure data-inf-demo="DIR/demo.mp4"><img src="DIR/poster.png" alt="what it proves"><figcaption>action, result and any key used</figcaption></figure>, its poster a frame of it. Without MP4, use the same figure with a once-playing GIF (-loop -1, max 10 s, 8 MB, 1280 × 720, 10 fps); if neither works, show pictures and say why. For audio, use <figure data-inf-sound="DIR/narration.m4a"><figcaption>what the clip says</figcaption></figure> (M4A/MP3/WAV, max 16 MB). The app plays both before showing the card and refuses unplayable files; the captain hears a clip only by pressing Listen.`;

/**
 * How long each folder lives and what to keep in it. The evidence folder goes
 * a week after the task closes (`../tasks/closedTaskFiles.ts`), a temporary
 * folder the app provisioned at the close (`../tasks/taskTemp.ts`); the app
 * enforces both, so no words ask the crewmate to classify old files.
 */
const EVIDENCE_LIFETIME = `Evidence folder. A week after your task closes, the app removes this folder and anything else you left beside it, except your card body folder, unless open or active work still builds on it, carries its work on or retries it on a stronger model, directly or through earlier tasks, which stay protected even before the later one starts. Read earlier evidence in place; cite its task and path in your report instead of copying it. If a needed file is unreadable or on another computer, report the gap rather than recreating it. Copy only files needed on your card or as validation proof (their file rules apply). Whatever a later reader needs belongs in your report or on a card. Keep one copy of each download, zipped or unpacked but not both, and delete any copy of a database once you have read it. A picture the repository's own instructions keep with the change, such as a release note's hero picture, is part of the change, not evidence: commit it where they say.`;

function tempLifetime(cardFiles: boolean): string {
  return `Temporary folder. It stays while you work, idle, pause or wait for review or a merge, and goes when the task is done or dropped, after its writers stop, with no seven-day wait. Do not redirect every process's temp dir there or alter another project's own test conventions. After two hours' rest, the app may clear rebuildable caches (CACHEDIR.TAG, Xcode builds, node_modules/.cache) here and in your working copy: keep nothing of yours in one. A cancellation or a failure that closes the task can remove it with no last chance to copy files out; a failure that can resume does not. Selected proof belongs in your evidence folder. A later task does not keep this temporary folder: move anything it needs into evidence before you finish. Put deliverables in the project, output location, report, or card copy, never only here or in evidence${cardFiles ? "; a file for the captain rides your card's files" : ""}. If a volume is still mounted, the folder stays and is tried again; never force-detach a volume.`;
}

/**
 * The folders of one task, as its turn names them (`foldersNoteFor`): beside
 * the prompt and never in it, since the prompt is the same bytes for every
 * task of a setup and the next task reads it from the provider's cache.
 */
export function crewmateFoldersNote(folders: CrewFolders): string | undefined {
  const lines = [
    ...(folders.evidenceDir
      ? [`Your evidence folder is ${folders.evidenceDir} (create if missing).`]
      : []),
    ...(folders.tempDir
      ? [`Your temporary folder is ${folders.tempDir} (the app creates it).`]
      : []),
    ...(folders.cardBodiesDir
      ? [
          `Your card body folder is ${folders.cardBodiesDir} (create it if it is missing), outside your working copy.`,
        ]
      : []),
  ];
  return lines.length > 0 ? lines.join("\n") : undefined;
}

export type CrewGuideReader = {
  folders?: CrewFolders;
  /** Whether its cards take files for the captain (`CrewmateComputers.cardFiles`). */
  cardFiles?: boolean;
};

/** A guide's whole text, as the command answers it and as an inline passage carries it. */
export function crewGuideText(name: CrewGuideName, reader: CrewGuideReader = {}): string {
  const evidence = reader.folders?.evidenceDir ?? "[your evidence folder]";
  switch (name) {
    case "cards":
      return [
        CREWMATE_CARD_AUTHORING,
        COMPLETION_CARD_SHAPE,
        PICTURE_INSPECTION,
        pictureOnCard(evidence),
      ].join("\n\n");
    case "demos":
      return DEMOS;
    case "evidence": {
      const folders = reader.folders && crewmateFoldersNote(reader.folders);
      return [
        ...(folders ? [folders] : []),
        EVIDENCE_LIFETIME,
        tempLifetime(reader.cardFiles !== false),
      ].join("\n\n");
    }
    case "keychain":
      return KEYCHAIN_STAND_INS;
    case "risk-radar":
      return renderAppToolMentions(careRadarGuide.trim());
  }
}

/** The one sentence each guide leaves in the prompt: when to open it. */
// i18n-exempt: served only to crewmate models
const MOMENTS: Record<CrewGuideName, (command: string) => string> = {
  cards: (command) =>
    `CARD AUTHORING Before you write your first card, or a change story with pictures or in its full form, and again after your conversation was folded into a summary, run \`${command}\` and follow it: how a card is worded, asked, drawn and pictured, and what a finished-work card opens with.`,
  demos: (command) =>
    `Before you record a demo or a sound clip, or when a change shows only over time, run \`${command}\` for the formats and markup a card takes.`,
  evidence: (command) =>
    `Before you download files, copy a database, mount a volume, leave anything in a cache, change a temp dir, copy, move or delete kept files, read another task's evidence or hand over a deliverable, run \`${command}\` for what each folder keeps and for how long.`,
  keychain: (command) =>
    `Before any work that runs or tests keychain or signing behavior, run \`${command}\`.`,
  "risk-radar": (command) =>
    `When a standing direction names a risk radar reading, run \`${command}\` before your first push or review request and again once a review passed, and follow it.`,
};

/** The command line a guide is opened with, the same on every runtime. */
export function crewGuideCommand(name: CrewGuideName): string {
  return `${appTool(CREW_GUIDE_TOOL_NAME)} ${name}`;
}

/** What the prompt carries in a guide's place: its moment where it can be opened, else its text whole. */
export function crewPassage(
  name: CrewGuideName,
  opens: boolean,
  reader: CrewGuideReader = {},
): string {
  return opens ? MOMENTS[name](crewGuideCommand(name)) : crewGuideText(name, reader);
}

/**
 * The served runbooks with the bundled radar section left to its guide. The
 * section is matched whole: one a person edited in their own copy of the
 * runbook is their words, so it stays as they wrote it.
 */
export function withRadarGuide(runbookText: string, opens: boolean): string {
  if (!opens) return runbookText;
  return runbookText.replace(crewGuideText("risk-radar"), () => crewPassage("risk-radar", true));
}

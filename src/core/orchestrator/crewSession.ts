import { createHash } from "node:crypto";
import type { ApprovalMode } from "@shared/approvalMode";
import { HERE } from "@shared/deviceNames";
import { type Said, said, saidLine } from "@shared/i18n/said";
import { type CrewSearch, crewSearchFor } from "@shared/providers";
import type { SourceIdentity } from "@shared/selfSource";
import { ROUTED_SEARCH } from "@shared/webSearch";
import { appTool } from "../axi/appToolWords";
import {
  CREW_COMMAND_TOOL,
  type HeldCommands,
  heldCommandTool,
  READER_RECORD_REFUSALS,
} from "../axi/crewCommandTool";
import { APP_COMMAND_TOOL_NAME } from "../axi/names";
import {
  appCommandsNote,
  appToolTextTokens,
  splitAppCommands,
  unservedToolTokens,
} from "../axi/servedAppCommands";
import { type AppPaths, crewmateSessionsDir } from "../paths";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import {
  buildCrewmateSystemPrompt,
  type CrewmateComputers,
  type CrewmateLanguage,
  type CrewmateProcedureFacts,
  crewmateProcedureFor,
  toolFingerprints,
  toolsFingerprint,
} from "../pi/piResources";
import { captainCompletionHeadings, captainLanguageFact } from "../prompts/captainLanguage";
import type { SelfSourceFacts } from "../selfSource/resolve";
import { sourceContext, sourceIdentity } from "../selfSource/resolve";
import { serveAnswerFiles } from "../session/answerFiles";
import { automaticCompaction } from "../session/compaction";
import { CREWMATE_RETRIES } from "../session/conversationRules";
import { onceOnDisk } from "../session/onceOnDisk";
import type { OpenReads } from "../session/openReads";
import {
  ANTIGRAVITY_TOKEN,
  type ContractStamp,
  LOCAL_MACHINE_ID,
  type RenewalParts,
  type SessionBackend,
  type SessionBinding,
  type SessionRenewal,
  type SessionResume,
  type SessionSpec,
  type TaskShell,
  type ThinkingLevel,
} from "../session/session";
import { isFileToken } from "../session/tokenFile";
import { type BoundTool, bindTools, type CrewmateToolDelegate } from "../session/tools";
import { approvalOwner, type MergeIssuer, mergeApprover } from "./mergeIssuerWords";
import { crossingTold, type MovePath } from "./moveCrossing";
import { type RestartStanding, restartStandingWords } from "./restartStanding";

export { type CrewmateComputers, type CrewmateProcedureFacts, crewmateProcedureFor };

/**
 * The crewmate's preset on the one session contract (`src/core/session/`):
 * what the supervisor opens a crewmate's session from, on whichever backend
 * its account binds to. A crewmate works in its task's worktree with the
 * backend's own coding set beside the tools its callbacks bind, keeps one
 * rolling record per task, and runs as long as its work does - no time
 * bound, the backend's retries.
 */

/** A crewmate as the supervisor starts it: the task's facts, and the callbacks its tools run on. */
export type CrewmateSpec = CrewmateToolDelegate & {
  runbookText?: string;
  /** The crew's approval mode where it runs as it opens, which its instructions name (docs/managed-policy.md, "Approval modes"). */
  approvalMode?: ApprovalMode;
  /** The person's turned-on hooks for this task, run at its gate (docs/hooks.md). */
  hooks?: import("../session/session").SessionSpec["hooks"];
  /** Told each file its own write or edit tools write in the working copy (`SessionSpec.edits`). */
  edits?: (path: string) => void;
  source?: SelfSourceFacts;
  taskId: string;
  /** The machine it runs on (D-11): "local", or the computer that runs work its task names. */
  machineId: string;
  /**
   * The app's own reads its conversation here has open, which the quiet
   * watchdog may answer (INF-2603); a computer that runs work keeps its own.
   */
  openReads?: OpenReads;
  /**
   * Resolves once everything the app saved before it is asked is on the disk
   * (`OnDisk`), which each answer that is not a read waits for; a computer that
   * runs work has its answers from this Mac, which waits there (`PlacedRequests`).
   */
  onDisk?: () => Promise<void>;
  /** The task worktree the crewmate operates in. */
  cwd: string;
  /**
   * An administrator's policy keeps the working copy's own skills out
   * (`disableRepositorySkills`): none are listed, and its prompt says so.
   */
  noRepositorySkills?: true;
  /** The branch work goes into, when named; the prompt names it instead of the default branch. */
  workBranch?: string;
  /** `workBranch` is the task's own, not the project's working branch. */
  ownBranch?: boolean;
  /**
   * The captain's computers and the one it runs on (INF-992); absent while
   * no computer that runs work is listed.
   */
  computers?: CrewmateComputers;
  /**
   * The task's temporary folder on the computer it runs on. Bulk working
   * material goes here and is removed when the task closes.
   */
  tempDir?: string;
  /**
   * The conversation to reopen, as the task record keeps it: the Pi session
   * file, or the Claude session id. Read by the binding's backend.
   */
  resumeToken?: string;
  /**
   * On a computer that runs work, only reattach to the conversation held
   * there: one it would open anew is refused (`NeedsNewConversation`), so
   * the new conversation routes first (`reattach-only-open.md`).
   */
  reattach?: boolean;
  /**
   * A context or refusal restart: on a computer that runs work, a new
   * conversation opens there, never the one it holds (`fresh-open.md`).
   */
  fresh?: boolean;
  /** Routed model choice; absent defers to the backend (a resumed session keeps its own). */
  model?: { provider: string; id: string };
  /** Requested effort associated with the model's actually served tier. */
  thinkingLevel?: ThinkingLevel;
  /** Quick care lowers effort once, after the backend clamps to its model. */
  quick?: boolean;
  /**
   * An unsafe data reader (docs/agents-reach.md, "An unsafe data reader"): its
   * session gets read-only built-ins confined to its working copy, and no
   * shell, web, browser or subagent.
   */
  fenced?: true;
  /**
   * The computer it runs on was built before the app's own crewmate search
   * (`codex-web-search.md`), so a Pi session there has no such tool and is
   * told it has none.
   */
  noAppSearch?: true;
  browserEligible?: true;
  /**
   * What its words name for web search, from the Web search list as the
   * session opens (`servedWebSearch`, docs/web-search.md): the routed
   * `web_search`, its own provider's search, or null for none. Absent keeps
   * the provider's own search as the catalog names it.
   */
  search?: CrewSearch | null;
  /**
   * It is served `generate_image` and its line (docs/image-generation.md):
   * set only while the Image generation switch is on and its computer has a
   * Codex account that may make pictures when the session opens.
   */
  images?: true;
  /**
   * It is served `generate_video` and its line (docs/video-generation.md):
   * set only while the Video generation switch is on and its computer has a
   * Grok subscription that may make videos when the session opens.
   */
  videos?: true;
  /** What its shell carries: its task's commands (docs/axi-commands.md). */
  shell?: TaskShell;
  /**
   * The app's commands run through its command tool over the tools it holds,
   * since it has no task channel: an unsafe data reader, which has no shell,
   * or a crewmate whose computer opened none (docs/axi-commands.md, "With no
   * task channel"). Absent, they run in its shell. The opener sets it
   * (`withAppCommands`).
   */
  appCommandTool?: true;
  /** This task's state a bare command shows, where its command tool runs here. */
  appHome?: HeldCommands["home"];
  /** This computer supports the declared heavy-run command. */
  load?: boolean;
  /**
   * Its computer's System resource scheduler is off: the load command stays
   * for cancel, but it reads no words on declaring a run (docs/heavy-runs.md,
   * "When the scheduler is off").
   */
  schedulerOff?: boolean;
  /** Its shell has `infinitary-stops-axi`, here or on the computer it runs on (docs/leftover-programs.md). */
  stops?: boolean;
  /** A local protected owner granted the closed Secrets command; not secret authority. */
  secrets?: true;
  /**
   * Delivery and care already known at dispatch. Absent keeps the full
   * prompt, which is the unknown-case fallback.
   */
  procedure?: CrewmateProcedureFacts;
};

/** The effort a crewmate asks for when routing named none. */
const CREWMATE_THINKING: ThinkingLevel = "medium";

/** A Claude session id, as the app mints it and the client reports it. */
const CLAUDE_SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The recorded resume token, read by the backend that will reopen it: a Pi
 * session file is an absolute `.jsonl` path in the form of the computer that
 * wrote it (`isFileToken`), a Claude session a uuid, an
 * Antigravity conversation its id after `antigravity:`. A
 * token of the wrong shape (a record another backend wrote) reopens
 * nothing, so the crewmate starts a fresh conversation rather than failing
 * its resume.
 */
export function crewmateResume(
  token: string | undefined,
  backend: SessionBackend,
): SessionResume | undefined {
  if (!token) return undefined;
  if (backend === "pi") {
    return isFileToken(token) && token.endsWith(".jsonl")
      ? { backend: "pi", sessionFile: token }
      : undefined;
  }
  if (backend === "antigravity") {
    const sessionId = token.startsWith(ANTIGRAVITY_TOKEN)
      ? token.slice(ANTIGRAVITY_TOKEN.length)
      : "";
    return sessionId ? { backend: "antigravity", sessionId } : undefined;
  }
  return CLAUDE_SESSION_ID.test(token) ? { backend: "claude", sessionId: token } : undefined;
}

/**
 * Whether its shell has the files command, which its computers paragraph
 * names: it rides the same channel, here or there (docs/files.md).
 */
export function crewmateCopiesFiles(
  spec: Pick<CrewmateSpec, "files" | "shell" | "machineId">,
): boolean {
  return (
    spec.files !== undefined && (spec.shell !== undefined || spec.machineId !== LOCAL_MACHINE_ID)
  );
}

/** What the task record keeps to reopen a crewmate's conversation. */
export function crewmateResumeToken(resume: SessionResume | undefined): string | undefined {
  if (!resume) return undefined;
  if (resume.backend === "antigravity") return `${ANTIGRAVITY_TOKEN}${resume.sessionId}`;
  return resume.backend === "pi" ? resume.sessionFile : resume.sessionId;
}

/**
 * A crewmate's contract has no revision count of its own; the stamp's
 * hashes are the proof of what served it.
 */
export const CREWMATE_CONTRACT_VERSION = "crewmate";

/**
 * The contract a crewmate's conversation is served, as its record stamps
 * it: the prompt exactly as the session serves it, the tool surface, and
 * each tool's own sha. A Claude client resumes a conversation on the
 * prompt, tool list and tool descriptions it recorded at its start, so an
 * upgrade that changed any of them, or a tool the task gained or lost,
 * starts the conversation over (`renewIfChanged`) rather than running
 * this build's tools under an earlier build's words or list.
 */
export function crewmateContractStamp(
  instructions: string,
  tools: readonly BoundTool[],
  build?: string,
): ContractStamp {
  return {
    version: CREWMATE_CONTRACT_VERSION,
    promptSha: createHash("sha256").update(instructions).digest("hex"),
    toolsSha: toolsFingerprint(tools),
    tools: toolFingerprints(tools),
    ...(build ? { build } : {}),
  };
}

/**
 * The app builds that wrote a crewmate's prompt and tools
 * (`ContractStamp.build`): the computer it runs on, then, on a computer
 * that runs work, the home whose instructions it serves. Unknown when any
 * of them is, so a renewal never names an update it cannot show.
 */
export function crewmateBuild(...builds: (SourceIdentity | undefined)[]): string | undefined {
  const named = builds.map((build) =>
    build && (build.version !== null || build.commit !== null)
      ? `${build.version ?? ""}@${build.commit ?? ""}`
      : undefined,
  );
  return named.length > 0 && named.every((name) => name !== undefined)
    ? named.join(" ")
    : undefined;
}

/**
 * Why a task's conversation is a new one: its session renewed, the recorded
 * one could not be reopened, or the task moved to a provider whose client
 * cannot reopen it (INF-849), named in `to`.
 */
export type CrewmateRestart =
  | SessionRenewal
  | { from: string; changed: "unopenable" }
  /** The earlier one reached its model's context limit and could not go on (`CrewRenewals.recoverContext`). */
  | { from: string; changed: "context" }
  /** Refused until another try could not help, by its provider or by the app's own custom reply rules, and the first mate restarted it (`CrewRenewals.unstick`). */
  | { from: string; changed: "refused" }
  /**
   * The app, or the computer that runs work it ran on, stopped unexpectedly
   * twice in a row under its turn, and the first mate restarted it (`CrewRenewals.unstick`).
   */
  | { from: string; changed: "crashed" }
  /**
   * A repair of the approved change opened on the same task after its builder
   * rested while its approval waited (INF-10951 part 2; `repairLane.ts`): at
   * Normal, or the builder's own level for a send-back or a held batch of one.
   * `head` is the version the captain approved, when one approval stands;
   * `at` tells one repair from another on the same conversation.
   */
  | {
      from: string;
      changed: "repair";
      issuer?: MergeIssuer;
      exactOffer?: true;
      level: "normal" | "builder";
      head?: string;
      at: number;
    }
  | { from: string; changed: "moved"; to: string }
  /**
   * The task moved to another computer (docs/helper.md, "Moving a started
   * task"); `leftBehind` when it moved off one out of reach, from the
   * commit the home held (docs/helper.md, "Moving a task off a computer
   * that is out of reach").
   */
  | {
      from: string;
      changed: "computer";
      to: string;
      leftBehind?: { on: string; head: string };
      /**
       * The computer a move in reach left, and whether it was the first
       * mate's own, so its words name what stayed there and what ended
       * there from the crossing map (`crossingTold`); a restart an older
       * build saved has none and names neither. `inContainer`: the task's
       * commands run in a container, so it had one there.
       */
      left?: { on: string; home?: true; inContainer?: true };
      /** The first mate arrived on the computer whose work service ran it, and took the work over (docs/devices.md, "The work already there"). */
      joined?: true;
    };

const UNSAVED = "unsaved:";

/**
 * The `from` of a restart whose earlier conversation the record never named,
 * such as one whose first turn failed before its backend gave an id: `at`
 * keeps each restart's once-name its own.
 */
export function unsavedConversation(at: number): string {
  return `${UNSAVED}${at}`;
}

/** Whether a restart's `from` names no saved conversation (`unsavedConversation`). */
export function isUnsavedConversation(from: string): boolean {
  return from.startsWith(UNSAVED);
}

/**
 * The task timeline's line for a renewed conversation: what changed, and that
 * the earlier one is kept. The task's Activity shows it, so it is a saved fact
 * the window words in its own language (docs/i18n.md, "Saved facts"). A
 * crewmate's renewal whose prompt stands is one its global instructions and
 * skills moved (`renewPersonalIfChanged`), since no crewmate is served
 * instructions of its own.
 */
export function crewmateRenewedNote(renewal: SessionRenewal): { text: string; said: Said } {
  return saidLine(
    renewal.changed.includes("prompt")
      ? promptRenewedSaid(renewal.parts)
      : said("taskRecordRenewedPersonal"),
  );
}

function promptRenewedSaid(parts: RenewalParts | undefined): Said {
  if (parts?.update) return said("taskRecordRenewedUpdate");
  if (parts?.tools && !parts.words) return said("taskRecordRenewedTools");
  if (parts?.words && !parts.tools) return said("taskRecordRenewedInstructions");
  return said("taskRecordRenewedBoth");
}

/**
 * Why the prompt a conversation started under no longer stands, as its
 * crewmate is told, from the typed parts its record compared
 * (`RenewalParts`): an update only when the builds differ, and "without an app
 * update" only when both are known to be the same; otherwise the tools or
 * words that moved, with no cause claimed.
 */
function promptChangeWords(parts: RenewalParts | undefined): string {
  const same = parts?.update === false;
  // i18n-exempt: served to the crewmate, never shown to a person
  const still = same ? " without an app update" : "";
  // i18n-exempt: served to the crewmate, never shown to a person
  const setting = same
    ? ", with a setting or a fact of the task such as its delivery or rigor"
    : "";
  // i18n-exempt: served to the crewmate, never shown to a person
  const words = {
    update:
      "the app was updated, and the instructions and tools you started this task under changed",
    both: `the tools and instructions you started this task under changed${still}`,
    tools: `the tools you started this task under changed${still}: a tool came, went or is described differently`,
    instructions: `the instructions you started this task under changed${still}${setting}`,
    unknown: "the instructions and tools you started this task under changed",
  };
  if (parts?.update) return words.update;
  if (parts?.tools) return parts.words ? words.both : words.tools;
  return parts?.words ? words.instructions : words.unknown;
}

/**
 * What a crewmate is told on the first prompt of a conversation that
 * replaced its task's earlier one: why, that it continues rather than
 * starts, where its record and its earlier conversation are, and the brief
 * it first received. The message that brought it back follows.
 */
export function crewmateRestartText(input: {
  restart: CrewmateRestart;
  /** The task's key, which `tasks` reads its record by. */
  taskKey: string;
  /** The brief its first turn served, when the record holds it. */
  brief?: string;
  /** `brief` is a review's served brief after its review section, which the current assignment carries. */
  reviewRest?: true;
  /** Where the transcript of its earlier conversation is saved, on the computer it runs on. */
  earlier?: string;
  /** The task's list and policies as the turn serving this is composed; none for a review. */
  now?: RestartStanding;
}): string {
  const { restart } = input;
  const standing = input.now ? restartStandingWords(input.now, input.brief) : "";
  const kept =
    "A reopened conversation would have kept the old ones, so you continue in a new conversation on the current ones.";
  const why =
    restart.changed === "unopenable"
      ? "your earlier conversation could not be reopened, so you continue in a new one."
      : restart.changed === "context"
        ? "your earlier conversation reached the model's context limit, so you continue in a new one."
        : restart.changed === "refused"
          ? "another try in your earlier conversation would likely have been refused again, so the first mate restarted you in a new one."
          : restart.changed === "repair"
            ? // i18n-exempt: served to the crewmate, never shown to a person
              `${mergeApprover(restart.issuer)} approved your change, and while it waited to merge your earlier conversation ended. Something now needs the approved change repaired, so you continue in a new conversation that repairs it.`
            : restart.changed === "crashed"
              ? // i18n-exempt: served to the crewmate, never shown to a person
                "the app stopped unexpectedly twice in a row while your earlier conversation's turn ran, so the first mate restarted you in a new one. That turn may have started what brought it down, such as a build or test that used up the computer's memory: check what it ran before you run it again."
              : restart.changed === "moved"
                ? `your task moved to ${restart.to}, which cannot reopen a conversation another provider held, so you continue in a new one.`
                : restart.changed === "computer" && restart.leftBehind
                  ? `your task moved to ${restart.to} while ${restart.leftBehind.on}, where it ran, was out of reach, so nothing came from ${restart.leftBehind.on}. Your working copy starts at commit ${restart.leftBehind.head.slice(0, 7)}, the newest of your commits that the computer the first mate lives on held, and your task folders hold only what that computer had of them.${crossingWords("away", restart.leftBehind.on)} Check your working copy against your record before you act, and redo what it lacks. When ${restart.leftBehind.on} is back, the app keeps that copy and tells you where it is. Paths in your earlier messages and your brief name the folders on ${restart.leftBehind.on}, so use the ones your messages name now.`
                  : restart.changed === "computer" && restart.joined
                    ? // i18n-exempt: served to the crewmate, never shown to a person
                      `your first mate moved to ${restart.to}, the computer your task already ran on, and took over the work that computer ran for it. Your working copy stays at the same path, and your evidence, your card bodies and your handed files were moved into the folders your messages name now. Paths in your earlier messages and your brief that name your task's folders name the old ones, so use the ones your messages name now.`
                    : restart.changed === "computer"
                      ? `your task moved to ${restart.to}, where your working copy, your evidence, your card bodies and your handed files were moved with it, in the folders your messages name now. Paths in your earlier messages and your brief name the folders on the computer it left, so use the ones your messages name now.${restart.left ? crossingWords(restart.left.home ? "home" : "computer", restart.left.on, restart.left.inContainer) : ""}`
                      : restart.changed.includes("prompt")
                        ? // i18n-exempt: served to the crewmate, never shown to a person
                          `${promptChangeWords(restart.parts)}. ${kept}`
                        : `${HERE.this}'s own instructions and skills changed since your earlier conversation began. ${kept}`;
  return [
    `Your conversation has restarted: ${why} Your earlier conversation is not in this one.`,
    `You are continuing your task, not starting it. What you committed and changed is in your working copy, and your reports, your last card and your brief are on your task's record: read it with ${appTool("tasks")} (key ${input.taskKey}) before you act, and do not redo work it shows done.${input.earlier ? ` If you need more, the transcript of your earlier conversation is saved at ${input.earlier}; read only the parts you need.` : ""}`,
    ...(restart.changed === "repair"
      ? [repairRules(restart.head, restart.issuer, restart.exactOffer)]
      : []),
    ...(input.brief
      ? [
          input.reviewRest
            ? `The rest of your task's brief, as you first received it; its review section follows, at the current version, as the current review assignment:\n\n${input.brief}`
            : `Your task's brief, as you first received it:\n\n${input.brief}`,
        ]
      : []),
    ...(standing ? [standing] : []),
    "The message that brought you back follows.",
  ].join("\n\n");
}

/**
 * What a move left on the computer it left, as the crossing map tells it on
 * that path (`crossingTold`): what stays there, and what ended there or
 * ends once that computer is back. Empty when the map tells neither.
 */
function crossingWords(path: MovePath, on: string, inContainer?: true): string {
  const { stayed, ended } = crossingTold(path, inContainer);
  // i18n-exempt: served to the crewmate, never shown to a person
  const endedWords =
    path === "away"
      ? `What ends on ${on} once it is back: ${ended.join("; ")}.`
      : `What ended on ${on} when your task left it: ${ended.join("; ")}.`;
  // i18n-exempt: served to the crewmate, never shown to a person
  return [
    ...(stayed.length ? [` What stays on ${on}: ${stayed.join("; ")}.`] : []),
    ...(ended.length ? [` ${endedWords}`] : []),
  ].join("");
}

/**
 * What a repair conversation's first turn holds beside its brief (INF-10951
 * part 2): the version the captain approved, where the change's saved story
 * is, and the rules that keep or end that approval.
 */
function repairRules(
  head: string | undefined,
  issuer: MergeIssuer | undefined,
  exactOffer?: true,
): string {
  // i18n-exempt: served to the crewmate, never shown to a person
  return [
    `${approvalOwner(issuer, true)} merge approval ${head ? `covers version ${head}` : "covers the version your task's record names"}, and the change's story is saved on your task's record as it was approved: keep its title and What changed unless the repair changes the work.`,
    issuer === "direction" || exactOffer
      ? "Repair only what the message asks. A new commit needs a new merge decision. Bring checks to green and offer the new version for a fresh decision."
      : `Repair only what the message below asks: bring the branch up to date, fix what failed, or answer what the host reports. Never redo the approved work. When you push a new version, declare it with ${appTool("check_change")} conflictRepair from the approved version (or the last accepted repair): impact none keeps ${approvalOwner(issuer)} approval, and the app merges once checks pass, with no new merge card; changed-work ends the approval and you put up a new merge card under the task's current policy; unknown holds the merge until an independent crewmate assesses it. Compare behavior, never only the files or the line count.`,
    "Once the version waits to merge again, this conversation ends; the captain's words bring back the conversation that built the change.",
  ].join("\n\n");
}

/** The captain's language and, when the catalog translates them, a merge card's headings in it. */
function crewmateLanguage(): CrewmateLanguage {
  const headings = captainCompletionHeadings();
  return { name: captainLanguageFact(), ...(headings ? { headings } : {}) };
}

/** The one line a crewmate served `generate_image` reads (docs/image-generation.md). */
// i18n-exempt: served to a crewmate model
export const CREWMATE_PICTURES_LINE =
  "You can make pictures with your `generate_image` tool, through the person's Codex plan or Grok subscription and counted on its allowance: use it when your work needs a picture, and look at each one before you use it.";

/** The one line a crewmate served `generate_video` reads (docs/video-generation.md). */
// i18n-exempt: served to a crewmate model
export const CREWMATE_VIDEOS_LINE =
  "You can make short videos with your `generate_video` tool, through the person's Grok subscription and counted on its allowance, where one can cost dozens of times what a picture does: make one only when the work needs a video, and look at its pictures before you use it.";

export function crewmateSessionSpec(
  paths: AppPaths,
  spec: CrewmateSpec,
  binding: SessionBinding,
): SessionSpec {
  const resume = crewmateResume(spec.resumeToken, binding.backend);
  // Every tool it binds, wrapped as it is answered, before the prompt names
  // the commands it holds.
  // The routed `web_search` is bound only where its words name it, so the
  // tool and the words a session is served always agree (docs/web-search.md).
  // `generate_image` and `generate_video` likewise, only where their lines are
  // served (docs/image-generation.md, docs/video-generation.md).
  const { onWebSearch: _routed, ...unrouted } = spec;
  const {
    onGenerateImage: _pictures,
    onGenerateVideo: _videos,
    ...searched
  } = spec.search?.tool === ROUTED_SEARCH.tool ? spec : unrouted;
  const bound = bindTools(CREWMATE_TOOLS, {
    ...searched,
    ...(spec.images ? { onGenerateImage: spec.onGenerateImage } : {}),
    ...(spec.videos ? { onGenerateVideo: spec.onGenerateVideo } : {}),
  }).map((tool) => onceOnDisk(tool, spec.onDisk));
  const served = spec.openReads ? spec.openReads.serve(bound) : bound;
  // An answer too long to read whole goes to a file beside the crewmate's
  // shell; a computer that runs work saves its own (`SessionHost`).
  const answered =
    spec.tempDir !== undefined && spec.machineId === LOCAL_MACHINE_ID
      ? serveAnswerFiles(served, spec.tempDir)
      : served;
  const split = splitAppCommands(answered);
  // With no task channel its commands run through a tool of its own over the
  // tools they carry, its long answers saved as theirs are; a reader's reads
  // no file, its answers reach it whole, since its fence refuses that folder,
  // and its bare command shows no task state, which its fence keeps from it.
  const toolName = binding.backend === "claude" ? CREW_COMMAND_TOOL : APP_COMMAND_TOOL_NAME;
  const held =
    spec.fenced || spec.appCommandTool
      ? heldCommandTool(
          {
            tools: split.commands,
            files: !spec.fenced,
            shell: !spec.fenced,
            ...(spec.appHome && !spec.fenced ? { home: spec.appHome } : {}),
            ...(spec.fenced ? { refused: READER_RECORD_REFUSALS } : {}),
          },
          spec.cwd,
        )
      : undefined;
  const carried =
    held && !spec.fenced && answered !== served && spec.tempDir !== undefined
      ? serveAnswerFiles([held], spec.tempDir)
      : held
        ? [held]
        : [];
  const tools = [...split.kept, ...carried];
  const commandsNote = appCommandsNote(
    split.commands,
    held ? { kind: "tool", name: toolName, files: !spec.fenced } : { kind: "shell" },
  );
  const instructions =
    buildCrewmateSystemPrompt(
      binding.backend,
      // An unsafe data reader writes no file, so it is told of no folder to
      // write in: its card bodies go inline and it keeps no evidence.
      !spec.fenced,
      // A task on another computer is granted its command by that computer's
      // own task channel, beside its shell there.
      spec.browser !== undefined &&
        (spec.shell !== undefined || spec.machineId !== LOCAL_MACHINE_ID),
      spec.procedure,
      spec.computers,
      // Its integrations' command rides the same channel, here or there.
      spec.integrations !== undefined &&
        (spec.shell !== undefined || spec.machineId !== LOCAL_MACHINE_ID),
      spec.load ? (spec.schedulerOff ? "off" : true) : undefined,
      spec.runbookText,
      // Secrets uses run here, or there when the home decides them for that
      // computer (docs/secrets.md, "On a computer that runs work"); a computer
      // without them lists the catalog alone.
      // A computer whose command asks the home to keep a secret reads the same line as here.
      (spec.secrets === true && spec.shell !== undefined && spec.machineId === LOCAL_MACHINE_ID) ||
        (spec.secretUses?.ask !== undefined && spec.machineId !== LOCAL_MACHINE_ID)
        ? "use"
        : spec.secretUses !== undefined && spec.machineId !== LOCAL_MACHINE_ID
          ? "use-there"
          : spec.secretsCatalog !== undefined && spec.machineId !== LOCAL_MACHINE_ID
            ? "list"
            : undefined,
      spec.stops === true && (spec.shell !== undefined || spec.machineId !== LOCAL_MACHINE_ID),
      // The captain's language as this Mac's app speaks it when the session opens.
      crewmateLanguage(),
      spec.workBranch,
      spec.fenced
        ? undefined
        : spec.search !== undefined
          ? spec.search
          : spec.noAppSearch && binding.backend === "pi"
            ? null
            : crewSearchFor(spec.model?.provider, binding.backend),
      spec.ownBranch,
      spec.noRepositorySkills,
      spec.fenced ? undefined : spec.approvalMode,
      held ? toolName : undefined,
      spec.guides === true,
    ) +
    (commandsNote ? `\n\n${commandsNote}` : "") +
    (spec.images && spec.onGenerateImage ? `\n\n${CREWMATE_PICTURES_LINE}` : "") +
    (spec.videos && spec.onGenerateVideo ? `\n\n${CREWMATE_VIDEOS_LINE}` : "") +
    (spec.machineId === LOCAL_MACHINE_ID
      ? `\n${sourceContext(spec.source, spec.source && sourceIdentity(spec.source))}`
      : "\nThe executing computer supplies its own Infinitary source facts separately. If absent, its source is unknown; never reuse a path from another computer.");
  return {
    ...(spec.source ? { homeSource: sourceIdentity(spec.source) } : {}),
    machine: spec.machineId,
    owner: spec.taskId,
    cwd: spec.cwd,
    // A computer that runs work opens with its own folder (`SessionHost`).
    ...(spec.tempDir !== undefined ? { scratch: spec.tempDir } : {}),
    binding,
    ...(spec.requestedSpeed
      ? {
          speed: {
            requested: spec.requestedSpeed,
            record: (model, selection) => spec.onSpeed?.(model, selection),
          },
        }
      : {}),
    ...(spec.persistent
      ? {
          persistent: {
            ask: spec.persistent,
            record: (model, selection) => spec.onPersistent?.(model, selection),
          },
        }
      : {}),
    ...(spec.model ? { model: spec.model } : {}),
    thinking: {
      level: spec.thinkingLevel ?? CREWMATE_THINKING,
      ...(spec.quick ? { quick: true } : {}),
    },
    instructions: { base: instructions },
    builtins: "coding",
    ...(spec.fenced ? { fenced: true as const } : {}),
    ...(spec.providerSearch !== undefined ? { providerSearch: spec.providerSearch } : {}),
    ...(spec.noRepositorySkills ? { noRepositorySkills: true as const } : {}),
    tools,
    appCommands: split.commands,
    ...(held ? { appCommandTool: true as const } : {}),
    ...(spec.shell ? { shell: spec.shell } : {}),
    ...(spec.browserEligible ? { browserEligible: true as const } : {}),
    ...(spec.load ? { load: true } : {}),
    ...(spec.stops ? { stops: true } : {}),
    callbacks: spec,
    ...(spec.actionGate ? { actionGate: spec.actionGate } : {}),
    ...(spec.hooks ? { hooks: spec.hooks } : {}),
    ...(spec.edits ? { edits: spec.edits } : {}),
    shape: {
      turns: "rolling",
      record: {
        dir: crewmateSessionsDir(paths, spec.taskId),
        ...(resume ? { resume } : {}),
        ...(spec.reattach ? { reattach: true } : {}),
        ...(spec.fresh ? { fresh: true } : {}),
        stamp: crewmateContractStamp(
          instructions,
          tools,
          spec.machineId === LOCAL_MACHINE_ID && spec.source
            ? crewmateBuild(sourceIdentity(spec.source))
            : undefined,
        ),
      },
    },
    // Crew turns are long by design: no time bound, the provider's retries.
    bounds: { request: { retries: CREWMATE_RETRIES } },
    // Automatic's point comes sooner by the tool schemas this session is spared.
    // Its command tool is served in their place, so its own text counts against them.
    compaction: automaticCompaction(
      Math.max(0, unservedToolTokens(split.commands, commandsNote) - appToolTextTokens(carried)),
    ),
  };
}

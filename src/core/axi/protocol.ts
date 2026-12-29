import type { FilesAnswer } from "@shared/files";
import type {
  BrowserActInput,
  BrowserAnswer,
  BrowserCaptureInput,
  BrowserCloseInput,
  BrowserInspectInput,
  BrowserNavigateInput,
} from "../browser/crewmateCommands";
import type { FeedbackAnswer } from "../feedback/feedbackCommand";
import type { ShareAnswer } from "../listings/shareCommand";
import type { TaskStopsAnswer } from "../tasks/taskStops";
import type { AppToolAnswer, AppToolOp, BridgeToolSpec } from "./appToolCommands";
import type { FeedbackOp } from "./feedbackCommands";
import type { FilesOp } from "./fileCommands";
import type { LoadOp } from "./loadCommands";
import type { SecretsAnswer, SecretsOp } from "./secretsCommands";
import type { ShareOp } from "./shareCommands";
import type { StopsOp } from "./stopCommands";

/**
 * What passes between the app and the command process that runs the
 * `infinitary-<tool>-axi` commands (docs/axi-commands.md, "The command
 * process"). The app sends `run` for a command; the command's table reaches
 * the task's own tool only through `call`, which the app answers for that one
 * task; the command ends with `done`, carrying what the shell prints and its
 * exit code, or with `ended` when its thread ended first. Every message after
 * `run` carries that command's number, which the app gives once and never
 * again. Nothing here names a task: the app keeps which task's key each
 * number came with.
 */

/**
 * The header a request carries its key in: a task's key file is that one
 * header line, which the launcher's curl sends as it is. A request to
 * `infinitary-axi` that carries it comes from a crewmate's shell and is
 * refused (docs/axi-commands.md, "Infinitary from your terminal").
 */
export const AXI_KEY_HEADER = "x-infinitary-axi-key";

/** The task browser's operations a command may ask for: `CrewmateBrowser`'s, nothing more. */
export type BrowserOp = "navigate" | "inspect" | "act" | "capture" | "close" | "pages";

export type BrowserOpInput = {
  navigate: BrowserNavigateInput;
  inspect: BrowserInspectInput;
  act: BrowserActInput;
  capture: BrowserCaptureInput;
  close: BrowserCloseInput;
  pages: Record<string, never>;
};

/** A browser answer as it crosses into the command process: never the picture's bytes. */
export type ChannelAnswer = Omit<BrowserAnswer, "image">;

/**
 * The integrations' operations a command may ask for (docs/integrations.md,
 * "How a crewmate reaches them"): the roster, one integration's actions,
 * one call, and one ask ahead - `IntegrationsService`'s, for this task, nothing more.
 */
export type IntegrationOp =
  | "integrations.list"
  | "integrations.show"
  | "integrations.call"
  | "integrations.ahead";

export type IntegrationOpInput = {
  "integrations.list": Record<string, never>;
  "integrations.show": { name: string };
  "integrations.call": {
    name: string;
    action: string;
    input: unknown;
    reason?: string;
    replaces?: string;
  };
  /** Ask ahead (docs/integrations.md, "Asking ahead"): the rows as the crewmate gave them. */
  "integrations.ahead": { rows: unknown };
};

/**
 * The inbox's operations its command may ask for (docs/integrations.md,
 * "The inbox"): drop one event and read the receipts after a cursor -
 * `InboxDoor`'s, nothing more.
 */
export type InboxOp = "inbox.note" | "inbox.receipts";

export type InboxOpInput = {
  "inbox.note": { text: string; requestId?: string; source?: string };
  "inbox.receipts": { after: number };
};

/**
 * What `infinitary-axi` may ask of the app as the captain
 * (docs/axi-commands.md, "Infinitary from your terminal"): one read of the
 * published contract, a channel's argument list, and the changes pushed
 * after a cursor - `CommandDoor`'s, nothing more.
 */
export type CaptainOp = "captain.request" | "captain.channels" | "captain.watch";

export type CaptainOpInput = {
  "captain.request": { channel: string; args: unknown[] };
  "captain.channels": { channel?: string };
  "captain.watch": { after?: string; waitMs: number; channels?: string[]; full?: boolean };
};

export type IntegrationChannelAnswer = {
  data?: Record<string, unknown>;
  text?: string;
  refused?: "refused" | "invalid";
};

/**
 * How the app answered one operation. Within the shell's own limit it is
 * the answer. Past it, the operation keeps running and its answer is kept
 * for a later command of that tool (`running`), which then gets it instead of
 * running (`earlier`), or hears that it still runs (`busy`): an action is
 * never sent twice, and each kept answer is read back once.
 */
export type ChannelReply<Answer> =
  | { kind: "answer"; answer: Answer }
  | { kind: "running"; command: string }
  | { kind: "earlier"; command: string; answer: Answer }
  | { kind: "busy"; command: string };

export type BrowserReply = ChannelReply<ChannelAnswer>;
export type IntegrationReply = ChannelReply<IntegrationChannelAnswer>;
export type InboxReply = ChannelReply<IntegrationChannelAnswer>;
export type CaptainReply = ChannelReply<IntegrationChannelAnswer>;

/** The app's one instruction for a command. */
export type AxiRunMessage = {
  type: "run";
  /** The command's own number, which every later message about it carries. */
  run: number;
  /** The command's name as the shell ran it: `infinitary-browser-axi`. */
  tool: string;
  argv: string[];
  /** Where the shell found it, for the home view's path. */
  bin: string;
  /** The working folder the shell ran it in. */
  cwd: string;
  /** The app's version, which every command answers to `-v`. */
  version: string;
  /** Bound tool specs for bridged app-tool commands (`infinitary-task-axi`, etc.). */
  toolSpecs?: readonly BridgeToolSpec[];
};

export type AxiCallMessage = {
  type: "call";
  run: number;
  id: number;
  /** The command as the crewmate named it (`click`), for the words of a kept answer. */
  command: string;
  op:
    | BrowserOp
    | IntegrationOp
    | InboxOp
    | CaptainOp
    | SecretsOp
    | LoadOp
    | FilesOp
    | StopsOp
    | FeedbackOp
    | ShareOp
    | AppToolOp;
  input: unknown;
};

/** What an operation answers, whichever command asked for it. */
export type OpAnswer =
  | ChannelAnswer
  | IntegrationChannelAnswer
  | SecretsAnswer
  | FilesAnswer
  | TaskStopsAnswer
  | FeedbackAnswer
  | ShareAnswer
  | AppToolAnswer;

export type AxiResultMessage = {
  type: "result";
  run: number;
  id: number;
  reply: ChannelReply<OpAnswer>;
};

export type AxiDoneMessage = { type: "done"; run: number; stdout: string; exitCode: number };

/** The command's thread ended before the command answered. */
export type AxiEndedMessage = { type: "ended"; run: number };

/** From the app to the command process. */
export type AxiParentMessage = AxiRunMessage | AxiResultMessage;

/** From the command process to the app. */
export type AxiChildMessage = AxiCallMessage | AxiDoneMessage | AxiEndedMessage;

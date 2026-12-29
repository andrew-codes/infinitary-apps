import type { MessageName } from "@shared/i18n/messages.generated";
import type { Said } from "@shared/i18n/said";
import type { TaskExecution } from "../storage/taskExecutionStore";
import type { PLACEMENT_FIELDS } from "../storage/taskOwnedShapeStore";
import type { MovedFolder } from "../workspace/workMove";

/**
 * What a move of a started task to another computer does with each thing
 * the task holds on the computer it leaves, and with each record the home
 * keeps about its stay there (docs/helper.md, "Moving a started task",
 * whose table `node scripts/move-crossing.ts --write` draws from this map).
 *
 * Each row names one outcome for each way a task leaves a computer: off a
 * computer that runs work in reach (`computer`), off the first mate's own
 * computer (`home`), and off a computer out of reach (`away`, docs/helper.md,
 * "Moving a task off a computer that is out of reach"). A move hands the
 * task's first mate's own move (`joined`, docs/devices.md, "The work already
 * there") none of these: that one takes the work over where it already is.
 *
 * The build fails on a store no row names: the typecheck for a record field
 * about a stay and a folder the pack carries, and `node scripts/move-crossing.ts`
 * (run by `pnpm check`) for a name in a task's folder, a computer's folder
 * that holds per-task entries, and a docs table that no longer matches.
 * The move's pause (`ComputerMoveEligibility.pauseBlockers`), the old copy's retire
 * (`ComputerMoves.retireMovedSource`) and the new conversation's first
 * message (`crewmateRestartText`) read their behavior here.
 */

/** How a task leaves the computer it ran on. */
export type MovePath = "computer" | "home" | "away";

export const MOVE_PATHS = ["computer", "home", "away"] as const satisfies readonly MovePath[];

/**
 * One outcome for a move. `told` is what the new conversation's first
 * message lists of it, where "there" is the computer the task left; a store
 * the crewmate never reads, such as the home's own bookkeeping, has none.
 */
export type Outcome =
  /** The move waits until it is over; the fact is what the record's footer says it waits for. */
  | { readonly waits: Said }
  /** The move carries it to the destination; the words say how. */
  | { readonly crosses: string }
  /** The destination makes its own; the words say how. */
  | { readonly madeAgain: string }
  /** It stays on the computer the task left, for the reason given. */
  | {
      readonly staysBehind: string;
      readonly told?: string;
      /** Told in place of `told` to a task whose commands run in a container. */
      readonly toldInContainer?: string;
    }
  /** It ends on the computer the task left; the crewmate is told what ended. */
  | { readonly ends: string; readonly told: string };

export type OutcomeKind = "waits" | "crosses" | "madeAgain" | "staysBehind" | "ends";

/** A record field the home keeps about a task's stay on a computer, or the move itself. */
export type StayField = (typeof PLACEMENT_FIELDS)[number] | keyof TaskExecution;

/** Where a store lives, by the names the build check finds. */
export type StoreWhere = {
  /** Names in a task's own folder: `tasks/<task>/` on a computer that runs work, `crewmates/<task>/` on the first mate's. */
  readonly taskFolder?: readonly string[];
  /** Folders of a computer that hold one entry per task (`cleanUp`'s list, `src/core/helper/cleanUp.ts`). */
  readonly computerFolders?: readonly string[];
  /** Fields of the task's record about its stay. */
  readonly record?: readonly StayField[];
  /** What holds it when no folder or field does: a process's memory, another program's state. */
  readonly held?: string;
};

export type CrossingRow = {
  /** What the store is, as the docs table names it. */
  readonly store: string;
  readonly where: StoreWhere;
} & { readonly [P in MovePath]: Outcome };

/**
 * What a move waits for, as the task's record says it ("Moves to Mac mini
 * once its crewmate's current turn ends"). Written out rather than built with
 * `said`, since `scripts/move-crossing.ts` loads this file in plain Node,
 * which resolves no `@shared` import.
 */
const WAITS = {
  turn: { m: "crewmateMoveTurnEnds" },
  commands: { m: "crewmateMoveCommandsFinish" },
  page: { m: "crewmateMovePageCloses" },
  modelSwitch: { m: "crewmateMoveModelSwitchEnds" },
} as const satisfies Record<string, { m: MessageName }>;

// i18n-exempt: the outcomes other than WAITS are the build's and the crewmate's words, never shown to a person
export const MOVE_CROSSING = {
  workingCopy: {
    store: "Working copy: commits, staged and unstaged edits, files git does not ignore",
    where: {
      taskFolder: ["work"],
      computerFolders: [
        "repos",
        "default-workspace",
        "worktree-pool",
        "worktree-seeds",
        "worktree-trash",
        "bundles",
        "artifacts",
        "task-branches",
      ],
    },
    computer: { crosses: "packed there and checked by digest and tree where it lands" },
    home: { crosses: "packed here and checked by digest and tree where it lands" },
    away: {
      staysBehind:
        "nothing on a computer out of reach can be packed; the task continues from the commit the first mate's computer holds, and the copy is kept there until the task moves back or closes",
      told: "commits after the one you continue from, edits you had not committed and files git did not track, in the working copy kept there",
    },
  },
  keptIgnored: {
    store: "Ignored files the ask names in keep",
    where: {},
    computer: { crosses: "carried in the pack, as the ask's keep names them" },
    home: { crosses: "carried in the pack, as the ask's keep names them" },
    away: {
      staysBehind: "keep cannot name files on a computer out of reach, so the ask refuses it",
    },
  },
  ignoredFiles: {
    store: "Other files git ignores, such as build output",
    where: {},
    computer: {
      ends: "they go with the old working copy, removed once the new conversation opened",
      told: "files git ignores that the move was not asked to keep, which went with the old working copy",
    },
    home: {
      ends: "they go with the old working copy, removed once the new conversation opened",
      told: "files git ignores that the move was not asked to keep, which went with the old working copy",
    },
    away: {
      staysBehind: "they stay in the working copy kept there",
      told: "files git ignores, in the working copy kept there",
    },
  },
  dependencies: {
    store: "Installed dependencies",
    where: {},
    computer: { madeAgain: "installed again where it lands before its first turn there" },
    home: { madeAgain: "installed again where it lands before its first turn there" },
    away: { madeAgain: "installed again where it lands before its first turn there" },
  },
  createdBranches: {
    store: "Branches the task created through the computer's git endpoint",
    where: { computerFolders: ["git-endpoint"] },
    computer: {
      crosses:
        "carried in the pack's manifest, so the task may still push to and delete them where it lands",
    },
    home: {
      crosses:
        "carried in the pack's manifest, so the task may still push to and delete them where it lands",
    },
    away: {
      staysBehind:
        "nothing on a computer out of reach can be read; where it lands, a push to one of them is refused until the task opens its change from it",
    },
  },
  taskFolders: {
    store: "Task folders: evidence, card bodies, source cards, conversations, handed files",
    where: {
      taskFolder: ["evidence", "card-bodies", "source-cards", "sessions", "handover"],
    },
    computer: { crosses: "carried in the pack, every file in them" },
    home: { crosses: "carried in the pack, every file in them" },
    away: {
      staysBehind:
        "only what the first mate's computer held of them crosses; what was written there stays with the copy kept there",
      told: "the evidence, card bodies and handed files you wrote there that the first mate's computer did not hold",
    },
  },
  temp: {
    store: "Temporary folder and other files in the task's folder",
    where: { taskFolder: ["temp", "command-output"] },
    computer: {
      ends: "the task's folder there is removed with the old copy; only handed files cross",
      told: "the files in your temporary folder and anything else you wrote in your task's folder outside the folders that moved, removed with the task's folder there",
    },
    home: {
      staysBehind:
        "the task's folder on the first mate's computer stays as its record's folder; its temporary folder goes at the task's close",
      told: "the files in your temporary folder and anything else you wrote in your task's folder outside the folders that moved, which the first mate can hand you if you need one",
    },
    away: {
      staysBehind: "they stay in the task's folder kept there",
      told: "the files in your temporary folder there",
    },
  },
  share: {
    store: "A panel or runbook drafted to share",
    where: { taskFolder: ["share"] },
    computer: {
      madeAgain:
        "only the first mate's computer drafts one, so a task leaving another computer holds none there",
    },
    home: {
      staysBehind:
        "its files, its card and what its click sends stay with the first mate's computer (docs/listing-share.md)",
      told: "the files of a share you drafted, which stay on the first mate's computer, where its card's click still publishes them, though following or drafting one needs this task there",
    },
    away: {
      madeAgain: "only the first mate's computer drafts one, so a computer out of reach holds none",
    },
  },
  conversation: {
    store: "Conversation",
    where: {
      record: ["sessionFile", "conversation", "conversations", "turn"],
      taskFolder: ["completions.sqlite", "completions.sqlite-wal", "completions.sqlite-shm"],
    },
    computer: {
      madeAgain:
        "a new conversation opens there, told it moved; the earlier one's transcript crosses with the task folders",
    },
    home: {
      madeAgain:
        "a new conversation opens there, told it moved; the earlier one's transcript crosses with the task folders",
    },
    away: {
      madeAgain:
        "a new conversation opens there, told what stayed behind; the earlier one closes there once that computer is back",
    },
  },
  conversationState: {
    store: "The conversation's orders, outbox, state and command key there",
    where: {
      taskFolder: [
        "state.json",
        "state.json.next",
        "orders.jsonl",
        "outbox.jsonl",
        "secret-receipts.json",
      ],
      computerFolders: ["tasks", "task-channel", "pi-agent", "pi-base"],
    },
    computer: {
      madeAgain: "the new conversation keeps its own; the old ones go with the task's folder there",
    },
    home: { madeAgain: "the new conversation keeps its own there" },
    away: {
      madeAgain:
        "the new conversation keeps its own there; the old ones stay with the copy kept there",
    },
  },
  homeEventPlace: {
    store: "The first mate's computer's place in that computer's events",
    where: { taskFolder: ["placed"], held: "PlacedSessions' kept place for the task" },
    computer: {
      madeAgain:
        "the place kept of the stay the commit ended is set aside at its next read, so the new conversation counts from its start",
    },
    home: {
      madeAgain:
        "the place kept of the stay the commit ended is set aside at its next read, so the new conversation counts from its start",
    },
    away: {
      madeAgain:
        "the place kept of the stay the commit ended is set aside at its next read, so the new conversation counts from its start",
    },
  },
  stay: {
    store: "The task's stay",
    where: { record: ["stay", "stayOn", "stayState", "stayTaker"] },
    computer: {
      madeAgain:
        "the move takes the stay at its pause and its commit begins the task's next open stay where it lands, or gives the same one back open when the work did not cross; an order, event or report of the stay that ended is refused or dropped",
    },
    home: {
      madeAgain:
        "the move takes the stay at its pause and its commit begins the task's next open stay where it lands, or gives the same one back open when the work did not cross; an order, event or report of the stay that ended is refused or dropped",
    },
    away: {
      madeAgain:
        "the move takes the stay at its pause and its commit begins the task's next open stay where it lands, or gives the same one back open when the work did not cross; an order, event or report of the stay that ended is refused or dropped",
    },
  },
  modelAccount: {
    store: "Model account",
    where: { record: ["accountId"] },
    computer: { madeAgain: "bound to an account of the destination that serves the task's model" },
    home: { madeAgain: "bound to an account of the destination that serves the task's model" },
    away: { madeAgain: "bound to an account of the destination that serves the task's model" },
  },
  crewTurn: {
    store: "The crewmate's turn under way",
    where: { held: "the task's runtime" },
    computer: { waits: WAITS.turn },
    home: { waits: WAITS.turn },
    away: {
      ends: "nothing on a computer out of reach can be waited for; a turn still running there ends when its conversation closes once that computer is back",
      told: "a turn of yours still running there, which ends once that computer is back",
    },
  },
  runningCommands: {
    store: "Running commands and heavy runs",
    where: {
      taskFolder: ["jobs.json"],
      held: "the job manager, the client's background tasks and the line's running places",
    },
    computer: { waits: WAITS.commands },
    home: { waits: WAITS.commands },
    away: {
      ends: "nothing on a computer out of reach can be waited for; what still runs there ends when its conversation closes once that computer is back",
      told: "commands you started there that were still running, which end once that computer is back",
    },
  },
  linePlaces: {
    store: "Heavy runs waiting in line, and their places",
    where: { record: ["line_places"], computerFolders: ["load"] },
    computer: {
      crosses:
        "they leave that computer's line keeping their place, which goes to the destination's line",
    },
    home: {
      crosses:
        "they leave this computer's line keeping their place, which goes to the destination's line",
    },
    away: { crosses: "their places go to the destination's line" },
  },
  stops: {
    store: "Registered stops",
    where: { taskFolder: ["stops.json", "leftovers.json"], computerFolders: [".left-behind"] },
    computer: {
      ends: "the close of the old copy there runs them; what they could not stop may still run there, with no record a cleanup look finds, since the task's folder there is removed after that close, and the crewmate is told to name it in its report",
      told: "the stops you registered there, which ran when the task's conversation there closed",
    },
    home: {
      staysBehind:
        "they stay in the task's folder on the first mate's computer and run at the task's close, but for those registered in a container, which run in it before the old copy's retire destroys it",
      told: "the stops you registered there, which run at your task's close",
      toldInContainer:
        "the stops you registered there, which run at your task's close, or in your container there before it goes",
    },
    away: {
      ends: "the close of the kept copy runs them once that computer is back",
      told: "the stops you registered there, which run once that computer is back",
    },
  },
  container: {
    store: "The container its commands run in",
    where: { taskFolder: ["environment.json"] },
    computer: {
      madeAgain:
        "a new one is opened where it lands; the close of the old copy there destroys the old one, and what a command installed outside the task's folders goes with it",
    },
    home: {
      madeAgain:
        "a new one is opened where it lands; the old copy's retire on the first mate's computer destroys the old one, and what a command installed outside the task's folders goes with it",
    },
    away: {
      madeAgain:
        "a new one is opened where it lands; the close of the kept copy destroys the old one once that computer is back, and what a command installed outside the task's folders goes with it",
    },
  },
  keptJobs: {
    store: "Jobs the captain asked to keep",
    where: {
      held: "each job's kept folder beside the task folders, and the first mate's computer's record of kept jobs",
    },
    computer: {
      staysBehind:
        "the captain asked to keep it running; it stays listed under Kept running until the task's own close decides it (docs/leftover-programs.md)",
      told: "the jobs the captain asked you to keep, which keep running there, listed under Kept running",
    },
    home: {
      staysBehind:
        "the captain asked to keep it running; its keep stays in the task's folder here until the task's own close decides it",
      told: "the jobs the captain asked you to keep, which keep running there",
    },
    away: {
      staysBehind: "the captain asked to keep it running; nothing reaches a computer out of reach",
      told: "the jobs the captain asked you to keep, which keep running there",
    },
  },
  yeses: {
    store: "Already allowed yeses and policies",
    where: { held: "the task's record on the first mate's computer" },
    computer: {
      crosses: "the new conversation's first turn serves the task's current list and policies",
    },
    home: {
      crosses: "the new conversation's first turn serves the task's current list and policies",
    },
    away: {
      crosses: "the new conversation's first turn serves the task's current list and policies",
    },
  },
  secretAllowances: {
    store: "Secrets Allow for this task",
    where: {
      held: "the first mate's computer's task uses, each bound to the computer its program ran on",
    },
    computer: {
      staysBehind:
        "the captain's yes named that computer, so a run where the task lands asks again (docs/secrets.md)",
      told: "any Allow for this task the captain gave a program there, which covers runs there only, so a run where you are now asks again",
    },
    home: {
      staysBehind:
        "the captain's yes named this computer, so a run where the task lands asks again (docs/secrets.md)",
      told: "any Allow for this task the captain gave a program there, which covers runs there only, so a run where you are now asks again",
    },
    away: {
      staysBehind:
        "the captain's yes named that computer, so a run where the task lands asks again (docs/secrets.md)",
      told: "any Allow for this task the captain gave a program there, which covers runs there only, so a run where you are now asks again",
    },
  },
  browserPage: {
    store: "The task browser's page",
    where: { held: "the browser of the computer the task runs on" },
    computer: { waits: WAITS.page },
    home: { waits: WAITS.page },
    away: {
      ends: "nothing on a computer out of reach can be waited for; its page closes there once that computer is back",
      told: "your task browser's page there, which closes once that computer is back",
    },
  },
  browserSignIns: {
    store: "The task browser's stopped page and signed-in sites",
    where: { taskFolder: ["browser.json", "page-start.json"], computerFolders: ["chromium"] },
    computer: {
      staysBehind:
        "each computer keeps its own browser sign-ins, and nothing of them crosses (docs/task-browser.md)",
      told: "the stopped page and the sites your task browser was signed in to there, which the browser where you are now does not have",
    },
    home: {
      staysBehind:
        "each computer keeps its own browser sign-ins, and nothing of them crosses (docs/task-browser.md)",
      told: "the stopped page and the sites your task browser was signed in to there, which the browser where you are now does not have",
    },
    away: {
      staysBehind:
        "each computer keeps its own browser sign-ins, and nothing of them crosses (docs/task-browser.md)",
      told: "the stopped page and the sites your task browser was signed in to there, which the browser where you are now does not have",
    },
  },
  cardCopies: {
    store: "Card pictures staged for the first mate's computer",
    where: { taskFolder: ["cards", "captures", "reader", "handover-out"] },
    computer: {
      madeAgain:
        "the first mate's computer holds every picture a card showed; the destination stages its own",
    },
    home: {
      madeAgain:
        "the first mate's computer keeps them in the task's folder; the destination stages its own",
    },
    away: {
      madeAgain:
        "the first mate's computer holds every picture a card showed; the destination stages its own",
    },
  },
  moveRecord: {
    store: "The move's own record",
    where: {
      record: ["computer_move", "move_cancel", "moveEnding", "deviceId", "placement"],
      taskFolder: ["move"],
    },
    computer: {
      madeAgain:
        "the commit names the destination once, the step that ends the move writes its one ending, and the move's record goes when the old copy is retired",
    },
    home: {
      madeAgain:
        "the commit names the destination once, the step that ends the move writes its one ending, and the move's record goes when the old copy is retired",
    },
    away: {
      madeAgain:
        "the commit names the destination once, the step that ends the move writes its one ending, and the move's record goes once the new conversation opens",
    },
  },
  homeCopy: {
    store: "The commit the first mate's computer holds of the task",
    where: { record: ["home_copy"] },
    computer: {
      madeAgain:
        "cleared at the commit; the next turn's end where it lands brings the branch home again",
    },
    home: {
      madeAgain:
        "cleared at the commit; the next turn's end where it lands brings the branch home again",
    },
    away: {
      madeAgain:
        "cleared at the commit; the next turn's end where it lands brings the branch home again",
    },
  },
  awayCopies: {
    store: "Copies kept on a computer the task left while out of reach",
    where: { record: ["away_copies"] },
    computer: {
      staysBehind: "each stays listed until the task moves back to that computer or closes",
    },
    home: { staysBehind: "each stays listed until the task moves back to that computer or closes" },
    away: { crosses: "the commit adds the copy it leaves there" },
  },
  modelSwitch: {
    store: "A switch to another model waiting for the turn's end",
    where: { record: ["model_switch"] },
    computer: { waits: WAITS.modelSwitch },
    home: { waits: WAITS.modelSwitch },
    away: {
      crosses:
        "nothing on a computer out of reach can be waited for; the switch waits on the task's record and goes on where the task lands",
    },
  },
  effortSwitch: {
    store: "A change of reasoning effort waiting for the turn's end",
    where: { record: ["effort_switch"] },
    computer: {
      crosses:
        "the task's own effort took the change at once; the first open where the task lands opens at it and spends the waiting change",
    },
    home: {
      crosses:
        "the task's own effort took the change at once; the first open where the task lands opens at it and spends the waiting change",
    },
    away: {
      crosses:
        "the task's own effort took the change at once; the first open where the task lands opens at it and spends the waiting change",
    },
  },
  computerChoice: {
    store: "The captain's keep in line, and what the app keeps for the computer's work hours",
    where: { record: ["line_kept", "hours_watch"] },
    computer: {
      staysBehind:
        "each names the computer it was given for, so it no longer applies where the task lands; a move the app asked keeps its hours watch but not Start now's hold",
    },
    home: {
      staysBehind:
        "each names the computer it was given for, so it no longer applies where the task lands; a move the app asked keeps its hours watch but not Start now's hold",
    },
    away: {
      staysBehind:
        "each names the computer it was given for, so it no longer applies where the task lands; a move the app asked keeps its hours watch but not Start now's hold",
    },
  },
  waitMoves: {
    store: "What the app's moves for a wait in line remember",
    where: { record: ["wait_move"] },
    computer: {
      crosses:
        "when the app last asked, the room that run declares and when it landed are read where the task lands; a stay the captain chose names one computer",
    },
    home: {
      crosses:
        "when the app last asked, the room that run declares and when it landed are read where the task lands; a stay the captain chose names one computer",
    },
    away: {
      crosses:
        "when the app last asked, the room that run declares and when it landed are read where the task lands; a stay the captain chose names one computer",
    },
  },
} as const satisfies Record<string, CrossingRow>;

export type CrossingStore = keyof typeof MOVE_CROSSING;

/**
 * Record fields that are not about a task's stay on a computer: they mean
 * the same wherever it runs, so a move leaves them as they are.
 */
// i18n-exempt: reasons for the build and its readers, never shown to a person
export const NOT_ABOUT_A_STAY = {
  runs_on_ask:
    "the captain's ask for where it runs, read before a start and by a move's eligibility",
  placement_requirements: "what a start needs, read before the task starts",
  placement_fallback_accepted: "a start's accepted fallback, read before the task starts",
  placement_wait: "a start's wait, read before the task starts",
  start_wait_since: "a start's wait, read before the task starts",
  start_at_approval: "a start's moment, read before the task starts",
  needs_merge: "what the task waits on before it starts",
  side_effect: "a side-effect task acts where its parent's work ends, not where it ran",
  side_effect_moment: "a side-effect task acts where its parent's work ends, not where it ran",
  side_effect_tag: "a side-effect task acts where its parent's work ends, not where it ran",
  idleSince: "when the task last went idle, wherever it runs",
  recoveryRung: "the task's recovery ladder, which a new conversation reads again",
  recoveryCount: "the task's recovery ladder, which a new conversation reads again",
  recoveryAt: "the task's recovery ladder, which a new conversation reads again",
  startNotice: "the words its start said",
  backlogSince: "whether it waits in the backlog, wherever it runs",
  runsIn:
    "what its commands run in, on whichever computer it is: a move opens a new container there",
} as const satisfies Partial<Record<StayField, string>>;

/** Fails the build when `T` names anything: each name is a record field with no row. */
type None<T extends never> = T;

type Named<W> = W extends { readonly record: readonly (infer F)[] } ? F : never;
type RowFields = { [K in CrossingStore]: Named<(typeof MOVE_CROSSING)[K]["where"]> }[CrossingStore];

/** A field about a task's stay that no row names, and that is not listed as about no stay. */
export type StayFieldsCovered = None<Exclude<StayField, RowFields | keyof typeof NOT_ABOUT_A_STAY>>;

// The working copy crosses as git's pack and its own checks, not among the task folders the pack carries.
type CrossingFolder = {
  [K in Exclude<CrossingStore, "workingCopy">]: (typeof MOVE_CROSSING)[K]["computer"] extends {
    crosses: string;
  }
    ? (typeof MOVE_CROSSING)[K]["where"] extends { taskFolder: readonly (infer F)[] }
      ? F
      : never
    : never;
}[Exclude<CrossingStore, "workingCopy">];

/** A folder the pack carries that no crossing row names, or one a crossing row names that the pack does not carry. */
export type MovedFoldersCovered = None<
  Exclude<MovedFolder, CrossingFolder> | Exclude<CrossingFolder, MovedFolder>
>;

/** The row's outcome for a path, by its kind. */
export function outcomeKind(store: CrossingStore, path: MovePath): OutcomeKind {
  const outcome: Outcome = MOVE_CROSSING[store][path];
  if ("waits" in outcome) return "waits";
  if ("crosses" in outcome) return "crosses";
  if ("madeAgain" in outcome) return "madeAgain";
  if ("staysBehind" in outcome) return "staysBehind";
  return "ends";
}

/** What the move waits for, for a store whose outcome on this path is to wait; otherwise none. */
export function waitsFor(store: CrossingStore, path: MovePath): Said | undefined {
  const outcome: Outcome = MOVE_CROSSING[store][path];
  return "waits" in outcome ? outcome.waits : undefined;
}

/**
 * What the new conversation is told stayed on the computer it left and what
 * ended there, from each row's `told` on this path, in the map's order.
 */
export function crossingTold(
  path: MovePath,
  inContainer = false,
): { stayed: string[]; ended: string[] } {
  const stayed: string[] = [];
  const ended: string[] = [];
  for (const store of Object.keys(MOVE_CROSSING) as CrossingStore[]) {
    const outcome: Outcome = MOVE_CROSSING[store][path];
    if ("ends" in outcome) ended.push(outcome.told);
    else if ("staysBehind" in outcome) {
      const told = (inContainer && outcome.toldInContainer) || outcome.told;
      if (told) stayed.push(told);
    }
  }
  return { stayed, ended };
}

/**
 * Names the build check finds in a task's folder or among a computer's
 * folders that hold no state of one task's stay, each with why.
 */
// i18n-exempt: reasons for the build and its readers, never shown to a person
export const NOT_A_TASK_STORE = {
  accounts: "the computer's own model sign-ins, which every task there uses",
  forges: "the computer's own sign-ins where projects live, which every task there uses",
  personal: "the first mate's personal instructions and skills, the same for every task",
  "kept-files": "only a closed task's kept working files, and a closed task never moves",
  "home-arriving": "a moving first mate's own files, not a task's",
  downloads: "a folder inside a task's evidence, which crosses whole",
  standby: "a kept copy of the first mate's record, not a task's",
} as const satisfies Record<string, string>;

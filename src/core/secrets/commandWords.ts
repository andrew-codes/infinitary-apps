import type { CopiedSlot } from "./recipient";
import type { InjectAnswer, UseCheck, UseCheckProblem, UseFailure, UseReceipt } from "./requests";

/** The one command name, shared by its launcher, help and a granted task's instructions. */
export const SECRETS_COMMAND = "infinitary-secrets-axi";

const SECRETS_USE_START = `Your task can request protected secret access: run \`${SECRETS_COMMAND}\` to list the secrets the captain added, and its help for exact requests, status and cancellation. Before asking, \`check\` the exact run: it says which check fails, or whether asking raises the captain's card. Values and raw recipient output never return to you. Infinitary raises its own approval card; never ask for a value in a card or conversation. `;
/**
 * What a protected run leaves out (docs/secrets.md, "The recipient"), said
 * before the crew writes one: it is not the crewmate's shell, so a task
 * command inside it never reaches its task, and the load line cannot admit it.
 * Where the computer's System resource scheduler is off the crewmate is never
 * told to declare runs, so the words name no load wrapper (docs/heavy-runs.md,
 * "When the scheduler is off").
 */
function secretsUseRun(loadWords: boolean): string {
  // i18n-exempt: served to the asking agent, which reads English
  return loadWords
    ? "A protected run starts outside your shell, from private copies with only a few variables, so never put `infinitary-load-axi` or another Infinitary command inside it; run a heavy one without the load wrapper. "
    : "A protected run starts outside your shell, from private copies with only a few variables, so never put an Infinitary command inside it. ";
}
const SECRETS_USE_END = `A waiting request releases your shell: end the turn, and its result resumes this task through its inbox. After an app restart, read its status before continuing; never repeat an unknown outcome. Listing or naming a reference grants no access, and approval to use a secret authorizes no external action; only the captain's Allow on a use's card also covers the check its request's reason named.`;

/** Served only with the closed command facade, never because a task names a project or secret. */
export function crewmateSecretsLine(loadWords = true): string {
  return `${SECRETS_USE_START}${secretsUseRun(loadWords)}When the work needs a secret the captain has not kept, or one that stopped working, run \`${SECRETS_COMMAND} ask --help\`. ${SECRETS_USE_END}`;
}
export const CREWMATE_SECRETS_LINE = crewmateSecretsLine();

/**
 * Served instead to a task on a computer that runs work whose app takes uses
 * but not asks (docs/secrets.md, "On a computer that runs work"): the same
 * uses, and no ask to keep a secret, which that computer's command does not
 * offer. One whose app takes asks too reads `CREWMATE_SECRETS_LINE`.
 */
export function crewmateSecretsThereLine(loadWords = true): string {
  return `${SECRETS_USE_START}${secretsUseRun(loadWords)}This task runs on another computer, where asking the captain to keep a new secret is not offered: when the work needs one the captain has not kept, name it and its place in your report so the first mate can ask for it. ${SECRETS_USE_END}`;
}
export const CREWMATE_SECRETS_THERE_LINE = crewmateSecretsThereLine();

/**
 * Served instead to a task on another computer, whose command lists the
 * home's catalog and has no use (docs/secrets.md, "Current command seam").
 */
export const CREWMATE_SECRETS_CATALOG_LINE = `Your task can list the secrets the captain added: run \`${SECRETS_COMMAND}\` to list them, or its \`show <reference>\` for one, by name, environment, reference and version, never a value. This task runs on another computer, so it cannot request a use; when the work needs one, say so in your report. Never ask for a value in a card or conversation, and listing or naming a reference grants no access.`;

/** What a use asked from a task on another computer answers beside `unavailable`. */
export const SECRETS_ELSEWHERE_HELP =
  "This task runs on another computer: it can list and show secrets, and a use is requested only by a task on the computer that keeps them. Say so in your report when the work needs one.";

/**
 * Why no use can be allowed: the computer that keeps Secrets cannot confirm
 * the captain and no phone, Mac or Windows PC approves secret uses (`secretAllowsWhere`
 * answers `nowhere`).
 */
// i18n-exempt: served to the asking agent, which reads English
const CANNOT_CONFIRM =
  "the computer that keeps Secrets cannot confirm the captain, and no phone, Mac or Windows PC approves secret uses";
// i18n-exempt: served to the asking agent, which reads English
const REPORT_IT =
  "Say in your report that the work needs it and that this computer cannot allow its use.";

/**
 * What the crew's pre-check answers beside its typed result (docs/secrets.md,
 * "The crew's pre-check"): host words for each failed check and each saved
 * decision a checked run meets, never a backend's text.
 */
export const SECRETS_CHECK_WORDS = {
  problem: {
    secret: `A secret this names is not one your task can use. Run \`${SECRETS_COMMAND}\` to list the secrets the captain added.`,
    folder: "The working folder could not be checked. Run the command from a folder that exists.",
    variable:
      "A variable this names cannot carry a secret: the program keeps it from this computer. Choose another variable name.",
    program:
      "The program was not found: no file at that path from the working folder, and no program by that name on the search path. Name it by its path.",
    interpreter:
      "The script's #! line names no interpreter that could be checked. Name the interpreter as the program and the script as its first argument.",
    // i18n-exempt: served to the asking agent, which reads English
    "task-command":
      "This names one of Infinitary's own task commands, such as infinitary-load-axi, as the program, its interpreter or a file argument. A protected run starts outside your task's shell, so that command could never reach its task, and inject raises no card. Run the program the command would start directly, without the load wrapper.",
    unavailable:
      "Secrets cannot check this run now. Nothing was asked; when the work needs it, say so in your report.",
    // i18n-exempt: served to the asking agent, which reads English
    confirmation: `This run passed every check, but ${CANNOT_CONFIRM}, so it cannot be allowed and inject raises no card. Nothing was asked. ${REPORT_IT}`,
  } satisfies Record<UseCheckProblem, string>,
  decision: {
    ask: "This run passed every check. Inject it with its reason to raise the captain's approval card; nothing has been asked yet.",
    allow:
      "This run passed every check, and a saved decision already allows it: inject runs it without a card.",
    never:
      "This run passed every check, but a saved decision never gives a secret it names: inject is refused. When the work needs it, say so in your report.",
  } satisfies Record<Exclude<UseCheck, { problem: UseCheckProblem }>["decision"], string>,
  /**
   * Instead of `decision.allow` when every secret the run names is set to
   * Always allowed (docs/secrets.md, "Always allowed"): the setting is the
   * yes for the key's own use and spending, never for what the run does with it.
   */
  // i18n-exempt: served to the asking agent, which reads English
  allowedBySetting:
    "This run passed every check, and the captain set every secret it names to Always allowed: inject runs it without a card, where it is. That setting is the captain's yes to using these keys and spending on them; a send, deploy, publish, real data or anything others can see still needs its own consent.",
  /**
   * Instead of `decision.allow` when the asking task's allowance covers the
   * run (docs/secrets.md, "Allow for this task"): the same yes as the
   * setting's, inside this task.
   */
  // i18n-exempt: served to the asking agent, which reads English
  allowedByTask:
    "This run passed every check, and the captain pressed Allow for this task for every secret it names: inject runs it without a card, where it is. That allowance is the captain's yes to using these keys and spending on them inside this task; a send, deploy, publish, real data or anything others can see still needs its own consent.",
  /** Beside an inject that answered unavailable because no allow can be carried out here. */
  // i18n-exempt: served to the asking agent, which reads English
  cannotConfirm: `Nothing was asked: ${CANNOT_CONFIRM}, so this run cannot be allowed. ${REPORT_IT}`,
  /**
   * Beside an inject that answered unavailable while the same run's check
   * passes now: an earlier request spent its --id, or Secrets could not
   * answer when it was asked.
   */
  // i18n-exempt: served to the asking agent, which reads English
  passesNow:
    "Nothing was asked: this request did not pass its checks when it was asked, but the same run passes them now. Inject it again with a new --id.",
  /**
   * Beside an inject that answered `denied` because its --id names a use the
   * captain refused, such as with Not now, while the same run's check would
   * ask (#505): that --id stays spent, so only a new one raises a card.
   */
  // i18n-exempt: served to the asking agent, which reads English
  refused:
    "The captain refused this use, so this --id answers with that refusal again: it raised no card and allows nothing. Once the captain asks you to run it, inject it again with a new --id to raise a new approval card.",
} as const;

/**
 * Beside an inject that answered unavailable, the check that failed as the
 * same run's check names it (docs/secrets.md, "The crew's pre-check").
 */
export function refusedWords(problem: UseCheckProblem): string {
  const words = SECRETS_CHECK_WORDS.problem[problem];
  // These two already say nothing was asked, and a new --id changes neither.
  if (problem === "unavailable" || problem === "confirmation") return words;
  // i18n-exempt: served to the asking agent, which reads English
  return `Nothing was asked: this request did not pass its checks. ${words} Then inject again with a new --id.`;
}

// i18n-exempt: served to the asking agent, which reads English
const KEEP_FILES =
  "name an absolute output folder as an argument and have the script write its files there.";

/**
 * Where a run's files go (docs/secrets.md, "Files a run saves"): said before
 * the run, while its asker can still name an output folder, and after it, by
 * number alone.
 */
export const SECRETS_FILES_WORDS = {
  // i18n-exempt: served to the asking agent, which reads English
  check: `The script and file arguments run from private copies, and their folder is removed when the run ends, with every file saved beside them. To keep files, ${KEEP_FILES}`,
  // i18n-exempt: served to the asking agent, which reads English
  waiting: `If this run saves files beside its script, cancel it and inject it again with that folder and a new --id.`,
  // i18n-exempt: served to the asking agent, which reads English
  removed: (files: number) =>
    `${files === 1 ? "1 file the run left in its private folder was" : `${files} files the run left in its private folder were`} removed when it ended. To keep files, ${KEEP_FILES}`,
} as const;

/**
 * What each part that starts from a private copy leaves out, and what the
 * run's short environment does (docs/secrets.md, "The crew's pre-check"):
 * typed facts about where each file runs, never a guess at whether this
 * program needs what is left out, which the crewmate judges.
 */
export const SECRETS_COPY_WORDS = {
  // i18n-exempt: served to the asking agent, which reads English
  slot: {
    script:
      "The script runs from a private copy without the files beside it, so a script that loads files beside it, as npm, pnpm and yarn do, fails there.",
    program: "The program runs from a private copy without the libraries and files beside it.",
    interpreter:
      "The interpreter runs from a private copy without the libraries and files beside it.",
    files:
      "Each file argument is a read-only copy, so a program that runs one as a program, such as env, fails.",
  } satisfies Record<CopiedSlot, string>,
  // i18n-exempt: served to the asking agent, which reads English
  environment:
    "Only the search path, home folder, user name, language, time zone, temporary folder, terminal and the app's git folder reach the run, with Windows' own folders on a Windows PC; your shell's other variables never do.",
  // i18n-exempt: served to the asking agent, which reads English
  firstInPlace:
    "If the captain presses Allow for this task on its card, this run and the task's later runs with these secrets, of any program, start where they are, beside their files.",
} as const;

export function checkWords(check: UseCheck): string {
  if ("problem" in check) return SECRETS_CHECK_WORDS.problem[check.problem];
  const words =
    check.allowedBy === "setting"
      ? SECRETS_CHECK_WORDS.allowedBySetting
      : check.allowedBy === "task"
        ? SECRETS_CHECK_WORDS.allowedByTask
        : SECRETS_CHECK_WORDS.decision[check.decision];
  if (check.decision === "never") return words;
  return [
    words,
    ...(check.copies ?? []).map((slot) => SECRETS_COPY_WORDS.slot[slot]),
    ...(check.firstInPlace ? [SECRETS_COPY_WORDS.firstInPlace] : []),
    ...(check.privateCopy ? [SECRETS_FILES_WORDS.check] : []),
    SECRETS_COPY_WORDS.environment,
  ].join(" ");
}

/**
 * Why a run failed, from its typed reason (docs/secrets.md, "Why a run
 * failed"): host words for each value of the closed list, never the run's
 * output. Exit codes 126 and 127 with no reason get words on what they
 * usually mean, which the crewmate judges.
 */
export const SECRETS_FAILURE_WORDS = {
  // i18n-exempt: served to the asking agent, which reads English
  notStarted: {
    lead: (code: string) =>
      `The system refused to start the program (${code}), so nothing ran and no secret reached it.`,
    ENOENT: "A file its start needs, such as the interpreter a #! line names, was not found.",
    EACCES: "It may not be run as a program.",
    ENOEXEC:
      "It is not a program this system can run: name its interpreter as the program and it as the first argument.",
    other: "",
    after: "Fix that, then inject it again with a new --id.",
  },
  // i18n-exempt: served to the asking agent, which reads English
  signal: (signal: string) =>
    `A signal, ${signal}, stopped the program, so it may have done part of its work.`,
  // i18n-exempt: served to the asking agent, which reads English
  "task-command":
    "Its error output holds the lines one of Infinitary's own task commands prints when it has no channel to its task: the run called one, and it never reaches its task from a protected run. Run that command from your own shell instead, before or after the protected run.",
  // i18n-exempt: served to the asking agent, which reads English
  "missing-beside":
    "Its error output names a file beside its private copy that is not there: the program or script needs files beside it, which its copy leaves out. If the captain presses Allow for this task on its card, the task's runs of it start where they are, beside their files.",
  // i18n-exempt: served to the asking agent, which reads English
  "read-only-copy":
    "It exited 126 and its error output names a file argument's read-only copy: the run tried to run that file as a program, which a read-only copy cannot do. Name that file as the program instead.",
  // i18n-exempt: served to the asking agent, which reads English
  "names-copy":
    "Its error output names its private copy, so it may need files beside it, which its copy leaves out. That alone does not prove it: a shell names its script's path in every error.",
  // i18n-exempt: served to the asking agent, which reads English
  exit126:
    "Exit 126 usually means a file the run started could not be run as a program; Infinitary found no reason of its own in the error output.",
  // i18n-exempt: served to the asking agent, which reads English
  exit127:
    "Exit 127 usually means a command the run started was not found, such as one only your own shell's search path holds; Infinitary found no reason of its own in the error output.",
} as const;

/** What a failed run's reason says, or what its exit code usually means; nothing otherwise. */
export function failureWords(
  receipt: Pick<UseReceipt, "exitCode" | "failure">,
): string | undefined {
  const failure: UseFailure | undefined = receipt.failure;
  if (!failure) {
    if (receipt.exitCode === 126) return SECRETS_FAILURE_WORDS.exit126;
    if (receipt.exitCode === 127) return SECRETS_FAILURE_WORDS.exit127;
    return undefined;
  }
  switch (failure.reason) {
    case "not-started": {
      const words = SECRETS_FAILURE_WORDS.notStarted;
      return [words.lead(failure.code), words[failure.code], words.after]
        .filter((part) => part.length > 0)
        .join(" ");
    }
    case "signal":
      return SECRETS_FAILURE_WORDS.signal(failure.signal);
    default:
      return SECRETS_FAILURE_WORDS[failure.reason];
  }
}

/** What a receipt says beside its state; nothing when the state says it all. */
export function receiptWords(receipt: InjectAnswer | UseReceipt): string | undefined {
  const said = stateWords(receipt);
  const setting =
    "allowedBy" in receipt && receipt.allowedBy === "setting" ? SECRETS_SETTING_WORDS : undefined;
  return setting ? [setting, said].filter((part) => part !== undefined).join(" ") : said;
}

/**
 * Beside an inject that ran with no card because every secret it names is set
 * to Always allowed (docs/secrets.md, "Always allowed").
 */
// i18n-exempt: served to the asking agent, which reads English
const SECRETS_SETTING_WORDS =
  "It ran with no card: the captain set every secret it names to Always allowed. That setting covers using these keys and spending on them, never a send, deploy, publish, real data or anything others can see.";

function stateWords(receipt: InjectAnswer | UseReceipt): string | undefined {
  const failed = failureWords(receipt);
  if (receipt.filesRemoved)
    return [failed, SECRETS_FILES_WORDS.removed(receipt.filesRemoved)]
      .filter((part) => part !== undefined)
      .join(" ");
  if (failed) return failed;
  if (!("privateCopy" in receipt) || !receipt.privateCopy) return undefined;
  return receipt.state === "waiting"
    ? `${SECRETS_FILES_WORDS.check} ${SECRETS_FILES_WORDS.waiting}`
    : SECRETS_FILES_WORDS.check;
}

/**
 * What an ask to keep a secret answers beside its state (docs/secrets.md,
 * "Asking to keep a secret"): host words, never a backend's.
 */
export const SECRET_ASK_WORDS = {
  waiting:
    "Infinitary's own card asks the captain to type it. End the turn: whether it was kept, and its reference, reach this task once through its inbox.",
  /** The home is on an older version that takes no how-to (no `secret-ask-how`): the card went up without it. */
  // i18n-exempt: served to the asking agent, which reads English
  waitingWithoutHow:
    "Infinitary's own card asks the captain to type it, without your how-to: the computer that keeps Secrets is on an older version that does not draw one. If the captain must make or find the secret, say how in your report. End the turn: whether it was kept, and its reference, reach this task once through its inbox.",
  kept: "Already kept under that name and place: use its reference. Nothing was asked.",
  notOffered:
    "Secrets is not offered on this computer, so nothing was asked. Say so in your report.",
  /** No crewmate could use a secret kept here (docs/secrets.md, "On a computer that cannot confirm you"). */
  // i18n-exempt: served to the asking agent, which reads English
  cannotConfirm: `Nothing was asked: ${CANNOT_CONFIRM}, so no crewmate could use a secret kept there. ${REPORT_IT}`,
  /** A task on a computer that runs work whose command takes uses but no ask (no `secret-asks-elsewhere`). */
  notHere:
    "Asking to keep a secret is not offered on this computer, so nothing was asked. Name the secret and its place in your report so the first mate can ask for it.",
  cannotRead:
    "Secrets storage cannot be read now, so the secret this replaces could not be named. Nothing was asked; ask again later.",
  noSuchSecret: "That reference names no secret the captain added. List them, then ask again.",
  cancelled: "The asker withdrew it.",
  closed: "The task that asked has closed.",
} as const;

/** What a give answers beside its state (docs/secrets.md, "Handing a kept secret to a connection"): host words, never a program's output. */
export const SECRET_GIVE_COMMAND_WORDS = {
  // i18n-exempt: served to the asking agent, which reads English
  waiting:
    "Infinitary's own card asks the captain to allow it. End the turn: whether it was given reaches this task once through its inbox. You never receive the value.",
  // i18n-exempt: served to the asking agent, which reads English
  waitingFirstMate:
    "Infinitary's own card asks the captain to allow it; emit none. You hear once whether it was given, never the value.",
  /** A computer that runs work whose app or home carries no give (no `secret-gives-elsewhere`). */
  // i18n-exempt: served to the asking agent, which reads English
  notHere:
    "Giving a kept secret to a connection is not offered from this computer: an Infinitary here or on the computer that keeps Secrets is on an older version. Nothing was asked. Name the secret, the connection and the variable in your report so the first mate can ask.",
  /** A home that hands secrets to program connections alone (no `secret-give-places`). */
  // i18n-exempt: served to the asking agent, which reads English
  placesNotThere:
    "The computer that keeps Secrets is on an older version that gives a secret only to a connection that runs a program. Nothing was asked. Say in your report that the captain must update it before a key can go to that place.",
  // i18n-exempt: served to the asking agent, which reads English
  refused: {
    secret: `That reference names no secret the captain added. Run \`${SECRETS_COMMAND}\` to list them, then ask with a new id.`,
    connection:
      "No connection by that name can be used here, so nothing was asked. Name one from the integrations list, by its reference when two share a name, then ask with a new id.",
    "not-a-program":
      "That connection runs no program on this computer, so no variable can hold a key. Name one that runs a program, then ask with a new id.",
    variable:
      "That variable cannot hold a key: name one the program reads, in letters, digits and underscores, not starting with a digit, and none that steers the system or the program's start, such as PATH, HOME or NODE_OPTIONS.",
    policy:
      "The organization's policy does not allow that program, so nothing was asked. Name one it allows with a new id, or say so in your report.",
    name: "The new connection cannot take that name, which is in use or kept by the app. Choose another, or leave runs off to give the secret to the connection that has it, then ask with a new id.",
    runs: "That program line cannot take a key, so nothing was asked. For a new connection, runs is its program and arguments on one line that no shell reads, with no NAME=value word but PATH: the secret goes in by its variable. A saved connection's line still holds a value beside its program, which moves to Secrets once Secrets is unlocked. Then ask with a new id.",
    // The place's own words say what it takes; these stand only when it gives none.
    place: "That place takes no key as asked, so nothing was asked. Name another with a new id.",
    never:
      "A saved decision never gives this secret, so nothing was asked. Say so in your report when the work needs it.",
    id: "This id was already used for another give. Ask with a new id.",
    "cannot-confirm": `Nothing was asked: ${CANNOT_CONFIRM}. ${REPORT_IT}`,
    "not-offered":
      "Giving a kept secret to a connection is not offered on this computer, so nothing was asked. Say so in your report.",
    unavailable:
      "Secrets cannot be read now, or the connection just changed, so nothing was asked. Ask again later with a new id.",
  },
} as const;

/**
 * What `status <id>` answers when it finds no use, ask or bring by that id
 * (docs/secrets.md, "Current command seam"): host words, so an unknown id
 * never reads as Secrets being down.
 */
export const SECRETS_STATUS_WORDS = {
  // i18n-exempt: served to the asking agent, which reads English
  unknown:
    "This task made no use, ask, bring or give with that id, so there is nothing to read. Check the id it was made with. An ask, bring or give that ended before the app last restarted is not remembered: its outcome reached this task's inbox once.",
  /** A computer whose home answers asks but no status read of one (no `secret-ask-status`). */
  // i18n-exempt: served to the asking agent, which reads English
  askNotRead:
    "This task made no use or bring with that id. An ask's state cannot be read from this computer: the computer that keeps Secrets is on an older version. If it is an ask, whether it was kept, and its reference, reach this task's inbox once.",
} as const;

/**
 * A bring's flags, read alike by its command and by the crewmate's command
 * tool under a sandbox policy, which refuses a bring whose source runs a
 * program (`crewCommandTool`).
 */
export const SECRET_BRING_FLAGS = {
  "--from": "value",
  "--reason": "value",
  "--id": "value",
} as const;

/**
 * What a bring answers beside its state (docs/secrets.md, "Bringing secrets
 * from another tool"): host words, never a source's output.
 */
export const SECRET_BRING_WORDS = {
  waiting:
    "Infinitary's own card asks the captain to bring them. End the turn: what was kept, by name and reference, reaches this task once through its inbox. You never receive a value.",
  notOffered:
    "Secrets is not offered on this computer, so nothing was asked. Say so in your report.",
  /** No crewmate could use what a bring keeps (docs/secrets.md, "On a computer that cannot confirm you"). */
  // i18n-exempt: served to the asking agent, which reads English
  cannotConfirm: `Nothing was asked: ${CANNOT_CONFIRM}, so no crewmate could use what a bring keeps. ${REPORT_IT}`,
  /** A task on a computer that runs work whose app or home cannot carry a bring (no `secret-brings-elsewhere`). */
  notHere:
    "Bringing secrets is offered only to a task on the computer that keeps them, so nothing was asked. Name the tool and the secrets in your report so the first mate can start a task there.",
  cannotRead:
    "Secrets storage cannot be read now, so nothing was asked. Say so in your report, or ask again later.",
  noSuchSecret:
    "A reference this replaces names no secret the captain added. List them, then ask again.",
  refused: {
    folder:
      "The folder could not be found. Name an absolute folder that exists, then ask with a new --id.",
    program:
      "The program was not found: no file at that path from the folder, and no program by that name on the search path. Name it by its path, then ask with a new --id.",
    interpreter:
      "The script's #! line names no interpreter that could be checked. Name the interpreter as the program, then ask with a new --id.",
    file: "The file could not be read: name an absolute path to a file that exists and is not larger than 8 MB, then ask with a new --id.",
  },
  /** A key a page shows (docs/secrets.md, "Bringing a key a website shows"), where no task browser runs. */
  // i18n-exempt: served to the asking agent, which reads English
  pagesNotHere:
    "This task has no browser of its own on this computer, so no page's key can be brought and nothing was asked. Say so in your report.",
  /** A page's key on a computer that runs work whose home does not list `secret-bring-pages`. */
  // i18n-exempt: served to the asking agent, which reads English
  pagesNotThere:
    "The computer that keeps Secrets runs an older Infinitary that cannot take a key a page shows from this computer, so nothing was asked. Name the site and the key in your report, or ask the captain on a card to keep it.",
  // i18n-exempt: served to the asking agent, which reads English
  pageUnread:
    "The page could not be read, so nothing was asked. Take a fresh look, then ask again.",
  failed:
    "The tool's command ended with an error, so nothing was kept. Only its exit code is known; its output and error output were not kept.",
  invalidJson:
    "The source did not give one JSON object with unambiguous named fields, so nothing was kept.",
  unlockUnavailable:
    "The unlock keys could not be approved for this program, so nothing was asked. Check the references and use only a trusted program with no file arguments.",
  unlockFailed:
    "The unlock run did not finish, so nothing was kept. The program output was not kept.",
  tooLarge: "The tool printed more than 8 MB, so it was stopped and nothing was kept.",
  /** A phone's or Mac's signed approval of the unlock that did not pass the home's check. */
  // i18n-exempt: served to the asking agent, which reads English
  unlockNotApproved:
    "The approval sent with Bring did not pass, so the program did not run and nothing was kept.",
  /** A bring with kept keys from a computer that runs work whose home does not list `secret-bring-uses-elsewhere`. */
  // i18n-exempt: served to the asking agent, which reads English
  usesNotThere:
    "The computer that keeps Secrets runs an older Infinitary that cannot hand unlock keys (uses) to a program on this computer, so nothing was asked. Bring without uses, or name the tool and the secrets in your report so the first mate can start a task on the computer that keeps Secrets.",
  /** The computer that runs work did not run the source and send what it read within the bring's lifetime. */
  // i18n-exempt: served to the asking agent, which reads English
  unreached:
    "The computer that runs this task did not send what it read in time, so nothing was kept.",
  cancelled: "The asker withdrew it.",
  closed: "The task that asked has closed.",
  /** Its conversation on that computer closed or restarted before the press. */
  // i18n-exempt: served to the asking agent, which reads English
  gone: "This task's conversation on its computer ended, so nothing was kept.",
} as const;

/**
 * The honest retry's wakes: a crewmate's turn failing at its provider,
 * still failing, answering again, and a provider cutting the crew off and
 * coming back.
 *
 * The wake envelope, `renderWake` and `WAKE_WORDS`, the map of every
 * kind's words, are in `wakes.ts`.
 */

import type { CutOffClass } from "@shared/authFailure";
import type { ReplyRefused } from "@shared/customReplyRules";
import type { Slot } from "@shared/modelSlots";
import { formatDurationShort } from "@shared/quotaSignals";
import { seatTool } from "../axi/appToolWords";
import { formatServedLocalTime } from "../prompts/timeZone";
import type { KindWords, TypedWake, WakeFacts, WakeTask } from "./wakes";

/** What a spent allowance's wake says of one task it pauses (`CrewRenewals.spentMove`). */
export type SpentMove = {
  /** The task's key, which update_task takes. */
  key: string;
  /** The level it runs at, which the move keeps; absent when its record names none. */
  level?: Slot;
  /** The model `unstick` move carries it on with now; absent when no model at its level can take it. */
  moveTo?: string;
  /** The captain chose Wait on the card for this allowance at the task's level. */
  captainWaits?: true;
  /** The model the captain named for the task, which a move leaves. */
  captainModel?: string;
};

/** The facts of the honest retry's and the cut-off wakes. */
export type OutageFacts =
  | ({
      kind: "claude-disconnected";
    } & import("../accounts/claudeAccountCardsHost").ClaudeDisconnect)
  | {
      /** The honest retry: an outage's first provider failure on a lane with guidance. */
      kind: "outage-failed";
      task: WakeTask;
      crewmate: string;
      /** The provider's error, already capped for a wake. */
      error: string;
      /** The server's own reason beside `error` (`serverReasonWords`). */
      serverReason?: string;
      /** The headline of the report the turn made before it failed, kept on the record (INF-3165). */
      keptReport?: string;
      /** For a provider refusal: the other open tasks on the same account (`sameAccountWords`). */
      sameAccount?: WakeTask[];
      /**
       * The failure is the plan's allowance running out (`isSpentAllowance`):
       * it waits for the reset, so no still-down wake follows.
       */
      spentAllowance?: true;
      /** For a lost connection: the computer and its other open tasks (`sameComputerWords`). */
      sameComputer?: SameComputer;
    }
  | {
      /** The honest retry: the lane is still failing fifteen minutes into its outage. */
      kind: "outage-still-down";
      task: WakeTask;
      /** The live crewmate's name; absent when no runtime holds the task. */
      crewmate?: string;
      /** The task's key (or id), naming the crewmate when no runtime does. */
      key: string;
      /** When the outage began: its lane's earliest `failing_since`. */
      since: number;
      downMs: number;
      failures: number;
    }
  | {
      /**
       * Stuck at its provider (docs/inbox.md, "Stuck at its provider"): the
       * same refusal `refusals` times in a row, so the host stopped
       * retrying and keeps the guidance until the first mate answers.
       */
      kind: "provider-stuck";
      task: WakeTask;
      crewmate: string;
      /** The task's key, which update_task takes. */
      key: string;
      /** The provider's words, already capped for a wake. */
      error: string;
      /** The server's own reason beside `error` (`serverReasonWords`). */
      serverReason?: string;
      /** The app itself refused what the model sent, by this rule; absent when the provider refused the request. */
      replyRefused?: ReplyRefused;
      /** When its outage began. */
      since: number;
      refusals: number;
      /** The model the app would move it to, when one serves; absent when no move can work. */
      moveTo?: string;
      /** The provider that refused it, as the captain names it. */
      provider?: string;
    }
  | {
      /**
       * Held after the app stopped under its turn (docs/inbox.md, "A turn
       * the app stops under twice"): `crashes` unexpected ends in a row while
       * its turn ran, so the host stopped running it and keeps the guidance
       * until the first mate answers. Once per hold.
       */
      kind: "crash-held";
      task: WakeTask;
      /** The live crewmate's name; absent when no runtime holds the task, as at boot. */
      crewmate?: string;
      /** The task's key, which update_task takes. */
      key: string;
      /** When the lane was held. */
      since: number;
      crashes: number;
      /** The computer that runs work it ran on, as the captain names it; absent for this one. */
      computer?: string;
      /** The model the app would move it to, when one serves; absent when no move can work. */
      moveTo?: string;
      /** The provider it is on, as the captain names it. */
      provider?: string;
    }
  | {
      /** The honest retry: the provider answered after two or more failures. */
      kind: "outage-recovered";
      task: WakeTask;
      crewmate: string;
      failures: number;
    }
  | {
      /**
       * A typed cut-off stands on an account (the cut-off contract): the
       * crewmates on it wait, their guidance kept. Once per cut-off.
       */
      kind: "provider-cut-off";
      /** The provider as the captain names it (the catalog's name). */
      provider: string;
      class: CutOffClass;
      /** When the cut-off began, epoch ms: what makes two cut-offs two facts. */
      since: number;
      /** When a spent allowance returns, epoch ms (`no_headroom` only). */
      resetsAt?: number;
      /** How long that was away when the wake went out, in ms. */
      waitMs?: number;
      /**
       * The one model held for usage credits, while the plan serves the
       * account's others (docs/quota.md, "A hold on one model").
       */
      model?: string;
      /**
       * The model group whose own spent limit holds `model`, as the provider
       * names it, when that and not usage credits is what is spent.
       */
      limit?: string;
      /**
       * The open tasks on the account, or on the held model, that wait; for
       * a spent allowance each with the move it can make.
       */
      tasks: (WakeTask & Partial<SpentMove>)[];
      /**
       * The open tasks on the account that move by themselves, between
       * turns, to another account its project may use (docs/claude-client.md,
       * "Moving work between Claude accounts"); absent, none.
       */
      moving?: WakeTask[];
    }
  | {
      /**
       * A computer's lost connection to the provider is over (docs/inbox.md,
       * "A computer that cannot reach the provider"): a turn there went
       * through. Once per outage, for every crewmate that failed during it.
       */
      kind: "connection-back";
      /** The task whose turn went through. */
      task: WakeTask;
      crewmate: string;
      /** The computer, as the captain names it; the first mate's own reads "this computer". */
      computer?: string;
      /** The other tasks that failed during the outage whose kept guidance goes out now. */
      wentOn: WakeTask[];
    }
  | {
      /** The cut-off the Firstmate heard about ended: the account serves again. */
      kind: "provider-back";
      provider: string;
      /** When the cut-off it ends began, epoch ms. */
      since: number;
      /** The held model that serves again, when the cut-off held one model. */
      model?: string;
      /** The open tasks on the account, whose kept guidance goes out now. */
      tasks: WakeTask[];
    };

/** The computer a lost connection stands on, and the other open tasks there. */
export type SameComputer = {
  /** The computer, as the captain names it; the first mate's own reads "this computer". */
  computer?: string;
  tasks: WakeTask[];
};

export function outageFailedWake(
  task: WakeTask & { crewmate: string },
  error: string,
  keptReport?: string,
  sameAccount?: readonly WakeTask[],
  serverReason?: string,
  options: { spentAllowance?: boolean; sameComputer?: SameComputer } = {},
): TypedWake {
  return {
    facts: {
      kind: "outage-failed",
      task: { id: task.id, title: task.title },
      crewmate: task.crewmate,
      error,
      ...(serverReason ? { serverReason } : {}),
      ...(keptReport ? { keptReport } : {}),
      ...(sameAccount ? { sameAccount: sameAccount.map(({ id, title }) => ({ id, title })) } : {}),
      ...(options.spentAllowance ? { spentAllowance: true as const } : {}),
      ...(options.sameComputer ? { sameComputer: options.sameComputer } : {}),
    },
  };
}

export function connectionBackWake(
  task: WakeTask & { crewmate: string },
  computer: string | undefined,
  wentOn: readonly WakeTask[],
): TypedWake {
  return {
    facts: {
      kind: "connection-back",
      task: { id: task.id, title: task.title },
      crewmate: task.crewmate,
      ...(computer ? { computer } : {}),
      wentOn: wentOn.map(({ id, title }) => ({ id, title })),
    },
  };
}

/** The computer a lost connection's wakes name: the first mate's own reads as this one. */
function computerWords(computer: string | undefined): string {
  // i18n-exempt: served to the first mate, never shown to a person
  return computer ?? "this computer";
}

/**
 * What a lost connection's first wake says of its computer (docs/inbox.md,
 * "A computer that cannot reach the provider"): the other open tasks there,
 * that a failure to reach the provider there wakes nobody again, and how the
 * end is heard. Empty for a failure of another class.
 */
export function sameComputerWords(sameComputer: SameComputer | undefined): string {
  if (!sameComputer) return "";
  const where = computerWords(sameComputer.computer);
  const others =
    sameComputer.tasks.length > 0
      ? // i18n-exempt: served to the first mate, never shown to a person
        `The other open crewmates there wait on it too: ${tasksText(sameComputer.tasks)}.`
      : // i18n-exempt: served to the first mate, never shown to a person
        "No other open crewmate runs there.";
  // i18n-exempt: served to the first mate, never shown to a person
  return ` ${capitalized(where)} could not reach the provider. ${others} Until a turn there goes through, a crewmate's turn there that fails to reach the provider wakes you no more, and each failure stays on its task's timeline; the first turn there that goes through wakes you once, naming the crewmates that go on.`;
}

function capitalized(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The server's own reason for a refused request, quoted beside the failure's
 * words (docs/custom-api.md, "P1: guarded transport"): the first mate reads
 * what to change, such as thinking bound to an earlier conversation. Empty
 * when the server gave none.
 */
export function serverReasonWords(serverReason: string | undefined): string {
  // i18n-exempt: served to the first mate, never shown to a person
  return serverReason ? ` The server's reason: "${serverReason}".` : "";
}

/**
 * What a provider refusal's wake says of the account it met (docs/inbox.md,
 * "The same refusal on one account"): the other open tasks on it, that a
 * refusal in the same words there wakes nobody again, and what an account
 * refusal asks of the first mate. Empty for a failure that is no refusal.
 */
export function sameAccountWords(sameAccount: readonly WakeTask[] | undefined): string {
  if (!sameAccount) return "";
  const others =
    sameAccount.length > 0
      ? `The same account serves ${tasksText(sameAccount)}.`
      : "No other open task uses the same account.";
  return ` The provider refused the request. ${others} You are not woken again for a refusal in these words on this account until a turn on it goes through, and a crewmate on it that stops retrying in these words is not told separately. If the refusal is about the account rather than this request, such as new terms only the captain can accept, ask the captain once and name every crewmate on the account; a steer sends a waiting crewmate's guidance again at once.`;
}

/**
 * What a failed turn's wake says of the report it made before it failed
 * (INF-3165): kept on the record, not counted, and named to the crewmate
 * on its next turn. Empty when it made none.
 */
export function keptReportWords(keptReport: string | undefined): string {
  return keptReport
    ? ` Before it failed, the crewmate reported "${keptReport}": the host kept that report on the task's record, but it did not count as the turn's result. The crewmate's next turn names it and asks it to check what already took effect and report again, so do not ask it to redo the work.`
    : "";
}

/** The name the still-down wake goes out once for: the outage, by when it began. */
export function stillDownOnce(since: number): string {
  return `outage-still-down:${since}`;
}

export function stillDownWake(
  task: WakeTask & { key: string; crewmate?: string },
  outage: { since: number; failures: number },
  now: number,
): TypedWake {
  return {
    facts: {
      kind: "outage-still-down",
      task: { id: task.id, title: task.title },
      ...(task.crewmate ? { crewmate: task.crewmate } : {}),
      key: task.key,
      since: outage.since,
      downMs: now - outage.since,
      failures: outage.failures,
    },
    once: stillDownOnce(outage.since),
  };
}

export function stuckWake(
  task: WakeTask & { key: string; crewmate: string },
  stuck: {
    error: string;
    serverReason?: string;
    replyRefused?: ReplyRefused;
    since: number;
    refusals: number;
    moveTo?: string;
    provider?: string;
  },
): TypedWake {
  return {
    facts: {
      kind: "provider-stuck",
      task: { id: task.id, title: task.title },
      crewmate: task.crewmate,
      key: task.key,
      error: stuck.error,
      ...(stuck.serverReason ? { serverReason: stuck.serverReason } : {}),
      ...(stuck.replyRefused ? { replyRefused: stuck.replyRefused } : {}),
      since: stuck.since,
      refusals: stuck.refusals,
      ...(stuck.moveTo ? { moveTo: stuck.moveTo } : {}),
      ...(stuck.provider ? { provider: stuck.provider } : {}),
    },
  };
}

/**
 * The words every `crash-held` wake carries, which say what held the lane;
 * a journey finds the wake by them.
 */
// i18n-exempt: served to the first mate, never shown to a person
export const CRASH_HELD_WORDS = "stopped unexpectedly twice in a row while its turn ran";

/** The name the crash-held wake goes out once for: the hold, by when it began. */
export function crashHeldOnce(since: number): string {
  return `crash-held:${since}`;
}

export function crashHeldWake(
  task: WakeTask & { key: string; crewmate?: string },
  held: { since: number; crashes: number; computer?: string; moveTo?: string; provider?: string },
): TypedWake {
  return {
    facts: {
      kind: "crash-held",
      task: { id: task.id, title: task.title },
      ...(task.crewmate ? { crewmate: task.crewmate } : {}),
      key: task.key,
      since: held.since,
      crashes: held.crashes,
      ...(held.computer ? { computer: held.computer } : {}),
      ...(held.moveTo ? { moveTo: held.moveTo } : {}),
      ...(held.provider ? { provider: held.provider } : {}),
    },
    once: crashHeldOnce(held.since),
  };
}

export function recoveredWake(task: WakeTask & { crewmate: string }, failures: number): TypedWake {
  return {
    facts: {
      kind: "outage-recovered",
      task: { id: task.id, title: task.title },
      crewmate: task.crewmate,
      failures,
    },
  };
}

/** What every cut-off wake's once-name starts with, so the names can be read back. */
export const CUT_OFF_ONCE_PREFIX = "cut-off:";

/**
 * The name the cut-off wake goes out once for: the hold, by its key (an
 * account id, or a `modelHoldKey` for one model) and when it began.
 */
export function cutOffOnce(holdKey: string, since: number): string {
  return `${CUT_OFF_ONCE_PREFIX}${holdKey}:${since}`;
}

/** The name the back wake goes out once for: the hold it ends, keyed as `cutOffOnce`. */
export function providerBackOnce(holdKey: string, since: number): string {
  return `provider-back:${holdKey}:${since}`;
}

/**
 * The key a hold on one model goes out once under, in place of the account
 * id: `#` appears in no account id or model id, and the once-names split on
 * their last `:`, so a model id may hold one.
 */
export function modelHoldKey(accountId: string, model: string): string {
  return `${accountId}#${model}`;
}

/** The account and model a `modelHoldKey` names; undefined for an account's own key. */
export function heldModelOf(key: string): { accountId: string; model: string } | undefined {
  const split = key.indexOf("#");
  return split > 0 ? { accountId: key.slice(0, split), model: key.slice(split + 1) } : undefined;
}

export function providerCutOffWake(
  account: { id: string; provider: string; model?: string; limit?: string },
  cutOff: { class: CutOffClass; since: number; resetsAt?: number },
  tasks: readonly WakeTask[],
  options: {
    /** Whether a task moves by itself to another account: named as moving, not waiting. */
    movesByItself?: (task: WakeTask) => boolean;
    /** The move each waiting task can make, by task id. */
    spentMoves?: ReadonlyMap<string, SpentMove>;
    now?: number;
  } = {},
): TypedWake {
  const { movesByItself: moves = () => false, spentMoves, now } = options;
  const moving = tasks.filter(moves);
  return {
    facts: {
      kind: "provider-cut-off",
      provider: account.provider,
      class: cutOff.class,
      since: cutOff.since,
      ...(cutOff.class === "no_headroom" && cutOff.resetsAt !== undefined
        ? {
            resetsAt: cutOff.resetsAt,
            ...(now !== undefined ? { waitMs: Math.max(0, cutOff.resetsAt - now) } : {}),
          }
        : {}),
      ...(account.model ? { model: account.model } : {}),
      ...(account.model && account.limit !== undefined ? { limit: account.limit } : {}),
      tasks: tasks
        .filter((task) => !moves(task))
        .map((task) => ({ id: task.id, title: task.title, ...spentMoves?.get(task.id) })),
      ...(moving.length > 0
        ? { moving: moving.map((task) => ({ id: task.id, title: task.title })) }
        : {}),
    },
    once: cutOffOnce(
      account.model ? modelHoldKey(account.id, account.model) : account.id,
      cutOff.since,
    ),
  };
}

export function providerBackWake(
  account: { id: string; provider: string; model?: string },
  since: number,
  tasks: readonly WakeTask[],
): TypedWake {
  return {
    facts: {
      kind: "provider-back",
      provider: account.provider,
      since,
      ...(account.model ? { model: account.model } : {}),
      tasks: tasks.map((task) => ({ id: task.id, title: task.title })),
    },
    once: providerBackOnce(
      account.model ? modelHoldKey(account.id, account.model) : account.id,
      since,
    ),
  };
}

/**
 * The tasks on a spent account that move by themselves: the first mate
 * hears that they go on elsewhere, so it files no follow-up for them.
 */
function movingWords(facts: Pick<CutOffFacts, "provider" | "moving">): string {
  const moving = facts.moving ?? [];
  if (moving.length === 0) return "";
  const one = moving.length === 1;
  // i18n-exempt: served to the first mate, never shown to a person
  return ` ${one ? "This task moves by itself" : "These tasks move by themselves"} when ${one ? "its" : "each"} turn ends, with ${one ? "its" : "their"} conversation, to another ${facts.provider} account its project may use, with room, and ${one ? "its" : "each"} timeline names the move: ${tasksText(moving)}. Spawn no follow-up for ${one ? "it" : "them"}.`;
}

function tasksText(tasks: readonly WakeTask[]): string {
  return tasks.map((task) => `task ${task.id} "${task.title}"`).join(", ");
}

/** The tasks a cut-off pauses, each with the move it can make when a spent allowance read one. */
function pausedText(tasks: CutOffFacts["tasks"]): string {
  return tasks
    .map((task) => {
      if (!task.key) return tasksText([task]);
      // i18n-exempt: served to the first mate, never shown to a person
      const notes = [
        `${task.key}${task.level ? `, ${task.level} work` : ""}`,
        task.moveTo
          ? `unstick move carries it on with ${task.moveTo}`
          : "no model found that can take it now",
        ...(task.captainWaits ? ["the captain chose Wait on this allowance's card"] : []),
        ...(task.captainModel ? [`the captain named its model, ${task.captainModel}`] : []),
      ];
      return `${tasksText([task])} (${notes.join("; ")})`;
    })
    .join(", ");
}

/**
 * What the first mate can do for the crewmates a cut-off pauses. A spent
 * allowance comes back by itself, so its words give the goal and what weighs
 * on it, and leave to the first mate how long a wait is too long.
 */
function pausedWays(cutOff: CutOffClass): string {
  if (cutOff !== "no_headroom")
    // i18n-exempt: served to the first mate, never shown to a person
    return "Nothing moves a crewmate to another model on its own: to go on sooner, spawn a follow-up on another model.";
  // i18n-exempt: served to the first mate, never shown to a person
  return `Nothing moves a crewmate to another model on its own; that is yours to weigh, task by task, and the goal is that its work goes on. When the wait is long for that work and a model is named for it, ${seatTool("update_task")} its key unstick move carries it on in place, at its level, with its branch, working copy and record. When the reset is near, waiting can cost less than a change of model, which may start its conversation over. The captain's own choices come first: a standing direction to wait, or their Wait on the card for this allowance, already answers for the task, so it waits and you do not ask them again. Ask them first when a direction says to ask, or when the wait is long and they named the task's model. A task with no model named here waits for the reset.`;
}

type CutOffFacts = Extract<WakeFacts, { kind: "provider-cut-off" }>;

export function cutOffOpening(
  facts: Pick<CutOffFacts, "class" | "provider" | "model" | "limit">,
): string {
  if (facts.model && facts.limit !== undefined)
    // i18n-exempt: served to the first mate, never shown to a person
    return `${facts.provider}'s own limit for its ${facts.limit} group, which ${facts.model} is in, is used up, so the crewmates on that group's models are paused while its other models serve`;
  return facts.model
    ? // i18n-exempt: served to the first mate, never shown to a person
      `${facts.provider} needs usage credits for ${facts.model}, and they are used up, so the crewmates on that model are paused while its other models serve`
    : `${cutOffCause(facts)}, so the crewmates on it are paused`;
}

export function providerBackOpening(provider: string, model?: string): string {
  return model
    ? // i18n-exempt: served to the first mate, never shown to a person
      `${backAgain(provider, model)}, so the crewmates paused on it go on`
    : `${provider} is answering again, so the crewmates paused on it go on`;
}

function backAgain(provider: string, model: string): string {
  // i18n-exempt: served to the first mate, never shown to a person
  return `${provider} serves ${model} again`;
}

function cutOffCause(facts: Pick<CutOffFacts, "class" | "provider">): string {
  switch (facts.class) {
    case "refused":
      return `${facts.provider} is refusing this sign-in`;
    case "signed_out":
      return `${facts.provider} needs the captain to sign in again`;
    case "no_headroom":
      return `${facts.provider} has used up this plan's allowance`;
  }
}

/** When a spent allowance resets, and how long that was away when the wake went out. */
function resetText(facts: Pick<CutOffFacts, "resetsAt" | "waitMs">, timeZone?: string): string {
  if (facts.resetsAt === undefined) return "";
  const away =
    facts.waitMs !== undefined ? `, ${formatDurationShort(facts.waitMs)} after this notice` : "";
  // i18n-exempt: served to the first mate, never shown to a person
  return ` at ${formatServedLocalTime(facts.resetsAt, timeZone)}${away}`;
}

/**
 * When the host asks the account again: only when a fact changes, never on
 * a timer (the cut-off contract). A fresh sign-in into the same account is
 * not such a fact for a refusal.
 */
function cutOffWayBack(facts: CutOffFacts, timeZone?: string): string {
  switch (facts.class) {
    case "refused":
      return `until a different ${facts.provider} account is signed in, its app is updated, or the captain asks to try again`;
    case "signed_out":
      return "until the captain signs in again";
    case "no_headroom":
      if (facts.model)
        // i18n-exempt: served to the first mate, never shown to a person
        return `until a reading shows ${facts.limit !== undefined ? "room in that limit" : "usage credits"} again or it resets${resetText(facts, timeZone)}`;
      return `before it resets${resetText(facts, timeZone)}`;
  }
}

/** Who refused a stuck lane's turn, how often and in which words. A custom reply's words name the app's own rule, so they never blame the provider. */
function stuckCause(facts: Extract<OutageFacts, { kind: "provider-stuck" }>): string {
  const since = new Date(facts.since).toISOString();
  if (facts.replyRefused?.conversation)
    // i18n-exempt: served to the first mate, never shown to a person
    return `on its custom connection: the app itself refuses to send its conversation, since ${since}: ${facts.error} No later try in that conversation can pass, so new words would meet it too.`;
  if (facts.replyRefused) {
    // i18n-exempt: served to the first mate, never shown to a person
    const often =
      facts.refusals > 1 ? `${facts.refusals} times in a row since ${since}` : `at ${since}`;
    // i18n-exempt: served to the first mate, never shown to a person
    return `on its custom connection: the app itself refused its model's reply by one rule, ${often}: ${facts.error}`;
  }
  // i18n-exempt: served to the first mate, never shown to a person
  return `at its provider: the provider refused its request the same way ${facts.refusals} times in a row since ${since}: ${facts.error}.${serverReasonWords(facts.serverReason)}`;
}

export const OUTAGE_WORDS: KindWords<OutageFacts> = {
  // i18n-exempt: served to the first mate, never shown to a person
  "claude-disconnected": ({ label, moving, remaining }) =>
    `[fm-op] The captain disconnected the Claude account ${label} on purpose. Do not ask them to sign back in.` +
    (moving.length
      ? ` The host moved or queued these tasks for another allowed Claude account and retries any interrupted turn automatically: ${moving.join(", ")}. Do not resend their guidance.`
      : "") +
    (remaining.length
      ? ` These tasks did not move: ${remaining.join(", ")}. Check which accounts their projects can use.`
      : ""),
  // i18n-exempt: served to the first mate, never shown to a person
  "outage-failed": (facts) =>
    `[fm-op] ${facts.crewmate}'s turn on task ${facts.task.id} "${facts.task.title}" failed at the provider: ${facts.error}.${serverReasonWords(facts.serverReason)}${keptReportWords(facts.keptReport)}${sameAccountWords(facts.sameAccount)}${sameComputerWords(facts.sameComputer)} Nothing was set aside: the host keeps its guidance and retries it on its own, backing off to every 15 minutes, so do not resend it. ${facts.spentAllowance ? "Its plan's allowance ran out and comes back when it resets, so you will hear when it answers again, not while it waits." : "You will hear when it answers again, and if it is still failing in 15 minutes."} You can still steer or interrupt it.`,
  "outage-still-down": (facts) =>
    `[fm-op] ${facts.crewmate ?? `the crewmate on ${facts.key}`} on task ${facts.task.id} "${facts.task.title}" is still failing at the provider after ${Math.round(facts.downMs / 60_000)} minutes and ${facts.failures} tries. Its guidance is kept and retried every 15 minutes until the provider answers; nothing is lost. You can steer or interrupt it, or wait.`,
  // i18n-exempt: served to the first mate, never shown to a person
  "provider-stuck": (facts) =>
    `[fm-op] ${facts.crewmate} on task ${facts.task.id} "${facts.task.title}" is stuck ${stuckCause(facts)} The host stopped retrying and keeps its guidance; nothing is lost. Answer it one way: ${facts.replyRefused?.conversation ? "" : `${seatTool("steer_crewmate")} with new words; `}${seatTool("update_task")} task ${facts.key} unstick restart, to continue in a fresh conversation from its brief and record${facts.moveTo ? `; or ${seatTool("update_task")} task ${facts.key} unstick move, to move it to ${facts.moveTo}${facts.provider ? ` off ${facts.provider}` : ""}` : ""}. If the answer meets the same refusal, you hear at once. Until you answer it counts as idle.`,
  // i18n-exempt: served to the first mate, never shown to a person
  "crash-held": (facts) =>
    `[fm-op] ${facts.crewmate ?? `The crewmate on ${facts.key}`} on task ${facts.task.id} "${facts.task.title}" is held: ${facts.computer ?? "the app"} ${CRASH_HELD_WORDS}, so its turn may be what takes it down, such as a build or test that uses up the computer's memory. The host stopped running that turn and keeps its guidance; nothing is lost, and the other crewmates carry on. Answer it one way: ${seatTool("steer_crewmate")} with new words that avoid what brought it down; ${seatTool("update_task")} task ${facts.key} unstick restart, to continue in a fresh conversation from its brief and record${facts.moveTo ? `; or ${seatTool("update_task")} task ${facts.key} unstick move, to move it to ${facts.moveTo}${facts.provider ? ` off ${facts.provider}` : ""}` : ""}. If ${facts.computer ?? "the app"} stops under its turn again before a turn ends, you hear again. Until you answer it counts as idle.`,
  "outage-recovered": (facts) =>
    `[fm-op] ${facts.crewmate} on task ${facts.task.id} "${facts.task.title}" is answering again after ${facts.failures} failed tries at the provider; its guidance went through.`,
  // i18n-exempt: served to the first mate, never shown to a person
  "connection-back": (facts) =>
    `[fm-op] ${facts.crewmate} on task ${facts.task.id} "${facts.task.title}" reached the provider again from ${computerWords(facts.computer)}, so its lost connection is over.${
      facts.wentOn.length > 0
        ? // i18n-exempt: served to the first mate, never shown to a person
          ` The kept guidance of the other crewmates that failed there goes out now: ${tasksText(facts.wentOn)}.`
        : ""
    }${facts.wentOn.length > 0 ? " Their own recoveries wake you no more." : ""} A failure to reach the provider there wakes you again.`,
  "provider-cut-off": (facts, _wake, options) =>
    (facts.tasks.length > 0 || !facts.moving?.length
      ? `[fm-op] ${cutOffOpening(facts)}: ${pausedText(facts.tasks)}. Their guidance is kept, and nothing is sent to ${facts.model ?? facts.provider} ${cutOffWayBack(facts, options?.timeZone)}; you will hear when it answers again. ${pausedWays(facts.class)}`
      : `[fm-op] ${cutOffCause(facts)}.`) + movingWords(facts),
  "provider-back": (facts) =>
    facts.tasks.length > 0
      ? `[fm-op] ${providerBackOpening(facts.provider, facts.model)}: ${tasksText(facts.tasks)}. Their kept guidance goes out now.`
      : // i18n-exempt: served to the first mate, never shown to a person
        `[fm-op] ${facts.model ? backAgain(facts.provider, facts.model) : `${facts.provider} is answering again`}; no crewmate is left waiting on it.`,
};

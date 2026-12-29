import type { ReplyRefused } from "@shared/customReplyRules";
import { englishOf, said } from "@shared/i18n/said";
import { capWithOverflow } from "../overflow";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import { CONTEXT_CONTINUE_TEXT } from "./noticeWakes";
import { crashHeldWake, type SpentMove, stuckWake } from "./outageWakes";
import { crewRefusedCard } from "./refusedAccounts";
import { ModelWaitError, NotAcceptedError, OpenedNothingError } from "./taskMoves";

export { CONTEXT_CONTINUE_TEXT };

/** The task's timeline line when a new conversation replaces one over the model's context limit. */
const CONTEXT_RENEWED_NOTE = said("recordNoteCrewContextRenewed");

/**
 * A crewmate's conversation let go for a fresh one (docs/inbox.md, "Stuck at
 * its provider"; docs/firstmate-runaway-hardening.md, "Conversation length"):
 * the first mate told once of a task stuck at its provider, its `unstick`
 * answer, and a conversation over the model's context limit renewed so the
 * task carries on. The fresh conversation's turn runs through `CrewTurns`;
 * shares the crew's state through `CrewCore`.
 */
export class CrewRenewals {
  constructor(private readonly core: CrewCore) {}

  /**
   * A task stuck at its provider (docs/inbox.md, "Stuck at its provider"):
   * the first mate hears it once, with the refusal, how many times and
   * since when, and only the ways that can work - another model is named
   * only when the app has one to move it to.
   */
  async tellStuck(
    task: TaskRuntime,
    error: string,
    since: number,
    refusals: number,
    typed: { serverReason?: string | undefined; replyRefused?: ReplyRefused | undefined } = {},
  ): Promise<void> {
    const move = await this.plannedMove(task.id);
    const record = this.core.options.tasks.get(task.id);
    if (!record || TaskService.isClosed(record) || !this.core.options.inbox.stuck(task.id)) return;
    this.core.routeCrewEvent(
      task.id,
      stuckWake(
        { id: task.id, title: task.title, key: record.key || task.id, crewmate: task.crewmate },
        {
          error,
          ...(typed.serverReason ? { serverReason: typed.serverReason } : {}),
          ...(typed.replyRefused ? { replyRefused: typed.replyRefused } : {}),
          since,
          refusals,
          ...move,
        },
      ),
      "agent",
    );
  }

  /**
   * A task lane held after the app, or the computer that runs work it ran
   * on, stopped unexpectedly under its turn twice in a row (docs/inbox.md, "A
   * turn the app stops under twice"): the first mate hears it once per hold,
   * with only the ways that can work, as `tellStuck`'s. At boot no runtime
   * holds the task, so the wake names it by its key.
   */
  async tellCrashHeld(taskId: string): Promise<void> {
    const move = await this.plannedMove(taskId);
    const record = this.core.options.tasks.get(taskId);
    const held = this.core.options.inbox.stuck(taskId);
    if (!record || TaskService.isClosed(record) || held?.crashes === undefined) return;
    // The record's Now line says it is held, in place of the carry-on the
    // launch before wrote; written once per hold, since every boot asks again.
    const noted = this.core.options.tasks.restartObservation(taskId);
    if (!noted || noted.at < held.since) {
      const fact = said("taskRecordCrashHeldNote");
      this.core.options.tasks.note(taskId, englishOf(fact), {
        news: true,
        feed: false,
        data: {
          journal: true,
          restartOutcome: { reopenedAt: held.since, outcome: "waiting", reason: "crash-held" },
          said: fact,
        },
      });
    }
    const machine = this.core.facts.machineOf(taskId);
    this.core.routeCrewEvent(
      taskId,
      crashHeldWake(
        {
          id: taskId,
          title: record.title,
          key: record.key || taskId,
          crewmate: this.core.tasks.get(taskId)?.crewmate,
        },
        {
          since: held.since,
          crashes: held.crashes,
          ...(machine !== LOCAL_MACHINE_ID
            ? { computer: this.core.moves.computerName(machine) }
            : {}),
          ...move,
        },
      ),
      "agent",
    );
  }

  /**
   * Which move `unstick` move runs for a held task, the one rule its answer
   * and every wake that offers it read: a lane a spent allowance holds, also
   * held after a crash or by its provider's refusals or not, carries on at
   * its own level where it runs; a lane its provider kept refusing moves off
   * that provider, or to another model of it when no other can take the
   * task; and a lane a crash holds, a policy that stops every model of its
   * client alike, or a conversation its connection's rules refuse on every
   * model alike, only off its provider. Undefined while nothing `unstick`
   * answers holds the lane.
   */
  private unstickMove(taskId: string): "off-provider" | "off-refused" | "carry-on" | undefined {
    // The spent hold first: moving off the provider keeps no level.
    if (this.core.facts.spentHold(taskId)) return "carry-on";
    const { inbox, tasks } = this.core.options;
    const stuck = inbox.stuck(taskId);
    if (!stuck) return undefined;
    const met = tasks.turns.lastFailure(taskId)?.typed;
    return stuck.crashes !== undefined || met?.bypassWithheld || met?.replyRefused?.conversation
      ? "off-provider"
      : "off-refused";
  }

  /** What a stuck or crash-held lane's wake says `unstick` move would do; empty when no move can work. */
  private async plannedMove(taskId: string): Promise<{ moveTo?: string; provider?: string }> {
    const { moves, turns } = this.core;
    try {
      const move = this.unstickMove(taskId);
      if (move === "carry-on") {
        const { moveTo, otherAccount } = await moves.planCarryOn(taskId);
        if (!moveTo) return {};
        // i18n-exempt: served to the first mate, never shown to a person
        return { moveTo: otherAccount ? `${moveTo} on another account` : moveTo };
      }
      const plan = await moves.planMove(
        taskId,
        undefined,
        undefined,
        move === "off-refused" ? move : undefined,
      );
      if ("refused" in plan || !plan.from) return {};
      const moveTo = turns.modelName(plan.choice);
      const provider = moves.providerLabel(plan.from);
      // i18n-exempt: served to the first mate, never shown to a person
      return plan.choice.provider === plan.from
        ? { moveTo: `${moveTo}, another ${provider} model, since no other provider can take it` }
        : { moveTo, provider };
    } catch (caught) {
      console.warn("[crew] another model could not be evaluated:", caught);
      return {};
    }
  }

  /**
   * What a spent allowance's wake says of one task it pauses: its level, the
   * model `unstick` move would carry it on with now, and the captain's own
   * choices there, which come first.
   */
  async spentMove(taskId: string): Promise<SpentMove> {
    const { options, facts, starts } = this.core;
    const record = options.tasks.get(taskId);
    const routed = options.router?.servedChoice(taskId);
    const { moveTo } = await this.plannedMove(taskId);
    const named = record?.shape?.override_model_id;
    return {
      key: record?.key || taskId,
      ...(routed ? { level: routed.slot } : {}),
      ...(moveTo ? { moveTo } : {}),
      ...(named ? { captainModel: named } : {}),
      ...(routed &&
      starts.spent.waitChosen(facts.machineOf(taskId), routed.slot, routed.model.provider)
        ? { captainWaits: true as const }
        : {}),
    };
  }

  /** Every crash hold the boot found, told once each (`tellCrashHeld`). */
  tellCrashHolds(): void {
    for (const { recipient } of this.core.options.inbox.crashHolds())
      void this.tellCrashHeld(recipient);
  }

  /**
   * The first mate's answer to a task stuck at its provider (update_task
   * unstick): `restart` lets the conversation go and opens a fresh one told
   * why, which serves its brief and the kept guidance; `move` moves it to
   * the app's pick off the provider that refused it, or with no other to
   * another model of it, or carries on a started
   * task a spent allowance holds at its own level (`unstickMove`). A task whose
   * conversation is over the model's context limit (`contextSpent`) takes
   * `restart` too. A `move` that carries the provider's refusal, as the
   * first mate read it in the crewmate's report, moves the task whether or
   * not it is stuck, and holds the account it ran on (`moveOffRefused`).
   * Any other task is refused as text and nothing changes.
   */
  async unstick(
    taskId: string,
    how: "restart" | "move",
    refusal?: string,
  ): Promise<{ ok: boolean; text: string }> {
    const record = this.core.options.tasks.get(taskId);
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const handle = `${record.key || record.id} "${record.title}"`;
    const words = refusal?.trim();
    if (words && how === "restart")
      return {
        ok: false,
        // i18n-exempt: a tool answer served to the agent, not shown to a person
        text: `A provider's refusal goes with unstick move, which moves ${handle} off that provider; nothing changed.`,
      };
    if (words) return this.moveOffRefused(record, words);
    const full = how === "restart" && this.core.tasks.get(taskId)?.contextSpent === true;
    if (how === "move") {
      const move = this.unstickMove(taskId);
      if (!move)
        return {
          ok: false,
          // i18n-exempt: a tool answer served to the agent, not shown to a person
          text: `${handle} is not stuck at its provider, so nothing changed. unstick move also takes a started task that is crash-held or held by a spent allowance, which this one is not, and any started task with refusal, its provider's words refusing the account; on the captain's words, override_model_id moves it to the model they name.`,
        };
      return this.core.moves.requestMove(taskId, {
        by: "firstmate",
        ...(move === "carry-on" ? { carryOn: true as const } : {}),
        ...(move === "off-refused" ? { offRefused: true as const } : {}),
      });
    }
    if (!full && !this.core.options.inbox.stuck(taskId))
      return {
        ok: false,
        // i18n-exempt: a tool answer served to the agent, not shown to a person
        text: this.core.facts.spentHold(taskId)
          ? `${handle} is held by a spent allowance, which a new conversation would meet too, so nothing changed. unstick move carries it on at its level.`
          : `${handle} is not stuck at its provider, so nothing changed.`,
      };
    const task = this.core.tasks.get(taskId);
    if (task?.turn.busy)
      return { ok: false, text: `${handle} is in a turn now, so nothing changed.` };
    const from = record.sessionFile;
    if (!from)
      return {
        ok: false,
        text: `${handle} has no earlier conversation on its record to restart from.`,
      };
    const crashed = !full && this.core.options.inbox.stuck(taskId)?.crashes !== undefined;
    this.core.options.inbox.unstick(taskId);
    this.core.options.tasks.note(
      taskId,
      full
        ? CONTEXT_RENEWED_NOTE
        : crashed
          ? said("recordNoteCrewRestartedAfterCrashes")
          : said("recordNoteCrewRestartedAfterRefusals"),
      { news: false },
    );
    if (task) {
      this.core.sessions.releaseSession(task);
      this.core.tasks.delete(taskId);
    }
    try {
      const resumed = await this.core.sessions.resumeTask(taskId, "renewal", undefined, {
        from,
        changed: full ? "context" : crashed ? "crashed" : "refused",
      });
      // The full conversation's last words were acknowledged as it failed,
      // so with nothing waiting the new one still takes its turn, on the
      // restart's words, as `recoverContext`'s does.
      if (full) this.core.turns.carryOn(resumed);
      else this.core.turns.deliverPendingToTask(resumed);
      return {
        ok: true,
        text: `${handle} continues in a new conversation with its brief and kept guidance.`,
      };
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      // The restart stays on its lane and opens once a model can take it.
      if (caught instanceof ModelWaitError)
        return {
          ok: true,
          // i18n-exempt: a tool answer served to the agent, not shown to a person
          text: `${handle} opens its new conversation once a model can take it: ${message}`,
        };
      // One that opened but was not accepted stays on the lane, and the
      // lane's next pass opens it fresh again.
      if (caught instanceof NotAcceptedError && !(caught instanceof OpenedNothingError))
        return {
          ok: true,
          // i18n-exempt: a tool answer served to the agent, not shown to a person
          text: `${handle} opens its new conversation on its next try: ${message}`,
        };
      this.core.options.tasks.note(
        taskId,
        said("recordNoteCrewNewConversationFailed", { message }),
        {
          news: true,
        },
      );
      return { ok: false, text: `${handle}'s new conversation could not open: ${message}` };
    }
  }

  /**
   * A provider refused the account a crewmate's turns run on, and said so
   * only in words its report carries (docs/inbox.md, "A refusal in a
   * crewmate's report"): on the first mate's reading, the account is held
   * as refused where it lives, so no new crew work starts there and work
   * still on it waits rather than spending refused turns, until the
   * captain resumes it; one card quotes the provider's words; and the task
   * moves to the app's pick off that provider. The first mate's reading
   * never pauses a sign-in: the account's switch stays the captain's.
   */
  private async moveOffRefused(
    record: TaskRecord,
    words: string,
  ): Promise<{ ok: boolean; text: string }> {
    const handle = `${record.key || record.id} "${record.title}"`;
    const accountKey = this.core.ladder.accountOf(record.id);
    const refusals = this.core.options.refusals;
    let held: { account: string; provider: string } | undefined;
    let heldText: string;
    if (!accountKey || !refusals) {
      // i18n-exempt: a tool answer served to the agent, not shown to a person
      heldText = `${handle} names no account it runs on, so nothing was held.`;
    } else if (refusals.seat(accountKey)) {
      // i18n-exempt: a tool answer served to the agent, not shown to a person
      heldText = `${handle}'s account is the one you run on, so it was not held; a real refusal there reaches you on your own turn.`;
    } else {
      try {
        await refusals.set(accountKey, true);
        held = {
          account: refusals.label(accountKey) ?? accountKey,
          provider: this.core.facts.serveability()?.providerName(accountKey) ?? accountKey,
        };
        // i18n-exempt: a tool answer served to the agent, not shown to a person
        heldText = `Held ${held.provider} account ${held.account} for crew work until the captain resumes it on its card.`;
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : String(caught);
        // i18n-exempt: a tool answer served to the agent, not shown to a person
        heldText = `The account was not held: ${message}`;
      }
    }
    // The card names the move only once it is answered, so its words stay
    // true when the move is refused and the hold stands alone.
    const moved = await this.core.moves.requestMove(record.id, { by: "firstmate" });
    if (accountKey && held) {
      this.core.cards.hostCards.raiseHostCard(
        crewRefusedCard({
          accountKey,
          provider: held.provider,
          account: held.account,
          task: record.key || record.id,
          moved: moved.ok,
          words,
        }),
      );
      const fact = said("taskRecordCrewRefusedNote", { provider: held.provider });
      this.core.options.tasks.note(record.id, englishOf(fact), {
        news: false,
        data: { said: fact },
      });
    }
    return { ok: held !== undefined || moved.ok, text: `${heldText} ${moved.text}` };
  }

  /**
   * A crew hold's Resume, on the captain's click: the refusal ends where
   * the account lives, and crew work may start there again. A refusal the
   * provider still gives comes back on the next turn's report.
   */
  async resumeRefused(accountKey: string): Promise<void> {
    try {
      await this.core.options.refusals?.set(accountKey, false);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      this.core.options.broadcastEvent({
        type: "firstmate_note",
        // i18n-exempt: a feed line from the host's own English, as the move's refusals are
        text: `The account was not resumed: ${message}`,
      });
    }
  }

  servedBrief(taskId: string): string | undefined {
    const briefed = this.core.options.tasks
      .timeline(taskId)
      .filter((event) => event.kind === "briefed")
      .at(-1);
    return briefed ? this.core.options.tasks.servedBrief(briefed) : undefined;
  }

  /**
   * A conversation over the model's context limit is let go, and the
   * crewmate opens a fresh one through the restart path, which tells it why
   * and serves its brief and where the earlier transcript is kept. It runs
   * for two callers: a turn the limit failed in a conversation that is not
   * already the recovery, whose held rows go again as the fresh
   * conversation's first turn; and a wake of a conversation marked full
   * (`contextSpent`, from `deliverPendingToTask`), whose waking rows go
   * there instead. The earlier conversation's file stays. A reopen that fails is a note on the task, and the first mate
   * hears it as the failed turn it is.
   */
  async recoverContext(task: TaskRuntime): Promise<void> {
    if (this.core.tasks.get(task.id) !== task) return;
    const from = this.core.options.tasks.get(task.id)?.sessionFile;
    this.core.options.tasks.note(task.id, CONTEXT_RENEWED_NOTE, { news: false });
    this.core.sessions.releaseSession(task);
    this.core.tasks.delete(task.id);
    try {
      if (!from) throw new Error("its earlier conversation is not on its record");
      const resumed = await this.core.sessions.resumeTask(task.id, "renewal", undefined, {
        from,
        changed: "context",
      });
      resumed.contextRecovered = true;
      // The failed turn held only the brief, which the restart serves: the
      // new conversation still takes its turn, on the restart's words.
      this.core.turns.carryOn(resumed);
    } catch (caught) {
      // The restart stays on its lane, said once, and opens fresh once a
      // model can take it, or on the lane's next pass when the one that
      // opened was not accepted (`CrewSessions.waitingRestart`).
      if (
        caught instanceof ModelWaitError ||
        (caught instanceof NotAcceptedError && !(caught instanceof OpenedNothingError))
      )
        return;
      const message = caught instanceof Error ? caught.message : String(caught);
      this.core.options.tasks.note(
        task.id,
        said("recordNoteCrewNewConversationFailed", { message }),
        {
          news: true,
        },
      );
      this.core.routeCrewEvent(
        task.id,
        {
          facts: {
            kind: "turn-failed",
            task: { id: task.id, title: task.title },
            crewmate: task.crewmate,
            error: capWithOverflow(
              `its conversation reached the model's context limit, and a new one could not open: ${message}`,
              "turn-error",
            ),
          },
        },
        "agent",
      );
    }
  }
}

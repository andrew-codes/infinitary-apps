import { randomUUID } from "node:crypto";
import type { AdminSource } from "@shared/adminStep";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { CaptainAction, StepReceipt } from "@shared/requiredActions";
import {
  TERMINAL_HOME_ID,
  type TerminalStepPress,
  type TerminalStepResult,
  type TerminalStepRun,
  terminalStepPressSchema,
} from "@shared/terminalStep";
import type { TypedWake } from "../orchestrator/wakes";

/** Why a press opens nothing: not the step its card shows now, or words naming what to do instead. */
export type TerminalStepRefusal = { refused: "changed" } | { refused: "words"; words: string };

/** A computer a step may open on, as the home reaches it now. */
export type TerminalStepComputer = {
  id: string;
  name: string;
  /** False for a computer that runs work on an Infinitary from before terminal steps. */
  opens: boolean;
};

export type TerminalStepsHost = {
  /** The step's task: its key, title and current captain action. */
  task: (
    id: string,
  ) => { key: string; status: string; action: CaptainAction | undefined } | undefined;
  ready: (id: string) => boolean;
  complete: (id: string, generation: number, ran: StepReceipt) => boolean;
  /** Keeps the run still out on the step, or drops it once heard (`CaptainAction.opened`). */
  opened: (id: string, run: StepReceipt | undefined) => void;
  /** Offers the step's card again, as It failed does. */
  offerAgain: (id: string) => void;
  /** A host line in the card's thread. */
  say: (cardId: string, text: string) => void;
  computers: () => readonly TerminalStepComputer[];
  /** Whether the window that pressed stands in front of a computer, by id. */
  inFrontOf: (computerId: string) => boolean;
  /** Opens the step on the home, or sends the order to a computer that runs work. */
  open: (computerId: string, run: TerminalStepRun) => Promise<TerminalStepResult>;
  /** Tells the first mate a run that did not complete the step. */
  tell: (wake: TypedWake) => void;
};

/**
 * Run in Terminal on a step's card (docs/required-actions.md, "A step that
 * runs in your terminal"): the click checks the step is the one the card
 * shows and the window stands in front of a computer it names, then opens
 * it there; how it ended goes to the step's thread, completes a terminal
 * step on exit 0, and offers any other outcome again as It failed does.
 */
export class TerminalSteps {
  /** The computer each pressed step opens on, from its click's check to its start. */
  private readonly chosen = new Map<string, string>();
  /** A local terminal and a paired window cannot claim the same step. */
  private readonly running = new Map<string, StepReceipt>();

  constructor(private readonly host: TerminalStepsHost) {}

  private press(arg: string | undefined): TerminalStepPress | undefined {
    let raw: unknown;
    try {
      raw = JSON.parse(arg ?? "");
    } catch {
      return undefined;
    }
    const parsed = terminalStepPressSchema.safeParse(raw);
    return parsed.success ? parsed.data : undefined;
  }

  private name(id: string): string {
    return this.host.computers().find((computer) => computer.id === id)?.name ?? id;
  }

  /**
   * Refuses a press before its card closes: `changed` for a press that is not
   * the step the card shows now, or the words to show for a window in front
   * of none of its computers (naming where to press), a computer that cannot
   * open it, or a step already running locally or over SSH.
   */
  check(arg: string | undefined, cardTaskId: string | undefined): TerminalStepRefusal | undefined {
    const press = this.press(arg);
    if (!press) return { refused: "changed" };
    const task = this.host.task(press.task);
    const action = task?.action;
    const terminal = action?.requirements.find((entry) => entry.action.terminal)?.action.terminal;
    if (
      press.task !== cardTaskId ||
      !action ||
      !terminal ||
      action.generation !== press.generation ||
      action.presentedGeneration !== press.generation ||
      !this.host.ready(press.task) ||
      terminal.on.join("\n") !== press.on.join("\n")
    )
      return { refused: "changed" };
    const open = this.running.get(press.task);
    if (open)
      return {
        refused: "words",
        words: (open.ssh ? m.cardRequiredActionSshOpen : m.cardRequiredActionTerminalOpen)({
          computer: this.name(open.computer),
        }),
      };
    const here = terminal.on.find((id) => this.host.inFrontOf(id));
    if (!here)
      return {
        refused: "words",
        words: m.cardRequiredActionTerminalWhere({
          computers: terminal.on.map((id) => this.name(id)).join(", "),
        }),
      };
    const computer = this.host.computers().find((entry) => entry.id === here);
    if (!computer) return { refused: "changed" };
    if (!computer.opens)
      return {
        refused: "words",
        words: m.cardRequiredActionTerminalOlder({ computer: computer.name }),
      };
    this.chosen.set(press.task, here);
    return undefined;
  }

  /** A remote run shares the local run's exclusion, durable receipt and completion writer. */
  remote(source: Extract<AdminSource, { kind: "terminal" }>) {
    const { task, generation, card } = source;
    const action = this.host.task(task)?.action;
    const terminal = action?.requirements.find((entry) => entry.action.terminal)?.action.terminal;
    if (
      !action ||
      action.cardId !== card ||
      action.generation !== generation ||
      action.presentedGeneration !== generation ||
      !terminal?.on.includes(TERMINAL_HOME_ID) ||
      action.opened ||
      this.chosen.has(task) ||
      this.running.has(task) ||
      !this.host.ready(task)
    )
      return undefined;
    return {
      terminal,
      start: (runId: string) => {
        const receipt = { runId, computer: TERMINAL_HOME_ID, ssh: true } as const;
        this.running.set(task, receipt);
        this.host.opened(task, receipt);
        return (exit: number | null) => {
          this.running.delete(task);
          const current = this.host.task(task)?.action;
          if (current?.opened?.runId !== runId) return;
          if (current.generation !== generation || current.cardId !== card) {
            this.host.opened(task, undefined);
            return;
          }
          this.heard(
            task,
            action,
            generation,
            receipt,
            exit === null ? { status: "unknown" } : { status: "ran", exit, output: "" },
          );
        };
      },
    };
  }

  /** Opens the checked press and hears how it ended. */
  async start(arg: string | undefined): Promise<void> {
    const press = this.press(arg);
    if (!press) return;
    const computerId = this.chosen.get(press.task);
    this.chosen.delete(press.task);
    const task = this.host.task(press.task);
    const action = task?.action;
    const terminal = action?.requirements.find((entry) => entry.action.terminal)?.action.terminal;
    if (!computerId || !task || !action || !terminal || action.generation !== press.generation)
      return;
    const run: TerminalStepRun = {
      runId: randomUUID(),
      task: press.task,
      generation: press.generation,
      title: action.requirements[0]?.action.title ?? task.key,
      command: terminal.command,
      ...(terminal.folder ? { folder: terminal.folder } : {}),
      ...(terminal.version ? { version: terminal.version } : {}),
    };
    const computer = this.name(computerId);
    const receipt = { runId: run.runId, computer: computerId };
    this.running.set(press.task, receipt);
    this.host.opened(press.task, receipt);
    this.host.say(action.cardId, m.cardRequiredActionTerminalOpened({ computer }));
    let result: TerminalStepResult;
    try {
      result = await this.host.open(computerId, run);
    } catch {
      result = { status: "unknown" };
    } finally {
      this.running.delete(press.task);
    }
    this.heard(press.task, action, run.generation, receipt, result);
  }

  /**
   * A run a start found still out: the app that waited for it is gone, so its
   * result can no longer arrive, and the step is offered again as unknown.
   */
  lost(taskId: string): void {
    const action = this.host.task(taskId)?.action;
    if (!action?.opened) return;
    this.heard(taskId, action, action.generation, action.opened, { status: "unknown" });
  }

  private heard(
    taskId: string,
    action: CaptainAction,
    generation: number,
    run: StepReceipt,
    result: TerminalStepResult,
  ): void {
    this.host.opened(taskId, undefined);
    const computer = this.name(run.computer);
    const say = (text: string) => this.host.say(action.cardId, text);
    const completes = action.requirements.every(
      (entry) => entry.action.completion.kind === "terminal",
    );
    // The captain's I ran it myself finished the step while this run was out:
    // the record keeps their word, so a run that ended says how in the thread
    // and neither completes, offers again nor wakes anyone.
    const state = this.host.task(taskId)?.action?.state;
    const finished = state === "confirmed" || state === "checked";
    if (result.status === "ran") {
      const line = (run.ssh ? m.cardRequiredActionSshRan : m.cardRequiredActionTerminalRan)({
        computer,
        exit: formatNumber(result.exit, { useGrouping: false }),
      });
      say(result.output ? `${line}\n\n${result.output}` : line);
      if (finished) return;
      if (result.exit === 0 && completes && this.host.complete(taskId, generation, run)) return;
      this.host.offerAgain(taskId);
      if (result.exit !== 0)
        this.tellFailed(
          taskId,
          action,
          computer,
          run.ssh ? { exit: result.exit, ssh: true } : { exit: result.exit, output: result.output },
        );
      return;
    }
    if (result.status === "not-run") {
      const words = {
        closed: m.cardRequiredActionTerminalClosed(),
        declined: m.cardRequiredActionTerminalDeclined(),
        "folder-missing": m.cardRequiredActionTerminalFolderMissing({ computer }),
        "folder-version": m.cardRequiredActionTerminalFolderVersion(),
        "folder-edits": m.cardRequiredActionTerminalFolderEdits(),
      }[result.reason];
      say(words);
      if (finished) return;
      this.host.offerAgain(taskId);
      // The person's own no needs nothing from the first mate; a folder that is not ready does.
      if (result.reason !== "closed" && result.reason !== "declined")
        this.tellFailed(taskId, action, computer, {
          refused: result.reason,
          ...(result.head ? { head: result.head } : {}),
        });
      return;
    }
    // Both lines tell the captain what to do next, which a finished step no longer asks.
    if (finished) return;
    say(
      result.status === "no-terminal"
        ? m.cardRequiredActionTerminalNoTerminal({ computer })
        : m.cardRequiredActionTerminalUnknown({ computer }),
    );
    this.host.offerAgain(taskId);
  }

  private tellFailed(
    taskId: string,
    action: CaptainAction,
    computer: string,
    outcome:
      | { exit: number; ssh: true }
      | { exit: number; output: string }
      | { refused: string; head?: string },
  ): void {
    const task = this.host.task(taskId);
    this.host.tell({
      facts: {
        kind: "terminal-step",
        task: { id: taskId, key: task?.key ?? taskId },
        card: { id: action.cardId, title: action.requirements[0]?.action.title ?? "" },
        computer,
        ...outcome,
      },
    });
  }
}

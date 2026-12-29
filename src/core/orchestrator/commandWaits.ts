import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { cutText } from "@shared/textCut";
import { seatTool } from "../axi/appToolWords";
import { capWithOverflow } from "../overflow";
import { COMMAND_WAIT_MS, STILL_RUNNING_DETAILS } from "../session/stillRunning";
import type { BoundTool, ToolOutput } from "../session/tools";
import { FIRSTMATE_RECIPIENT, type InboxStore } from "../storage/inboxStore";
import type { SettingsStore } from "../storage/settingsStore";
import {
  COMMAND_ANSWERED_REF,
  type CommandAnsweredFacts,
  type LeftCommand,
  picturesLine,
} from "./commandWakes";
import { INTERRUPTED_CALL_REFUSAL } from "./firstmateInterrupt";

/**
 * No single command holds the first mate's turn
 * (docs/firstmate-runaway-hardening.md, "A command that does not answer").
 * A command with no answer after `COMMAND_WAIT_MS` leaves its turn: the turn
 * reads that it is still running, the command goes on, and its answer
 * arrives once, as a wake. While it runs, and until that wake is read, the
 * same call runs nothing.
 */

type Outcome = { output: ToolOutput } | { error: unknown };

type Call<Turn> = LeftCommand & {
  /** What its turn held when it left; set once it has. */
  turn?: Turn;
};

/** Where a late command and its answer are saved. */
export type CommandStore = {
  saved(): readonly LeftCommand[];
  save(commands: readonly LeftCommand[]): void;
  /** Queue the wake with `alongside` in one write. */
  queue(facts: CommandAnsweredFacts, alongside: () => void): void;
  /** The wakes no turn was handed yet, oldest first, an earlier run of the app's included. */
  unread(): readonly { row: number; facts: CommandAnsweredFacts }[];
  /** Take a wake back unless a turn was already handed it; whether it was taken. */
  takeBack(row: number): boolean;
};

export function commandStore(settings: SettingsStore, inbox: InboxStore): CommandStore {
  return {
    saved: () => settings.getFirstmateLeftCommands(),
    save: (commands) => settings.setFirstmateLeftCommands(commands),
    queue: (facts, alongside) =>
      inbox.transaction(() => {
        alongside();
        inbox.enqueue(FIRSTMATE_RECIPIENT, { facts }, COMMAND_ANSWERED_REF, "agent");
      }),
    takeBack: (row) => inbox.withdraw([row]).length > 0,
    unread: () => inbox.allOfKind("command-answered").map(({ id, facts }) => ({ row: id, facts })),
  };
}

export type CommandWaitsHost<Turn> = {
  now(): number;
  /** The app is quitting: nothing is delivered, and the next start says so. */
  disposed(): boolean;
  /** What the running turn holds, kept for a command that outlives it. */
  heldTurn(): Turn;
  /** The captain's messages a call is for. */
  asksOf(params: unknown): readonly string[];
  store(): CommandStore;
  drain(): void;
};

/**
 * The parameters that say why or for whom a call is made, never what it
 * does: a repeat worded another way is still the same command.
 */
const WHY_PARAMETERS: Readonly<Record<string, readonly string[]>> = {
  app_change: ["evidence", "on_words"],
  use_integration: ["reason"],
};
const SOURCE_PARAMETERS = ["ask_id", "origin"];

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, entry]) => [name, sorted(entry)]),
  );
}

/** What a call does, with the parameters that only explain it left out. */
function doing(tool: string, params: unknown): Record<string, unknown> {
  const why = [...SOURCE_PARAMETERS, ...(WHY_PARAMETERS[tool] ?? [])];
  return Object.fromEntries(
    Object.entries((params ?? {}) as Record<string, unknown>).filter(
      ([name]) => !why.includes(name),
    ),
  );
}

const GIVEN_CHARS = 300;

function commandName(tool: string, params: unknown): string {
  const action = (params as { action?: unknown } | null)?.action;
  const name = seatTool(tool as Parameters<typeof seatTool>[0]);
  return tool === "app_change" && typeof action === "string" ? `${name} ${action}` : name;
}

function seconds(ms: number): number {
  return Math.max(0, Math.round(ms / 1000));
}

/** What a repeat of a finished command reads in place of the wake that carried its answer. */
function keptAnswer(facts: CommandAnsweredFacts): ToolOutput {
  if (facts.outcome === "lost")
    throw new Error(
      // i18n-exempt: served to the first mate in English
      "Nothing was run: this same command was running when Infinitary closed, so its answer is lost and it may have taken effect whole, in part or not at all. Check what took effect; run it again only if that shows it did not.",
    );
  if (facts.outcome === "refused") throw new Error(facts.answer ?? "");
  return {
    // i18n-exempt: served to the first mate in English
    text: `This command was already running and has now answered, so it was not run again. Its answer:\n${facts.answer ?? ""}${picturesLine(facts)}`,
  };
}

export class CommandWaits<Turn> {
  /** The call the running code belongs to, so a late one keeps its own turn. */
  private readonly scope = new AsyncLocalStorage<Call<Turn>>();
  /**
   * Calls a turn still waits on, oldest first, each with what lets that turn
   * go on without it, `stopped` when the command is told to stop too.
   */
  private readonly waited = new Map<Call<Turn>, (stopped?: boolean) => void>();
  private readonly left = new Map<string, Call<Turn>>();

  constructor(private readonly host: CommandWaitsHost<Turn>) {}

  private get store(): CommandStore {
    return this.host.store();
  }

  /** The turn a late command belongs to; undefined while its own turn still waits on it. */
  lateTurn(): Turn | undefined {
    return this.scope.getStore()?.turn;
  }

  /** Runs a turn outside any command, whose late work may have started it. */
  outside<T>(work: () => T): T {
    return this.scope.exit(work);
  }

  /** The command the turn has waited on longest, by name. */
  waitingOn(): string | undefined {
    return this.longestWait()?.name;
  }

  longestWait(): { name: string; since: number } | undefined {
    const [first] = this.waited.keys();
    return first && { name: first.command, since: first.startedAt };
  }

  /**
   * The captain stopped the turn: every command it waits on leaves it and is
   * told to stop. What one answers still arrives once, and until then the
   * same call runs nothing.
   */
  cutAll(): void {
    for (const leave of [...this.waited.values()]) leave(true);
  }

  /** Whether a command run for this message still runs outside its turn, or its answer waits unread. */
  openFor(askId: string): boolean {
    return (
      this.store.saved().some(({ asks }) => asks.includes(askId)) ||
      this.store.unread().some(({ facts }) => facts.asks.includes(askId))
    );
  }

  /** The commands an earlier run of the app left unanswered, each told once. */
  recover(): void {
    for (const lost of this.store.saved()) {
      if ([...this.left.values()].some((call) => call.id === lost.id)) continue;
      this.store.queue(
        {
          kind: "command-answered",
          key: lost.key,
          command: lost.command,
          given: lost.given,
          asks: lost.asks,
          outcome: "lost",
        },
        () => this.forget(lost.id),
      );
    }
  }

  /**
   * The purge: neither the answer of a command run until now, nor its loss at
   * the next start, reaches the conversation that starts next, which may run
   * the same command as its own. One its turn still waits on leaves that turn
   * first, so what it does late never counts for a later one.
   */
  forgetAll(): void {
    for (const leave of [...this.waited.values()]) leave();
    this.left.clear();
    this.store.save([]);
  }

  /** `over`: the captain stopped the turn of the session these tools were given, which runs nothing more. */
  bound<Tool extends BoundTool>(tool: Tool, over: () => boolean = () => false): Tool {
    return {
      ...tool,
      run: async (params: unknown, signal?: AbortSignal) => {
        if (over()) throw new Error(INTERRUPTED_CALL_REFUSAL);
        return this.run(tool, params, signal);
      },
    };
  }

  private forget(id: string): void {
    this.store.save(this.store.saved().filter((saved) => saved.id !== id));
  }

  private async run(tool: BoundTool, params: unknown, signal?: AbortSignal): Promise<ToolOutput> {
    signal?.throwIfAborted();
    const does = sorted(doing(tool.name, params));
    const key = createHash("sha256")
      .update(JSON.stringify([tool.name, does]))
      .digest("hex");
    const running = this.left.get(key);
    if (running) return this.stillRunning(running, true);
    const answered = this.store.unread().find(({ facts }) => facts.key === key);
    if (answered && this.store.takeBack(answered.row)) return keptAnswer(answered.facts);
    const call: Call<Turn> = {
      id: randomUUID(),
      key,
      command: commandName(tool.name, params),
      given: cutText(JSON.stringify(does), GIVEN_CHARS),
      asks: [],
      startedAt: this.host.now(),
    };
    return this.wait(call, tool, params, signal);
  }

  private wait(
    call: Call<Turn>,
    tool: BoundTool,
    params: unknown,
    signal: AbortSignal | undefined,
  ): Promise<ToolOutput> {
    // The turn's own signal would stop a command its turn no longer waits on.
    const stop = new AbortController();
    const run = this.scope.run(call, async () => tool.run(params, stop.signal));
    return new Promise((resolve, reject) => {
      const leave = () => {
        if (!this.waited.has(call)) return;
        this.leave(call, params);
        release();
        resolve(this.stillRunning(call, false));
      };
      // A cut turn stops the command as before; what it answers still arrives.
      const cut = () => {
        leave();
        stop.abort(signal?.reason);
      };
      const timer = setTimeout(leave, COMMAND_WAIT_MS);
      const release = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cut);
      };
      signal?.addEventListener("abort", cut, { once: true });
      this.waited.set(call, (stopped) => {
        leave();
        if (stopped) stop.abort();
      });
      const settle = (outcome: Outcome) => {
        if (!this.waited.delete(call)) return this.answer(call, outcome);
        release();
        if ("error" in outcome) reject(outcome.error);
        else resolve(outcome.output);
      };
      run.then(
        (output) => settle({ output }),
        (error: unknown) => settle({ error }),
      );
    });
  }

  private leave(call: Call<Turn>, params: unknown): void {
    this.waited.delete(call);
    call.asks = [...this.host.asksOf(params)];
    call.turn = this.host.heldTurn();
    this.left.set(call.key, call);
    const { id, key, command, given, asks, startedAt } = call;
    this.store.save([...this.store.saved(), { id, key, command, given, asks, startedAt }]);
  }

  private answer(call: Call<Turn>, outcome: Outcome): void {
    // Its saved line stays, so the next start says the answer was lost.
    if (this.host.disposed()) return;
    // A purge deleted its saved line, and with it whom the answer is for.
    if (!this.store.saved().some((saved) => saved.id === call.id)) return;
    const failed = "error" in outcome;
    const text = failed
      ? outcome.error instanceof Error
        ? outcome.error.message
        : String(outcome.error)
      : outcome.output.text;
    const pictures = failed ? 0 : (outcome.output.images?.length ?? 0);
    this.store.queue(
      {
        kind: "command-answered",
        key: call.key,
        command: call.command,
        given: call.given,
        asks: call.asks,
        outcome: failed ? "refused" : "answered",
        seconds: seconds(this.host.now() - call.startedAt),
        answer: capWithOverflow(text, "command-answer"),
        ...(pictures > 0 ? { pictures } : {}),
      },
      () => this.forget(call.id),
    );
    this.left.delete(call.key);
    this.host.drain();
  }

  private stillRunning(call: Call<Turn>, again: boolean): ToolOutput {
    const since = seconds(this.host.now() - call.startedAt);
    // i18n-exempt: served to the first mate in English
    const lead = again
      ? `Nothing was run: this same command has been running for ${since} seconds.`
      : `Still running after ${since} seconds: ${call.command} has not answered yet, and it goes on by itself.`;
    return {
      // i18n-exempt: served to the first mate in English
      text: `${lead} Its answer arrives as a message once it has one. Do not run it again, and do not say it worked or failed before then. Go on with anything that does not need its answer, or end your turn.`,
      details: { ...STILL_RUNNING_DETAILS },
    };
  }
}

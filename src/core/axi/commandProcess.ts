import type { HostChildProcess, HostChildSpawner } from "../host";
import type {
  AxiCallMessage,
  AxiChildMessage,
  AxiDoneMessage,
  AxiParentMessage,
  AxiResultMessage,
  AxiRunMessage,
} from "./protocol";

/**
 * How long a process with nothing to run is kept. Ending one stops the app's
 * main thread until the system has collected it, so it outlasts a crew's
 * pauses; what it holds, a few hundred MB, goes once the crew is quiet.
 */
const IDLE_END_MS = 5 * 60_000;

/**
 * The most commands one process runs at once; the next one starts another
 * process, and the full one ends with its last command. A process keeps over
 * half of what its threads held at their most, about 45 MB each, so a rush of
 * commands would otherwise leave over a gigabyte with it.
 */
const COMMANDS_AT_ONCE = 16;

/** A command the process runs, and what the app does with what it hears about it. */
type Command = {
  call: (message: AxiCallMessage) => Promise<AxiResultMessage["reply"]>;
  end: (done: AxiDoneMessage | undefined) => void;
};

type Process = { child: HostChildProcess; commands: Map<number, Command> };

/**
 * The app's side of the one process every task command runs in
 * (docs/axi-commands.md, "The command process"): started by the first
 * command, kept for the next ones, and replaced when it ends, when it left a
 * command unanswered or when it runs as many as it may.
 */
export class CommandProcess {
  private readonly processes = new Set<Process>();
  /** The one new commands go to; the others only finish what they run. */
  private current: Process | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private runs = 0;

  constructor(
    private readonly spawner: HostChildSpawner,
    private readonly atOnce = COMMANDS_AT_ONCE,
  ) {}

  /**
   * Run one command. `end` hears what it printed, or nothing when it ended
   * without an answer, and hears it once. The returned function gives the
   * command up: `end` hears nothing more, and since what held it up may hold
   * the next one too, its process takes no new command. Throws when no
   * process can start.
   */
  run(
    message: Omit<AxiRunMessage, "type" | "run">,
    call: Command["call"],
    end: Command["end"],
  ): () => void {
    if (this.current && this.current.commands.size >= this.atOnce) this.current = undefined;
    const its = this.current ?? this.start();
    clearTimeout(this.idle);
    this.runs += 1;
    const run = this.runs;
    its.commands.set(run, { call, end });
    this.post(its, { type: "run", run, ...message });
    return () => {
      if (!its.commands.delete(run)) return;
      if (this.current === its) this.current = undefined;
      this.settled(its);
    };
  }

  /** Every process ends, and with it each command it ran. */
  close(): void {
    clearTimeout(this.idle);
    for (const its of this.processes) its.child.kill();
  }

  private start(): Process {
    const its: Process = { child: this.spawner.spawn(), commands: new Map() };
    this.processes.add(its);
    this.current = its;
    its.child.onMessage((raw) => this.hear(its, raw as AxiChildMessage));
    its.child.onExit(() => {
      this.processes.delete(its);
      if (this.current === its) this.current = undefined;
      const commands = [...its.commands.values()];
      its.commands.clear();
      for (const command of commands) command.end(undefined);
    });
    return its;
  }

  private hear(its: Process, message: AxiChildMessage): void {
    const command = its.commands.get(message.run);
    if (!command) return;
    if (message.type === "call") {
      const { run, id } = message;
      void command.call(message).then((reply) => {
        if (its.commands.has(run)) this.post(its, { type: "result", run, id, reply });
      });
      return;
    }
    its.commands.delete(message.run);
    this.settled(its);
    command.end(message.type === "done" ? message : undefined);
  }

  private settled(its: Process): void {
    if (its.commands.size > 0) return;
    if (this.current !== its) {
      its.child.kill();
      return;
    }
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      this.current = undefined;
      this.settled(its);
    }, IDLE_END_MS);
    this.idle.unref?.();
  }

  private post(its: Process, message: AxiParentMessage): void {
    its.child.postMessage(message);
  }
}

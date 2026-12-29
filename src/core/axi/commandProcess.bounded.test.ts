import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostChildProcess } from "../host";
import { CommandProcess } from "./commandProcess";
import { type CommandThread, commandThreads } from "./commandThreads";
import type {
  AxiCallMessage,
  AxiChildMessage,
  AxiDoneMessage,
  AxiParentMessage,
  AxiRunMessage,
} from "./protocol";

/**
 * docs/axi-commands.md, "The command process": whatever order overlapping
 * commands start, ask, finish, run late or lose their thread or process in,
 * each request a command makes reaches its own task's tools, and each command
 * hears one answer, its own.
 *
 * The app's side and the process's side are the real code; this file stands
 * in for what lies between and below them: the pipe, which delivers in order,
 * and the threads, each of which asks its one command's question and prints
 * the answer it got.
 */

const TASKS = ["left", "right"] as const;
type Task = (typeof TASKS)[number];
const QUIET_MS = 5 * 60_000;

/** One thing that can happen next, and whether it is a fault, of which an order holds only a few. */
type Step = { name: string; fault?: true; take: () => void };

class World {
  readonly heard: Record<Task, (string | undefined)[]> = { left: [], right: [] };
  readonly asked: Record<Task, string[]> = { left: [], right: [] };
  /** The commands a fault reached: each may end without an answer. */
  readonly struck = new Set<Task>();
  readonly late = new Set<Task>();
  started = 0;
  killed = 0;
  alive = 0;
  private readonly steps = new Map<string, () => void>();
  private readonly faults = new Map<string, () => void>();
  private readonly commands: CommandProcess;

  constructor(atOnce: number) {
    this.commands = new CommandProcess({ spawn: () => this.process() }, atOnce);
    for (const task of TASKS) this.steps.set(`start ${task}`, () => this.command(task));
  }

  next(canFault: boolean): Step[] {
    const steps: Step[] = [...this.steps].map(([name, take]) => ({ name, take }));
    if (!canFault) return steps;
    for (const [name, take] of this.faults) steps.push({ name, take, fault: true });
    if (vi.getTimerCount() > 0)
      steps.push({
        name: "quiet minutes pass",
        fault: true,
        take: () => vi.advanceTimersByTime(QUIET_MS),
      });
    return steps;
  }

  take(step: Step): void {
    this.steps.delete(step.name);
    this.faults.delete(step.name);
    step.take();
  }

  private command(task: Task): void {
    const giveUp = this.commands.run(
      { tool: "infinitary-browser-axi", argv: ["click", task], bin: "", cwd: "", version: "" },
      (message) => {
        this.asked[task].push(String(message.input));
        return new Promise((answer) => {
          this.steps.set(`${task}'s tool answers`, () =>
            answer({ kind: "answer", answer: { text: `clicked for ${task}` } }),
          );
        });
      },
      (done) => {
        this.faults.delete(`${task} runs late`);
        this.heard[task].push(done?.stdout);
      },
    );
    this.faults.set(`${task} runs late`, () => {
      this.late.add(task);
      giveUp();
    });
  }

  /** A process whose pipes hold what was sent until its other end hears it, one message a step. */
  private process(): HostChildProcess {
    this.started += 1;
    this.alive += 1;
    const id = this.started;
    const holds = new Set<Task>();
    let alive = true;
    let exited: (code: number | null) => void = () => {};
    const end = () => {
      if (!alive) return;
      alive = false;
      this.alive -= 1;
      for (const name of [`process ${id} hears`, `the app hears process ${id}`])
        this.steps.delete(name);
      this.faults.delete(`process ${id} crashes`);
      this.steps.set(`process ${id} is gone`, () => {
        exited(null);
        holds.clear();
      });
    };
    const pipe = <Message>(name: string) => {
      const waiting: Message[] = [];
      let hear: (message: Message) => void = () => {};
      const offer = () => {
        if (waiting.length === 0 || !alive) return;
        this.steps.set(name, () => {
          const message = waiting.shift() as Message;
          offer();
          hear(message);
        });
      };
      return {
        send: (message: Message) => {
          waiting.push(message);
          offer();
        },
        listen: (listener: typeof hear) => {
          hear = listener;
        },
      };
    };
    const down = pipe<AxiParentMessage>(`process ${id} hears`);
    const up = pipe<AxiChildMessage>(`the app hears process ${id}`);
    let threads = 0;
    commandThreads({ send: up.send, listen: down.listen }, () => {
      threads += 1;
      return this.thread(`thread ${threads} of process ${id}`);
    });
    this.faults.set(`process ${id} crashes`, () => {
      for (const task of holds) this.struck.add(task);
      end();
    });
    return {
      pid: id,
      postMessage: (message) => {
        const sent = message as AxiParentMessage;
        if (sent.type === "run") {
          const task = sent.argv[1] as Task;
          holds.add(task);
          if (!alive) this.struck.add(task);
        }
        down.send(sent);
      },
      onMessage: up.listen,
      onExit: (listener) => {
        exited = listener;
      },
      kill: () => {
        if (alive) this.killed += 1;
        end();
      },
    };
  }

  private thread(name: string): CommandThread {
    let say: (message: AxiCallMessage | AxiDoneMessage) => void = () => {};
    let ended: () => void = () => {};
    let command: AxiRunMessage | undefined;
    let alive = true;
    const end = () => {
      alive = false;
      if (command) this.struck.add(command.argv[1] as Task);
      this.faults.delete(`${name} ends`);
      ended();
    };
    this.faults.set(`${name} ends`, end);
    return {
      postMessage: (message) => {
        if (!alive) return;
        const { run } = message;
        if (message.type === "run") {
          command = message;
          say({ type: "call", run, id: 1, command: "click", op: "act", input: message.argv[1] });
          return;
        }
        command = undefined;
        const { answer } = message.reply as { answer: { text: string } };
        say({ type: "done", run, stdout: answer.text, exitCode: 0 });
      },
      onMessage: (listener) => {
        say = listener;
      },
      onEnd: (listener) => {
        ended = listener;
      },
      end,
    };
  }
}

/** Run `order` once for every way its choices can go, and count them. */
async function everyOrder(order: (choose: (from: number) => number) => Promise<void>) {
  let path: { at: number; from: number }[] = [];
  for (let count = 1; ; count += 1) {
    let depth = 0;
    await order((from) => {
      path[depth] ??= { at: 0, from };
      depth += 1;
      return path[depth - 1]?.at ?? 0;
    });
    const last = path.findLast(({ at, from }) => at + 1 < from);
    if (!last) return count;
    last.at += 1;
    path = path.slice(0, path.indexOf(last) + 1);
  }
}

/** What an order broke, if anything. */
function broken(world: World, kept: boolean): string | undefined {
  for (const task of TASKS) {
    const heard = world.heard[task];
    if (world.asked[task].some((asked) => asked !== task)) return `${task} was asked for another`;
    if (world.late.has(task)) {
      if (heard.length > 0) return `${task} was answered after it was given up`;
      continue;
    }
    if (heard.length !== 1) return `${task} heard ${heard.length} answers`;
    const own = heard[0] === `clicked for ${task}`;
    if (!own && !(heard[0] === undefined && world.struck.has(task)))
      return `${task} heard ${heard[0]}`;
  }
  if (world.alive > 1) return `${world.alive} processes were left running`;
  // Ending a process stops the app's main thread, up to 267 ms on a busy Mac (INF-19739).
  if (kept && (world.started !== 1 || world.killed !== 0))
    return `${world.started} processes were started and ${world.killed} ended`;
  return undefined;
}

describe("two tasks' commands in the one command process", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
  afterEach(() => void vi.useRealTimers());

  it.each([
    { holds: "holds both", atOnce: 2, most: 2, least: 100_000 },
    { holds: "is full with one", atOnce: 1, most: 1, least: 10_000 },
  ])(
    "each reach their own task and hear their own answer once, in every order with $most faults at most, where a process $holds",
    async ({ atOnce, most, least }) => {
      let faultless = 0;
      const orders = await everyOrder(async (choose) => {
        vi.clearAllTimers();
        const world = new World(atOnce);
        const taken: string[] = [];
        let faults = 0;
        for (;;) {
          const steps = world.next(faults < most);
          // A fault is always one more way to go, never the only one: an order ends without it.
          if (steps.every((step) => step.fault)) break;
          const step = steps[choose(steps.length)];
          if (!step) throw new Error("the walk chose a step that cannot happen here");
          if (step.fault) faults += 1;
          taken.push(step.name);
          world.take(step);
          // An answer reaches its command two promises later.
          await Promise.resolve();
          await Promise.resolve();
        }
        if (faults === 0) faultless += 1;
        const wrong = broken(world, faults === 0 && atOnce >= TASKS.length);
        if (wrong) expect.fail(`${wrong}: ${taken.join(", ")}`);
      });
      // Fewer would mean the walk through the orders itself stopped early.
      expect(faultless).toBeGreaterThan(200);
      expect(orders).toBeGreaterThan(least);
    },
    30_000,
  );
});

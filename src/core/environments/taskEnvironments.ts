import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Duplex } from "node:stream";
import {
  CONTAINER_RUNTIMES,
  type ContainerRuntime,
  RUNTIME_NAMES,
  type RuntimeFact,
} from "@shared/runsIn";
import {
  DEFAULT_CPUS,
  DEFAULT_MEMORY_MIB,
} from "../../../worker-environments/drivers/container/driver.ts";
import { carryServices } from "../../../worker-environments/lib/carry.ts";
import type { Exec, ExecValues } from "../../../worker-environments/lib/client.ts";
import { type Start, scriptInside } from "../../../worker-environments/lib/files.ts";
import { type Environment, EnvironmentError } from "../../../worker-environments/lib/protocol.ts";
import type { AnswerReading, InsideLoopback } from "../browser/pageAnswers";
import { environmentGitRoute } from "../hostEnv";
import type { TaskLoad } from "../placed/loadLine";
import { hostPlatform } from "../platform";
import type { LeftoverSweep } from "../tasks/leftoverPrograms";
import { enterInside, forgetInside, type InsideCopy } from "../workspace/insideCopy";
import { syncTaskClone, withCloneTurn } from "../workspace/taskClone";
import { pathExists } from "../workspace/worktreeLink";
import { containerHost } from "./containerDriver";
import { type ContainerRoom, holdRoom } from "./containerRoom";
import { dialInside } from "./dialInside";
import type { DriverHost, HostSpec } from "./driverHost";
import { gitCarrier } from "./gitCarrier";
import { projectBase } from "./projectBase";
import { RELAY_MISSING, RelayInside } from "./relayInside";
import { runtimeFact } from "./runtimeFacts";
import { TaskFiles } from "./taskFiles";

/** What the app keeps of a task's container, beside its other files and outside every folder shared with it. */
type Kept = {
  runtime: ContainerRuntime;
  id: string;
  spec: HostSpec;
  /** The working copy and these folders are inside, and count there. Until it is written, those on this computer do. */
  entered?: { kept: readonly string[]; lent: readonly string[] };
};
const KEPT_FILE = "environment.json";
/** Which bytes of the task's files both sides have (`TaskFiles`). */
const CROSSED_FILE = "environment-files.json";

const RELAY_READY_MS = 15_000;
const RELAY_AGAIN_MS = 1_000;
/** As long as the same question of this computer's own loopback, and the start of the program that asks it. */
const PROBE_MS = 5_000;

/** What crosses into a command's variables, when the caller has it. Never a key, a sign-in or a path. */
const CROSSES = [
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
  "GIT_EDITOR",
  "GIT_TERMINAL_PROMPT",
  "GIT_CONFIG_PARAMETERS",
  "CARGO_NET_GIT_FETCH_WITH_CLI",
] as const;

// i18n-exempt: said to the first mate and an agent beside a failure's kind and field
const WORDS = {
  windows:
    "A container cannot hold a Windows computer's folders at their own paths, so its projects run in a working copy or on another computer",
  gone: "This task's container is gone",
  closed: "This task has closed",
  noRelay:
    "The container's image has neither perl nor BusyBox's nc, and git inside needs one of them to reach the code host",
  noGitRoute: "Infinitary's git endpoint is not open",
  needsShared:
    "This environment keeps the working copy inside (workspace.mode), and Claude's own tools read and write it on the computer. Start this task with another provider's model, or set its project to run in a working copy",
  noClone: "This task has no working copy of its own to put inside its container",
};

export type TaskEnvironmentsOptions = {
  /** The app's own folder for the driver's record, one for each profile. */
  stateDir: string;
  /** The `worker-environments` folder, outside the app's archive so that a shell can read it. */
  scriptsDir: string;
  /** This app profile, so that two of them on one computer never touch each other's containers. */
  owner: string;
  /** A task's own folder on this computer. Nothing directly in it is shared. */
  folderOf: (taskId: string) => string;
  /** Whether the task's commands run in a container, as its own record says, whether or not one is open. */
  runsInside: (taskId: string) => boolean;
  /** The computer's line of heavy runs, which counts each container once; none where it has no line. */
  load?: (taskId: string) => Pick<TaskLoad, "claim"> | undefined;
  /** Asks this computer for the reading a waiting container's place needs (`holdRoom`). */
  reading?: () => void;
  log?: (line: string) => void;
  /** Keeps every copy inside that can be, though the runtime could share it (`StandIns.copyInside`). */
  copyInside?: boolean;
  /** Stands in for the driver host in a test. */
  hostOf?: (runtime: ContainerRuntime) => DriverHost;
};

export type OpenTask = {
  taskId: string;
  runtime: ContainerRuntime;
  /** Its clone, where every command starts. */
  cwd: string;
  /** The task's folders beside the clone, each at its own path inside too. */
  folders: readonly string[];
  /** Those the app reads only the files of that a command names (`FilesPlace`). */
  lent?: readonly string[];
  /** The session's own tools read and write the clone on this computer, so it cannot be anywhere else. */
  needsShared?: boolean;
};

/** A task's open container. `enter` stands in for `bash`: `enter -c <command>` runs the command inside. */
export type TaskEnvironment = {
  runtime: ContainerRuntime;
  enter: string;
  size: Environment["size"];
  /** How its files are reached when the working copy is inside; none for one shared with it. */
  inside?: { start: Start; files: TaskFiles };
};

/** A task's environment by the name a person knows, whose machines it is on when they are not theirs, and its exec. */
export type InsideTask = {
  name: string;
  provider?: string;
  exec: (command: readonly string[], values?: ExecValues) => Promise<Exec>;
};

type Live = TaskEnvironment & { host: DriverHost; id: string; stopRelay: () => void };

/**
 * The containers of this computer's tasks (docs/worker-environments.md). One
 * task has one, made when its conversation opens and destroyed when the task
 * closes. The conversation, the app's commands and every key stay outside.
 */
export class TaskEnvironments {
  readonly #options: TaskEnvironmentsOptions;
  readonly #hosts = new Map<ContainerRuntime, DriverHost>();
  readonly #live = new Map<string, Live>();
  readonly #rooms = new Map<string, ContainerRoom>();
  readonly #closing = new Set<string>();
  /** One for each environment, so that every reading and writing of its files takes its turn. */
  readonly #files = new Map<string, TaskFiles>();
  readonly #probes = new Map<string, Promise<AnswerReading>>();
  /** One open or close at a time for each task, so that a close never leaves what an open was making. */
  readonly #turns = new Map<string, Promise<unknown>>();

  readonly #inside: RelayInside;
  readonly #execScript: string;

  constructor(options: TaskEnvironmentsOptions) {
    this.#options = options;
    this.#inside = new RelayInside(join(options.scriptsDir, "helpers"));
    this.#execScript = join(options.scriptsDir, "drivers", "container", "exec.sh");
  }

  #newHost(runtime: ContainerRuntime): DriverHost {
    const { stateDir, owner, log, hostOf } = this.#options;
    const execScript = this.#execScript;
    return (
      hostOf?.(runtime) ??
      containerHost({ runtime, stateDir, execScript, owner, ...(log ? { log } : {}) })
    );
  }

  #host(runtime: ContainerRuntime): DriverHost {
    let host = this.#hosts.get(runtime);
    if (!host) {
      host = this.#newHost(runtime);
      this.#hosts.set(runtime, host);
    }
    return host;
  }

  /** What a runtime here says of itself now (`runtimeFact`). */
  fact(runtime: ContainerRuntime): Promise<RuntimeFact> {
    // A driver's own start is kept by its host, so a runtime that did not answer is asked anew.
    return runtimeFact(runtime, () => this.#newHost(runtime).facts());
  }

  #inTurn<T>(taskId: string, work: () => Promise<T>): Promise<T> {
    const before = this.#turns.get(taskId) ?? Promise.resolve();
    const turn = before.then(work, work);
    const settled = turn.catch(() => undefined);
    this.#turns.set(taskId, settled);
    void settled.then(() => {
      if (this.#turns.get(taskId) === settled) this.#turns.delete(taskId);
    });
    return turn;
  }

  /**
   * The task's container, made now or found again after a restart. One that
   * stopped, as with its computer, is replaced: the clone and the task's
   * folders are outside it, and only what a command installed is lost. One
   * that holds the working copy is started again instead.
   */
  open(task: OpenTask): Promise<TaskEnvironment> {
    return this.#inTurn(task.taskId, async () => {
      try {
        return await this.#open(task);
      } catch (error) {
        this.#letGo(task.taskId);
        throw error;
      }
    });
  }

  #takeRoom(taskId: string, { resources }: HostSpec): ContainerRoom | undefined {
    const load = this.#options.load?.(taskId);
    if (!load) return undefined;
    const { cpus = DEFAULT_CPUS, memoryMiB = DEFAULT_MEMORY_MIB } = resources ?? {};
    const demand = { cpu: cpus, memoryBytes: memoryMiB * 2 ** 20 };
    const room = holdRoom(taskId, load, demand, this.#options.reading);
    this.#rooms.set(taskId, room);
    return room;
  }

  async #open(task: OpenTask): Promise<TaskEnvironment> {
    if (hostPlatform() === "win32") throw new Error(WORDS.windows);
    const route = environmentGitRoute(task.taskId);
    if (!route) throw new Error(WORDS.noGitRoute);
    this.#letGo(task.taskId);
    const host = this.#host(task.runtime);
    const file = this.#keptFile(task.taskId);
    const mode = await this.#copyMode(host, task);
    let kept = await readKept(file);
    const asKept = kept?.runtime === task.runtime && kept.spec.workspace?.mode === mode;
    let environment = kept && asKept ? await found(host, kept) : undefined;
    if (kept && environment) {
      // It already has its processors and memory, so it takes its place in the line and waits for nothing.
      this.#takeRoom(task.taskId, kept.spec);
    } else {
      if (kept) await this.#end(task.taskId, kept);
      const spec: HostSpec = {
        ...(await projectBase(task.cwd)),
        network: { egress: "open" },
        ...(mode === "shared"
          ? {
              workspace: { mode, path: task.cwd, source: task.cwd },
              folders: await sharedFolders(task),
            }
          : { workspace: { mode, path: task.cwd } }),
        labels: { task: task.taskId },
      };
      const room = this.#takeRoom(task.taskId, spec);
      // A close that came first found no place in line to give up.
      if (this.#closing.has(task.taskId)) throw new Error(WORDS.closed);
      await room?.given;
      kept = { runtime: task.runtime, id: `${task.taskId}-${randomUUID().slice(0, 8)}`, spec };
      // Written first: a container made just before the app ends is still found by its close.
      await writeKept(file, kept);
      environment = await host.create(kept.id, kept.spec);
    }
    const { id } = kept;
    const inside = mode === "inside" ? await this.#moveIn(task, kept) : undefined;
    const enter = await this.#writeEnter(task, id, route.parameters);
    const stopRelay = await this.#carryGit(host, id, route);
    const opened = {
      runtime: task.runtime,
      enter,
      size: environment.size,
      ...(inside ? { inside } : {}),
    };
    this.#live.set(task.taskId, { ...opened, host, id, stopRelay });
    return opened;
  }

  /** Shared where the driver can: a person then sees the files as they change. */
  async #copyMode(host: DriverHost, task: OpenTask): Promise<"shared" | "inside"> {
    const { workspace } = (await host.facts()).capabilities;
    const canShare = workspace.includes("shared");
    if (canShare && (task.needsShared || !this.#options.copyInside)) return "shared";
    if (task.needsShared) throw new Error(WORDS.needsShared);
    return "inside";
  }

  /** The working copy and the task's folders are inside after this, whatever was before. */
  async #moveIn(task: OpenTask, kept: Kept): Promise<NonNullable<TaskEnvironment["inside"]>> {
    const { cwd, taskId, folders, lent = [] } = task;
    const { start, address } = this.#copyIn(kept);
    // i18n-exempt: a shell script run inside
    await scriptInside(start, 'mkdir -p -- "$@"', folders);
    if (!kept.entered) {
      kept.entered = { kept: folders.filter((folder) => !lent.includes(folder)), lent };
      const entered = await withCloneTurn(cwd, async () => {
        await enterInside(cwd, { id: kept.id, path: cwd, start, address });
        await writeKept(this.#keptFile(taskId), kept);
        return true;
      });
      if (!entered) throw new Error(WORDS.noClone);
    }
    const files = this.#filesIn(taskId, kept);
    await files.give();
    return { start, files };
  }

  #copyIn({ runtime, id, spec }: Kept): InsideCopy {
    const host = this.#host(runtime);
    const path = spec.workspace?.path as string;
    return {
      id,
      path,
      start: (command) => host.exec(id, command),
      address: (options) => host.gitAddress(id, path, options),
    };
  }

  #filesIn(taskId: string, kept: Kept): TaskFiles {
    let files = this.#files.get(kept.id);
    if (!files) {
      const { start, path } = this.#copyIn(kept);
      files = new TaskFiles({
        id: kept.id,
        start,
        cwd: path,
        ...(kept.entered ?? { kept: [], lent: [] }),
        note: join(this.#options.folderOf(taskId), CROSSED_FILE),
      });
      this.#files.set(kept.id, files);
    }
    return files;
  }

  /**
   * The task's working copy inside its container, for the app to bring its
   * work from, or nothing while the clone on this computer is the copy that
   * counts: a task with none inside, or whose container is gone for good. A
   * runtime that does not answer throws, since that says nothing of either.
   */
  async copyInside(taskId: string): Promise<InsideCopy | undefined> {
    const kept = await readKept(this.#keptFile(taskId));
    if (!kept?.entered || !(await found(this.#host(kept.runtime), kept))) return undefined;
    return this.#copyIn(kept);
  }

  /**
   * Destroys a container once everything inside that only it holds is here:
   * the work, and the task's folders. One that cannot be read, or that holds
   * a file git there cannot, is not destroyed.
   */
  async #end(taskId: string, kept: Kept): Promise<void> {
    const host = this.#host(kept.runtime);
    if (kept.entered && (await found(host, kept))) {
      const copy = this.#copyIn(kept);
      await this.#filesIn(taskId, kept).bringKept();
      await syncTaskClone(copy.path, { copy, whole: true });
    }
    await host.destroy(kept.id);
    this.#files.delete(kept.id);
    forgetInside(kept.id);
  }

  #keptFile(taskId: string): string {
    return join(this.#options.folderOf(taskId), KEPT_FILE);
  }

  #enterPath(taskId: string): string {
    return join(this.#options.stateDir, "enter", taskId);
  }

  /**
   * The one way a command enters: a file outside every shared folder, so that
   * no command inside can change what the computer runs.
   */
  async #writeEnter(task: OpenTask, id: string, parameters: readonly string[]): Promise<string> {
    const path = this.#enterPath(task.taskId);
    await mkdir(join(this.#options.stateDir, "enter"), { recursive: true, mode: 0o700 });
    const text = enterScript({
      execScript: this.#execScript,
      runtime: task.runtime,
      ledger: join(this.#options.stateDir, task.runtime),
      id,
      // The clone is the person's, and a command inside can run as root.
      parameters: [...parameters, "'safe.directory=*'"],
    });
    const draft = `${path}.${randomUUID().slice(0, 8)}`;
    await writeFile(draft, text, { mode: 0o700 });
    await chmod(draft, 0o700);
    await rename(draft, path);
    return path;
  }

  /** Holds the exec stream git's connections cross, and starts it again when it ends by itself. */
  async #carryGit(
    host: DriverHost,
    id: string,
    route: { port: number; keyFile: string },
  ): Promise<() => void> {
    const carrier = gitCarrier(route);
    let stopped = false;
    let running: { kill: (signal: NodeJS.Signals) => boolean } | undefined;
    let last: number | null | undefined;
    const hold = async () => {
      while (!stopped) {
        const { child, ended } = await host.exec(id, await this.#inside.carry("git", route.port));
        running = child;
        if (stopped) child.kill("SIGTERM");
        child.stderr?.setEncoding("utf8").on("data", (text: string) => {
          // i18n-exempt: a log line
          this.#options.log?.(`git relay: ${text.trim()}`);
        });
        if (child.stdout && child.stdin)
          await carryServices(
            { output: child.stdout, input: child.stdin },
            { git: carrier.connect },
          );
        const end = await ended;
        last = end.code;
        // No environment left, or an image that has nothing to relay with: trying again changes neither.
        if ((end.failure && end.failure.retry !== true) || end.code === RELAY_MISSING) return;
        await pause(RELAY_AGAIN_MS);
      }
    };
    const holding = hold().catch((error: unknown) => {
      // i18n-exempt: a log line
      this.#options.log?.(`git relay: ${error instanceof Error ? error.message : String(error)}`);
    });
    const stop = () => {
      stopped = true;
      running?.kill("SIGTERM");
      carrier.close();
    };
    const deadline = Date.now() + RELAY_READY_MS;
    let over = false;
    void holding.then(() => {
      over = true;
    });
    while (!over && Date.now() < deadline) {
      if (await answersInside(this.#dial(host, id, route.port))) return stop;
      await pause(100);
    }
    stop();
    throw new Error(
      last === RELAY_MISSING ? WORDS.noRelay : `${WORDS.gone}, or its git relay did not start`,
    );
  }

  /**
   * What a task's close does with its container, or nothing for a task in a
   * working copy. It reads the task's own record, so one whose conversation
   * was never opened since a restart is closed the same way.
   */
  async closing(taskId: string): Promise<LeftoverSweep["environment"]> {
    const kept = await readKept(this.#keptFile(taskId));
    if (!kept) return undefined;
    const enter = this.#enterPath(taskId);
    return {
      name: RUNTIME_NAMES[kept.runtime],
      ...((await pathExists(enter)) ? { enter } : {}),
      close: () => this.close(taskId),
    };
  }

  /**
   * The program that runs this task's commands inside, for a command the app
   * starts itself, or nothing for a task in a working copy. It throws for a
   * container that is not open now, so such a command never runs here instead.
   */
  enterOf(taskId: string): string | undefined {
    const live = this.#live.get(taskId);
    if (!live && this.#options.runsInside(taskId)) throw new Error(WORDS.gone);
    return live?.enter;
  }

  /**
   * The task's open environment for a program the app starts there itself with
   * values in its variables (docs/secrets.md, "In a task's environment"), or
   * nothing for a task in a working copy. It throws as `enterOf` does.
   */
  async insideOf(taskId: string): Promise<InsideTask | undefined> {
    const live = this.#live.get(taskId);
    if (!live && this.#options.runsInside(taskId)) throw new Error(WORDS.gone);
    if (!live) return undefined;
    const { provider } = await live.host.facts();
    return {
      name: RUNTIME_NAMES[live.runtime],
      ...(provider === null ? {} : { provider }),
      exec: (command, values) => live.host.exec(live.id, command, values),
    };
  }

  /**
   * The loopback the task's browser reaches in place of this computer's, or
   * nothing for a task in a working copy. A container that is not open now
   * answers nothing, and is never replaced by whatever listens on that port
   * here.
   */
  async loopback(taskId: string): Promise<InsideLoopback | undefined> {
    if (!this.#live.has(taskId) && !this.#options.runsInside(taskId)) return undefined;
    const connect = (port: number): Duplex => {
      const live = this.#live.get(taskId);
      return live ? this.#dial(live.host, live.id, port) : nothingThere();
    };
    return {
      connect,
      // A wait for a page asks several times a second, and each ask starts a program inside.
      probe: (_host, port) => {
        const key = `${taskId}:${port}`;
        const asked = this.#probes.get(key) ?? reads(connect(port));
        this.#probes.set(key, asked);
        void asked.then(() => this.#probes.delete(key));
        return asked;
      },
    };
  }

  #dial(host: DriverHost, id: string, port: number): Duplex {
    return dialInside(
      this.#inside.dial(port).then((words) => host.exec(id, words)),
      port,
    );
  }

  #letGo(taskId: string): void {
    this.#live.get(taskId)?.stopRelay();
    this.#live.delete(taskId);
    this.#rooms.get(taskId)?.free();
    this.#rooms.delete(taskId);
  }

  /**
   * Destroys the task's container, if it has one, and nothing else, once what
   * only it holds is here (`#end`). The task's stops have run by then, and its
   * folders stay for their own cleanup. A runtime that does not answer throws,
   * and the record stays for a later close.
   */
  close(taskId: string): Promise<void> {
    // An open still waiting for room would otherwise hold this close's turn.
    this.#closing.add(taskId);
    this.#rooms.get(taskId)?.free();
    return this.#inTurn(taskId, async () => {
      this.#closing.delete(taskId);
      this.#letGo(taskId);
      const kept = await readKept(this.#keptFile(taskId));
      if (!kept) return;
      await this.#end(taskId, kept);
      await this.#forget(taskId);
    });
  }

  /** Removes what the app keeps of a container that is gone. */
  async #forget(taskId: string): Promise<void> {
    await rm(this.#keptFile(taskId), { force: true });
    await rm(join(this.#options.folderOf(taskId), CROSSED_FILE), { force: true });
    await rm(this.#enterPath(taskId), { force: true });
  }

  /**
   * Destroys what this app's closed tasks left, such as a container whose
   * runtime did not answer its close. `isOpen` is asked for each one just
   * before, so a task that opens meanwhile keeps its own. A runtime no task
   * here has used is not asked: Podman's first answer makes a store of its own
   * in the person's home folder. Answers with the runtimes that did not say
   * what they hold; one no longer installed holds nothing.
   */
  async sweep(isOpen: (taskId: string) => boolean): Promise<ContainerRuntime[]> {
    const unanswered: ContainerRuntime[] = [];
    for (const runtime of CONTAINER_RUNTIMES) {
      if (!(await pathExists(join(this.#options.stateDir, runtime)))) continue;
      const { state } = await this.fact(runtime);
      if (state === "stopped") unanswered.push(runtime);
      if (state !== "ready") continue;
      const host = this.#host(runtime);
      for (const { id } of await host.list()) {
        const taskId = id.slice(0, id.lastIndexOf("-"));
        await this.#inTurn(taskId, async () => {
          if (isOpen(taskId)) return;
          const kept = await readKept(this.#keptFile(taskId));
          if (kept?.id !== id) return host.destroy(id);
          try {
            await this.#end(taskId, kept);
            await this.#forget(taskId);
          } catch (error) {
            // Its work is still in it, and the next start tries again.
            unanswered.push(runtime);
            // i18n-exempt: a log line
            this.#options.log?.(`${id} stays: ${String(error)}`);
          }
        });
      }
    }
    return unanswered;
  }

  /** Lets every relay go when the app quits. Containers stay, for their tasks to find again. */
  dispose(): void {
    for (const taskId of new Set([...this.#live.keys(), ...this.#rooms.keys()]))
      this.#letGo(taskId);
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Whether a connection opened; it is closed either way. */
export function answersInside(connection: Duplex): Promise<boolean> {
  return new Promise((resolve) => {
    connection.once("connect", () => {
      resolve(true);
      connection.destroy();
    });
    connection.once("error", () => resolve(false));
    connection.once("close", () => resolve(false));
  });
}

/** What a connection's own end says of the port it was for; it is closed either way. */
function reads(connection: Duplex): Promise<AnswerReading> {
  return new Promise((resolve) => {
    const late = setTimeout(() => done("unknown"), PROBE_MS);
    const done = (reading: AnswerReading) => {
      clearTimeout(late);
      resolve(reading);
      connection.destroy();
    };
    connection.once("connect", () => done("answered"));
    connection.once("error", (error: NodeJS.ErrnoException) =>
      done(error.code === "ECONNREFUSED" ? "refused" : "unknown"),
    );
  });
}

function nothingThere(): Duplex {
  const none = new Duplex({ read() {}, write: (_chunk, _encoding, done) => done() });
  return none.destroy(new Error(WORDS.gone));
}

/**
 * The task's folders at their own paths, and behind a link at the real one
 * too: Claude's client writes the folder a command left its shell in to its
 * scratch folder's real path, and a `cd` would otherwise end with its command.
 */
async function sharedFolders({ cwd, folders }: OpenTask): Promise<HostSpec["folders"]> {
  const own = folders.map((folder) => ({ path: folder, source: folder }));
  const real = await Promise.all(
    [cwd, ...folders].map(async (folder) => ({ path: await realpath(folder), source: folder })),
  );
  return [...own, ...real.filter(({ path, source }) => path !== source)];
}

async function found(
  host: DriverHost,
  { id, spec, entered }: Kept,
): Promise<Environment | undefined> {
  if (entered) return holding(host, id);
  try {
    // Creating again finishes what an app that ended in between had begun.
    const environment = await host.create(id, spec);
    return environment.state === "ready" ? environment : undefined;
  } catch (error) {
    // Its own runtime not answering is no reason to give up a container that may hold work.
    if (error instanceof EnvironmentError && error.failure.retry === true) throw error;
    return undefined;
  }
}

/**
 * The container that holds a task's working copy, running, or nothing once it
 * is gone for good. Anything else throws, so that no failure is taken for an
 * empty hand and another container made beside the one with the work.
 */
async function holding(host: DriverHost, id: string): Promise<Environment | undefined> {
  let environment: Environment;
  try {
    environment = await host.get(id);
  } catch (error) {
    // A driver refuses to tell of an id it no longer has.
    if (error instanceof EnvironmentError && error.failure.kind === "spec") return undefined;
    throw error;
  }
  return environment.state === "stopped" ? host.start(id) : environment;
}

async function readKept(file: string): Promise<Kept | undefined> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  return JSON.parse(text) as Kept;
}

async function writeKept(file: string, kept: Kept): Promise<void> {
  const draft = `${file}.${randomUUID().slice(0, 8)}`;
  await writeFile(draft, JSON.stringify(kept), { mode: 0o600 });
  await rename(draft, file);
}

const quoted = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

function enterScript(of: {
  execScript: string;
  runtime: ContainerRuntime;
  ledger: string;
  id: string;
  parameters: readonly string[];
}): string {
  // i18n-exempt: a shell script
  const inside = [
    // A folder that is not shared is not there; the command then starts in the clone.
    'cd -- "$1" 2>/dev/null',
    'if command -v bash >/dev/null 2>&1; then exec bash -c "$2"; fi',
    'exec sh -c "$2"',
  ].join("\n");
  return `#!/bin/sh
# Written by Infinitary: runs a command in this task's container, as bash -c
# would on the computer. enter -c <command>
if [ "$1" != -c ] || [ $# -ne 2 ]; then
  echo "enter -c <command>" >&2
  exit 64
fi
command=$2
GIT_TERMINAL_PROMPT=0
GIT_CONFIG_PARAMETERS=${quoted(of.parameters.join(" "))}
export GIT_TERMINAL_PROMPT GIT_CONFIG_PARAMETERS
set --
for name in ${CROSSES.join(" ")}; do
  eval "[ -z \\"\\\${$name+set}\\" ]" || set -- "$@" --env "$name"
done
exec /bin/sh ${quoted(of.execScript)} ${of.runtime} ${quoted(of.ledger)} exec "$@" ${quoted(of.id)} -- \\
  /bin/sh -c ${quoted(inside)} workenv "$PWD" "$command"
`;
}

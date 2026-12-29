import { createHash, randomUUID } from "node:crypto";
import { chmodSync, cpSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { Type } from "typebox";
import { afterEach, expect, it, vi } from "vitest";
import { PI_CONTRACT_MODEL, piContractWorld } from "../../../tests/helpers/piContractWorld";
import { piStubRuntime } from "../../../tests/helpers/piStubRuntime";
import {
  placedContractCleanup,
  placedContractWorld,
} from "../../../tests/helpers/placedContractWorld";
import {
  scriptedClaudeCleanup,
  scriptedClaudeWorld,
} from "../../../tests/helpers/scriptedClaudeContract";
import {
  CONTRACT_TOOL,
  CREWMATE_TASK,
  describeSessionContract,
  startContractApi,
} from "../../../tests/helpers/sessionContract";
import { runningCalls } from "../../renderer/src/cards/crewmateState";
import { PROTOCOL_VERSION } from "../../shared/ipc";
import {
  placedTaskFolders,
  SESSION_COPY_FROM_MAX,
  type WorkOrderResponse,
  workOrders,
} from "../../shared/work";
import { changesWithout } from "../connection/contractChanges";
import { createCrewmateTranscriptResolver } from "../observe/transcriptSource";
import { crewmateSessionSpec } from "../orchestrator/crewSession";
import { crewmateSessionsDir } from "../paths";
import type { SessionEvent } from "../session/session";
import { boundTool } from "../session/tools";
import { CrewTranscripts } from "../tasks/crewTranscript";
import { RecordCopy } from "./recordCopy";

/**
 * A computer from before #1997, whose copy still sends its staged skills
 * home: the cases about the home's staged copies run against one, since a
 * current computer sends none (`record-copy-leaves-staged.md`).
 */
const BEFORE_1997 = [
  ...(changesWithout("record-copy-leaves-staged") ?? []),
  // Every open needs a computer that runs the app's commands (PlacedOpens.open).
  "app-command-tool",
];

/** The plain files a session's attach stages, under its staging folder: the rest are links to skills. */
const STAGED_PLAIN = [
  "project-skills/.claude-plugin/plugin.json",
  "tools-plugin/.claude-plugin/plugin.json",
  "tools-plugin/hooks/hooks.json",
  "tools-plugin/hooks/register.js",
].map((name) => expect.stringMatching(new RegExp(`^staged/[^/]+/${name.replaceAll(".", "\\.")}$`)));

/** Read once, before any case spies on it: a second spy would wrap the first. */
const recordCopy = RecordCopy.prototype.copy;

/**
 * Counts the home's copies of a record from their start to their end. The
 * home writes each order's files off the calling thread and forgets the
 * staged sets that computer removed only after its last order, so no order
 * in flight is not yet a copy's end.
 */
function homeCopies() {
  let running = 0;
  let ended = 0;
  vi.spyOn(RecordCopy.prototype, "copy").mockImplementation(function (this: RecordCopy) {
    running += 1;
    return recordCopy.call(this).finally(() => {
      running -= 1;
      ended += 1;
    });
  });
  return { ended: () => ended, settled: () => running === 0 };
}

/**
 * The session contract for a crewmate's conversation held on a computer that
 * runs work (`placedContractWorld`): Claude's factory on the scripted client,
 * held by the computer's `SessionHost` and driven from the home's
 * `PlacedSessions` over the real connection. A placed conversation is only
 * ever a crewmate's, so the crewmate's cases are the ones it passes.
 */

/**
 * Every folder listing, file-size read and file read made through node:fs
 * or node:fs/promises, told to a case that listens (INF-3705, INF-3719);
 * every other case reads straight through. A read of an open file is told
 * by the path it was opened at, with the bytes it took.
 *
 * A sync to disk returns at once, written but not flushed. No case here can
 * see a flush, and the home flushes its mark of a begun change
 * (`PlacedLedger.begin`) once for each call it answers: a case of 200 calls
 * waited on 200 flushes, which a loaded runner's disk stretched past its
 * time limit.
 */
type FsRead = "list" | "stat" | "exists" | "open" | "read" | "link";
const fsReads = vi.hoisted(() => {
  const reads = {
    listen: undefined as ((kind: FsRead, path: string, bytes?: number) => void) | undefined,
    /** The path each open file descriptor was opened at. */
    opened: new Map<number, string>(),
    /** `fn` reading through, telling the listener after; `native` stays reachable. */
    told<F extends (...args: never[]) => unknown>(kind: FsRead, fn: F, counted?: boolean): F {
      const wrapped = ((...args: never[]) => {
        const result = fn(...args);
        const path = String(args[0]);
        const bytes = (value: unknown) =>
          !counted
            ? undefined
            : typeof value === "string"
              ? Buffer.byteLength(value)
              : (value as Buffer).length;
        if (result instanceof Promise)
          void result.then(
            (value) => reads.listen?.(kind, path, bytes(value)),
            () => {},
          );
        else reads.listen?.(kind, path, bytes(result));
        return result;
      }) as unknown as F;
      return Object.assign(wrapped, fn);
    },
  };
  return reads;
});

vi.mock("node:fs", async (load) => {
  const actual = await load<typeof import("node:fs")>();
  const openSync = ((...args: Parameters<typeof actual.openSync>) => {
    const fd = actual.openSync(...args);
    fsReads.opened.set(fd, String(args[0]));
    fsReads.listen?.("open", String(args[0]));
    return fd;
  }) as typeof actual.openSync;
  const readSync = ((fd: number, ...rest: unknown[]) => {
    const read = (actual.readSync as (...args: unknown[]) => number)(fd, ...rest);
    fsReads.listen?.("read", fsReads.opened.get(fd) ?? `fd:${fd}`, read);
    return read;
  }) as typeof actual.readSync;
  return {
    ...actual,
    readdirSync: fsReads.told("list", actual.readdirSync),
    statSync: fsReads.told("stat", actual.statSync),
    lstatSync: fsReads.told("stat", actual.lstatSync),
    existsSync: fsReads.told("exists", actual.existsSync),
    accessSync: fsReads.told("exists", actual.accessSync),
    readFileSync: fsReads.told("read", actual.readFileSync, true),
    readlinkSync: fsReads.told("link", actual.readlinkSync),
    realpathSync: fsReads.told("link", actual.realpathSync),
    openSync,
    readSync,
    fsyncSync: () => {},
  };
});

vi.mock("node:fs/promises", async (load) => {
  const actual = await load<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readdir: fsReads.told("list", actual.readdir),
    stat: fsReads.told("stat", actual.stat),
    lstat: fsReads.told("stat", actual.lstat),
    access: fsReads.told("exists", actual.access),
    readFile: fsReads.told("read", actual.readFile, true),
    readlink: fsReads.told("link", actual.readlink),
    realpath: fsReads.told("link", actual.realpath),
    open: fsReads.told("open", (async (...args: Parameters<typeof actual.open>) =>
      Object.assign(await actual.open(...args), {
        sync: async () => {},
      })) as typeof actual.open),
  };
});

// The copy's walk and writer read through plainFs, which loads node:fs past vi.mock.
vi.mock("../plainFs", async (load) => {
  const actual = await load<typeof import("../plainFs")>();
  return {
    ...actual,
    readdir: fsReads.told("list", actual.readdir),
    lstat: fsReads.told("stat", actual.lstat),
    readFile: fsReads.told("read", actual.readFile, true),
    readlink: fsReads.told("link", actual.readlink),
    open: fsReads.told("open", actual.open),
  };
});

afterEach(async () => {
  fsReads.listen = undefined;
  vi.restoreAllMocks();
  await placedContractCleanup();
  await scriptedClaudeCleanup();
});

// INF-40 / review F1: a Claude prompt has many tool steps but only one turn_end.
it("shows a placed Claude tool result in the Crewmate tab before its prompt ends", async () => {
  const inner = await scriptedClaudeWorld();
  const world = await placedContractWorld(inner);
  const { tasks, paths } = world.placement;
  const session = await world.factory.open({
    ...crewmateSessionSpec(
      paths,
      {
        taskId: CREWMATE_TASK,
        machineId: world.machine,
        cwd: world.homeDir,
        model: world.model,
      },
      world.binding,
    ),
    tools: [
      boundTool({
        name: CONTRACT_TOOL,
        label: "Look up",
        description: "Look the contract answer up.",
        parameters: Type.Object({}),
        run: async () => {
          inner.answer("hang");
          return { text: "Looked up." };
        },
      }),
    ],
  });
  tasks.turns.setSessionFile(CREWMATE_TASK, session.sessionId);
  const events: string[] = [];
  session.subscribe((event) => events.push(event.type));
  inner.answer({ tool: CONTRACT_TOOL, answer: "Not reached while held." });
  const asking = session.prompt("Read the footer on Mac mini.");
  try {
    await expect.poll(() => inner.served().length).toBe(2);
    // The client serves its next request in the computer's own process, and
    // tool_end reaches the home over the connection after that, so wait for
    // the home to hear it (INF-435).
    await expect.poll(() => events).toContain("tool_end");
    expect(events).not.toContain("turn_end");
    const recordDirOf = (id: string) => crewmateSessionsDir(paths, id);
    const resolver = createCrewmateTranscriptResolver({
      recordDirOf,
      backendOf: () => undefined,
      configDirOf: () => undefined,
    });
    const reader = new CrewTranscripts({
      recordDirOf,
      currentSession: (task) => resolver(task).path,
    });
    const read = () => {
      const task = tasks.get(CREWMATE_TASK);
      if (!task) throw new Error("The placed Claude task is missing.");
      return reader.of(task, tasks.timeline(CREWMATE_TASK), false);
    };
    await expect
      .poll(() => read().lines.some((line) => line.kind === "tool" && line.result !== null), {
        timeout: 5_000,
      })
      .toBe(true);
    expect(session.isStreaming()).toBe(true);
    expect(events).not.toContain("turn_end");
  } finally {
    await session.abort();
    await asking;
    session.dispose();
    await session.closed();
  }
});

// INF-40 / review G1: a long check must appear while its tool is still running.
it("shows a placed Claude call as running before its tool_end", async () => {
  let startTool!: () => void;
  const beforeTool = new Promise<void>((resolve) => {
    startTool = resolve;
  });
  let finishTool!: () => void;
  const toolHeld = new Promise<void>((resolve) => {
    finishTool = resolve;
  });
  const inner = await scriptedClaudeWorld({ beforeTool: () => beforeTool });
  const world = await placedContractWorld(inner);
  const { tasks, paths } = world.placement;
  const session = await world.factory.open({
    ...crewmateSessionSpec(
      paths,
      {
        taskId: CREWMATE_TASK,
        machineId: world.machine,
        cwd: world.homeDir,
        model: world.model,
      },
      world.binding,
    ),
    tools: [
      boundTool({
        name: CONTRACT_TOOL,
        label: "Look up",
        description: "Look the contract answer up.",
        parameters: Type.Object({}),
        run: async () => {
          await toolHeld;
          return { text: "Looked up." };
        },
      }),
    ],
  });
  tasks.turns.setSessionFile(CREWMATE_TASK, session.sessionId);
  const events: string[] = [];
  session.subscribe((event) => events.push(event.type));
  const recordDirOf = (id: string) => crewmateSessionsDir(paths, id);
  const resolver = createCrewmateTranscriptResolver({
    recordDirOf,
    backendOf: () => undefined,
    configDirOf: () => undefined,
  });
  const reader = new CrewTranscripts({
    recordDirOf,
    currentSession: (task) => resolver(task).path,
  });
  const read = () => {
    const task = tasks.get(CREWMATE_TASK);
    if (!task) throw new Error("The placed Claude task is missing.");
    return reader.of(task, tasks.timeline(CREWMATE_TASK), false);
  };
  inner.answer({ tool: CONTRACT_TOOL, answer: "The check finished." });
  const asking = session.prompt("Run the long footer check on Mac mini.");
  try {
    // First let request_started's copy finish without a call in it.
    await expect.poll(() => read().lines.some((line) => line.kind === "brief")).toBe(true);
    expect(read().lines.some((line) => line.kind === "tool")).toBe(false);
    startTool();
    await expect.poll(() => events.includes("tool_start")).toBe(true);
    await expect
      .poll(() => read().lines.some((line) => line.kind === "tool" && line.result === null), {
        timeout: 3_000,
      })
      .toBe(true);
    expect(events).not.toContain("tool_end");
    expect(session.isStreaming()).toBe(true);
    const call = read().lines.find((line) => line.kind === "tool");
    expect(call).toBeDefined();
    expect(runningCalls(read().lines, session.isStreaming())).toContain(call?.id);
  } finally {
    startTool();
    finishTool();
    await asking;
    session.dispose();
    await session.closed();
  }
});

// INF-40 / review H1 and INF-341 F1/G1: owner endings stop repeats but preserve the final tail.
it.each([
  "tool-end",
  "turn-end",
  "release",
  "continuation-end",
  "continuation-failure",
  "continuation-complete",
] as const)("copies a delayed call while open and stops the loop at %s", async (ending) => {
  let now = 0;
  const scheduled = new Set<{ due: number; run: () => void }>();
  const schedule = (ms: number, run: () => void) => {
    expect(scheduled.size).toBe(0);
    const timer = { due: now + ms, run };
    scheduled.add(timer);
    return () => {
      scheduled.delete(timer);
    };
  };
  const fireNext = () => {
    const timer = scheduled.values().next().value;
    if (!timer) return;
    scheduled.delete(timer);
    now = Math.max(now, timer.due);
    timer.run();
  };
  let startTool!: () => void;
  const beforeTool = new Promise<void>((resolve) => {
    startTool = resolve;
  });
  let writeTool!: () => void;
  const beforeRecord = new Promise<void>((resolve) => {
    writeTool = resolve;
  });
  let finishTool!: () => void;
  const held = new Promise<void>((resolve) => {
    finishTool = resolve;
  });
  const inner = await scriptedClaudeWorld({
    beforeTool: () => beforeTool,
    beforeToolRecord: () => beforeRecord,
  });
  const world = await placedContractWorld(inner, { now: () => now, schedule });
  const { tasks, paths, devices } = world.placement;
  const ask = devices.ask.bind(devices);
  const copiedAt: number[] = [];
  let copying = 0;
  const sent = vi.spyOn(devices, "ask").mockImplementation(async (device, channel, args) => {
    if (channel === "inf:session:copy") copying += 1;
    try {
      const answer = await ask(device, channel, args);
      if (channel === "inf:session:copy") copiedAt.push(now);
      return answer;
    } finally {
      if (channel === "inf:session:copy") copying -= 1;
    }
  });
  const session = await world.factory.open({
    ...crewmateSessionSpec(
      paths,
      {
        taskId: CREWMATE_TASK,
        machineId: world.machine,
        cwd: world.homeDir,
        model: world.model,
      },
      world.binding,
    ),
    tools: [
      boundTool({
        name: CONTRACT_TOOL,
        label: "Look up",
        description: "Look the contract answer up.",
        parameters: Type.Object({}),
        run: async () => {
          inner.answer("hang");
          await held;
          return { text: "Looked up." };
        },
      }),
    ],
  });
  tasks.turns.setSessionFile(CREWMATE_TASK, session.sessionId);
  const events: string[] = [];
  session.subscribe((event) => {
    events.push(event.type);
  });
  const recordDirOf = (id: string) => crewmateSessionsDir(paths, id);
  const resolver = createCrewmateTranscriptResolver({
    recordDirOf,
    backendOf: () => undefined,
    configDirOf: () => undefined,
  });
  const reader = new CrewTranscripts({
    recordDirOf,
    currentSession: (task) => resolver(task).path,
  });
  const read = () => {
    const task = tasks.get(CREWMATE_TASK);
    if (!task) throw new Error("The placed Claude task is missing.");
    return reader.of(task, tasks.timeline(CREWMATE_TASK), false);
  };
  const continuation =
    ending === "continuation-end" ||
    ending === "continuation-failure" ||
    ending === "continuation-complete";
  if (continuation) {
    inner.answer({ text: "The background check started." });
    await session.prompt("Start the footer check in the background.");
    events.length = 0;
  }
  inner.answer({ tool: CONTRACT_TOOL, answer: "The check finished." });
  if (continuation) inner.continueTurn();
  const asking = continuation
    ? Promise.resolve()
    : session.prompt("Run the long footer check on Mac mini.");
  try {
    await expect
      .poll(() => {
        fireNext();
        return read().lines.some((line) => line.kind === "brief");
      })
      .toBe(true);
    const copiesBeforeTool = copiedAt.length;
    startTool();
    await expect.poll(() => events.includes("tool_start")).toBe(true);
    // Let the tool_start copy read the file before the client writes its call.
    await expect
      .poll(
        () => {
          fireNext();
          return copiedAt.length;
        },
        { timeout: 3_000 },
      )
      .toBe(copiesBeforeTool + 1);
    expect(read().lines.some((line) => line.kind === "tool")).toBe(false);
    writeTool();
    await expect
      .poll(
        () => {
          fireNext();
          return read().lines.some((line) => line.kind === "tool" && line.result === null);
        },
        { timeout: 3_000 },
      )
      .toBe(true);
    expect(events).not.toContain("tool_end");
    expect(events).not.toContain("turn_end");
    if (continuation) {
      expect(events).toContain("continuation_started");
      expect(events).not.toContain("continuation_ended");
    } else expect(session.isStreaming()).toBe(true);
    for (let n = Math.max(1, copiesBeforeTool); n < copiedAt.length; n++)
      expect((copiedAt[n] ?? 0) - (copiedAt[n - 1] ?? 0)).toBeGreaterThanOrEqual(1_000);
    if (ending === "tool-end") {
      finishTool();
      await expect.poll(() => events.includes("tool_end")).toBe(true);
      await expect.poll(() => events.filter((type) => type === "request_started").length).toBe(2);
      // The last call ended and the next request hangs, so no event follows:
      // once a copy brings the result home, the loop runs out with no copy on
      // its way and none armed. Read the loop before firing: right after firing
      // an armed copy the schedule is empty whether or not the loop stops (INF-454).
      await expect
        .poll(() => {
          const loop = { copying, armed: scheduled.size };
          fireNext();
          return {
            ...loop,
            result: read().lines.some((line) => line.kind === "tool" && line.result !== null),
          };
        })
        .toEqual({ copying: 0, armed: 0, result: true });
    } else if (ending === "turn-end") {
      await session.abort();
      await asking;
      expect(events).not.toContain("tool_end");
      expect(scheduled.size).toBe(0);
    } else if (continuation) {
      if (ending === "continuation-complete") {
        inner.answer({ text: "The check finished." });
        finishTool();
      } else {
        inner.endClient(
          ending === "continuation-failure" ? new Error("Client stream failed") : undefined,
        );
      }
      await expect.poll(() => events.includes("continuation_ended")).toBe(true);
      if (ending === "continuation-complete") {
        expect(events).toContain("tool_end");
        expect(events).toContain("turn_end");
        expect(events.indexOf("turn_end")).toBeLessThan(events.indexOf("continuation_ended"));
      } else {
        expect(events).not.toContain("turn_end");
        expect(events).not.toContain("tool_end");
      }
      // G1: the last coalesced copy survives the ending, then no repeat is armed.
      // The ending can arrive while a copy asked before it is still on its way,
      // and that copy may lack the tail, so the home arms the final copy once it
      // answers: wait for that copy to be armed before firing it (INF-445).
      await expect.poll(() => scheduled.size).toBe(1);
      const copiesBeforeTail = copiedAt.length;
      fireNext();
      await expect.poll(() => copiedAt.length).toBe(copiesBeforeTail + 1);
      if (ending === "continuation-complete") {
        await expect
          .poll(() => read().lines)
          .toContainEqual(expect.objectContaining({ kind: "said", text: "The check finished." }));
      }
      expect(scheduled.size).toBe(0);
    } else {
      session.dispose();
      expect(scheduled.size).toBe(0);
    }
  } finally {
    startTool();
    writeTool();
    finishTool();
    await session.abort();
    await asking;
    session.dispose();
    await session.closed();
    sent.mockRestore();
  }
});

// INF-3612: the real client wrote a call's result after its tool_end and its
// next request, so the copy loop stopped first and the Crewmate tab showed the
// finished call as running until another event came (placedClaudeCost's wait).
it("keeps copying after a placed Claude call ends until its late result reaches the home", async () => {
  let now = 0;
  const scheduled = new Set<{ due: number; run: () => void }>();
  const schedule = (ms: number, run: () => void) => {
    expect(scheduled.size).toBe(0);
    const timer = { due: now + ms, run };
    scheduled.add(timer);
    return () => {
      scheduled.delete(timer);
    };
  };
  const fireNext = () => {
    const timer = scheduled.values().next().value;
    if (!timer) return;
    scheduled.delete(timer);
    now = Math.max(now, timer.due);
    timer.run();
  };
  let writeResult!: () => void;
  const resultHeld = new Promise<void>((resolve) => {
    writeResult = resolve;
  });
  const inner = await scriptedClaudeWorld({ beforeResultRecord: () => resultHeld });
  const world = await placedContractWorld(inner, { now: () => now, schedule });
  const { tasks, paths, devices } = world.placement;
  const ask = devices.ask.bind(devices);
  const copiedAt: number[] = [];
  let copying = 0;
  const sent = vi.spyOn(devices, "ask").mockImplementation(async (device, channel, args) => {
    if (channel === "inf:session:copy") copying += 1;
    try {
      const answer = await ask(device, channel, args);
      if (channel === "inf:session:copy") copiedAt.push(now);
      return answer;
    } finally {
      if (channel === "inf:session:copy") copying -= 1;
    }
  });
  const session = await world.factory.open({
    ...crewmateSessionSpec(
      paths,
      {
        taskId: CREWMATE_TASK,
        machineId: world.machine,
        cwd: world.homeDir,
        model: world.model,
      },
      world.binding,
    ),
    tools: [
      boundTool({
        name: CONTRACT_TOOL,
        label: "Look up",
        description: "Look the contract answer up.",
        parameters: Type.Object({}),
        run: async () => {
          inner.answer("hang");
          return { text: "Looked up." };
        },
      }),
    ],
  });
  tasks.turns.setSessionFile(CREWMATE_TASK, session.sessionId);
  const events: string[] = [];
  session.subscribe((event) => {
    events.push(event.type);
  });
  const recordDirOf = (id: string) => crewmateSessionsDir(paths, id);
  const resolver = createCrewmateTranscriptResolver({
    recordDirOf,
    backendOf: () => undefined,
    configDirOf: () => undefined,
  });
  const reader = new CrewTranscripts({
    recordDirOf,
    currentSession: (task) => resolver(task).path,
  });
  const read = () => {
    const task = tasks.get(CREWMATE_TASK);
    if (!task) throw new Error("The placed Claude task is missing.");
    return reader.of(task, tasks.timeline(CREWMATE_TASK), false);
  };
  const resultHome = () =>
    read().lines.some((line) => line.kind === "tool" && line.result !== null);
  inner.answer({ tool: CONTRACT_TOOL, answer: "Not reached while held." });
  const asking = session.prompt("Run the footer check on Mac mini.");
  try {
    // The call ended and the next request hangs, so no event follows it.
    await expect.poll(() => events.includes("tool_end")).toBe(true);
    await expect.poll(() => events.filter((type) => type === "request_started").length).toBe(2);
    await expect
      .poll(() => {
        fireNext();
        return read().lines.some((line) => line.kind === "tool" && line.result === null);
      })
      .toBe(true);
    // While the client has not written the result, the loop goes on copying.
    const copiesBeforeResult = copiedAt.length;
    await expect
      .poll(() => {
        fireNext();
        return copiedAt.length;
      })
      .toBeGreaterThanOrEqual(copiesBeforeResult + 2);
    expect(resultHome()).toBe(false);
    expect(events).not.toContain("turn_end");
    writeResult();
    // Once a copy brings the result home, the loop runs out with no copy on
    // its way and none armed. Read the loop before firing (INF-454).
    await expect
      .poll(() => {
        const loop = { copying, armed: scheduled.size };
        fireNext();
        return { ...loop, result: resultHome() };
      })
      .toEqual({ copying: 0, armed: 0, result: true });
    expect(events).not.toContain("turn_end");
  } finally {
    writeResult();
    await session.abort();
    await asking;
    session.dispose();
    await session.closed();
    sent.mockRestore();
  }
});

// INF-3705: Claude crewmates running long turns on another computer froze
// the home's main thread: after every copy of the record, the check for a
// call still missing its result listed the record's folder and read the size
// of every file in it, staged skill copies included, once for each call the
// turn had ended.
it("reads a placed Claude record's own files once per check however many calls its turn ended", async () => {
  const CALLS = 200;
  let now = 0;
  const scheduled = new Set<{ due: number; run: () => void }>();
  const schedule = (ms: number, run: () => void) => {
    expect(scheduled.size).toBe(0);
    const timer = { due: now + ms, run };
    scheduled.add(timer);
    return () => {
      scheduled.delete(timer);
    };
  };
  const fireNext = () => {
    const timer = scheduled.values().next().value;
    if (!timer) return;
    scheduled.delete(timer);
    now = Math.max(now, timer.due);
    timer.run();
  };
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const inner = await scriptedClaudeWorld({
    // The model goes on calling until CALLS calls ended, then thinks on.
    beforeTool: () => (calls++ < CALLS ? Promise.resolve() : held),
    // The last call's result reaches the transcript late, so the check holds the loop.
    beforeResultRecord: () => (calls === CALLS ? held : Promise.resolve()),
  });
  const world = await placedContractWorld(inner, {
    now: () => now,
    schedule,
    changes: BEFORE_1997,
  });
  const { tasks, paths, devices } = world.placement;
  // The working copy's own skills, which the session stages beside its record there.
  cpSync(
    join(process.cwd(), ".claude", "skills", "infinitary-design"),
    join(world.homeDir, ".claude", "skills", "infinitary-design"),
    { recursive: true },
  );
  const recordDir = crewmateSessionsDir(paths, CREWMATE_TASK);
  const stagedDir = join(recordDir, "staged");
  // What the check after a copy reads: whatever was read since the copy's last answer.
  let sinceAnswer = { listings: 0, stagedReads: 0 };
  fsReads.listen = (kind, path) => {
    if (kind === "list" && path === recordDir) sinceAnswer.listings += 1;
    if (kind === "stat" && path.startsWith(stagedDir)) sinceAnswer.stagedReads += 1;
  };
  const ask = devices.ask.bind(devices);
  let copying = 0;
  let copies = 0;
  const sent = vi.spyOn(devices, "ask").mockImplementation(async (device, channel, args) => {
    if (channel === "inf:session:copy") copying += 1;
    try {
      const answer = await ask(device, channel, args);
      if (channel === "inf:session:copy") {
        copies += 1;
        sinceAnswer = { listings: 0, stagedReads: 0 };
      }
      return answer;
    } finally {
      if (channel === "inf:session:copy") copying -= 1;
    }
  });
  const session = await world.factory.open({
    ...crewmateSessionSpec(
      paths,
      {
        taskId: CREWMATE_TASK,
        machineId: world.machine,
        cwd: world.homeDir,
        model: world.model,
      },
      world.binding,
    ),
    tools: [
      boundTool({
        name: CONTRACT_TOOL,
        label: "Look up",
        description: "Look the contract answer up.",
        parameters: Type.Object({}),
        run: async () => ({ text: "Looked up." }),
      }),
    ],
  });
  tasks.turns.setSessionFile(CREWMATE_TASK, session.sessionId);
  const events: string[] = [];
  session.subscribe((event) => {
    events.push(event.type);
  });
  const count = (type: string) => events.filter((each) => each === type).length;
  /** One live copy and the check after it: done once the check armed the next copy. */
  const copyAndCheck = async () => {
    const before = copies;
    fireNext();
    await expect
      .poll(() => copies > before && copying === 0 && scheduled.size === 1, { timeout: 5_000 })
      .toBe(true);
  };
  inner.answer("loop");
  const asking = session.prompt("Run the footer check on Mac mini, file by file.");
  try {
    await expect
      .poll(() => ({ ended: count("tool_end"), requests: count("request_started") }), {
        timeout: 5_000,
      })
      .toEqual({ ended: CALLS, requests: CALLS + 1 });
    await expect.poll(() => scheduled.size).toBe(1);
    await copyAndCheck();
    // The staged plugin's own files come home; its skills are links there, which no copy follows.
    expect(readdirSync(stagedDir, { recursive: true, encoding: "utf8" })).toContainEqual(
      expect.stringMatching(/\.claude-plugin\/plugin\.json$/),
    );
    expect(events).not.toContain("turn_end");
    // Nothing more happens there, so this copy's check is all the next one reads.
    await copyAndCheck();
    expect({ ...sinceAnswer }).toEqual({ listings: 1, stagedReads: 0 });
  } finally {
    release();
    await session.abort();
    await asking;
    session.dispose();
    await session.closed();
    sent.mockRestore();
  }
});

/**
 * What the home reads from disk over one step of a placed Claude turn that
 * already ended `calls` calls: from the step's events arriving, through the
 * live copy of the record they start, to the check after it. Only reads in
 * the home's own folder count, each told by its kind and where in that folder
 * it reads, with the record's staged skills named by what they are.
 */
async function homeReadsOverOneStep(calls: number) {
  let now = 0;
  const scheduled = new Set<{ due: number; run: () => void }>();
  const schedule = (ms: number, run: () => void) => {
    expect(scheduled.size).toBe(0);
    const timer = { due: now + ms, run };
    scheduled.add(timer);
    return () => {
      scheduled.delete(timer);
    };
  };
  const fireNext = () => {
    const timer = scheduled.values().next().value;
    if (!timer) return;
    scheduled.delete(timer);
    now = Math.max(now, timer.due);
    timer.run();
  };
  // The model makes `calls` calls on its own, then each further call waits to be let go.
  let started = 0;
  const waiting: (() => void)[] = [];
  const inner = await scriptedClaudeWorld({
    beforeTool: () =>
      started++ < calls ? Promise.resolve() : new Promise((go) => waiting.push(go)),
  });
  const world = await placedContractWorld(inner, {
    now: () => now,
    schedule,
    changes: BEFORE_1997,
  });
  const { tasks, paths, devices } = world.placement;
  // The working copy's own skills, which the session stages beside its record there.
  cpSync(
    join(process.cwd(), ".claude", "skills", "infinitary-design"),
    join(world.homeDir, ".claude", "skills", "infinitary-design"),
    { recursive: true },
  );
  const recordDir = crewmateSessionsDir(paths, CREWMATE_TASK);
  const theirs = placedTaskFolders(join(world.computerDir, "tasks"), CREWMATE_TASK).sessions;
  // The computer runs in this process too, and its reads are its own work:
  // its folders, its client's, and on a Linux runner its crew memory watch's
  // cgroup files, read on a real-time timer that a step can land on.
  const inHome = (path: string) =>
    path === paths.userData || path.startsWith(`${paths.userData}${sep}`);
  let sessionId = "";
  const where = (path: string) => {
    const named = sessionId ? path.replaceAll(sessionId, "<session>") : path;
    if (named.startsWith(join(recordDir, "staged"))) return "record:staged";
    if (named.startsWith(recordDir)) return `record${named.slice(recordDir.length)}`;
    return `home${named.slice(paths.userData.length)}`;
  };
  // Over the step: each read by its kind and place, the bytes the reads took, and the bytes copied home.
  let reads: Record<string, number> | undefined;
  let bytesRead = 0;
  let bytesCopied = 0;
  fsReads.listen = (kind, path, took) => {
    if (!reads || !inHome(path)) return;
    const key = `${kind} ${where(path)}`;
    reads[key] = (reads[key] ?? 0) + 1;
    bytesRead += took ?? 0;
  };
  const ask = devices.ask.bind(devices);
  const home = homeCopies();
  const sent = vi.spyOn(devices, "ask").mockImplementation(async (device, channel, args) => {
    const answer = await ask(device, channel, args);
    if (channel === "inf:session:copy")
      for (const file of (answer as WorkOrderResponse<"inf:session:copy">).files)
        if (reads) bytesCopied += Buffer.byteLength(file.data, "base64");
    return answer;
  });
  const session = await world.factory.open({
    ...crewmateSessionSpec(
      paths,
      { taskId: CREWMATE_TASK, machineId: world.machine, cwd: world.homeDir, model: world.model },
      world.binding,
    ),
    tools: [
      boundTool({
        name: CONTRACT_TOOL,
        label: "Look up",
        description: "Look the contract answer up.",
        parameters: Type.Object({}),
        run: async () => ({ text: "Looked up." }),
      }),
    ],
  });
  tasks.turns.setSessionFile(CREWMATE_TASK, session.sessionId);
  sessionId = session.sessionId;
  const events: string[] = [];
  session.subscribe((event) => {
    events.push(event.type);
  });
  const count = (type: string) => events.filter((each) => each === type).length;
  /** The model asked again and waits to make its next call, with every call before it ended. */
  const waitingAfter = async (ended: number) => {
    await expect
      .poll(
        () => ({
          ended: count("tool_end"),
          requests: count("request_started"),
          waiting: waiting.length,
        }),
        { timeout: 10_000 },
      )
      .toEqual({ ended, requests: ended + 1, waiting: 1 });
    await expect.poll(() => scheduled.size).toBe(1);
  };
  /** One live copy and the check after it: done once the check armed or left the next copy. */
  const copyAndCheck = async () => {
    const before = home.ended();
    fireNext();
    await expect.poll(() => home.ended() > before && home.settled(), { timeout: 5_000 }).toBe(true);
    // The check after the copy runs in the copy's settling callbacks, which end within a tick.
    await new Promise((resolve) => setImmediate(resolve));
  };
  inner.answer("loop");
  const asking = session.prompt("Run the footer check on Mac mini, file by file.");
  try {
    await waitingAfter(calls);
    // An attach rebuilds the staged plugins there; the step starts from a copy of them whole.
    await expect
      .poll(() => Object.keys(filesOf(theirs)), { timeout: 5_000 })
      .toEqual(expect.arrayContaining(STAGED_PLAIN));
    await copyAndCheck();
    // The staged plugins' own files come home; their skills are links there, which no copy follows.
    expect(filesOf(recordDir)).toEqual(filesOf(theirs));
    // One more step, read from its first event to the check after its copy.
    reads = {};
    waiting.shift()?.();
    await waitingAfter(calls + 1);
    await copyAndCheck();
    const step = { reads, bytesRead, bytesCopied };
    reads = undefined;
    return step;
  } finally {
    reads = undefined;
    for (const go of waiting.splice(0)) go();
    await session.abort();
    await asking;
    session.dispose();
    await session.closed();
    sent.mockRestore();
  }
}

// INF-3719: a step of a placed crewmate's turn must cost the home the same
// disk work early in a turn as late in it, whichever function does the reading;
// INF-3705's freeze was a check that read once more for every call the turn
// had ended.
it("reads the same from disk for a step of a placed Claude turn however many calls it ended", async () => {
  const early = await homeReadsOverOneStep(25);
  await placedContractCleanup();
  await scriptedClaudeCleanup();
  const late = await homeReadsOverOneStep(100);
  // The same reads of the same files, step for step: a read repeated per ended call shows here.
  expect(late.reads).toEqual(early.reads);
  // And no read takes more than the step brought home: a whole growing file read again shows here.
  for (const step of [early, late]) {
    expect(step.bytesCopied).toBeGreaterThan(0);
    expect(step.bytesRead).toBeLessThanOrEqual(step.bytesCopied);
  }
});

// INF-4224: the home walked every staged skill file of a record before each
// copy of it, 97% of what a walk read, and dozens of walks in one turn of the
// event loop stalled the app; a step's copy lists the staged folder once.
it("reads none of the record's staged skills for a step of a placed Claude turn", async () => {
  const step = await homeReadsOverOneStep(1);
  expect(Object.entries(step.reads).filter(([read]) => read.endsWith(" record:staged"))).toEqual([
    ["list record:staged", 1],
  ]);
});

/** The plain files under `dir`, by path and content, as a copy carries them: no link is followed. */
function filesOf(dir: string): Record<string, string> {
  return Object.fromEntries(
    plainNamesOf(dir).map((name) => [
      name,
      createHash("sha256")
        .update(readFileSync(join(dir, name)))
        .digest("hex"),
    ]),
  );
}

/**
 * The plain files' paths under `dir`, sorted. Node's recursive readdir enters
 * a linked folder, so this walks one folder at a time and never enters a link.
 */
function plainNamesOf(dir: string, under = ""): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(dir, under), { withFileTypes: true })) {
    const name = under ? `${under}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...plainNamesOf(dir, name));
    else if (entry.isFile()) found.push(name);
  }
  return found.sort();
}

// INF-4240: the home's copy of a task's record kept the staged skills of
// every earlier session after that computer had removed them, until it held
// 1,030 files. Each copy named them all, past what one copy may name, so the
// computer refused every copy and the home's transcript stopped short of its own.
it("keeps a placed record's copy home up to date however many files the home's copy holds", async () => {
  let now = 0;
  const scheduled = new Set<{ due: number; run: () => void }>();
  const schedule = (ms: number, run: () => void) => {
    const timer = { due: now + ms, run };
    scheduled.add(timer);
    return () => {
      scheduled.delete(timer);
    };
  };
  const fireNext = () => {
    const timer = scheduled.values().next().value;
    if (!timer) return;
    scheduled.delete(timer);
    now = Math.max(now, timer.due);
    timer.run();
  };
  // The model makes one call on its own, then each further call waits to be let go.
  let started = 0;
  const waiting: (() => void)[] = [];
  const inner = await scriptedClaudeWorld({
    beforeTool: () => (started++ < 1 ? Promise.resolve() : new Promise((go) => waiting.push(go))),
  });
  const world = await placedContractWorld(inner, {
    now: () => now,
    schedule,
    changes: BEFORE_1997,
  });
  const { tasks, paths, devices } = world.placement;
  // The working copy's own skills, which each session stages beside its record there.
  cpSync(
    join(process.cwd(), ".claude", "skills", "infinitary-design"),
    join(world.homeDir, ".claude", "skills", "infinitary-design"),
    { recursive: true },
  );
  const recordDir = crewmateSessionsDir(paths, CREWMATE_TASK);
  const stagedDir = join(recordDir, "staged");
  const theirs = placedTaskFolders(join(world.computerDir, "tasks"), CREWMATE_TASK).sessions;
  const ask = devices.ask.bind(devices);
  const home = homeCopies();
  const copies: ("answered" | "refused")[] = [];
  const sent = vi.spyOn(devices, "ask").mockImplementation(async (device, channel, args) => {
    if (channel !== "inf:session:copy") return ask(device, channel, args);
    try {
      const answer = await ask(device, channel, args);
      copies.push("answered");
      return answer;
    } catch (caught) {
      copies.push("refused");
      throw caught;
    }
  });
  const session = await world.factory.open({
    ...crewmateSessionSpec(
      paths,
      { taskId: CREWMATE_TASK, machineId: world.machine, cwd: world.homeDir, model: world.model },
      world.binding,
    ),
    tools: [
      boundTool({
        name: CONTRACT_TOOL,
        label: "Look up",
        description: "Look the contract answer up.",
        parameters: Type.Object({}),
        run: async () => ({ text: "Looked up." }),
      }),
    ],
  });
  tasks.turns.setSessionFile(CREWMATE_TASK, session.sessionId);
  const events: string[] = [];
  session.subscribe((event) => {
    events.push(event.type);
  });
  const count = (type: string) => events.filter((each) => each === type).length;
  /** The model asked again and waits to make its next call, with every call before it ended. */
  const waitingAfter = async (ended: number) => {
    await expect
      .poll(
        () => ({
          ended: count("tool_end"),
          requests: count("request_started"),
          waiting: waiting.length,
        }),
        { timeout: 10_000 },
      )
      .toEqual({ ended, requests: ended + 1, waiting: 1 });
    await expect.poll(() => scheduled.size).toBe(1);
  };
  /** The live copy a step armed, run to its end, with every file it brought written. */
  const liveCopy = async () => {
    const before = home.ended();
    fireNext();
    await expect.poll(() => home.ended() > before && home.settled(), { timeout: 5_000 }).toBe(true);
  };
  inner.answer("loop");
  const asking = session.prompt("Run the footer check on Mac mini, file by file.");
  try {
    await waitingAfter(1);
    // An attach rebuilds the staged plugins there; the first copy brings them home whole.
    await expect
      .poll(() => Object.keys(filesOf(theirs)), { timeout: 5_000 })
      .toEqual(expect.arrayContaining(STAGED_PLAIN));
    await liveCopy();
    expect(filesOf(recordDir)).toEqual(filesOf(theirs));
    const [current] = readdirSync(stagedDir);
    if (!current) throw new Error("The first copy brought no staged skills home.");
    // The staged skills of earlier sessions, which that computer removed as each later one staged its own.
    // A fixed count, never a loop until the folder holds enough: with nothing in the set to copy, that
    // loop holds the event loop for good, so no time limit can end it.
    for (let set = 0; set < SESSION_COPY_FROM_MAX / STAGED_PLAIN.length; set += 1)
      cpSync(join(stagedDir, current), join(stagedDir, randomUUID()), { recursive: true });
    expect(plainNamesOf(recordDir).length).toBeGreaterThan(SESSION_COPY_FROM_MAX);
    // The next step there, and its copy home.
    waiting.shift()?.();
    await waitingAfter(2);
    await liveCopy();
    expect(copies).not.toContain("refused");
    expect(filesOf(recordDir)).toEqual(filesOf(theirs));
  } finally {
    for (const go of waiting.splice(0)) go();
    await session.abort();
    await asking;
    session.dispose();
    await session.closed();
    sent.mockRestore();
  }
});

// #1997: the home's copy of a work computer's record wrote each session's
// linked skill folders as whole files, 28 times their size there, and kept
// every earlier session's for good.
it("brings a placed record home without the skills its session staged there", async () => {
  let now = 0;
  const scheduled = new Set<{ due: number; run: () => void }>();
  const schedule = (ms: number, run: () => void) => {
    const timer = { due: now + ms, run };
    scheduled.add(timer);
    return () => {
      scheduled.delete(timer);
    };
  };
  const fireNext = () => {
    const timer = scheduled.values().next().value;
    if (!timer) return;
    scheduled.delete(timer);
    now = Math.max(now, timer.due);
    timer.run();
  };
  let started = 0;
  const waiting: (() => void)[] = [];
  const inner = await scriptedClaudeWorld({
    beforeTool: () => (started++ < 1 ? Promise.resolve() : new Promise((go) => waiting.push(go))),
  });
  const world = await placedContractWorld(inner, { now: () => now, schedule });
  const { tasks, paths, devices } = world.placement;
  // The working copy's own skills, which the session stages beside its record there.
  cpSync(
    join(process.cwd(), ".claude", "skills", "infinitary-design"),
    join(world.homeDir, ".claude", "skills", "infinitary-design"),
    { recursive: true },
  );
  const recordDir = crewmateSessionsDir(paths, CREWMATE_TASK);
  const theirs = placedTaskFolders(join(world.computerDir, "tasks"), CREWMATE_TASK).sessions;
  // What an earlier version's copies left here: a session's staged skills and the shared folder before those.
  const leftSession = join(
    recordDir,
    "staged",
    randomUUID(),
    "project-skills",
    "infinitary-design",
  );
  cpSync(join(process.cwd(), ".claude", "skills", "infinitary-design"), leftSession, {
    recursive: true,
  });
  cpSync(
    join(process.cwd(), ".claude", "skills", "infinitary-design"),
    join(recordDir, "project-skills", "infinitary-design"),
    { recursive: true },
  );
  const ask = devices.ask.bind(devices);
  const home = homeCopies();
  const copied: string[] = [];
  const sent = vi.spyOn(devices, "ask").mockImplementation(async (device, channel, args) => {
    if (channel !== "inf:session:copy") return ask(device, channel, args);
    const answer = (await ask(device, channel, args)) as WorkOrderResponse<"inf:session:copy">;
    copied.push(...answer.files.map((file) => file.name));
    return answer;
  });
  const session = await world.factory.open({
    ...crewmateSessionSpec(
      paths,
      { taskId: CREWMATE_TASK, machineId: world.machine, cwd: world.homeDir, model: world.model },
      world.binding,
    ),
    tools: [
      boundTool({
        name: CONTRACT_TOOL,
        label: "Look up",
        description: "Look the contract answer up.",
        parameters: Type.Object({}),
        run: async () => ({ text: "Looked up." }),
      }),
    ],
  });
  tasks.turns.setSessionFile(CREWMATE_TASK, session.sessionId);
  const events: string[] = [];
  session.subscribe((event) => {
    events.push(event.type);
  });
  const count = (type: string) => events.filter((each) => each === type).length;
  inner.answer("loop");
  const asking = session.prompt("Run the footer check on Mac mini, file by file.");
  try {
    await expect
      .poll(() => ({ ended: count("tool_end"), waiting: waiting.length }), { timeout: 10_000 })
      .toEqual({ ended: 1, waiting: 1 });
    await expect.poll(() => scheduled.size).toBe(1);
    const before = home.ended();
    fireNext();
    await expect.poll(() => home.ended() > before && home.settled(), { timeout: 5_000 }).toBe(true);
    const record = (files: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(files).filter(([name]) => !/^(staged|project-skills)\//.test(name)),
      );
    // The session staged its skills there, as links, and they stayed there.
    const skill = Object.keys(filesOf(theirs))
      .find((name) => /^staged\/[^/]+\/project-skills\/\.claude-plugin\/plugin\.json$/.test(name))
      ?.replace(".claude-plugin/plugin.json", "skills/infinitary-design");
    expect(skill && lstatSync(join(theirs, skill)).isSymbolicLink()).toBe(true);
    expect(copied.filter((name) => !(name in record(filesOf(theirs))))).toEqual([]);
    // Here the record is whole, and no staged skills are left, earlier versions' included.
    expect(filesOf(recordDir)).toEqual(record(filesOf(theirs)));
  } finally {
    for (const go of waiting.splice(0)) go();
    await session.abort();
    await asking;
    session.dispose();
    await session.closed();
    sent.mockRestore();
  }
});

// INF-4240: a copy that computer refused was asked again every second while
// a call's result was still missing here: 858 refusals in one six-hour run.
it.skipIf(process.getuid?.() === 0)(
  "asks a refused copy of a placed record again at the turn's end, not every second",
  async () => {
    let now = 0;
    const scheduled = new Set<{ due: number; run: () => void }>();
    const schedule = (ms: number, run: () => void) => {
      expect(scheduled.size).toBe(0);
      const timer = { due: now + ms, run };
      scheduled.add(timer);
      return () => {
        scheduled.delete(timer);
      };
    };
    const fireNext = () => {
      const timer = scheduled.values().next().value;
      if (!timer) return;
      scheduled.delete(timer);
      now = Math.max(now, timer.due);
      timer.run();
    };
    let writeResult!: () => void;
    const resultHeld = new Promise<void>((resolve) => {
      writeResult = resolve;
    });
    const inner = await scriptedClaudeWorld({ beforeResultRecord: () => resultHeld });
    const world = await placedContractWorld(inner, {
      now: () => now,
      schedule,
      changes: BEFORE_1997,
    });
    const { tasks, paths, devices } = world.placement;
    // The working copy's own skills, which the session stages beside its record there.
    cpSync(
      join(process.cwd(), ".claude", "skills", "infinitary-design"),
      join(world.homeDir, ".claude", "skills", "infinitary-design"),
      { recursive: true },
    );
    const theirs = placedTaskFolders(join(world.computerDir, "tasks"), CREWMATE_TASK).sessions;
    const ask = devices.ask.bind(devices);
    let copying = 0;
    const copies: ("answered" | "refused")[] = [];
    const sent = vi.spyOn(devices, "ask").mockImplementation(async (device, channel, args) => {
      if (channel !== "inf:session:copy") return ask(device, channel, args);
      copying += 1;
      try {
        const answer = await ask(device, channel, args);
        copies.push("answered");
        return answer;
      } catch (caught) {
        copies.push("refused");
        throw caught;
      } finally {
        copying -= 1;
      }
    });
    const session = await world.factory.open({
      ...crewmateSessionSpec(
        paths,
        { taskId: CREWMATE_TASK, machineId: world.machine, cwd: world.homeDir, model: world.model },
        world.binding,
      ),
      tools: [
        boundTool({
          name: CONTRACT_TOOL,
          label: "Look up",
          description: "Look the contract answer up.",
          parameters: Type.Object({}),
          run: async () => {
            inner.answer("hang");
            return { text: "Looked up." };
          },
        }),
      ],
    });
    tasks.turns.setSessionFile(CREWMATE_TASK, session.sessionId);
    const events: string[] = [];
    session.subscribe((event) => {
      events.push(event.type);
    });
    const recordDirOf = (id: string) => crewmateSessionsDir(paths, id);
    const resolver = createCrewmateTranscriptResolver({
      recordDirOf,
      backendOf: () => undefined,
      configDirOf: () => undefined,
    });
    const reader = new CrewTranscripts({
      recordDirOf,
      currentSession: (task) => resolver(task).path,
    });
    const calls = () => {
      const task = tasks.get(CREWMATE_TASK);
      if (!task) throw new Error("The placed Claude task is missing.");
      return reader
        .of(task, tasks.timeline(CREWMATE_TASK), false)
        .lines.filter((line) => line.kind === "tool");
    };
    inner.answer({ tool: CONTRACT_TOOL, answer: "Not reached while held." });
    const asking = session.prompt("Run the footer check on Mac mini.");
    let locked: string | undefined;
    try {
      // The call ended and the next request hangs; the copy home holds the call, not its result.
      await expect.poll(() => events.includes("tool_end")).toBe(true);
      await expect.poll(() => events.filter((type) => type === "request_started").length).toBe(2);
      await expect
        .poll(() => {
          fireNext();
          return calls().some((line) => line.result === null);
        })
        .toBe(true);
      // A file of the record there that computer cannot read, so it refuses each copy.
      const manifest = Object.keys(filesOf(join(theirs, "staged"))).find((name) =>
        name.endsWith(".claude-plugin/plugin.json"),
      );
      if (!manifest) throw new Error("The session staged no plugin there.");
      locked = join(theirs, "staged", manifest);
      chmodSync(locked, 0o000);
      await expect
        .poll(() => {
          fireNext();
          return copies.includes("refused") && copying === 0;
        })
        .toBe(true);
      await new Promise((resolve) => setImmediate(resolve));
      // Ten seconds pass with the call's result still missing here, and no copy goes again.
      const asked = copies.length;
      for (let second = 0; second < 10; second += 1) {
        now += 1_000;
        fireNext();
        await new Promise((resolve) => setImmediate(resolve));
      }
      expect({ armed: scheduled.size, copies: copies.length }).toEqual({ armed: 0, copies: asked });
      // The computer reads the file again, and the turn's end copies the record home.
      chmodSync(locked, 0o600);
      locked = undefined;
      writeResult();
      await session.abort();
      await asking;
      expect(copies.slice(asked)).toEqual(["answered"]);
      expect(calls().every((line) => line.result !== null)).toBe(true);
    } finally {
      if (locked) chmodSync(locked, 0o600);
      writeResult();
      await session.abort();
      await asking;
      session.dispose();
      await session.closed();
      sent.mockRestore();
    }
  },
);

// INF-341 F2: only refresh-capable Claude needs eventless open-call polling.
it.each([
  { backend: "claude", protocolVersion: "8.14.0" },
  { backend: "pi", protocolVersion: PROTOCOL_VERSION },
] as const)(
  "keeps event-driven copies for $backend on $protocolVersion",
  async ({ backend, protocolVersion }) => {
    let now = 0;
    const scheduled = new Set<{ due: number; run: () => void }>();
    let finishTool!: () => void;
    const held = new Promise<void>((resolve) => {
      finishTool = resolve;
    });
    const api = backend === "pi" ? await startContractApi() : undefined;
    const inner = api
      ? await piContractWorld(api, await piStubRuntime(api.url, PI_CONTRACT_MODEL))
      : await scriptedClaudeWorld();
    const world = await placedContractWorld(inner, {
      protocolVersion,
      homeProtocolVersion: protocolVersion,
      now: () => now,
      schedule: (ms, run) => {
        const timer = { due: now + ms, run };
        scheduled.add(timer);
        return () => {
          scheduled.delete(timer);
        };
      },
    });
    const { paths, devices } = world.placement;
    const ask = devices.ask.bind(devices);
    let copies = 0;
    let copying = 0;
    const sent = vi.spyOn(devices, "ask").mockImplementation(async (device, channel, args) => {
      if (channel === "inf:session:copy") copying += 1;
      try {
        const answer = await ask(device, channel, args);
        if (channel === "inf:session:copy") copies += 1;
        return answer;
      } finally {
        if (channel === "inf:session:copy") copying -= 1;
      }
    });
    const session = await world.factory.open({
      ...crewmateSessionSpec(
        paths,
        { taskId: CREWMATE_TASK, machineId: world.machine, cwd: world.homeDir, model: world.model },
        world.binding,
      ),
      tools: [
        boundTool({
          name: CONTRACT_TOOL,
          label: "Look up",
          description: "Look the contract answer up.",
          parameters: Type.Object({}),
          run: async () => {
            await held;
            return { text: "Looked up." };
          },
        }),
      ],
    });
    const events: string[] = [];
    session.subscribe((event) => {
      events.push(event.type);
    });
    inner.answer({ tool: CONTRACT_TOOL, answer: "The check finished." });
    const asking = session.prompt("Run the long footer check on Mac mini.");
    try {
      await expect.poll(() => events.includes("tool_start")).toBe(true);
      await expect
        .poll(async () => {
          const timer = scheduled.values().next().value;
          if (timer) {
            scheduled.delete(timer);
            now = Math.max(now, timer.due);
            timer.run();
          }
          // Drain the completed transfer's promise continuations, not a wall-clock delay.
          await new Promise<void>((resolve) => setImmediate(resolve));
          return copies > 0 && copying === 0 && scheduled.size === 0;
        })
        .toBe(true);
      expect(events).not.toContain("tool_end");
      expect(session.isStreaming()).toBe(true);
    } finally {
      finishTool();
      await session.abort();
      await asking;
      session.dispose();
      await session.closed();
      sent.mockRestore();
      await api?.close();
    }
  },
);

// INF-40 / review F1: an older helper must receive the copy request it knows.
it.each([
  { protocolVersion: "8.14.0", refresh: false },
  { protocolVersion: PROTOCOL_VERSION, refresh: true },
])(
  "gates record refresh for a computer speaking $protocolVersion",
  async ({ protocolVersion, refresh }) => {
    // INF-416 L: the historical minor boundary needs a same-major home;
    // a protocol 9 home correctly gives an 8.x worker no work.
    const world = await placedContractWorld(await scriptedClaudeWorld(), {
      protocolVersion,
      homeProtocolVersion: protocolVersion,
    });
    const { devices, deviceId, paths } = world.placement;
    const sent = vi.spyOn(devices, "ask");
    const session = await world.factory.open(
      crewmateSessionSpec(
        paths,
        {
          taskId: CREWMATE_TASK,
          machineId: deviceId,
          cwd: world.homeDir,
          model: world.model,
        },
        world.binding,
      ),
    );
    try {
      await session.prompt("Read the footer.");
      const requests = sent.mock.calls.filter((call) => call[1] === "inf:session:copy");
      expect(requests.length).toBeGreaterThan(0);
      for (const call of requests) {
        const [request] = workOrders["inf:session:copy"].request.parse(call[2]);
        if (refresh) expect(request.refresh).toBe(true);
        else expect(request).not.toHaveProperty("refresh");
      }
    } finally {
      sent.mockRestore();
      session.dispose();
      await session.closed();
    }
  },
);

// INF-2599 (the captain: "Send a crewmate its directions once, and again only
// when they change"): the crew sends a crewmate its directions again after a
// fold, so a fold where its conversation is held reaches the crew's session
// at home, through the home's own reading of the computer's events.
it("tells the home's session when the placed Claude conversation folds", async () => {
  const claude = await scriptedClaudeWorld();
  const world = await placedContractWorld(claude);
  const { paths, deviceId } = world.placement;
  const session = await world.factory.open(
    crewmateSessionSpec(
      paths,
      { taskId: CREWMATE_TASK, machineId: deviceId, cwd: world.homeDir, model: world.model },
      world.binding,
    ),
  );
  const events: string[] = [];
  session.subscribe((event) => events.push(event.type));
  try {
    await session.prompt("Read the footer.");
    expect(events).not.toContain("context_compacted");
    claude.fold();
    await expect.poll(() => events).toContain("context_compacted");
  } finally {
    session.dispose();
    await session.closed();
  }
});

// INF-8738 (INF-8661's plan, disagreement 14): the crew steers a fold into a
// turn that goes on, or whose backend cannot tell, at once, wherever the
// conversation is held - so the home's session hears what the computer's
// session said of the turn, as it hears its own.
it("tells the home's session whether the turn goes on after a placed fold", async () => {
  const claude = await scriptedClaudeWorld();
  const world = await placedContractWorld(claude);
  const { paths, deviceId } = world.placement;
  const session = await world.factory.open(
    crewmateSessionSpec(
      paths,
      { taskId: CREWMATE_TASK, machineId: deviceId, cwd: world.homeDir, model: world.model },
      world.binding,
    ),
  );
  const folds: SessionEvent[] = [];
  session.subscribe((event) => {
    if (event.type === "context_compacted") folds.push(event);
  });
  try {
    await session.prompt("Read the footer.");
    claude.fold();
    // A Claude session cannot tell whether the turn goes on after its fold.
    await expect.poll(() => folds).toEqual([{ type: "context_compacted", turn: "unknown" }]);
  } finally {
    session.dispose();
    await session.closed();
  }
});

describeSessionContract({
  name: "Claude, scripted, held on a computer that runs work",
  backend: "claude",
  roles: ["crewmate"],
  stopsSafely: false,
  world: async () => placedContractWorld(await scriptedClaudeWorld()),
  cleanup: async () => {
    await placedContractCleanup();
    await scriptedClaudeCleanup();
  },
});

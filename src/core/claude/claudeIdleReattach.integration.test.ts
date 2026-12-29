/**
 * A crewmate's Claude client let go while it waits, and reattached at its
 * next message (the approved plan of INF-7775, part A; docs/claude-client.md,
 * "A waiting client lets go"): the reattached client sends the model what a
 * kept one would, its shell goes back to the folder the conversation left
 * it in, and a message sent while the client exits is answered in the same
 * conversation. On the
 * client the product would run (the installed one, else the SDK's own copy),
 * boxed, against a local stub API: no sign-in, no network.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { writeMockClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import {
  answerText,
  beginAnthropicStream,
  finishAnthropicStream,
  type StubApi,
  type StubRequest,
  startStubApi,
  writeAnthropicToolUse,
} from "../../../tests/helpers/anthropicDialect";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SessionRecordStore } from "../storage/sessionRecordStore";
import { resolveClaudeExecutable } from "./claudeCli";
import { CLAUDE_MODEL_PROVIDER, type ClaudeSessionDeps } from "./claudeQueryCore";
import { hasActiveSession, resetStoreLeasesForTest } from "./claudeStoreLease";
import { createClaudeSessionFactory } from "./session";

// Windows keeps the working-copy start (`shellFolder`); the boxed client
// still runs this machine's shell, so only the app's choice is read as Windows.
const on = vi.hoisted(() => ({ platform: process.platform as NodeJS.Platform }));
vi.mock("../platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../platform")>()),
  hostPlatform: () => on.platform,
}));

/**
 * Reads of the working copy that never answer, as on a disk that does not:
 * the ones whose key holds `reads.held`, given up at a limit short enough to
 * wait for. Every other read is real.
 */
const reads = vi.hoisted(() => ({ held: undefined as string | undefined }));
vi.mock("../workspace/heldReads", async (importOriginal) => {
  const real = await importOriginal<typeof import("../workspace/heldReads")>();
  return {
    ...real,
    FOLDER_READ_LIMIT_MS: 1_000,
    sharedRead: <T>(key: string, read: () => Promise<T>) =>
      reads.held && key.includes(reads.held)
        ? new Promise<T>(() => {})
        : real.sharedRead(key, read),
  };
});

// Each case starts the client two or three times.
vi.setConfig({ testTimeout: 15_000 });

const MODEL = "claude-haiku-4-5";
const INSTRUCTION = "You are a crewmate counting rivets for the reattach checks.";

let api: StubApi;
const stores: SessionRecordStore[] = [];

beforeAll(async () => {
  api = await startStubApi((body) => JSON.stringify(body.system ?? "").includes(INSTRUCTION));
});

afterAll(async () => {
  await api.close();
});

afterEach(async () => {
  on.platform = process.platform;
  reads.held = undefined;
  resetStoreLeasesForTest();
  await Promise.all(stores.splice(0).map((store) => store.flushed()));
});

function box(deps: Partial<ClaudeSessionDeps> = {}) {
  const home = scratchDir("infinitary-claude-reattach-");
  const client = resolveClaudeExecutable();
  const stub = writeMockClaudeClient(home, {
    turns: {
      baseUrl: api.url,
      credential: "subscription",
      maxRetries: 0,
      ...(client ? { client } : {}),
    },
  });
  const cwd = join(home, "worktree");
  mkdirSync(cwd, { recursive: true });
  const configDir = join(home, ".claude");
  const env = { PATH: process.env.PATH ?? "", HOME: home, INFINITARY_CLAUDE_CLI: stub };
  const factory = createClaudeSessionFactory({
    configDir,
    env: () => env,
    clock: { now: () => Date.now(), register: () => () => {} },
    log: () => {},
    records: (dir) => {
      const store = new SessionRecordStore(dir);
      stores.push(store);
      return store;
    },
    ...deps,
  });
  const spec = codingSpec({
    binding: { backend: "claude", accountId: "acct_claude" },
    cwd,
    instructions: INSTRUCTION,
    model: { provider: CLAUDE_MODEL_PROVIDER, id: MODEL },
  });
  return { cwd, configDir, factory, spec };
}

/**
 * Runs one prompt's Bash commands in order (`&` at the end: in the
 * background), then answers in text; `first` runs as its first request
 * arrives.
 */
function script(commands: string[], first?: () => void) {
  let step = 0;
  api.answer((request: StubRequest, res) => {
    if (step === 0) first?.();
    const command = commands[step++];
    if (!command) {
      answerText(request, res, "Done.");
      return;
    }
    const background = command.endsWith(" &");
    beginAnthropicStream(res, 42, request.n);
    writeAnthropicToolUse(res, 0, {
      id: `toolu_${request.n}`,
      name: "Bash",
      args: {
        command: background ? command.slice(0, -2) : command,
        description: "Shell",
        ...(background ? { run_in_background: true } : {}),
      },
    });
    finishAnthropicStream(res, "tool_use", 7);
  });
}

/** The first line of the tool result a request carries back to the model; the client adds reminders below it. */
function toolResult(request: StubRequest | undefined): string {
  const content = request?.body.messages?.at(-1)?.content;
  const block = Array.isArray(content)
    ? (content.find((part) => (part as { type?: string }).type === "tool_result") as
        | { content?: unknown }
        | undefined)
    : undefined;
  const value = block?.content;
  const text = Array.isArray(value)
    ? value.map((part) => (part as { text?: string }).text ?? "").join("")
    : String(value ?? "");
  return text.trim().split("\n")[0] ?? "";
}

/** The command the model asked for in a request's history, as the transcript keeps it. */
function askedCommand(request: StubRequest | undefined): string | undefined {
  const content = request?.body.messages?.at(-2)?.content;
  const call = Array.isArray(content)
    ? (content.find((part) => (part as { type?: string }).type === "tool_use") as
        | { input?: { command?: string } }
        | undefined)
    : undefined;
  return call?.input?.command;
}

function withoutCacheMarks(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutCacheMarks);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "cache_control")
        .map(([key, inner]) => [key, withoutCacheMarks(inner)]),
    );
  return value;
}

describe("a crewmate's Claude client let go while it waits", () => {
  it("sends the model the same rules, tools and history after it reattaches", async () => {
    const b = box();
    const session = await b.factory.open(b.spec);
    try {
      script([]);
      await session.prompt("Count the port hatch rivets.");
      script([]);
      const kept = api.requests.length;
      await session.prompt("Count the starboard hatch rivets.");
      const keptRequest = api.requests[kept];

      await session.detach();
      expect(hasActiveSession(b.configDir)).toBe(false);
      script([]);
      const reattached = api.requests.length;
      await session.prompt("Count the keel rivets.");
      const reattachedRequest = api.requests[reattached];

      expect(withoutCacheMarks(reattachedRequest?.body.system)).toEqual(
        withoutCacheMarks(keptRequest?.body.system),
      );
      expect(withoutCacheMarks(reattachedRequest?.body.tools)).toEqual(
        withoutCacheMarks(keptRequest?.body.tools),
      );
      const history = withoutCacheMarks(keptRequest?.body.messages) as unknown[];
      expect(
        (withoutCacheMarks(reattachedRequest?.body.messages) as unknown[]).slice(0, history.length),
      ).toEqual(history);
    } finally {
      session.dispose();
      await session.closed();
    }
  });

  it("puts the shell back in the folder the conversation left it in, once", async () => {
    const b = box();
    const session = await b.factory.open(b.spec);
    try {
      script(["mkdir -p sub && cd sub && pwd"]);
      const into = api.requests.length;
      await session.prompt("Go to the sub folder.");
      const sub = toolResult(api.requests[into + 1]);
      expect(sub).toMatch(/\/worktree\/sub$/);

      await session.detach();
      script(["pwd", "cd .. && pwd", "pwd"]);
      const at = api.requests.length;
      await session.prompt("Where are you, and then one folder up?");
      expect(toolResult(api.requests[at + 1])).toBe(sub);
      // The model's own command is what the transcript keeps.
      expect(askedCommand(api.requests[at + 1])).toBe("pwd");
      const up = sub.replace(/\/sub$/, "");
      expect(toolResult(api.requests[at + 2])).toBe(up);
      expect(toolResult(api.requests[at + 3])).toBe(up);
    } finally {
      session.dispose();
      await session.closed();
    }
  });

  it("starts a background command before the first foreground one in that folder too", async () => {
    const b = box();
    const session = await b.factory.open(b.spec);
    try {
      script(["mkdir -p sub && cd sub && pwd"]);
      const into = api.requests.length;
      await session.prompt("Go to the sub folder.");
      const sub = toolResult(api.requests[into + 1]);

      await session.detach();
      script(["pwd > background.txt &", "pwd"]);
      const at = api.requests.length;
      await session.prompt("Note the folder in the background, then say where you are.");
      expect(toolResult(api.requests[at + 2])).toBe(sub);
      await vi.waitFor(() =>
        expect(readFileSync(join(sub, "background.txt"), "utf8").trim()).toBe(sub),
      );
    } finally {
      session.dispose();
      await session.closed();
    }
  });

  it("runs the first command in the working copy when that folder is gone", async () => {
    const b = box();
    const session = await b.factory.open(b.spec);
    try {
      script(["mkdir -p late && cd late && pwd"]);
      const into = api.requests.length;
      await session.prompt("Go to the folder that goes late.");
      const late = toolResult(api.requests[into + 1]);
      expect(late).toMatch(/\/worktree\/late$/);

      await session.detach();
      // The client has reattached by its first request; the folder goes before its command runs.
      script(["pwd"], () => rmSync(join(b.cwd, "late"), { recursive: true }));
      const at = api.requests.length;
      await session.prompt("Where are you?");
      expect(toolResult(api.requests[at + 1])).toBe(late.replace(/\/late$/, ""));
    } finally {
      session.dispose();
      await session.closed();
    }
  });

  it("adds no folder restore when the app runs on Windows, so the shell starts at the working copy", async () => {
    const b = box();
    const session = await b.factory.open(b.spec);
    try {
      script(["mkdir -p sub && cd sub && pwd"]);
      const into = api.requests.length;
      await session.prompt("Go to the sub folder.");
      const sub = toolResult(api.requests[into + 1]);

      await session.detach();
      on.platform = "win32";
      script(["pwd"]);
      const at = api.requests.length;
      await session.prompt("Where are you?");
      expect(toolResult(api.requests[at + 1])).toBe(sub.replace(/\/sub$/, ""));
    } finally {
      session.dispose();
      await session.closed();
    }
  });

  it("keeps the recorded personal instructions after a reattach, and lists a skill changed meanwhile only after the history", async () => {
    const b = box();
    // The box's HOME is the personal root a crewmate reads.
    const home = join(b.cwd, "..");
    const skill = (description: string) => {
      mkdirSync(join(home, ".agents", "skills", "rivet-tally"), { recursive: true });
      writeFileSync(
        join(home, ".agents", "skills", "rivet-tally", "SKILL.md"),
        `---\nname: rivet-tally\ndescription: ${description}\n---\nThe body.\n`,
      );
    };
    writeFileSync(join(home, "AGENTS.md"), "Personal tone: first.");
    skill("Tally rivets the first way.");
    const session = await b.factory.open({ ...b.spec, personalResources: true });
    try {
      script([]);
      await session.prompt("Count the port hatch rivets.");
      writeFileSync(join(home, "AGENTS.md"), "Personal tone: second.");
      skill("Tally rivets the second way.");
      script([]);
      const kept = api.requests.length;
      await session.prompt("Count the starboard hatch rivets.");
      const keptRequest = api.requests[kept];
      await session.detach();
      script([]);
      const at = api.requests.length;
      await session.prompt("Count the keel rivets.");
      const reattached = api.requests[at];

      expect(JSON.stringify(keptRequest?.body)).not.toContain("second way");
      expect(withoutCacheMarks(reattached?.body.system)).toEqual(
        withoutCacheMarks(keptRequest?.body.system),
      );
      expect(JSON.stringify(reattached?.body.system)).toContain("Personal tone: first.");
      const history = withoutCacheMarks(keptRequest?.body.messages) as unknown[];
      const messages = withoutCacheMarks(reattached?.body.messages) as unknown[];
      expect(messages.slice(0, history.length)).toEqual(history);
      // The installed client lists a skill that changed since its last listing;
      // the SDK's bundled copy lists skills once, as a kept client would.
      if (resolveClaudeExecutable())
        expect(JSON.stringify(messages.slice(history.length))).toContain("second way");
      else expect(JSON.stringify(reattached?.body)).not.toContain("second way");
      expect(session.takeRenewal?.()).toBeUndefined();
    } finally {
      session.dispose();
      await session.closed();
    }
  });

  // A person's skill that shares a project skill's name is left out of their
  // set, so names read only in part must not read as a changed set
  // (docs/personal-resources.md).
  it("goes on after a reopen when the project's skills were read only in part, at the start or now", async () => {
    const b = box();
    const home = join(b.cwd, "..");
    for (const root of [join(home, ".agents"), join(b.cwd, ".claude")]) {
      mkdirSync(join(root, "skills", "rivet-tally"), { recursive: true });
      writeFileSync(
        join(root, "skills", "rivet-tally", "SKILL.md"),
        "---\nname: rivet-tally\ndescription: Tally rivets.\n---\nThe body.\n",
      );
    }
    writeFileSync(join(home, "AGENTS.md"), "Personal tone: first.");
    const skills = join(b.cwd, ".claude", "skills");
    const spec = { ...b.spec, personalResources: true };
    /** Opens or reopens the conversation while the project's skills are `held` or not, and prompts it once. */
    const run = async (sessionId: string | undefined, held: boolean) => {
      reads.held = held ? skills : undefined;
      const { shape } = b.spec;
      if (shape.turns !== "rolling") throw new Error("The box opens a rolling session.");
      const record = {
        ...shape.record,
        ...(sessionId ? { resume: { backend: "claude" as const, sessionId } } : {}),
      };
      const session = await b.factory.open({ ...spec, shape: { ...shape, record } });
      try {
        script([]);
        await session.prompt("Count the port hatch rivets.");
        return { id: session.sessionId, renewal: session.takeRenewal?.() };
      } finally {
        session.dispose();
        await session.closed();
      }
    };
    const cut = await run(undefined, true);
    expect(await run(cut.id, false)).toEqual({ id: cut.id, renewal: undefined });

    const whole = await run(undefined, false);
    expect(await run(whole.id, true)).toEqual({ id: whole.id, renewal: undefined });
    // What was read whole still counts as changed.
    writeFileSync(join(home, "AGENTS.md"), "Personal tone: second.");
    expect((await run(whole.id, true)).renewal).toEqual({
      from: whole.id,
      changed: ["instructions"],
    });
  }, 40_000);

  it("reads the personal instructions anew when a start fails before the client takes its first prompt", async () => {
    // The open reads the settings once; the attach's read, after it has read
    // the instructions, is the one that fails.
    let reads = 0;
    let unreadable = true;
    const b = box({
      resolveWorkSettings: async (options) => {
        if (reads++ > 0 && unreadable)
          throw new Error("The managed settings file could not be read.");
        return (await import("@anthropic-ai/claude-agent-sdk")).resolveSettings(options);
      },
    });
    const home = join(b.cwd, "..");
    writeFileSync(join(home, "AGENTS.md"), "Personal tone: first.");
    const session = await b.factory.open({ ...b.spec, personalResources: true });
    try {
      await expect(session.prompt("Count the port hatch rivets.")).rejects.toThrow(
        "could not confirm this computer’s Claude settings",
      );
      writeFileSync(join(home, "AGENTS.md"), "Personal tone: second.");
      unreadable = false;
      script([]);
      const at = api.requests.length;
      await session.prompt("Count the port hatch rivets.");
      const system = JSON.stringify(api.requests[at]?.body.system);
      expect(system).toContain("Personal tone: second.");
      expect(system).not.toContain("Personal tone: first.");
    } finally {
      session.dispose();
      await session.closed();
    }
  });

  it("answers a message sent while the client exits, in the same conversation", async () => {
    const b = box();
    const session = await b.factory.open(b.spec);
    try {
      script([]);
      await session.prompt("Count the port hatch rivets.");
      const exiting = session.detach();
      script([]);
      const asked = api.requests.length;
      await session.prompt("Count the keel rivets.");
      await exiting;
      expect(api.requests.length).toBe(asked + 1);
      const history = JSON.stringify(api.requests[asked]?.body.messages);
      expect(history).toContain("Count the port hatch rivets.");
      expect(history).toContain("Count the keel rivets.");
    } finally {
      session.dispose();
      await session.closed();
    }
  });
});

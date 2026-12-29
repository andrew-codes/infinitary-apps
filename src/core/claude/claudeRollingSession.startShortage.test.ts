/**
 * A Claude client the system refused to start: the session reads the
 * child's own error code through its spawn hook, never the client library's
 * words, and ends the prompt with `ClientStartShortage` only for a passing
 * shortage. The system's refusal is stood in for by `spawn`, so no real
 * client or full process table is needed.
 */
import type { SpawnOptions } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { codingSpec } from "../../../tests/helpers/codingSession";
import {
  scriptedClaudeFactory,
  scriptedClaudeQuery,
  scriptedRecordsFlushed,
} from "../../../tests/helpers/scriptedClaudeQuery";
import { ClientStartShortage } from "../session/session";
import type { ClaudeQueryFactory } from "./claudeQueryCore";

const refused = vi.hoisted(() => ({ file: "/opt/refused/claude", code: "EAGAIN" }));

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  return {
    ...actual,
    spawn: (file: string, args: readonly string[], options: SpawnOptions) => {
      if (file !== refused.file && !args.includes(refused.file))
        return actual.spawn(file, [...args], options);
      // What node hands back when the system refuses the start: no pid, and an error event.
      const child = Object.assign(new EventEmitter(), {
        pid: undefined,
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: () => false,
      });
      const error = Object.assign(new Error(`spawn ${file} ${refused.code}`), {
        code: refused.code,
        errno: -35,
        syscall: `spawn ${file}`,
      });
      process.nextTick(() => child.emit("error", error));
      return child;
    },
  };
});

afterEach(scriptedRecordsFlushed);

/** A client library that starts its client through the session's hook and fails as the SDK does. */
function refusingQuery(): ClaudeQueryFactory {
  const scripted = scriptedClaudeQuery({ onInput: () => {} });
  return (params) => {
    const query = scripted.factory(params);
    const attachment = scripted.harness();
    const spawnClient = params.options.spawnClaudeCodeProcess;
    if (!spawnClient) throw new Error("the session must own its client's spawn");
    const child = spawnClient({
      command: refused.file,
      args: [],
      cwd: "/worktree",
      env: {},
      signal: new AbortController().signal,
    });
    // The SDK wraps the child's error in its own words, dropping the code.
    child.once("error", (error: Error) =>
      attachment.fail(new Error(`Failed to spawn Claude Code process: ${error.message}`)),
    );
    return query;
  };
}

async function promptFailure(code: string): Promise<unknown> {
  refused.code = code;
  const session = await scriptedClaudeFactory({
    configDir: `/accounts/start-${code}`,
    query: refusingQuery(),
  }).open(codingSpec({ binding: { backend: "claude", accountId: "claude" }, cwd: "/worktree" }));
  try {
    return await session.prompt("Start the work.").then(
      () => undefined,
      (caught: unknown) => caught,
    );
  } finally {
    session.dispose();
    await session.closed();
  }
}

describe("a Claude client the system refused to start", () => {
  it.each(["EAGAIN", "ENOMEM", "EMFILE", "ENFILE"])(
    "ends the prompt as a passing shortage for %s",
    async (code) => {
      const caught = await promptFailure(code);
      expect(caught).toBeInstanceOf(ClientStartShortage);
      expect((caught as ClientStartShortage).code).toBe(code);
      expect((caught as Error).message).toContain(`Failed to spawn Claude Code process`);
    },
  );

  it.each(["ENOENT", "EACCES"])("keeps a plain failure for %s", async (code) => {
    const caught = await promptFailure(code);
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(ClientStartShortage);
    expect((caught as Error).message).toContain(code);
  });
});

import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { ClaudeClientExit } from "./claudeClientProcess";

/** A child the system answered with an error event, started (with a pid) or not. */
function failedChild(code: string | undefined, pid?: number): ChildProcess {
  const child = new EventEmitter() as unknown as ChildProcess & { pid: number | undefined };
  child.pid = pid;
  const error = Object.assign(new Error(`spawn /opt/claude ${code ?? ""}`), { code });
  queueMicrotask(() => child.emit("error", error));
  return child;
}

async function shortageAfter(child: ChildProcess): Promise<string | undefined> {
  const exit = new ClaudeClientExit();
  exit.watch(child);
  await exit.running();
  return exit.startShortage();
}

describe("a Claude client the system refused to start", () => {
  it.each(["EAGAIN", "ENOMEM", "EMFILE", "ENFILE"])(
    "names %s as a passing shortage",
    async (code) => {
      expect(await shortageAfter(failedChild(code))).toBe(code);
    },
  );

  it.each(["ENOENT", "EACCES", undefined])("names no shortage for %s", async (code) => {
    expect(await shortageAfter(failedChild(code))).toBeUndefined();
  });

  it("names no shortage for an error of a client that did start", async () => {
    const exit = new ClaudeClientExit();
    const child = failedChild("EAGAIN", 4242);
    exit.watch(child);
    await new Promise((resolve) => child.once("error", resolve));
    expect(exit.startShortage()).toBeUndefined();
  });
});

import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ContainerRuntime, RuntimeFact } from "@shared/runsIn";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { refuseUncontained, runtimeFact } from "./runtimeFacts";

// INF-18976's goal: every computer reports "its runtimes as typed facts", a missing runtime
// "refuses the start, says what passes", and Antigravity's crewmates are refused "by name".

afterEach(() => {
  vi.useRealTimers();
});

/** An environment whose search path holds these runtimes' programs and nothing else. */
function installed(...names: string[]) {
  const dir = scratchDir("runtime-facts-");
  for (const name of names) {
    writeFileSync(join(dir, name), "#!/bin/sh\n");
    chmodSync(join(dir, name), 0o755);
  }
  return { PATH: dir };
}

describe("what a container runtime says of itself", () => {
  it("is ready when it answers, stopped when it fails or never answers, and missing with no program", async () => {
    const podman = installed("podman");
    expect(await runtimeFact("podman", async () => ({}), podman)).toEqual({
      runtime: "podman",
      state: "ready",
    });
    const failed = async () => {
      throw new Error("Cannot connect to Podman");
    };
    expect((await runtimeFact("podman", failed, podman)).state).toBe("stopped");
    vi.useFakeTimers();
    const hung = runtimeFact("podman", () => new Promise(() => {}), podman);
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await hung).state).toBe("stopped");
    vi.useRealTimers();
    const asked = vi.fn(async () => ({}));
    expect((await runtimeFact("container", asked, installed())).state).toBe("missing");
    expect(asked).not.toHaveBeenCalled();
  });
});

describe("a start whose commands run in a container", () => {
  const facts = (state: RuntimeFact["state"]) => ({
    fact: async (runtime: ContainerRuntime) => ({ runtime, state }),
  });
  const refusal = (...input: Parameters<typeof refuseUncontained>) =>
    refuseUncontained(...input).then(
      () => undefined,
      (error: Error) => error.message,
    );

  it("goes on only with a ready runtime and a provider whose commands can enter it", async () => {
    expect(await refusal("docker", "anthropic-claude", facts("ready"))).toBeUndefined();
    expect(await refusal("docker", "openai-codex", facts("ready"))).toBeUndefined();
    for (const state of ["missing", "stopped", "unsupported"] as const)
      expect(await refusal("docker", "openai-codex", facts(state)), state).toMatch(
        state === "unsupported" ? /Windows/ : /Docker/,
      );
    expect(await refusal("docker", "google-antigravity", facts("ready"))).toMatch(/Antigravity/);
    // Another computer answers for its own runtime, but the provider is known here.
    expect(await refusal("docker", "google-antigravity", undefined)).toMatch(/Antigravity/);
    expect(await refusal("docker", "openai-codex", undefined)).toBeUndefined();
  });
});

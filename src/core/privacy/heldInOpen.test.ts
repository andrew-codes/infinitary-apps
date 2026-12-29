import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openHeldThread } from "./heldInOpen";

/**
 * #922, by INF-18541's approved plan: a program counts as held only once
 * shown to be, "such as by its stack". The reports are macOS's own `sample`
 * of 2026-12-26, their programs opening a pipe nobody writes to, which holds
 * them in the same `open` as an unanswered question does.
 */
const report = (name: string) =>
  readFileSync(join(__dirname, "../../../tests/fixtures/program-stacks", `${name}.txt`), "utf8");

it("reads a thread that never left open as held, on the main thread and on a worker", () => {
  expect(openHeldThread(report("held-in-open"))).toBe(true);
  expect(openHeldThread(report("held-in-a-worker"))).toBe(true);
  expect(openHeldThread(report("sleeping"))).toBe(false);
});

it("reads a program seen in open at some looks only as going on, and too few looks as nothing", () => {
  const busy = report("held-in-open").replace(/(?<=\n {4})\d+(?= Thread_)/, "400");
  expect(openHeldThread(busy)).toBe(false);
  expect(
    openHeldThread("Call graph:\n    1 Thread_7\n      1 open  (in libsystem_kernel.dylib)"),
  ).toBe(undefined);
  expect(openHeldThread("")).toBeUndefined();
});

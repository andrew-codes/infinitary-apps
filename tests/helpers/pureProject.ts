import { afterAll, afterEach, expect, vi } from "vitest";

// Shared-code unit and contract/math tests are allowed to reuse module loading, not mutate
// process state. Report changed names only: environment values can be secrets.
// The Claude SDK sets NoDefaultCurrentDirectoryInExePath=1 on import, and crew shells already
// hold that value, so the write would change nothing there and pass locally while failing on
// CI. Clearing it first makes the guard see the write on every computer.
delete process.env.NoDefaultCurrentDirectoryInExePath;
const environment = { ...process.env };
// Vitest's module runner maps each stack to source lines through
// Error.prepareStackTrace. A file that replaces it, as builder-util's
// source-map-support install does, leaves every later file in the worker
// naming compiled lines, in its failures and in the statement census.
const globals = {
  Date,
  dateNow: Date.now,
  random: Math.random,
  setTimeout,
  setInterval,
  prepareStackTrace: Error.prepareStackTrace,
};

// vi.mock("node:fs", { spy: true }) spies the methods of Node's own fs objects in
// place (fs itself through its default export, fs.promises and each class's
// prototype), not on copies, so the spies outlive the file. Node's ReadStream takes a replaced prototype.open for a
// caller's override and calls the deprecated no-op open (DEP0135) instead, so
// every later createReadStream in the worker never opens and its reader waits
// forever. Only the file teardown is checked: a file may spy and restore.
const fs = process.getBuiltinModule("node:fs");

function fsSpies() {
  const holders: [string, unknown][] = [["fs", fs]];
  // Object.keys skips fs.F_OK and its kin: non-enumerable getters that print
  // DEP0176 when read.
  for (const name of Object.keys(fs)) {
    const value: unknown = fs[name as keyof typeof fs];
    holders.push([`fs.${name}`, value]);
    if (typeof value === "function") holders.push([`fs.${name}.prototype`, value.prototype]);
  }
  return holders.flatMap(([holder, object]) =>
    (typeof object === "object" || typeof object === "function") && object !== null
      ? spiedKeys(object).map((key) => `${holder}.${key}`)
      : [],
  );
}

// Descriptors, not reads: a prototype's getters, such as ReadStream's
// autoClose, throw when read off the prototype itself.
function spiedKeys(object: object) {
  return Object.entries(Object.getOwnPropertyDescriptors(object))
    .filter(([, descriptor]) => vi.isMockFunction(descriptor.value))
    .map(([key]) => key);
}

function assertNoLeaks() {
  const names = new Set([...Object.keys(environment), ...Object.keys(process.env)]);
  expect([...names].filter((name) => process.env[name] !== environment[name])).toEqual([]);
  expect(globalThis.Date).toBe(globals.Date);
  expect(Date.now).toBe(globals.dateNow);
  expect(Math.random).toBe(globals.random);
  expect(globalThis.setTimeout).toBe(globals.setTimeout);
  expect(globalThis.setInterval).toBe(globals.setInterval);
  expect(
    Error.prepareStackTrace,
    "this file replaced Error.prepareStackTrace for the whole worker: list it in vitest.config.ts's isolatedUnit",
  ).toBe(globals.prepareStackTrace);
}

afterEach(assertNoLeaks);
// Registered before the file hooks, so this also checks mutations in teardown.
afterAll(() => {
  assertNoLeaks();
  expect(
    fsSpies(),
    "this file left Vitest spies on node:fs's own objects for the whole worker, as vi.mock(\"node:fs\", { spy: true }) does: list it in vitest.config.ts's isolatedUnit",
  ).toEqual([]);
});

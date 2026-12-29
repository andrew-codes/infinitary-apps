import { open, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { CustodyWrite } from "./custody";
import { ProtectedSecrets } from "./protected";
import type { RecipientFacts } from "./recipient";
import type { ElsewhereUse, UseComputer } from "./requests";
import { SecretsSettings } from "./settings";

// Intent: INF-17050, the captain's choice "Keep the yes through restarts,
// saved on disk until the task closes", for one task, one computer and the
// exact secret allowed, still ending on task close, a replaced secret or End
// access. The rule: after any order of allowing, ending, replacing the
// secret, closing and opening the task again, and restarting, a run needs no
// card exactly when its task was allowed this secret's current record on that
// computer and nothing ended that since; and an older saved file put back, an
// end custody refused, or a stop halfway through saving an end, never brings
// an ended yes back.
//
// A bounded check on the real Secrets settings and protected owner over a
// disposable custody. Bound: one secret, two tasks and two computers that run
// work, and from one allowed task every order of 3 of the 11 events below
// (1331), each read in the running process and again after a restart. A use is
// approved and granted but its program never starts, which no event needs.

const TASKS = ["task-a", "task-b"] as const;
type Task = (typeof TASKS)[number];
const ALLOWED: UseComputer = { id: "work-mac", label: "Build Mac", inPlace: true };
const ANOTHER: UseComputer = { id: "work-linux", label: "Linux box", inPlace: true };
const FACTS: RecipientFacts = {
  executable: { path: "/usr/bin/deploy", sha256: "a".repeat(64), copied: false },
  argv: ["deploy", "--beta"],
  inputs: [],
  cwd: "/work/site",
  env: { KEY: "deploy-key" },
  delivery: "environment",
};

const EVENTS = [
  "allow a",
  "allow b",
  "end access of a",
  "close a and open it again",
  "close a while stopped and open it again",
  "close a while Secrets are locked, restart and open it again",
  "replace the secret",
  "restart",
  "put an older file back and restart",
  "end access of a while custody refuses it and restart",
  "stop halfway through ending a, put the older file back and restart",
] as const;
type Event = (typeof EVENTS)[number];

async function world() {
  const custody = disposableCustody();
  const dir = scratchDir("secrets-saved-task-uses-");
  const path = join(dir, "task-uses.json");
  const closed = new Set<string>();
  const closes: { task: string; at: number }[] = [];
  let now = 1000;
  const files: string[] = [];
  let requests = 0;
  let version = 0;
  let revision: string | null = null;
  const make = () =>
    new SecretsSettings({
      open: (initialize) =>
        ProtectedSecrets.open({
          dir,
          custody,
          initialize,
          environment: () => ({}),
          now: () => now,
          authentication: { available: async () => true, confirm: async () => true },
        }),
      raise: () => {},
      withdraw: () => {},
      changed: () => {},
      taskOpen: (task) => !closed.has(task),
      taskClosedSince: (task, since) =>
        closes.some((close) => close.task === task && close.at >= since),
      now: () => now,
    });
  let settings = make();
  const owner = async () => {
    const opened = await settings.ready();
    if (opened?.protected.availability !== "available") throw new Error("Secrets did not open.");
    return opened.protected;
  };
  const restart = async () => {
    settings = make();
    await owner();
  };
  const close = (task: Task) => {
    closed.add(task);
    closes.push({ task, at: now });
  };
  const replace = async () => {
    const view = await settings.put({
      ref: "deploy-key",
      label: "Deploy key",
      value: `invented-${version}`,
      expectedVersion: version,
      expectedRevision: revision,
      environment: "",
    });
    const entry = view.entries.find((one) => one.ref === "deploy-key");
    if (!entry) throw new Error("The secret was not saved.");
    version = entry.version;
    revision = entry.revision ?? null;
  };
  const allow = async (task: Task) => {
    const secrets = await owner();
    requests += 1;
    const request = `request-${requests}`;
    const use: ElsewhereUse = {
      id: request,
      reason: "Deploy the site",
      facts: FACTS,
      computer: ALLOWED,
      hand: async () => "undeliverable",
    };
    const prepared = await secrets.prepareElsewhere(use, request, 2000, { task });
    if (!prepared || "refused" in prepared) throw new Error("The use was not offered.");
    // A covered run raises no card, so there is nothing to allow again.
    if (prepared.rule === "ask") {
      const proof = await secrets.confirmTaskUse(request, prepared.digest, 2000, "Allow");
      expect(await secrets.authenticate(request, prepared.digest, 2000, proof)).toBe(true);
    }
    await prepared.dispose("cancelled");
  };
  const endAccess = async (task: Task) => {
    const kept = (await owner()).taskAllowances().find((one) => one.task === task);
    await settings.action({ kind: "end-allowance", id: kept?.id ?? "none" });
  };
  const saved = () => readFile(path, "utf8").catch(() => undefined);
  /** Ends a's access with `head` standing for custody's write of the digest; true when it had any. */
  const endWithHead = async (
    head: (store: () => Promise<CustodyWrite>) => Promise<CustodyWrite>,
    stopped: () => Promise<void> = async () => {},
  ) => {
    const held = (await owner()).taskAllowances().some((one) => one.task === "task-a");
    const write = custody.write;
    custody.write = (slot, bytes) =>
      slot === "task-uses-head" ? head(() => write(slot, bytes)) : write(slot, bytes);
    await endAccess("task-a");
    custody.write = write;
    await stopped();
    await restart();
    return held;
  };
  const events: Record<Event, () => Promise<boolean>> = {
    "allow a": () => allow("task-a").then(() => false),
    "allow b": () => allow("task-b").then(() => false),
    "end access of a": () => endAccess("task-a").then(() => false),
    "close a and open it again": async () => {
      close("task-a");
      await settings.taskClosed("task-a");
      closed.clear();
      return false;
    },
    "close a while stopped and open it again": async () => {
      close("task-a");
      await restart();
      closed.clear();
      return false;
    },
    "close a while Secrets are locked, restart and open it again": async () => {
      custody.state = "locked";
      settings = make();
      await settings.ready();
      close("task-a");
      await settings.taskClosed("task-a");
      settings = make();
      await settings.ready();
      closed.clear();
      custody.state = "open";
      await owner();
      return false;
    },
    "replace the secret": () => replace().then(() => false),
    restart: () => restart().then(() => false),
    "put an older file back and restart": async () => {
      const now = await saved();
      const older = files.findLast((file) => file !== now && file.includes("task-"));
      if (older) await writeFile(path, older);
      await restart();
      return older !== undefined;
    },
    "end access of a while custody refuses it and restart": () =>
      endWithHead(async () => "unavailable"),
    "stop halfway through ending a, put the older file back and restart": async () => {
      const older = await saved();
      // The process stops after the first of its two writes, whichever that is.
      return endWithHead(
        async (store) => ((await saved()) === older ? store() : "unavailable"),
        async () => {
          if (older !== undefined) await writeFile(path, older);
        },
      );
    },
  };
  return {
    replace,
    restart,
    /** True when the saved file and custody no longer agreed at a start, so every yes is asked again. */
    async happen(event: Event): Promise<boolean> {
      now += 1;
      const parted = await events[event]();
      const file = await saved();
      if (file !== undefined && file !== files.at(-1)) files.push(file);
      return parted;
    },
    async runsWithNoCard(task: Task, computer: UseComputer): Promise<boolean> {
      const answer = await (await owner()).checkElsewhere(computer, FACTS, { task });
      if ("problem" in answer) throw new Error(`The check answered ${answer.problem}.`);
      return answer.decision === "allow";
    },
  };
}

/** The rule, worked out from the events alone. */
function allowedAfter(events: readonly Event[], parted: readonly boolean[]): Set<Task> {
  const allowed = new Set<Task>();
  events.forEach((event, index) => {
    if (event === "allow a") allowed.add("task-a");
    else if (event === "allow b") allowed.add("task-b");
    else if (event === "replace the secret" || parted[index]) allowed.clear();
    else if (event.startsWith("close a") || event.startsWith("end access"))
      allowed.delete("task-a");
  });
  return allowed;
}

// Flushing to the disk's platter shows only after a power cut, which no event
// is, and thousands of flushes wait on every other program writing to the disk.
beforeAll(async () => {
  const handle = await open(join(scratchDir("secrets-saved-task-uses-flush-"), "any"), "w");
  await handle.close();
  vi.spyOn(Object.getPrototypeOf(handle) as typeof handle, "sync").mockResolvedValue();
});
afterAll(() => {
  vi.restoreAllMocks();
});

it.each(EVENTS)(
  "a run needs no card exactly while its task's yes stands, over every order of 3 events starting with %s",
  async (one) => {
    const orders = EVENTS.flatMap((two) =>
      EVENTS.map((three): Event[] => ["allow a", one, two, three]),
    );
    let read = 0;
    const check = async (order: Event[]) => {
      const w = await world();
      await w.replace();
      const parted: boolean[] = [];
      for (const event of order) parted.push(await w.happen(event));
      const allowed = allowedAfter(order, parted);
      for (const when of ["running", "after a restart"]) {
        if (when !== "running") await w.restart();
        for (const task of TASKS)
          for (const computer of [ALLOWED, ANOTHER]) {
            read += 1;
            const expected = computer === ALLOWED && allowed.has(task);
            const noCard = await w.runsWithNoCard(task, computer);
            if (noCard !== expected)
              expect({ order, when, task, computer: computer.id, noCard }).toEqual({
                noCard: expected,
              });
          }
      }
    };
    const next = orders.values();
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        for (const order of next) await check(order);
      }),
    );
    expect(read).toBe(121 * 2 * 4);
  },
  60_000,
);

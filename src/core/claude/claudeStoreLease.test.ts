import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  scriptedClaudeFactory,
  scriptedClaudeQuery,
  scriptedRecordsFlushed,
} from "../../../tests/helpers/scriptedClaudeQuery";
import { ClaudeAuthBackend } from "./claudeAuth";
import {
  acquireSessionLease,
  hasActiveSession,
  resetStoreLeasesForTest,
  runExclusiveStoreTask,
  tryClientLease,
  tryExclusiveStoreTask,
} from "./claudeStoreLease";

/**
 * The three paths that can rewrite one Claude account's credential store -
 * a session's client, a one-shot client run, and the quota sensor's
 * delegated renewal - share one owner. These exercise the REAL coordination
 * through the real session, not a stand-in for it: the refresh token behind
 * that store is single use, so "who may spawn the client right now" has to
 * be one question with one answer.
 */

const credentialJson = (accessToken: string, expiresAt?: number) =>
  JSON.stringify({ claudeAiOauth: { accessToken, ...(expiresAt ? { expiresAt } : {}) } });

function storeDir(): string {
  const dir = scratchDir("infinitary-lease-");
  writeFileSync(join(dir, ".credentials.json"), credentialJson("stale", 1000));
  return dir;
}

/**
 * A crewmate session on a store, opened the way its owner opens one, over a
 * client that answers each prompt in one turn and then stays attached, idle.
 * `spawned` hears each client start.
 */
function crewmateOn(dir: string, owner: string, spawned: () => void = () => {}) {
  const { factory } = scriptedClaudeQuery({
    onInput: (message, emit) => {
      emit({ type: "system", subtype: "session_state_changed", state: "running" });
      emit({ type: "user", isReplay: true, uuid: message.uuid, message: message.message });
      emit({
        type: "result",
        subtype: "success",
        is_error: false,
        result: "done",
        total_cost_usd: 0,
        modelUsage: {},
      });
      emit({ type: "system", subtype: "session_state_changed", state: "idle" });
    },
  });
  return scriptedClaudeFactory({
    configDir: dir,
    query: (params) => {
      spawned();
      return factory(params);
    },
  }).open(
    codingSpec({
      binding: { backend: "claude", accountId: "acct_claude" },
      cwd: "/tmp/worktree",
      owner,
      instructions: "crew",
    }),
  );
}

describe("the Claude store lease", () => {
  beforeEach(() => {
    resetStoreLeasesForTest();
  });

  afterEach(scriptedRecordsFlushed);

  it("a live crewmate session makes a delegated renewal stand down", async () => {
    const dir = storeDir();
    const run = vi.fn(async () => {});
    const backend = new ClaudeAuthBackend({
      usageRead: run,
      available: () => true,
      configDir: () => dir,
    });
    const ref = { providerId: "anthropic-claude", accountId: "acct_claude", dir };
    const session = await crewmateOn(dir, "task-1");
    try {
      // Its client stays attached after the turn, for the work it does on its own.
      await session.prompt("go");
      expect(hasActiveSession(dir)).toBe(true);
      // The session owns the store. Renewing now is how one holder ends up
      // presenting a spent single-use refresh token.
      await expect(backend.renew(ref, "vendor_rejected")).resolves.toEqual({
        outcome: "deferred_session",
      });
      expect(run).not.toHaveBeenCalled();
    } finally {
      session.dispose();
    }
    await session.closed();
    expect(hasActiveSession(dir)).toBe(false);
    await backend.renew(ref, "vendor_rejected");
    expect(run).toHaveBeenCalled();
  });

  it("a client started while a store task runs waits it out - they never overlap", async () => {
    const dir = storeDir();
    const order: string[] = [];
    let releaseTask: (() => void) | undefined;
    const task = runExclusiveStoreTask(dir, async () => {
      order.push("task:start");
      await new Promise<void>((resolve) => {
        releaseTask = resolve;
      });
      order.push("task:end");
    });
    // Give the task a tick to claim the store, then race a client against it.
    await Promise.resolve();
    const session = await crewmateOn(dir, "task-2", () => order.push("client:start"));
    const turn = session.prompt("go");
    await vi.waitFor(() => expect(order).toEqual(["task:start"]));
    releaseTask?.();
    await task;
    await turn;
    session.dispose();
    await session.closed();
    expect(order).toEqual(["task:start", "task:end", "client:start"]);
  });

  it("claims the store in the same tick it checks it - there is no window to lose", async () => {
    const dir = storeDir();
    // Both callers ask at once. Whichever wins holds the store from the moment
    // it decided, so the loser can only ever be refused - never overlap.
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = tryExclusiveStoreTask(dir, async () => {
      await wait;
      return "ran";
    });
    try {
      expect(await tryExclusiveStoreTask(dir, async () => "ran")).toEqual({
        ran: false,
        refusal: "store_busy",
      });
    } finally {
      release();
    }
    expect(await first).toEqual({ ran: true, value: "ran" });
  });

  // INF-2320 removes the renewal queue and its timeout. Immediate deferral
  // while a login owns the slot is exercised through the quota sensor in
  // renewalScheduling.test.ts; the same-tick claim and live-client lifetime
  // remain this owner's facts.

  it("refuses a one-shot task while a session holds the store, by session and not by guess", async () => {
    const dir = storeDir();
    const release = await acquireSessionLease(dir);
    const refused = await tryExclusiveStoreTask(dir, async () => "ran");
    release();
    const allowed = await tryExclusiveStoreTask(dir, async () => "ran");
    expect(refused).toEqual({ ran: false, refusal: "session_active" });
    expect(allowed).toEqual({ ran: true, value: "ran" });
  });
});

/**
 * INF-16348's approved plan, part 1: a model list read is one more client
 * beside the first mate's and crewmates' clients. It never waits; it is
 * refused only while a sign-in, sign-out or renewal rewrites the store, and
 * a sign-in or sign-out that starts during it ends it first.
 */
describe("a model list read's client lease", () => {
  const flush = async () => {
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  };

  it("joins a live session's store at once, and is refused while a sign-in rewrites it", async () => {
    const dir = storeDir();
    const session = await acquireSessionLease(dir);
    const lease = tryClientLease(dir);
    expect(lease).toBeDefined();
    lease?.release();
    session();

    let finish: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const signIn = runExclusiveStoreTask(dir, () => held);
    await flush();
    expect(tryClientLease(dir)).toBeUndefined();
    finish();
    await signIn;
    expect(tryClientLease(dir)).toBeDefined();
  });

  it("makes a renewal defer beside it, as beside any client", async () => {
    const dir = storeDir();
    const lease = tryClientLease(dir);
    expect(await tryExclusiveStoreTask(dir, async () => "renewed")).toEqual({
      ran: false,
      refusal: "session_active",
    });
    lease?.release();
    expect(await tryExclusiveStoreTask(dir, async () => "renewed")).toEqual({
      ran: true,
      value: "renewed",
    });
  });

  it("is ended by a sign-in, which starts only once the read's client has exited", async () => {
    const dir = storeDir();
    const order: string[] = [];
    const lease = tryClientLease(dir);
    if (!lease) throw new Error("the read was refused on a free store");
    lease.stop.addEventListener("abort", () => {
      order.push("read stopped");
      // The client exits a moment after it is stopped.
      setTimeout(() => {
        order.push("client exited");
        lease.release();
      }, 20);
    });
    await runExclusiveStoreTask(dir, async () => {
      order.push("sign-in");
    });
    expect(order).toEqual(["read stopped", "client exited", "sign-in"]);
  });

  /**
   * Formal verification, bounded check: "No list read's client runs while a
   * sign-in, sign-out or renewal rewrites that store." Every interleaving of
   * two list reads (lease, then end), a sign-in (start, then finish) and a
   * renewal (start, then finish) on one store: 2,520 orders, run on the
   * real lease. A list read's end is its client's exit, whether it finished
   * or was stopped.
   */
  it("never lets a list read's client run while a sign-in or renewal rewrites the store, in any order", async () => {
    type Step =
      | "L1.lease"
      | "L1.end"
      | "L2.lease"
      | "L2.end"
      | "W.start"
      | "W.end"
      | "R.start"
      | "R.end";
    const actors: Step[][] = [
      ["L1.lease", "L1.end"],
      ["L2.lease", "L2.end"],
      ["W.start", "W.end"],
      ["R.start", "R.end"],
    ];
    const orders: Step[][] = [];
    const weave = (next: number[], done: Step[]) => {
      if (done.length === 8) {
        orders.push([...done]);
        return;
      }
      actors.forEach((steps, actor) => {
        const at = next[actor] ?? 0;
        const step = steps[at];
        if (!step) return;
        const moved = [...next];
        moved[actor] = at + 1;
        weave(moved, [...done, step]);
      });
    };
    weave([0, 0, 0, 0], []);
    expect(orders).toHaveLength(2520);

    let readsRan = 0;
    let rewrites = 0;
    let stoppedReads = 0;
    for (const order of orders) {
      resetStoreLeasesForTest();
      const dir = `/bounded/${order.join(",")}`;
      const reads = new Map<string, { release: () => void; stop: AbortSignal; running: boolean }>();
      let rewriting = false;
      const runningReads = () => [...reads.values()].filter((read) => read.running).length;
      const where = () => `order ${order.join(" ")}`;
      const rewrite = (gate: Promise<void>) => async () => {
        expect(runningReads(), where()).toBe(0);
        rewriting = true;
        rewrites += 1;
        await gate;
        expect(runningReads(), where()).toBe(0);
        rewriting = false;
      };
      const gates = new Map<string, () => void>();
      const gate = (name: string) =>
        new Promise<void>((resolve) => {
          gates.set(name, resolve);
        });
      const pending: Promise<unknown>[] = [];
      for (const step of order) {
        const [actor, move] = step.split(".") as [string, string];
        if (actor.startsWith("L") && move === "lease") {
          const lease = tryClientLease(dir);
          if (lease) {
            expect(rewriting, where()).toBe(false);
            readsRan += 1;
            reads.set(actor, { ...lease, running: true });
          }
        } else if (actor.startsWith("L")) {
          const read = reads.get(actor);
          if (read?.running) {
            if (read.stop.aborted) stoppedReads += 1;
            read.running = false;
            read.release();
          }
        } else if (move === "start") {
          const body = rewrite(gate(actor));
          pending.push(
            actor === "W" ? runExclusiveStoreTask(dir, body) : tryExclusiveStoreTask(dir, body),
          );
        } else gates.get(actor)?.();
        await flush();
        if (rewriting) expect(runningReads(), where()).toBe(0);
        // A sign-in waiting on a running read has ended it.
        for (const read of reads.values())
          if (
            read.running &&
            order.indexOf("W.start") <= order.indexOf(step) &&
            order.indexOf("W.end") > order.indexOf(step)
          )
            expect(read.stop.aborted, where()).toBe(true);
      }
      for (const open of gates.values()) open();
      await Promise.all(pending);
    }
    // The good outcomes happen too: reads run, rewrites run, and a sign-in ends reads.
    expect(readsRan).toBeGreaterThan(0);
    expect(rewrites).toBeGreaterThan(0);
    expect(stoppedReads).toBeGreaterThan(0);
  });
});

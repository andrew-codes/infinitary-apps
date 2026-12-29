import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { builtToRunAlone } from "../../tests/helpers/runAlone";
import { scratchDir } from "../../tests/helpers/scratchDirs";

// INF-16213 read that four more threads call unref() before adding their
// first "message" listener, which in Node refs the worker again, as
// b13bdf4e98 fixed for the storage threads: run alone, each kept its plain
// Node process alive after its last answer until it was killed. A process
// that used one ends on its own once its last answer arrives, and not
// before: its answer is printed first.

const runAlone = await builtToRunAlone(
  "src/core/standby/lookThread.ts",
  "src/core/helper/outboxWriter.ts",
  "src/core/freeze/freezeTally.ts",
  "src/core/placed/diskVolumes.ts",
  "src/core/programThread.ts",
);

async function endedOnItsOwn(ran: ReturnType<typeof runAlone>) {
  await vi.waitFor(() => expect(ran.ended, "the process never ended on its own").toBeDefined());
  expect({ ended: ran.ended, errors: ran.errors }).toEqual({
    ended: { code: 0, signal: null },
    errors: "",
  });
}

/**
 * The record's thread, the freeze tally and the programs' thread, like the
 * storage threads, each hold their process exactly while one of their asks is
 * unanswered. Checked at every step of every order of up to two asks and
 * their answers, each kind of ask in each place. The first two answer in the
 * order asked, so B is never answered before A. The programs' thread answers
 * each program as it ends, and B's step there waits for B alone. Node lists a
 * worker's hold as one more "MessagePort" among the process's active
 * resources. The script's interval holds the process between steps, so a
 * thread that lets go early shows as a wrong step, not as a process that
 * ended mid-check.
 *
 * Each case has a fresh thread, and an order's cases run side by side: one
 * after another, the 22 threads took most of a 5 s budget on a busy runner
 * (INF-20218). The ports are the whole process's, so a case's own hold is what
 * is left past those the order began with and one for each other case still
 * waiting. Each answer arrives as its own message, and its step is read before
 * the next one, so a wrong hold shows at the first step after it. An order's
 * threads close only once all its steps are read, since a closing worker holds
 * the process until it exits.
 */
function everyOrderOfTwoAsks(kinds: string[], start: string, ask: string, close: string) {
  return `const { subscribe } = await import("node:diagnostics_channel");
const { once } = await import("node:events");
let latest;
subscribe("worker_threads", ({ worker }) => {
  latest = worker;
});
const ports = () => process.getActiveResourcesInfo().filter((type) => type === "MessagePort").length;
const hold = setInterval(() => {}, 60_000);
const kinds = ${JSON.stringify(kinds)};
const orders = [[], ["A", "a"], ["A", "a", "B", "b"], ["A", "B", "a", "b"]];
const wrong = [];
let cases = 0;
for (const order of orders) {
  const base = ports();
  const beside = [];
  const waits = ({ asked, answered }) => [...asked].some((name) => !answered.has(name));
  const runCase = async (kindA, kindB) => {
    cases += 1;
    const own = { asked: new Set(), answered: new Set() };
    beside.push(own);
    const observe = (step) => {
      const others = beside.filter((other) => other !== own && waits(other)).length;
      const held = ports() - base - others;
      if (held !== Number(waits(own))) wrong.push({ order: order.join(""), kindA, kindB, step, held });
    };
    const subject = ${start};
    const worker = latest;
    observe("started");
    const answers = {};
    for (const event of order) {
      const name = event.toUpperCase();
      if (event !== name) {
        await answers[name];
        continue;
      }
      const kind = name === "A" ? kindA : kindB;
      own.asked.add(name);
      answers[name] = ${ask}.then(() => {
        own.answered.add(name);
        observe(name + " answered");
      });
      observe(name + " asked");
    }
    return () => {
      const exited = once(worker, "exit");
      ${close};
      return exited;
    };
  };
  const closes = await Promise.all(
    (order.length ? kinds : [null]).flatMap((kindA) =>
      (order.length > 2 ? kinds : [null]).map((kindB) => runCase(kindA, kindB)),
    ),
  );
  await Promise.all(closes.map((close) => close()));
}
clearInterval(hold);
console.log(JSON.stringify({ cases, wrong }));`;
}

/** One event's line as `PlacedTasks.keepEvents` writes it, as `src/core/helper/outboxWriter.test.ts` has it. */
const EVENT = `${JSON.stringify({ seq: 1, at: 1_796_000_000_001, event: { type: "turn_end", taskId: "t" } })}\n`;

describe("a plain Node process that used a worker thread", () => {
  it("ends on its own once the record's thread answered its last look", async () => {
    const userData = scratchDir("infinitary-look-thread-end-");
    const database = "SQLite format 3\0";
    const transcript = '{"line":1}\n';
    mkdirSync(join(userData, "crewmates", "t1"), { recursive: true });
    writeFileSync(join(userData, "firstmate.db"), database);
    writeFileSync(join(userData, "crewmates", "t1", "transcript.jsonl"), transcript);
    const ran = runAlone(
      "src/core/standby/lookThread.ts",
      `const looks = new thread.LookThread(thread.recordPlaces(${JSON.stringify(userData)}, null), () => {});
console.log(JSON.stringify({ files: await looks.list([]), bytes: await looks.bytes() }));`,
    );
    await endedOnItsOwn(ran);
    expect(ran.output).toBe(
      `${JSON.stringify({ files: 2, bytes: Buffer.byteLength(database) + Buffer.byteLength(transcript) })}\n`,
    );
  });

  it("ends on its own once the outbox writer's last news arrived, with no close", async () => {
    const file = join(scratchDir("infinitary-outbox-thread-end-"), "outbox.jsonl");
    // The helper's own work holds its process while the writer writes, as
    // its link and timers do; once that work lets go, the writer holds none.
    const ran = runAlone(
      "src/core/helper/outboxWriter.ts",
      `const held = setInterval(() => {}, 60_000);
const writer = thread.outboxThread(
  (news) => {
    console.log(JSON.stringify(news));
    if (news.kind === "done") clearInterval(held);
  },
  (why) => console.log(why),
);
writer.send({ kind: "append", id: 1, file: ${JSON.stringify(file)}, lines: ${JSON.stringify(EVENT)}, through: 1 });`,
    );
    await endedOnItsOwn(ran);
    expect(ran.output).toBe(
      `${JSON.stringify({ kind: "synced", file, through: 1 })}\n${JSON.stringify({ kind: "done", file, id: 1 })}\n`,
    );
    expect(readFileSync(file, "utf8")).toBe(EVENT);
  });

  it("ends on its own once the outbox writer's close drained what was asked", async () => {
    const file = join(scratchDir("infinitary-outbox-thread-close-"), "outbox.jsonl");
    const ran = runAlone(
      "src/core/helper/outboxWriter.ts",
      `const writer = thread.outboxThread(() => {}, (why) => console.log(why));
writer.send({ kind: "append", id: 1, file: ${JSON.stringify(file)}, lines: ${JSON.stringify(EVENT)}, through: 1 });
await writer.close();
console.log("closed");`,
    );
    await endedOnItsOwn(ran);
    expect(ran.output).toBe("closed\n");
    expect(readFileSync(file, "utf8")).toBe(EVENT);
  });

  it("ends on its own once the freeze tally answered its last summary", async () => {
    const path = join(scratchDir("infinitary-freeze-tally-end-"), "freeze-tally.json");
    const old = "0.6.3-alpha.280";
    const build = (version: string) => ({
      computer: "a Mac",
      version,
      commit: "c1e941529438207bf1cca34c437df3c2e9d80477",
      mutable: false,
    });
    const stall = {
      incidentId: "fz-0",
      status: "completed",
      at: "2026-11-07T08:00:00.000Z",
      build: build(old),
      wallMs: 180,
      cpuMs: 170,
      frames: [{ name: "listFeed", file: "index.js", line: 52_310, column: 11 }],
    };
    const ran = runAlone(
      "src/core/freeze/freezeTally.ts",
      `const before = new thread.FreezeTally(${JSON.stringify(path)}, ${JSON.stringify(old)}, ${JSON.stringify(build(old))});
before.startRun();
before.add(${JSON.stringify(stall)});
before.stop();
const next = new thread.FreezeTally(${JSON.stringify(path)}, "0.6.3-alpha.281", ${JSON.stringify(build("0.6.3-alpha.281"))});
next.startRun();
console.log(JSON.stringify((await next.takeEarlier()).map((summary) => [summary.version, summary.stalls])));`,
    );
    await endedOnItsOwn(ran);
    expect(ran.output).toBe(`${JSON.stringify([[old, 1]])}\n`);
  });

  it("ends on its own once the kept volume thread answered a round", async () => {
    const home = scratchDir("infinitary-disk-volume-end-");
    // A round waits 150 ms for a worker that may start slower on a busy
    // runner (`diskWatch.integration.test.ts`, INF-8438), so the folder is
    // placed through the discovery seam with the probe's own reading, awaited
    // while the script's own interval holds the process, and the kept
    // thread's rounds are polled until one delivers its answer, late or not.
    const ran = runAlone(
      "src/core/placed/diskVolumes.ts",
      `const held = setInterval(() => {}, 60_000);
const placed = await thread.threadDiscovery()([${JSON.stringify(home)}]);
clearInterval(held);
if (!placed?.get(${JSON.stringify(home)})) throw new Error("the probe did not read the folder");
const reader = new thread.DiskVolumeReader(async (asked) => new Map(asked.map((path) => [path, placed.get(path)])));
const roots = [{ path: ${JSON.stringify(home)}, location: { kind: "app-data" } }];
const show = (round) => console.log(JSON.stringify({ incomplete: round.incomplete, volumes: round.volumes.map((volume) => volume.location) }));
show(await reader.read(roots));
let kept;
while ((kept = await reader.read(roots)).incomplete) await new Promise((resolve) => setTimeout(resolve, 10));
show(kept);`,
    );
    await endedOnItsOwn(ran);
    const round = JSON.stringify({ incomplete: false, volumes: [{ kind: "app-data" }] });
    expect(ran.output).toBe(`${round}\n${round}\n`);
  });
});

describe("a worker thread's hold on its process, in every order of up to two asks", () => {
  it("is kept by the record's thread exactly while an order is unanswered", async () => {
    const userData = scratchDir("infinitary-look-thread-hold-");
    mkdirSync(join(userData, "crewmates", "t1"), { recursive: true });
    writeFileSync(join(userData, "firstmate.db"), "SQLite format 3\0");
    writeFileSync(join(userData, "crewmates", "t1", "transcript.jsonl"), '{"line":1}\n');
    const ran = runAlone(
      "src/core/standby/lookThread.ts",
      everyOrderOfTwoAsks(
        ["list", "look", "bytes"],
        `new thread.LookThread(thread.recordPlaces(${JSON.stringify(userData)}, null), () => {})`,
        `(kind === "list" ? subject.list([]) : kind === "bytes" ? subject.bytes() : subject.look([], () => observe(name + " changed")))`,
        "subject.close()",
      ),
    );
    await endedOnItsOwn(ran);
    // No asks, then each kind for A alone, then each pair of kinds in each of the two orders.
    expect(JSON.parse(ran.output)).toEqual({ cases: 1 + 3 + 3 * 3 + 3 * 3, wrong: [] });
  });

  // INF-19722: git runs on the programs' thread, and a command that ends by
  // itself, such as the helper's, must neither wait on an idle one nor end
  // while a git it asked for still runs.
  it("is kept by the programs' thread exactly while a program is unanswered", async () => {
    const ran = runAlone(
      "src/core/programThread.ts",
      everyOrderOfTwoAsks(
        ["reads to its end", "fails to start"],
        "new thread.ProgramThread(() => {})",
        `subject.start({ file: kind === "fails to start" ? "infinitary-no-such-program" : "/bin/sh", args: ["-c", "exit 0"], env: process.env, maxBuffer: 1024 }).ended`,
        "worker.terminate()",
      ),
    );
    await endedOnItsOwn(ran);
    // No asks, then each kind for A alone, then each pair of kinds in each of the two orders.
    expect(JSON.parse(ran.output)).toEqual({ cases: 1 + 2 + 2 * 2 + 2 * 2, wrong: [] });
  });

  it("is kept by the freeze tally exactly while an ask for earlier versions is unanswered", async () => {
    const path = join(scratchDir("infinitary-freeze-tally-hold-"), "freeze-tally.json");
    const current = "0.6.3-alpha.281";
    const build = {
      computer: "a Mac",
      version: current,
      commit: "c1e941529438207bf1cca34c437df3c2e9d80477",
      mutable: false,
    };
    const ran = runAlone(
      "src/core/freeze/freezeTally.ts",
      everyOrderOfTwoAsks(
        ["takeEarlier"],
        `new thread.FreezeTally(${JSON.stringify(path)}, ${JSON.stringify(current)}, ${JSON.stringify(build)})`,
        "subject.takeEarlier()",
        "subject.stop()",
      ),
    );
    await endedOnItsOwn(ran);
    expect(JSON.parse(ran.output)).toEqual({ cases: 4, wrong: [] });
  });
});

import { type BatchChange, repairFixesOf } from "@shared/batches";
import { afterEach, describe, expect, it, vi } from "vitest";
import { failed, REPO, setup } from "../../../tests/helpers/batchesHarness";
import { firedTimers } from "../../../tests/helpers/firedTimers";
import type { ForgePull } from "../forge";
import { currentRequest, RequestLimit, requestAbort } from "../session/requestLimit";
import { LEFTOVER_LOOK_MS } from "./leftovers";
import { CREW_WRITE_TURN_MS } from "./turns";

// Intent: the captain's ask after INF-17002, "once we understood it, we should figure out a
// durable fix so this doesn't happen again". On Dec 23 a repair's batch declaration and two
// stories' confirmations waited behind queued batch passes for over five minutes, answered
// "starting" at the home's limit, and one declaration landed 23.7 minutes after it was sent.
// The fix, part 1 of INF-17002's proposal: a write runs as soon as the turn running now ends,
// ahead of every waiting pass; passes asked for while one waits join it; a crewmate's waiting
// write names what it waits behind; one that has not started 2 minutes after it was asked, or
// whose request the home gave up on, leaves unrun and says nothing was recorded; a write no
// crewmate asked for, such as the captain's approval, is never dropped; and a pass of 60 s or
// more logs its phases' times. "a confirmed story while a pass runs" is INF-17141's proposal A: a
// story confirmed for a change the batch record names nowhere waits for no turn. "a write while a
// pass reads" is INF-19761's ask, "while a batch pass runs long, a crewmate's batch write
// (publishing a story, showing a merge card, declaring a held batch's repair) still goes through
// in minutes": a write waits only while the pass sends something, here its look for leftover
// branches, which deletes them. The project and its host are `batchesHarness.ts`; the request
// limit is the home's own.

const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "inf/parser-dates",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
};
const EXPORT: BatchChange = {
  taskId: "t-export",
  branch: "inf/export-csv",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  at: 2_000,
};
const LEGEND: BatchChange = {
  taskId: "t-legend",
  branch: "inf/chart-legend",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
  title: "fix(chart): keep the legend inside the chart",
  body: "- The legend no longer overlaps the bars.",
  at: 3_000,
};
/** The repair whose crewmate declares its change the held batch's fix. */
const REPAIR = "t-repair";

const MINUTE = 60_000;

/** Lets every turn and read already able to go on reach its next wait. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Batch #31 of PARSER and EXPORT held for a failed check, with the host's pull request read
 * waiting each time until the test lets it go, as GitHub answering slowly does, and the
 * request limit a crewmate's tool asks through.
 */
async function heldWithSlowHost(
  arrange: {
    /** Before the batch forms, such as another change approved or one that clashes. */
    first?: (home: ReturnType<typeof setup>) => void;
    /** Once the batch is held, before the host slows. */
    held?: (home: ReturnType<typeof setup>) => Promise<unknown>;
    rebuilding?: true;
  } = {},
) {
  const turnTimers = firedTimers();
  const limitTimers = firedTimers();
  const home = setup(undefined, {
    request: currentRequest,
    schedule: turnTimers.schedule,
    ...(arrange.rebuilding ? { rebuilding: true } : {}),
  });
  home.approve(PARSER);
  home.approve(EXPORT);
  arrange.first?.(home);
  await home.pass();
  home.host.report([failed("build")]);
  await home.pass();
  expect(home.open()).toMatchObject({ number: 31, hold: { reason: "checks" } });
  const held = home.open().head;
  await arrange.held?.(home);

  /** What the record held as each pass read the pull request: the repair's fix, LEGEND in line. */
  const reads: { fix: boolean; legend: boolean }[] = [];
  /** The request signal each of those reads would join, as the GitHub host's calls do. */
  const signals: (AbortSignal | undefined)[] = [];
  const waiting: (() => void)[] = [];
  let holding = true;
  const pull = home.forge.pull?.bind(home.forge);
  if (!pull) throw new Error("the stand-in host reads pull requests");
  home.forge.pull = async (number: number): Promise<ForgePull> => {
    const record = home.record();
    reads.push({
      fix: repairFixesOf(record).includes(REPAIR),
      legend: record.line.some((entry) => entry.taskId === LEGEND.taskId),
    });
    signals.push(requestAbort().signal);
    if (holding) await new Promise<void>((resolve) => waiting.push(resolve));
    return pull(number);
  };
  /** Lets the pass that sends something go on, while one does. */
  let sent: (() => void) | undefined;
  const limited: string[] = [];
  const requests = new RequestLimit({
    now: limitTimers.now,
    onLimit: (at) => limited.push(at.step),
    schedule: limitTimers.schedule,
  });
  /** The repair's crewmate declares its change the held batch's fix, as `check_change` does. */
  const declare = () =>
    requests.run(REPAIR, "check_change", "inf:work:check-change", () =>
      home.batches.declareFix(REPO, REPAIR, undefined, held),
    );
  /** A change's story confirmed on its pushed branch, as `open_change` sends it. */
  const offer = (change: BatchChange, words: Partial<BatchChange> = {}) =>
    requests.run(change.taskId, "open_change", "inf:work:open-change", () => {
      const { taskId, branch, head, title, body } = { ...change, ...words };
      return home.batches.revise(REPO, { taskId, branch, head, title, body });
    });
  return {
    home,
    held,
    offer,
    reads,
    signals,
    requests,
    limited,
    turnTimers,
    limitTimers,
    declare,
    /** A pass at the effect that ends it: it read the pull request, and keeps its turn now. */
    async passSending() {
      home.advance(LEFTOVER_LOOK_MS);
      const looks = home.heard.leftoverLooks.length;
      const letLook = home.holdPasses();
      const running = home.pass();
      await settle();
      waiting.shift()?.();
      await settle();
      expect(home.heard.leftoverLooks).toHaveLength(looks + 1);
      sent = letLook;
      return { running };
    },
    /** The pass held at its read, or at what it sends, goes on. */
    async letGo() {
      await settle();
      if (sent) sent();
      else waiting.shift()?.();
      sent = undefined;
      await settle();
    },
    /** Every pass held now and any that follows goes on at once, each read still counted. */
    async letAllGo() {
      holding = false;
      sent?.();
      await settle();
      while (waiting.length) {
        waiting.shift()?.();
        await settle();
      }
    },
  };
}

/** A promise's outcome as its caller hears it, read without waiting. */
function heard<T>(promise: Promise<T>) {
  const out: { value?: T; error?: string; done: boolean } = { done: false };
  promise.then(
    (value) => Object.assign(out, { value, done: true }),
    (caught: unknown) =>
      Object.assign(out, {
        error: caught instanceof Error ? caught.message : String(caught),
        done: true,
      }),
  );
  return out;
}

afterEach(() => vi.restoreAllMocks());

describe("a write to a project's batches while passes run and wait", () => {
  it("runs a crewmate's declaration as soon as the running pass ends, ahead of the passes asked for meanwhile, which run once", async () => {
    const at = await heldWithSlowHost();
    const { running } = await at.passSending();
    expect(at.reads).toEqual([{ fix: false, legend: false }]);
    // The minute pass and two more asks while it runs, as the tick and earlier writes ask them.
    const asked = [at.home.pass(), at.home.batches.sweep(), at.home.pass()];
    at.home.advance(9 * MINUTE);
    const declared = heard(at.declare());
    await settle();
    expect(at.requests.steps(REPAIR)).toEqual([
      expect.objectContaining({ step: "waiting for meter's batch pass, running 9m" }),
    ]);

    await at.letGo();
    await running;
    await settle();
    // The declaration answered while the one pass asked meanwhile is still held at its read.
    expect(declared).toEqual({ value: undefined, done: true });
    expect(at.reads).toEqual([
      { fix: false, legend: false },
      { fix: true, legend: false },
    ]);

    await at.letAllGo();
    await Promise.all(asked);
    expect(at.reads).toHaveLength(2);
    expect(repairFixesOf(at.home.record())).toEqual([REPAIR]);
  });

  it("names the writes still ahead of a crewmate's waiting write", async () => {
    const at = await heldWithSlowHost();
    const { running } = await at.passSending();
    at.home.advance(45_000);
    const approved = at.home.approve(LEGEND);
    const declared = heard(at.declare());
    await settle();
    expect(at.requests.steps(REPAIR)).toEqual([
      expect.objectContaining({
        step: "waiting for meter's batch pass, running 45s, with 1 write ahead",
      }),
    ]);

    await at.letAllGo();
    await running;
    await approved;
    await settle();
    expect(declared).toEqual({ value: undefined, done: true });
  });

  it("drops a crewmate's write that has not started 2 minutes after it was asked, saying nothing was recorded", async () => {
    const at = await heldWithSlowHost();
    const { running } = await at.passSending();
    at.home.advance(9 * MINUTE);
    const declared = heard(at.declare());
    await settle();

    at.turnTimers.advance(CREW_WRITE_TURN_MS - 1);
    await settle();
    expect(declared.done).toBe(false);
    at.turnTimers.advance(1);
    await settle();
    expect(declared).toEqual({
      error:
        "The computer where your first mate lives waited 2 minutes for this write's turn at meter's batches, behind meter's batch pass, running 9m when it was asked, and dropped it before it ran, so nothing of it was recorded there. Send it again.",
      done: true,
    });

    await at.letAllGo();
    await running;
    await at.home.pass();
    expect(repairFixesOf(at.home.record())).toEqual([]);
    expect(at.home.open().repair).toBeUndefined();
  });

  it("never runs a crewmate's waiting write once the home gave up on its request", async () => {
    const at = await heldWithSlowHost();
    const { running } = await at.passSending();
    at.home.advance(9 * MINUTE);
    const declared = heard(at.declare());
    await settle();

    at.limitTimers.advance(5 * MINUTE);
    await settle();
    expect(at.limited).toEqual(["waiting for meter's batch pass, running 9m"]);
    expect(declared.error).toContain("its last step: waiting for meter's batch pass, running 9m");

    await at.letAllGo();
    await running;
    await at.home.pass();
    expect(repairFixesOf(at.home.record())).toEqual([]);
  });

  it("keeps the captain's approval waiting however long the pass runs, and puts it in line ahead of the waiting pass", async () => {
    const at = await heldWithSlowHost();
    const { running } = await at.passSending();
    const asked = at.home.pass();
    const approved = heard(at.home.approve(LEGEND));
    at.turnTimers.advance(10 * CREW_WRITE_TURN_MS);
    await settle();
    expect(approved.done).toBe(false);

    await at.letGo();
    await running;
    await settle();
    expect(approved).toEqual({ value: undefined, done: true });
    expect(at.home.place(LEGEND)).toMatchObject({ state: "waiting" });
    expect(at.reads.at(-1)).toEqual({ fix: false, legend: true });
    await at.letAllGo();
    await asked;
  });
});

describe("a write while a pass reads", () => {
  it("records a crewmate's declaration at once while a pass follows the open batch on a slow host, and the pass goes on from the record with it, asking the host nothing twice", async () => {
    const at = await heldWithSlowHost();
    const running = at.home.pass();
    await settle();
    const declared = heard(at.declare());
    await settle();
    expect(declared).toEqual({ value: undefined, done: true });
    expect(repairFixesOf(at.home.record())).toEqual([REPAIR]);

    await at.letAllGo();
    await running;
    // The pass the declaration asked for reads the host again; the one it went ahead of does not.
    await at.home.pass();
    expect(at.reads).toEqual([
      { fix: false, legend: false },
      { fix: true, legend: false },
      { fix: true, legend: false },
    ]);
    expect(repairFixesOf(at.home.record())).toEqual([REPAIR]);
  });

  it("records approvals and a confirmed story at once while a batch combines, which goes up once, with the changes it began with", async () => {
    const home = setup();
    const letGo = home.slowRead("combine");
    void home.approve(PARSER);
    await settle();
    expect(home.heard.combinedOn).toHaveLength(1);

    const writes = [home.approve(EXPORT), home.approve(LEGEND)];
    const { taskId, branch, head, body } = EXPORT;
    const title = "feat(export): add a CSV export of every report";
    writes.push(
      home.batches.revise(REPO, { taskId, branch, head, title, body }).then(() => undefined),
    );
    const written = heard(Promise.all(writes));
    await settle();
    expect(written.done).toBe(true);
    expect(home.record().open).toBeUndefined();

    letGo();
    await home.pass();
    expect(home.heard.combinedOn).toHaveLength(1);
    expect(home.heard.pushes).toHaveLength(1);
    expect(home.members()).toEqual([PARSER.taskId]);
    expect(home.record().line).toMatchObject([{ taskId, title }, { taskId: LEGEND.taskId }]);
  });

  it("leaves a change withdrawn while its batch combines out of that batch", async () => {
    const home = setup();
    void home.approve(PARSER);
    void home.approve(EXPORT);
    const letGo = home.slowRead("combine");
    await settle();
    expect(home.heard.combinedOn).toHaveLength(1);
    const withdrawn = heard(home.batches.withdraw(REPO, EXPORT.taskId));
    await settle();
    expect(withdrawn.done).toBe(true);

    letGo();
    await home.pass();
    expect(home.heard.combinedOn).toHaveLength(2);
    expect(home.heard.pushes).toHaveLength(1);
    expect(home.members()).toEqual([PARSER.taskId]);
  });

  it("records an approval at once while a pass reads which waiting changes were rebuilt on the open batch, and keeps what each pass found", async () => {
    const home = setup();
    await home.approve(PARSER);
    await home.pass();
    const { head: batch } = home.open();
    home.builtOn.set(EXPORT.head, batch);
    const letGo = home.slowRead("builtOnVersion");
    void home.approve(EXPORT);
    await settle();
    const approved = heard(home.approve(LEGEND));
    await settle();
    expect(approved.done).toBe(true);

    letGo();
    await home.pass();
    expect(home.record().line).toMatchObject([
      { taskId: EXPORT.taskId, onBatch: { head: batch } },
      { taskId: LEGEND.taskId },
    ]);
  });

  it("describes the batch from a story confirmed again in the same words while a pass was reading it", async () => {
    const home = setup();
    await home.approve(PARSER);
    await home.pass();
    const confirm = () => {
      const { taskId, branch, head, title, body } = PARSER;
      return home.batches.revise(REPO, { taskId, branch, head, title, body });
    };
    const letGo = home.slowRead("story");
    home.retold.set(PARSER.taskId, "Dates near midnight landed on the wrong day.");
    await confirm();
    await settle();
    home.retold.set(PARSER.taskId, "Dates near midnight landed a day early.");
    const confirmed = heard(confirm());
    await settle();
    expect(confirmed.done).toBe(true);

    letGo();
    await home.pass();
    expect(home.host.pulls.get(31)?.body).toContain("Dates near midnight landed a day early.");
  });
});

describe("a confirmed story while a pass runs", () => {
  const retitled = { title: "fix(chart): keep a long legend inside the chart" };

  it("answers at once for a change no approval put in the record, and changes nothing there", async () => {
    const at = await heldWithSlowHost();
    const { running } = await at.passSending();
    const before = at.home.record();
    const offered = heard(at.offer(LEGEND));
    await settle();
    expect(offered).toEqual({ value: {}, done: true });
    expect(at.home.record()).toEqual(before);
    await at.letAllGo();
    await running;
  });

  it("waits its turn behind an approval of the same change asked just before, whose place then says the story's words", async () => {
    const at = await heldWithSlowHost();
    const { running } = await at.passSending();
    const approved = at.home.approve(LEGEND);
    const offered = heard(at.offer(LEGEND, retitled));
    await settle();
    expect(offered.done).toBe(false);
    await at.letGo();
    await Promise.all([running, approved]);
    await settle();
    expect(offered).toEqual({ value: {}, done: true });
    expect(at.home.record().line).toMatchObject([{ taskId: LEGEND.taskId, ...retitled }]);
    await at.letAllGo();
  });

  it("waits its turn behind the same task's declaration of a held batch's fix", async () => {
    const at = await heldWithSlowHost();
    const { running } = await at.passSending();
    const declared = at.home.batches.declareFix(REPO, LEGEND.taskId, undefined, at.held);
    const offered = heard(at.offer(LEGEND));
    await settle();
    expect(offered.done).toBe(false);
    await at.letAllGo();
    await Promise.all([running, declared]);
    await settle();
    expect(offered.done).toBe(true);
  });

  it.each<[string, BatchChange, Parameters<typeof heldWithSlowHost>[0]]>([
    ["in line", LEGEND, { held: (home) => home.approve(LEGEND) }],
    ["in the open batch", EXPORT, {}],
    [
      "left out",
      LEGEND,
      {
        first: (home) => {
          home.conflicting.add(LEGEND.taskId);
          home.approve(LEGEND);
        },
      },
    ],
    [
      "sent back",
      LEGEND,
      {
        first: (home) => void home.approve(LEGEND),
        held: (home) =>
          home.batches.answer(REPO, {
            action: "send-back",
            head: home.open().head,
            changes: [{ taskId: LEGEND.taskId, reason: "The legend covers the bars." }],
          }),
      },
    ],
    [
      "told to rebuild",
      LEGEND,
      {
        rebuilding: true,
        first: (home) => {
          home.clashing.set(LEGEND.taskId, PARSER.taskId);
          home.approve(LEGEND);
        },
        // Approved again and withdrawn, it keeps no place but the rebuild it was told.
        held: async (home) => {
          await home.approve(LEGEND);
          await home.batches.withdraw(REPO, LEGEND.taskId);
        },
      },
    ],
    ["a declared fix", LEGEND, { held: (home) => home.batches.declareFix(REPO, LEGEND.taskId) }],
    [
      "at the commit another task declared as its fix",
      LEGEND,
      { held: (home) => home.batches.declareFix(REPO, REPAIR, LEGEND.head) },
    ],
  ])("waits its turn for a change the record names %s", async (_place, change, arrange) => {
    const at = await heldWithSlowHost(arrange);
    const { running } = await at.passSending();
    const offered = heard(at.offer(change));
    await settle();
    expect(offered.done).toBe(false);
    await at.letAllGo();
    await running;
    await settle();
    expect(offered.done).toBe(true);
  });
});

describe("a turn's own request", () => {
  it("reads the host outside every request for a pass asked outside one, though it waited behind a pass a crewmate's request asked and that request hit its limit", async () => {
    const at = await heldWithSlowHost();
    // The repair's request asks a pass as its declaration lands, and then never answers.
    void at.requests
      .run(REPAIR, "check_change", "inf:work:check-change", async () => {
        await at.home.batches.declareFix(REPO, REPAIR, undefined, at.held);
        await new Promise<never>(() => undefined);
      })
      .catch(() => undefined);
    await settle();
    expect(at.reads).toEqual([{ fix: true, legend: false }]);
    at.limitTimers.advance(5 * MINUTE);
    expect(at.limited).toEqual(["recording in meter's batches"]);
    // The tick's pass, asked outside any request while that one still reads.
    const ticked = at.home.pass();

    await at.letAllGo();
    await ticked;
    expect(at.signals.map((signal) => signal?.aborted)).toEqual([true, undefined]);
  });

  it("records passed and withdraws the repair's fix in one answer, before the pass that declaration asks for reads the host", async () => {
    const at = await heldWithSlowHost();
    await at.declare();
    await at.letGo();
    expect(repairFixesOf(at.home.record())).toEqual([REPAIR]);

    const answered = heard(
      at.requests.run(REPAIR, "check_change", "inf:work:check-change", () =>
        at.home.batches.declarePassed(REPO, at.held, { withdraw: REPAIR }, REPAIR),
      ),
    );
    await settle();
    expect(answered).toEqual({ value: undefined, done: true });
    expect(at.home.record().repairSet?.passed).toEqual({ head: at.held, checks: ["build"] });
    expect(repairFixesOf(at.home.record())).toEqual([]);
    // The pass the declaration asked for is still held at its read, which saw both.
    expect(at.reads.at(-1)).toEqual({ fix: false, legend: false });
    await at.letAllGo();
  });
});

describe("a slow pass", () => {
  it("writes each phase's time to the app's log once a pass takes 60 seconds or more, and nothing for a faster one", async () => {
    const at = await heldWithSlowHost();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fast = at.home.pass();
    await at.letGo();
    await fast;
    expect(warn).not.toHaveBeenCalled();

    const slow = at.home.pass();
    await settle();
    at.home.advance(61_000);
    await at.letGo();
    await slow;
    expect(warn.mock.calls).toEqual([
      [
        "[batches] repo-meter: a pass took 61.0s: read 0.0s, asks 0.0s, rebuilt 0.0s, follow 61.0s, standing 0.0s, combine 0.0s, excluded 0.0s, line 0.0s, leftovers 0.0s",
      ],
    ]);
  });

  it("adds up the phases of a pass that started over for a write, and names the time that cost", async () => {
    const at = await heldWithSlowHost();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const slow = at.home.pass();
    await settle();
    at.home.advance(61_000);
    await at.declare();
    await at.letAllGo();
    await slow;
    expect(warn.mock.calls).toEqual([
      [
        "[batches] repo-meter: a pass took 61.0s: read 0.0s, asks 0.0s, rebuilt 0.0s, restarted 61.0s, follow 0.0s, standing 0.0s, combine 0.0s, excluded 0.0s, line 0.0s, leftovers 0.0s",
      ],
    ]);
  });
});

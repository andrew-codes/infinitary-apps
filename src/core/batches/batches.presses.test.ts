import type { BatchChange } from "@shared/batches";
import { englishOf } from "@shared/i18n/said";
import { describe, expect, it } from "vitest";
import { passed, REPO, running, setup } from "../../../tests/helpers/batchesHarness";
import { START_TRIES_MS } from "./asks";
import { BATCH_WORDS } from "./batches";
import { batchesView } from "./view";

// Intent: the captain's report, "i clicked 'start now' on the batch panel. the button turned
// disabled, but i don't see the batch actually starting": the press waited in memory behind a
// long pass and was lost when the app restarted. A Start now, Pause or Resume is saved, answered
// at once and carried out even after a restart; a start that fails is shown; and a combined batch
// whose push passes its time limit is kept: one that landed opens one pull request with no second
// combine, and one that never landed is sent again. A person's write is still never dropped
// (`batches.serial.test.ts`). The project and its host are `batchesHarness.ts`.

const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "inf/parser-dates",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
};
const LEGEND: BatchChange = {
  taskId: "t-legend",
  branch: "inf/chart-legend",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
  title: "fix(chart): keep the legend inside the chart",
  body: "- The legend no longer overlaps the bars.",
  at: 3_000,
};

const HOUR = 60 * 60 * 1000;

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

type Home = ReturnType<typeof setup>;

/** A project with a 3-hour gap whose batch #31 merged, and LEGEND waiting in line since. */
async function gapRunning(): Promise<Home> {
  const home = setup();
  home.repos.configure(REPO, { batchGap: 180 });
  await home.approve(PARSER);
  await home.pass();
  home.host.report([passed("build")]);
  home.host.ready("clean");
  await home.pass();
  await home.approve(LEGEND);
  await home.pass();
  expect(home.record().open).toBeUndefined();
  expect(home.record().line.map((change) => change.taskId)).toEqual([LEGEND.taskId]);
  return home;
}

/** The same project with a pass running that waits on its host until `letGo`. */
async function passRunning() {
  const home = await gapRunning();
  home.advance(HOUR);
  const letGo = home.holdPasses();
  const looks = home.heard.leftoverLooks.length;
  const pass = home.pass();
  await settle();
  expect(home.heard.leftoverLooks).toHaveLength(looks + 1);
  return {
    home,
    async letGo() {
      letGo();
      await pass;
      await home.pass();
    },
  };
}

/** What the Batches panel reads of the project. */
function shown(home: Home) {
  const [repo] = batchesView({
    repos: home.repos.list(),
    projectOf: () => undefined,
    place: () => "GitHub",
    reading: () => undefined,
    task: () => undefined,
    approval: () => undefined,
    review: () => undefined,
    // The harness's own clock starts at ten seconds and moves with each read.
    now: home.record().formed ?? 0,
  }).repos;
  if (!repo) throw new Error("the project shows no batches");
  return repo;
}

/** Whether a press is answered while everything it could wait on still waits. */
async function answeredNow(press: Promise<unknown>): Promise<unknown> {
  let answer: unknown = "still waiting";
  void press.then((value) => {
    answer = value;
  });
  await settle();
  return answer;
}

describe("a press while a pass runs", () => {
  it("answers Start now at once, shows it starting, and forms the batch once the pass ends", async () => {
    const at = await passRunning();
    const { home } = at;
    expect(await answeredNow(home.batches.control(REPO, { control: "start-now" }))).toBeUndefined();
    expect(shown(home)).toMatchObject({ starting: expect.any(Number), open: null });

    await at.letGo();
    expect(home.open()).toMatchObject({ number: 32 });
    expect(home.members()).toEqual([LEGEND.taskId]);
    expect(shown(home).starting).toBeUndefined();
  });

  it("answers Pause and Resume at once and shows each as it was pressed", async () => {
    const at = await passRunning();
    const { home } = at;
    expect(await answeredNow(home.batches.control(REPO, { control: "pause" }))).toBeUndefined();
    expect(shown(home).paused).toEqual(expect.any(Number));
    expect(home.batches.status(REPO, LEGEND.taskId, LEGEND.head)).toMatchObject({
      words: "Waiting for the batch check; new batches are paused",
    });
    expect(await answeredNow(home.batches.control(REPO, { control: "resume" }))).toBeUndefined();
    expect(shown(home).paused).toBeNull();
    expect(await answeredNow(home.batches.control(REPO, { control: "pause" }))).toBeUndefined();

    await at.letGo();
    home.advance(4 * HOUR);
    await home.pass();
    expect(home.record().paused).toBeDefined();
    expect(home.record().open).toBeUndefined();
  });

  it("keeps a Pause the running pass's own save knows nothing of", async () => {
    const home = setup();
    await home.approve(PARSER);
    home.host.report([running("build")]);
    await home.pass();
    let pressed: Promise<unknown> | undefined;
    // The pass has read its record and saves it again after this read of the checks.
    home.host.beforeChecks = () => {
      pressed ??= home.batches.control(REPO, { control: "pause" });
    };
    await home.pass();
    expect(await pressed).toBeUndefined();
    await home.pass();
    expect(home.record().paused).toBeDefined();
  });

  it("holds the next batch for a Pause pressed while the pass that would form it reads the host", async () => {
    const home = setup();
    await home.approve(PARSER);
    await home.pass();
    await home.approve(LEGEND);
    home.host.report([passed("build")]);
    home.host.ready("clean");
    let pressed: Promise<unknown> | undefined;
    // #31 merges in this pass, which with no gap set forms the next batch from LEGEND at once.
    home.host.beforeChecks = () => {
      pressed ??= home.batches.control(REPO, { control: "pause" });
    };
    const combines = home.heard.combinedOn.length;
    await home.pass();
    expect(await pressed).toBeUndefined();
    expect(home.host.merges.map((merge) => merge.number)).toEqual([31]);
    expect(home.record().paused).toBeDefined();
    expect(home.record().open).toBeUndefined();
    expect(home.heard.combinedOn).toHaveLength(combines);
  });

  // INF-19761: a write goes through "while a batch pass runs long", here the pass the press asked.
  it("starts the one batch it asked for though an approval joins the line while that batch combines", async () => {
    const home = await gapRunning();
    const combines = home.heard.combinedOn.length;
    const letGo = home.slowRead("combine");
    const axis = { ...LEGEND, taskId: "t-axis", branch: "inf/chart-axis", head: "3".repeat(40) };
    await home.batches.control(REPO, { control: "start-now" });
    await settle();
    expect(home.heard.combinedOn).toHaveLength(combines + 1);
    expect(await answeredNow(home.approve(axis))).toBeUndefined();

    letGo();
    await home.pass();
    expect(home.heard.combinedOn).toHaveLength(combines + 1);
    expect(home.open()).toMatchObject({ number: 32, members: [{ taskId: LEGEND.taskId }] });
    expect(home.record().line).toMatchObject([{ taskId: axis.taskId }]);
    expect(shown(home).starting).toBeUndefined();
    expect(shown(home).startFailed).toBeUndefined();
  });

  // The review of INF-19761 found this Stop undone: its Start now was carried out a second time.
  it("leaves a batch stopped that its Start now still followed when Stop was pressed", async () => {
    const home = await gapRunning();
    const letGo = home.slowRead("checks");
    await home.batches.control(REPO, { control: "start-now" });
    await settle();
    const { number, head } = home.open();
    expect(number).toBe(32);
    expect(
      await answeredNow(home.batches.control(REPO, { control: "stop", head })),
    ).toBeUndefined();

    letGo();
    await home.pass();
    expect(home.record().open).toBeUndefined();
    expect(home.record().paused).toBeDefined();
    expect(home.record().line).toMatchObject([{ taskId: LEGEND.taskId }]);
    expect(home.host.pulls.size).toBe(2);
    expect(shown(home).startFailed).toBeUndefined();
  });

  it("forms no batch from a line it was combining when a Pause was pressed", async () => {
    const home = setup();
    const letGo = home.slowRead("combine");
    void home.approve(PARSER);
    await settle();
    expect(home.heard.combinedOn).toHaveLength(1);
    expect(await answeredNow(home.batches.control(REPO, { control: "pause" }))).toBeUndefined();
    expect(home.record().paused).toBeDefined();

    letGo();
    await home.pass();
    expect(home.record().open).toBeUndefined();
    expect(home.record().line).toMatchObject([{ taskId: PARSER.taskId }]);
    expect(home.heard.pushes).toEqual([]);
  });
});

describe("a press the app closed on", () => {
  it("forms the batch a Start now asked for once the app opens again", async () => {
    const { home } = await passRunning();
    await home.batches.control(REPO, { control: "start-now" });
    expect(home.record().open).toBeUndefined();

    await home.restart();
    expect(home.open()).toMatchObject({ number: 32 });
    expect(home.members()).toEqual([LEGEND.taskId]);
  });

  it("holds new batches a Pause asked to hold once the app opens again", async () => {
    const { home } = await passRunning();
    await home.batches.control(REPO, { control: "pause" });
    await home.restart();
    home.advance(4 * HOUR);
    await home.pass();
    expect(home.record().paused).toBeDefined();
    expect(home.record().open).toBeUndefined();
  });
});

describe("a Start now that starts no batch", () => {
  const failures = (home: Home) =>
    home.heard.notes.filter((note) => note.m === "feedBatchStartFailed").map(englishOf);

  it("says why on the panel and in Activity, until another start opens a batch", async () => {
    const home = await gapRunning();
    home.conflicting.add(LEGEND.taskId);
    await home.batches.control(REPO, { control: "start-now" });
    await home.pass();
    const reason = englishOf(BATCH_WORDS.startNone);
    expect(home.record().open).toBeUndefined();
    expect(shown(home)).toMatchObject({ startFailed: { reason } });
    expect(shown(home).starting).toBeUndefined();
    expect(failures(home)).toEqual([`meter: Start now did not start a batch. ${reason}`]);
    // The captain pressed it, so the first mate is not woken.
    expect(home.heard.startFailed).toEqual([]);

    home.conflicting.clear();
    await home.approve({ ...LEGEND, head: "2".repeat(40) });
    await home.batches.control(REPO, { control: "start-now" });
    expect(shown(home).startFailed).toBeUndefined();
    await home.pass();
    expect(home.open()).toMatchObject({ number: 32 });
    expect(failures(home)).toHaveLength(1);
  });

  it("says what stopped the combine, and tells the first mate when it asked", async () => {
    const home = await gapRunning();
    home.whileCombining(() => {
      throw Object.assign(new Error("Command failed: git fetch --quiet --no-tags origin"), {
        code: 128,
        stderr: "fatal: unable to access the remote: Could not resolve host: github.com",
      });
    });
    await home.batches.control(REPO, { control: "start-now" }, true);
    await home.pass();
    const reason = "fatal: unable to access the remote: Could not resolve host: github.com";
    expect(shown(home).startFailed).toMatchObject({ reason });
    expect(home.heard.startFailed).toEqual([reason]);
  });

  it("says why the host refused the push, in the host's own words", async () => {
    const home = await gapRunning();
    // What git wrote for a push a branch rule refused.
    home.refusePushes(
      [
        "remote: This branch is locked.        ",
        "To https://github.com/acme/meter.git",
        " ! [remote rejected] 0f9e8d7c -> infinitary-batch/a71006d3 (pre-receive hook declined)",
        "error: failed to push some refs to 'https://github.com/acme/meter.git'",
      ].join("\n"),
    );
    await home.batches.control(REPO, { control: "start-now" });
    await home.pass();
    expect(shown(home).startFailed).toMatchObject({ reason: "This branch is locked." });
    expect(home.record().open).toBeUndefined();
  });

  it("fails when nothing in line is left once the running pass ends", async () => {
    const at = await passRunning();
    const { home } = at;
    const withdrawn = home.batches.withdraw(REPO, LEGEND.taskId);
    await home.batches.control(REPO, { control: "start-now" });
    await at.letGo();
    await withdrawn;
    expect(home.record().open).toBeUndefined();
    expect(shown(home).startFailed).toMatchObject({
      reason: englishOf(BATCH_WORDS.startEmpty("meter")),
    });
  });
});

describe("a batch whose push the time limit cut", () => {
  it("opens one pull request from the push that landed, with no second combine", async () => {
    const home = setup();
    home.cutPushes("landed");
    await home.approve(PARSER);
    await home.pass();
    expect(home.open()).toMatchObject({ number: 31 });
    expect(home.heard.combinedOn).toHaveLength(1);
    expect(home.heard.pushTries).toHaveLength(1);
    expect(home.host.pulls.size).toBe(1);
    expect(home.record().pushing).toBeUndefined();
  });

  it("opens one when the push lands only after the app read the branch without it", async () => {
    const home = setup();
    home.cutPushes("lands-later");
    await home.approve(PARSER);
    await home.pass();
    expect(home.open()).toMatchObject({ number: 31 });
    expect(home.heard.combinedOn).toHaveLength(1);
    expect(home.heard.pushes).toHaveLength(1);
    expect(home.host.pulls.size).toBe(1);
  });

  it("sends the same version again, now, on the next pass and after a restart, until it lands", async () => {
    const home = setup();
    home.cutPushes("lost", "lost", "lost", "lost");
    await home.approve(PARSER);
    await home.pass();
    await home.pass();
    expect(home.record().open).toBeUndefined();
    await home.restart();
    await home.pass();
    expect(home.open()).toMatchObject({ number: 31 });
    expect(home.heard.combinedOn).toHaveLength(1);
    expect(new Set(home.heard.pushTries.map(({ head }) => head)).size).toBe(1);
    expect(home.heard.pushTries.length).toBeGreaterThanOrEqual(5);
    expect(home.host.pulls.size).toBe(1);
  });

  it("keeps a Start now starting while its push is sent again, and says so once it tried for ten minutes", async () => {
    const home = await gapRunning();
    const combines = home.heard.combinedOn.length;
    home.cutPushes("lost", "lost", "lost", "lost", "lost");
    await home.batches.control(REPO, { control: "start-now" });
    await home.pass();
    expect(shown(home)).toMatchObject({ starting: expect.any(Number), open: null });
    expect(shown(home).startFailed).toBeUndefined();

    home.advance(START_TRIES_MS);
    await home.pass();
    expect(shown(home).starting).toBeUndefined();
    expect(shown(home).startFailed).toMatchObject({ reason: englishOf(BATCH_WORDS.startCut) });

    // The push is still kept, so its batch opens once it lands, and the failure goes.
    await home.pass();
    await home.pass();
    expect(home.open()).toMatchObject({ number: 32 });
    expect(home.heard.combinedOn).toHaveLength(combines + 1);
    expect(shown(home).startFailed).toBeUndefined();
  });

  it("forgets a kept push whose change left the line, and combines what is left", async () => {
    const home = setup();
    home.cutPushes("lost", "lost", "lost");
    await home.approve(PARSER);
    await home.pass();
    const kept = home.record().pushing;
    expect(kept?.members.map((member) => member.taskId)).toEqual([PARSER.taskId]);
    await home.batches.withdraw(REPO, PARSER.taskId);
    await home.approve(LEGEND);
    await home.pass();
    expect(home.members()).toEqual([LEGEND.taskId]);
    expect(home.open().branch).not.toBe(kept?.branch);
    expect(home.host.pulls.size).toBe(1);
  });

  // Intent: the captain's approved plan for the outside request #1080 (INF-19800).
  it("carries a kept push on under a story's new title, and combines again for a new commit message", async () => {
    const { at: _approved, ...story } = PARSER;
    const title = "Read dates with their time zone";
    for (const [words, combines] of [
      [{ title, squashSubject: PARSER.title }, 1],
      [{ title }, 2],
    ] as const) {
      const home = setup();
      home.cutPushes("lost", "lost", "lost");
      await home.approve(PARSER);
      await home.pass();
      const kept = home.record().pushing?.head;
      expect(kept).toBeDefined();
      await home.batches.revise(REPO, { ...story, ...words });
      await home.pass();
      await home.pass();
      expect(home.heard.combinedOn).toHaveLength(combines);
      expect(home.open().head === kept).toBe(combines === 1);
      expect(home.open().members.map((member) => member.title)).toEqual([title]);
      expect(home.host.pulls.get(31)?.title).toBe(title);
    }
  });

  it("holds a new batch's kept push while new batches are paused", async () => {
    const home = setup();
    home.cutPushes("lost", "lost", "lost");
    await home.approve(PARSER);
    await home.pass();
    await home.batches.control(REPO, { control: "pause" });
    const tries = home.heard.pushTries.length;
    await home.pass();
    await home.pass();
    expect(home.heard.pushTries).toHaveLength(tries);
    expect(home.record().open).toBeUndefined();
    await home.batches.control(REPO, { control: "resume" });
    await home.pass();
    await home.pass();
    expect(home.open()).toMatchObject({ number: 31 });
    expect(home.heard.combinedOn).toHaveLength(1);
  });

  it("carries on an open batch combined again whose push was cut", async () => {
    const home = setup();
    await home.approve(PARSER);
    await home.approve(LEGEND);
    home.host.report([running("build")]);
    await home.pass();
    const before = home.open();
    home.approvals.delete(PARSER.taskId);
    home.cutPushes("lost", "lost", "lost");
    const combines = home.heard.combinedOn.length;
    await home.batches.withdraw(REPO, PARSER.taskId);
    await home.pass();
    await home.pass();
    expect(home.open()).toMatchObject({ number: before.number, branch: before.branch });
    expect(home.members()).toEqual([LEGEND.taskId]);
    expect(home.open().head).not.toBe(before.head);
    expect(home.heard.combinedOn).toHaveLength(combines + 1);
    expect(home.host.pulls.size).toBe(1);
  });
});

describe("leftover batch branches", () => {
  it("are looked for once an hour, naming the open batch's branch and a kept push's", async () => {
    const home = setup();
    home.cutPushes("lost", "lost", "lost");
    await home.approve(PARSER);
    await home.pass();
    const kept = home.record().pushing?.branch as string;
    await home.batches.control(REPO, { control: "pause" });
    await home.pass();
    expect(home.heard.leftoverLooks).toEqual([[kept]]);
    await home.pass();
    expect(home.heard.leftoverLooks).toHaveLength(1);

    await home.batches.control(REPO, { control: "start-now" });
    await home.pass();
    await home.pass();
    home.advance(HOUR);
    await home.pass();
    expect(home.heard.leftoverLooks).toHaveLength(2);
    expect(home.heard.leftoverLooks.at(-1)).toEqual([home.open().branch]);
  });
});

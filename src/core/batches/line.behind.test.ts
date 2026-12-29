import {
  type BatchChange,
  type BatchMember,
  type BatchRecord,
  EMPTY_BATCH_RECORD,
} from "@shared/batches";
import { englishOf } from "@shared/i18n/said";
import { describe, expect, it } from "vitest";
import { passed, REPO, setup } from "../../../tests/helpers/batchesHarness";
import { batchPlaceAttempt } from "../orchestrator/batchPlaceAttempt";
import { batchStatus, carried, enqueue, merged, standing } from "./line";
import { lineBehind } from "./lineBehind";

// Intent: part 2 of the approved plan for the Dec 11 stall, "say what an approved change in
// line waits behind". INF-11625's kept merge was refused on its checks, so it had no change in
// the line; INF-11628 (built on it) and INF-11632 (built on INF-11628) waited in line through
// batches #1229 and #1235 under "Waiting for the batch check". The line now names the task out
// of the line they wait behind, with that task's own merge wait, and drops it once that task's
// change is back in line, carried in the open batch, or its task closed.
// The versions are the incident's own approved versions.

const BASE_HEAD = "800210ea1e751e235d5896065f0b39c6d047f6a7";
const BUILT_HEAD = "14975c41a6e4870de75b532ecc5288e59bb484dc";
const STACKED_HEAD = "9d32fba526065ae89db7a4c0af2f768d93f68e73";

// Task ids unlike their keys, so words that name ids instead of keys fail.
const KEYS: Record<string, string> = {
  "task-11625": "INF-11625",
  "task-11628": "INF-11628",
  "task-11632": "INF-11632",
  "task-12302": "INF-12302",
};

const BASE: BatchChange = {
  taskId: "task-11625",
  branch: "inf/android-new-card-notice-drag",
  head: BASE_HEAD,
  title: "test(android): dismiss the new-card notice with a slow sideways drag",
  body: "-",
  at: 1_000,
};
const BUILT: BatchChange = {
  taskId: "task-11628",
  branch: "inf/android-sample-choice-after-keyboard",
  head: BUILT_HEAD,
  title: "test(android): press the sample's choice once the keyboard has stopped moving it",
  body: "-",
  at: 2_000,
  after: BASE.taskId,
};
const STACKED: BatchChange = {
  taskId: "task-11632",
  branch: "inf/android-join-screen-scroll",
  head: STACKED_HEAD,
  title: "fix(android): scroll the join screen to its Joining and problem lines when they show",
  body: "-",
  at: 3_000,
  after: BUILT.taskId,
};
const OTHER: BatchChange = {
  taskId: "task-12302",
  branch: "inf/settings-row-focus",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "fix(settings): keep a row's focus when its value changes",
  body: "-",
  at: 4_000,
};

const outOfLine = (): BatchRecord => [BUILT, STACKED, OTHER].reduce(enqueue, EMPTY_BATCH_RECORD);

function wordsOf(record: BatchRecord, change: BatchChange, closed?: (id: string) => boolean) {
  const place = standing(record, change.taskId, change.head, closed);
  if (!place) throw new Error(`no place for ${change.taskId}`);
  return batchStatus(place).words;
}

describe("a change in line names the task out of the line it waits behind", () => {
  it("names the built-on task while that task has no change in the line or the batch", () => {
    const record = outOfLine();
    // As inTurn holds them: neither goes, and the unrelated change goes alone.
    expect(carried(record).map((change) => change.taskId)).toEqual([OTHER.taskId]);
    expect(standing(record, BUILT.taskId, BUILT.head)).toEqual({
      state: "waiting",
      place: "line",
      behind: { taskId: BASE.taskId },
    });
    expect(wordsOf(record, BUILT)).toBe("Waiting for task-11625, which is not in line");
  });

  it("walks a change built on a waiting change to the task out of the line", () => {
    const record = outOfLine();
    expect(standing(record, STACKED.taskId, STACKED.head)).toEqual({
      state: "waiting",
      place: "line",
      behind: { taskId: BASE.taskId, via: [BUILT.taskId] },
    });
    expect(wordsOf(record, STACKED)).toBe(
      "Waiting for task-11628, which waits for task-11625, which is not in line",
    );
    expect(wordsOf(record, OTHER)).toBe("Waiting for the batch check");
  });

  // INF-15989: the line holds a pull request stacked on a waiting change's branch behind that
  // change, as it holds a part, so its place walks through that change the same way.
  it("walks a pull request stacked on a waiting change's branch to the task out of the line", () => {
    // Approved before the change it is stacked on.
    const onBuilt: BatchChange = { ...OTHER, at: 500, base: BUILT.branch };
    const record = [BUILT, onBuilt].reduce(enqueue, EMPTY_BATCH_RECORD);
    expect(carried(record)).toEqual([]);
    expect(standing(record, onBuilt.taskId, onBuilt.head)).toEqual({
      state: "waiting",
      place: "line",
      behind: { taskId: BASE.taskId, via: [BUILT.taskId] },
    });
    expect(wordsOf(record, onBuilt)).toBe(
      "Waiting for task-11628, which waits for task-11625, which is not in line",
    );
  });

  it("drops the name once the built-on task's change is back in line", () => {
    const record = enqueue(outOfLine(), { ...BASE, at: 5_000 });
    expect(standing(record, BUILT.taskId, BUILT.head)).toEqual({ state: "waiting", place: "line" });
    expect(standing(record, STACKED.taskId, STACKED.head)).toEqual({
      state: "waiting",
      place: "line",
    });
    expect(wordsOf(record, BUILT)).toBe("Waiting for the batch check");
  });

  it("drops the name while the open batch carries the built-on task's change", () => {
    const member: BatchMember = { ...BASE, commit: "c".repeat(40) };
    const record: BatchRecord = {
      ...outOfLine(),
      open: {
        branch: "infinitary-batch/5e1c09aa",
        head: "d".repeat(40),
        base: "e".repeat(40),
        members: [member],
        since: 5_000,
        pushed: 5_000,
      },
    };
    expect(standing(record, BUILT.taskId, BUILT.head)).toEqual({ state: "waiting", place: "line" });
  });

  it("drops the name once the built-on task closed, merged or not", () => {
    const closed = (taskId: string) => taskId === BASE.taskId;
    const record = outOfLine();
    expect(standing(record, BUILT.taskId, BUILT.head, closed)).toEqual({
      state: "waiting",
      place: "line",
    });
    expect(wordsOf(record, STACKED, closed)).toBe("Waiting for the batch check");
  });

  it("says the task by key, with its own merge wait, on the batch check and in the merge answer", async () => {
    const home = setup(undefined, {
      name: (taskId) => KEYS[taskId],
      mergeWait: (taskId) => (taskId === BASE.taskId ? "checks" : undefined),
    });
    await home.batches.control(REPO, { control: "pause" });
    home.approve(BUILT);
    home.approve(STACKED);
    await home.pass();
    expect(home.batches.status(REPO, BUILT.taskId, BUILT.head)?.words).toBe(
      "Waiting for INF-11625, which is not in line: its checks have not all passed",
    );
    expect(home.batches.status(REPO, STACKED.taskId, STACKED.head)?.words).toBe(
      "Waiting for INF-11628, which waits for INF-11625, which is not in line: its checks have not all passed",
    );
    expect(
      batchPlaceAttempt(home.forge, home.batches.standing(REPO, BUILT.taskId, BUILT.head), {
        head: BUILT.head,
      }),
    ).toMatchObject({
      ok: false,
      plain: "it waits for INF-11625, which is not in line: its checks have not all passed",
      stop: "queue",
    });
  });

  it("notes it on the change's task once for each batch that forms without it", async () => {
    const home = setup(undefined, {
      name: (taskId) => KEYS[taskId],
      mergeWait: (taskId) => (taskId === BASE.taskId ? "checks" : undefined),
    });
    const notes = () =>
      home.heard.taskNotes
        .filter((note) => note.taskId === BUILT.taskId)
        .map((note) => (typeof note.text === "string" ? note.text : englishOf(note.text)));
    const formedWithout =
      "A new batch formed without this change. Waiting for INF-11625, which is not in line: its checks have not all passed. No batch carries this change until that task's change is back in line or that task closes.";
    const third: BatchChange = {
      ...OTHER,
      taskId: "task-12316",
      branch: "inf/settings-row-label",
      head: "b".repeat(40),
      at: 4_500,
    };
    home.approve(BUILT);
    home.approve(OTHER);
    home.approve(third);
    await home.pass();
    expect(home.members()).toEqual([OTHER.taskId, third.taskId]);
    expect(notes()).toEqual([formedWithout]);
    // One change leaving combines the same batch again: no new batch formed, so no second note.
    const first = home.open();
    await home.batches.withdraw(REPO, third.taskId);
    await home.pass();
    expect(home.open()).toMatchObject({ number: first.number, branch: first.branch });
    expect(home.members()).toEqual([OTHER.taskId]);
    expect(notes()).toEqual([formedWithout]);
    home.host.report([passed("build")]);
    home.host.ready("clean");
    await home.pass();
    expect(home.place(OTHER)).toMatchObject({ state: "merged" });
    home.approve({ ...third, head: "c".repeat(40), at: 6_000 });
    await home.pass();
    expect(home.members()).toEqual([third.taskId]);
    expect(notes()).toEqual([formedWithout, formedWithout]);
  });

  // Intent: INF-14929, filed from INF-14826. On Dec 17 batch #1876 merged INF-14677 and its task
  // closed about six minutes later, when its kept merge read the receipt. A change in line built
  // on such a task waits for that close, but the task is merged, not out of the line.
  it("names no task a batch merged while that task has not closed, and still holds the change until it does", () => {
    const member: BatchMember = { ...BASE, commit: "c".repeat(40) };
    const carrying: BatchRecord = {
      ...outOfLine(),
      open: {
        branch: "infinitary-batch/1876",
        head: "d".repeat(40),
        base: "e".repeat(40),
        number: 1876,
        members: [member],
        since: 5_000,
        pushed: 5_000,
      },
    };
    const record = merged(carrying, new Map([[BASE.taskId, "6c497214fa".padEnd(40, "0")]]), 6_000);
    expect(record.receipts).toMatchObject([{ taskId: BASE.taskId, head: BASE.head }]);
    expect(standing(record, BUILT.taskId, BUILT.head)).toEqual({ state: "waiting", place: "line" });
    expect(standing(record, STACKED.taskId, STACKED.head)).toEqual({
      state: "waiting",
      place: "line",
    });
    expect(wordsOf(record, BUILT)).toBe("Waiting for the batch check");
    expect(wordsOf(record, STACKED)).toBe("Waiting for the batch check");
    // The hold is unchanged: the line lets it go once that task closes.
    expect(carried(record).map((change) => change.taskId)).toEqual([OTHER.taskId]);
    const closed = (taskId: string) => taskId === BASE.taskId;
    expect(carried(record, "none", closed).map((change) => change.taskId)).toEqual([
      BUILT.taskId,
      STACKED.taskId,
      OTHER.taskId,
    ]);
  });

  // The rule, from INF-14929's goal and docs/forge.md, "Batches of your own": walking a change's
  // built-on tasks through the line, its place names a task exactly when the walk reaches a task
  // that has not closed, has no change in the line or the open batch, and no batch merged.
  it("bounded check (INF-14929): names the task it waits behind by the documented rule in every case", () => {
    const places = ["line", "open", "out"] as const;
    const receipts = ["none", "own", "other"] as const;
    let cases = 0;
    let receiptHid = 0;
    for (const place of places)
      for (const receipt of receipts)
        for (const isClosed of [false, true])
          for (const via of [false, true]) {
            const change = via ? STACKED : BUILT;
            const line = [BUILT, STACKED, ...(place === "line" ? [{ ...BASE, at: 5_000 }] : [])];
            const record: BatchRecord = {
              ...line.reduce(enqueue, EMPTY_BATCH_RECORD),
              receipts:
                receipt === "none"
                  ? []
                  : [
                      {
                        taskId: receipt === "own" ? BASE.taskId : OTHER.taskId,
                        head: receipt === "own" ? "f".repeat(40) : OTHER.head,
                        number: 1876,
                        at: 4_500,
                      },
                    ],
              ...(place === "open"
                ? {
                    open: {
                      branch: "infinitary-batch/1922",
                      head: "d".repeat(40),
                      base: "e".repeat(40),
                      members: [{ ...BASE, commit: "c".repeat(40) }],
                      since: 5_000,
                    },
                  }
                : {}),
            };
            const closed = (taskId: string) => isClosed && taskId === BASE.taskId;
            const named = !isClosed && place === "out" && receipt !== "own";
            const expected = named
              ? { taskId: BASE.taskId, ...(via ? { via: [BUILT.taskId] } : {}) }
              : undefined;
            const label = JSON.stringify({ place, receipt, isClosed, via });
            expect(lineBehind(record, change.taskId, closed), label).toEqual(expected);
            expect(standing(record, change.taskId, change.head, closed), label).toEqual({
              state: "waiting",
              place: "line",
              ...(expected ? { behind: expected } : {}),
            });
            cases += 1;
            if (!isClosed && place === "out" && receipt === "own") receiptHid += 1;
          }
    expect(cases).toBe(36);
    // The receipt alone keeps the name off: a direct change and one through the line.
    expect(receiptHid).toBe(2);
  });
});

import { BATCH_STATUS_WORDS, type BatchChange } from "@shared/batches";
import { describe, expect, it } from "vitest";
import { failed, passed, REPO, setup } from "../../../tests/helpers/batchesHarness";

// Intent: a held member whose approval ended while its batch was held (INF-9435 approved plan
// part 2, absorbing INF-5323), and what outside request #1514 found that stop left unsaid.
// The project and its host are `batchesHarness.ts`; the held batch is `batches.held.test.ts`'s,
// two changes whose checks failed.

const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "fm/task-parser",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
};
const EXPORT: BatchChange = {
  taskId: "t-export",
  branch: "fm/task-export",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  at: 2_000,
};

/** A repair's own change, declared the held batch's fix. */
const FIX: BatchChange = {
  taskId: "t-fix",
  branch: "fm/task-fix",
  head: "3c2b1a0918f7e6d5c4b3a2918070f6e5d4c3b2a1",
  title: "fix(export): read dates through the parser's new form",
  body: "- The export reads dates as the parser now writes them.",
  at: 7_000,
};

/** Two approved changes combined as pull request #31, held on failed checks. */
async function heldBatch() {
  const home = setup();
  home.approve(PARSER);
  home.approve(EXPORT);
  await home.pass();
  home.host.report([passed("build"), failed("unit-tests"), failed("lint")]);
  await home.pass();
  return home;
}

describe("a held batch whose member's approval ended", () => {
  // Intent: INF-9435 approved plan part 2 (absorbs INF-5323): a member whose approval ended
  // while held pushes nothing, keeps the batch held, records the refusal and wakes once.
  it("pushes nothing, stays held, and wakes once when a held member's approval ends", async () => {
    const home = await heldBatch();
    const held = home.open();
    const pushesBefore = home.heard.pushes.length;

    home.approvals.delete(EXPORT.taskId);
    await home.pass();
    await home.pass();

    expect(home.heard.pushes).toHaveLength(pushesBefore);
    expect(home.open().head).toBe(held.head);
    expect(home.open().hold?.head).toBe(held.head);
    expect(
      home.record().repairSet?.members.find((m) => m.taskId === EXPORT.taskId)?.refusal,
    ).toMatchObject({
      head: EXPORT.head,
      reason: "its approval ended while the batch was held",
    });
    expect(home.batches.status(REPO, EXPORT.taskId, EXPORT.head)).toMatchObject({
      kind: "failed",
      words: BATCH_STATUS_WORDS.refused("its approval ended while the batch was held"),
    });
    expect(home.heard.repairRefused).toEqual([
      {
        kind: "member",
        taskId: EXPORT.taskId,
        head: EXPORT.head,
        reason: "its approval ended while the batch was held",
      },
    ]);

    // Sending that member back clears its refusal and combines the remaining member.
    expect(
      await home.batches.answer(REPO, {
        action: "send-back",
        head: held.head,
        changes: [{ taskId: EXPORT.taskId, reason: "its approval ended" }],
      }),
    ).toBeUndefined();
    expect(home.members()).toEqual(["t-parser"]);
    expect(home.open().hold).toBeUndefined();
  });

  // Intent: outside request #1514, as INF-13559 reproduced it, and docs/principles.md, "A
  // refusal carries what passes": Try again while a held member's approval ended pushes nothing,
  // so it answers in words naming that change, the held version and what lets the batch go on.
  it("refuses Try again in words while a held member's approval ended", async () => {
    const home = await heldBatch();
    const held = home.open();
    home.approvals.delete(EXPORT.taskId);
    await home.pass();
    const pushes = home.heard.pushes.length;
    const notes = home.heard.notes.length;
    const words = `#31 was not combined again and nothing was pushed, because the approval of ${EXPORT.title} ended while the batch was held at ${held.head.slice(0, 7)}. Approve ${EXPORT.title} again at that version, or send back the change whose approval ended; a version approved later waits in line for the next batch.`;

    expect(await home.batches.answer(REPO, { action: "try-again", head: held.head })).toBe(words);
    // Settings asks the same answer, and its request fails with the same words.
    await expect(
      home.batches.answerOrThrow(REPO, { action: "try-again", head: held.head }),
    ).rejects.toThrow(words);
    expect(home.heard.pushes).toHaveLength(pushes);
    expect(home.heard.notes).toHaveLength(notes);
    expect(home.open()).toMatchObject({ head: held.head, hold: { head: held.head } });
  });

  // Intent: outside request #1514, as INF-13559 reproduced it: a task recorded as the held
  // batch's repair after a member's approval ended hears that refusal once, and only it.
  it("tells a repair recorded after a held member's approval ended once", async () => {
    const home = await heldBatch();
    home.approvals.delete(EXPORT.taskId);
    await home.pass();
    const refusal = {
      kind: "member",
      taskId: EXPORT.taskId,
      head: EXPORT.head,
      reason: "its approval ended while the batch was held",
    };
    expect(home.heard.repairRefused).toEqual([refusal]);

    expect(await home.batches.declareFix(REPO, FIX.taskId, FIX.head)).toBeUndefined();
    expect(home.batches.markRepair(REPO, FIX.taskId)).toBeUndefined();
    await home.pass();
    expect(home.heard.repairRefused).toEqual([
      refusal,
      { ...refusal, repairOnly: true, repair: FIX.taskId },
    ]);
  });

  // Intent: the same rule for a repair filed while a pass runs (INF-19750), with a Pause the same
  // pass carries out: the press leaves the waiting filing in place, so the repair still hears it.
  it("tells a repair filed while a pass runs once, a Pause carried out meanwhile", async () => {
    const home = await heldBatch();
    home.approvals.delete(EXPORT.taskId);
    await home.pass();
    await home.duringPass(() => {
      expect(home.batches.markRepair(REPO, FIX.taskId)).toBeUndefined();
      void home.batches.control(REPO, { control: "pause" });
    });
    await home.pass();

    expect(home.record().paused).toBeDefined();
    expect(home.heard.repairRefused.filter((told) => told.repairOnly)).toEqual([
      {
        kind: "member",
        taskId: EXPORT.taskId,
        head: EXPORT.head,
        reason: "its approval ended while the batch was held",
        repairOnly: true,
        repair: FIX.taskId,
      },
    ]);
  });

  // Intent: the same rule for the answers that follow: the batch's repair heard the refusal as it
  // was recorded, so its rerun that passed and its send-back of another change do not repeat it.
  it("does not tell the batch's repair again when it answers the hold", async () => {
    const home = await heldBatch();
    const held = home.open();
    expect(home.batches.markRepair(REPO, FIX.taskId)).toBeUndefined();
    home.approvals.delete(EXPORT.taskId);
    await home.pass();
    const heard = [
      {
        kind: "member",
        taskId: EXPORT.taskId,
        head: EXPORT.head,
        reason: "its approval ended while the batch was held",
      },
    ];
    expect(home.heard.repairRefused).toEqual(heard);

    expect(
      await home.batches.declarePassed(REPO, held.head, undefined, FIX.taskId),
    ).toBeUndefined();
    expect(home.heard.repairRefused).toEqual(heard);

    expect(
      await home.batches.answer(
        REPO,
        {
          action: "send-back",
          head: held.head,
          changes: [{ taskId: PARSER.taskId, reason: "its date test fails" }],
        },
        undefined,
        FIX.taskId,
      ),
    ).toBeUndefined();
    expect(home.heard.repairRefused).toEqual(heard);
  });

  // Intent: outside request #1514, as INF-13559 reproduced it: a held batch that closes once its
  // changes were sent back keeps naming them among the batches that ended (Last day).
  it("keeps the changes sent back on the entry of a batch that closed with nothing left", async () => {
    const home = await heldBatch();
    const held = home.open();
    expect(
      await home.batches.answer(REPO, {
        action: "send-back",
        head: held.head,
        changes: [
          { taskId: PARSER.taskId, reason: "its date test fails" },
          { taskId: EXPORT.taskId, reason: "its export test fails" },
        ],
      }),
    ).toBeUndefined();
    expect(home.record().open).toBeUndefined();
    expect(home.record().finished?.at(-1)).toMatchObject({
      number: 31,
      outcome: "closed",
      members: [
        { taskId: PARSER.taskId, title: PARSER.title },
        { taskId: EXPORT.taskId, title: EXPORT.title },
      ],
    });
  });
});

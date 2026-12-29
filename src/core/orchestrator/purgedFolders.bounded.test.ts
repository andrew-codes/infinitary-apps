/**
 * The ask (INF-15303): the retention purge, Settings' Purge task data,
 * finishes every task even while a crewmate's session still writes into
 * its task's folder as the purge removes it. A session the purge lets go
 * of writes its record's last copy into `crewmates/<task>/sessions/` as it
 * closes (`ClaudeRollingSession.retire`); a removal under that write failed
 * with ENOTEMPTY and stopped the purge, or the write made the folder again.
 *
 * A bounded check: every way two crewmates' sessions can close against the
 * purge's wait - as the purge lets them go, during its wait, after it, or
 * never, as a Pi run held in a callback - run through a real CrewSupervisor
 * (tests/helpers/crewHarness.ts) whose closing sessions write through the
 * real record store and copy thread into the real scratch folders.
 *
 * The follow-up ask (INF-15353): a folder such a session wrote into after
 * the purge's removal, still closing when the app quit, goes at the next
 * start. The second check runs every one of those ways against each moment
 * the app can quit at, then starts again over the same database and folders.
 */

import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { stopPoints } from "../../../tests/helpers/stopPoints";
import { crewmateSessionsDir } from "../paths";
import { SessionRecordStore } from "../storage/sessionRecordStore";
import { SettingsStore } from "../storage/settingsStore";
import { TaskService } from "../tasks/taskService";
import { PURGE_SETTLE_MS } from "./crewRuntime";
import { PurgedFolderHolds, removeLeftPurgedFolders } from "./purgedFolders";

fakeCrewTimersEachTest();

const CLOSES = [
  "as the purge lets it go",
  "during the purge's wait",
  "after the purge's wait",
  "never",
] as const;
type Close = (typeof CLOSES)[number];

const line = (entry: object) => `${JSON.stringify(entry)}\n`;

type ClosingCrewmate = FakeCrewmate & {
  readonly close: Close;
  /** Points the session at its task's record folder and writes the record so far. */
  record: (dir: string) => Promise<void>;
  /** The record's last copy, with no close after it: the app quits first. */
  writeAgain: () => Promise<void>;
  /** The record's last copy, then the close. */
  lastCopy: () => Promise<void>;
  gone: Promise<void>;
};

/**
 * A crewmate whose session, once let go of, brings its record up to the
 * client's transcript - the turn the purge cut added a line - and only then
 * closes, as a Claude session's retirement does.
 */
function closingCrewmate(close: Close, sessionId: string): ClosingCrewmate {
  const crewmate = fakeCrewmate({ sessionId });
  const client = join(scratchDir("infinitary-purge-client-"), "projects", "-work");
  mkdirSync(client, { recursive: true });
  const transcript = join(client, `${sessionId}.jsonl`);
  const closed = deferred<void>();
  let store: SessionRecordStore | undefined;
  const writeAgain = async () => {
    appendFileSync(
      transcript,
      line({ type: "assistant", uuid: `${sessionId}-c`, message: { content: "Counting" } }),
    );
    await store?.mirror(sessionId, transcript);
  };
  const lastCopy = async () => {
    await writeAgain();
    closed.resolve();
  };
  return Object.assign(crewmate, {
    close,
    writeAgain,
    record: async (dir: string) => {
      store = new SessionRecordStore(dir);
      writeFileSync(
        transcript,
        line({ type: "user", uuid: `${sessionId}-a`, message: { content: "count the rivets" } }) +
          line({ type: "assistant", uuid: `${sessionId}-b`, message: { content: "On it." } }),
      );
      await store.mirror(sessionId, transcript);
    },
    lastCopy,
    gone: closed.promise,
    dispose: vi.fn(() => {
      if (close === "as the purge lets it go") void lastCopy();
    }),
    closed: () => closed.promise,
  });
}

const cases = CLOSES.flatMap((first) => CLOSES.map((second) => [first, second] as const));

describe("the retention purge against crewmates still writing as it runs", () => {
  it.each(cases)(
    "leaves no task folder when one session closes %s and the other %s",
    async (a, b) => {
      const first = closingCrewmate(a, "11111111-2222-4333-8444-555555555555");
      const second = closingCrewmate(b, "66666666-7777-4888-8999-000000000000");
      const { supervisor, tasks, paths } = setup(first, { crewmates: [second] });
      const folders: string[] = [];
      for (const [crewmate, title] of [
        [first, "Count the rivets"],
        [second, "Count the bolts"],
      ] as const) {
        const { taskId } = await supervisor.intake.commission({ title, intent: intentOf(title) });
        await tick();
        await crewmate.record(crewmateSessionsDir(paths, taskId));
        folders.push(join(paths.crewmatesDir, taskId));
      }
      expect(folders.every((folder) => existsSync(folder))).toBe(true);
      const crewmates = [first, second];
      const late = crewmates.filter(
        (crewmate) => crewmate.close === "after the purge's wait" || crewmate.close === "never",
      );

      let answer: Awaited<ReturnType<typeof supervisor.purgeAllTasks>> | undefined;
      const purging = supervisor.purgeAllTasks().then((answered) => {
        answer = answered;
      });
      // The fake clock stands still until the bound below, which it then
      // measures from the purge's own start.
      await vi.advanceTimersByTimeAsync(0);
      for (const crewmate of crewmates)
        if (crewmate.close === "during the purge's wait") await crewmate.lastCopy();
      await Promise.all(
        crewmates.filter((crewmate) => !late.includes(crewmate)).map((crewmate) => crewmate.gone),
      );

      if (late.length > 0) {
        // Every other session has closed; the purge waits its bound for the rest.
        await vi.advanceTimersByTimeAsync(PURGE_SETTLE_MS - 1);
        expect(answer).toBeUndefined();
        await vi.advanceTimersByTimeAsync(1);
      }
      // With every session closed the purge answers with the fake clock short
      // of its bound; one that waited it out holds this past the test's timeout.
      await purging;
      expect(answer).toEqual({ purged: 2 });
      expect(tasks.list()).toEqual([]);
      const left = () => folders.filter((folder) => existsSync(folder));
      await vi.waitFor(() => {
        expect(left()).toEqual([]);
      });
      // A session still closing writes its last copy after that, making its folder again.
      for (const crewmate of late)
        if (crewmate.close === "after the purge's wait") await crewmate.lastCopy();
      await vi.waitFor(() => {
        expect(left()).toEqual([]);
      });
    },
  );
});

const QUITS = [
  "during the purge's wait",
  "as the purge answers",
  "after a late session writes again",
  "once every closing session has closed",
] as const;
type Quit = (typeof QUITS)[number];

const isLate = (close: Close) => close === "after the purge's wait" || close === "never";

/**
 * Each quit that leaves something different: the purge waits only while a
 * session is still to close, and the last two quits differ from a quit as
 * the purge answers only when a session is still closing after its wait.
 */
const restartCases = stopPoints(QUITS).flatMap(({ step: quit }) =>
  cases
    .filter(([a, b]) =>
      quit === "during the purge's wait"
        ? a !== "as the purge lets it go" || b !== "as the purge lets it go"
        : quit === "as the purge answers" || isLate(a) || isLate(b),
    )
    .map(([a, b]) => [quit, a, b] as const),
);

describe("the next start after a quit that cut the retention purge's sessions short", () => {
  it.each(restartCases)(
    "leaves no purged task's folder after a quit %s, with one session closing %s and the other %s",
    async (quit: Quit, a, b) => {
      const first = closingCrewmate(a, "11111111-2222-4333-8444-555555555555");
      const second = closingCrewmate(b, "66666666-7777-4888-8999-000000000000");
      const { supervisor, paths, db } = setup(first, {
        crewmates: [second],
        purgedFolders: (harnessDb) => new PurgedFolderHolds(new SettingsStore(harnessDb)),
      });
      const crewmates = [first, second];
      const folders: string[] = [];
      for (const [crewmate, title] of [
        [first, "Count the rivets"],
        [second, "Count the bolts"],
      ] as const) {
        const { taskId } = await supervisor.intake.commission({ title, intent: intentOf(title) });
        await tick();
        await crewmate.record(crewmateSessionsDir(paths, taskId));
        folders.push(join(paths.crewmatesDir, taskId));
      }
      const left = () => folders.filter((folder) => existsSync(folder));
      const foldersOf = (wanted: (close: Close) => boolean) =>
        folders.filter((_, at) => wanted(crewmates[at]?.close ?? "never"));
      const late = crewmates.filter((crewmate) => isLate(crewmate.close));

      let answered = false;
      const purging = supervisor.purgeAllTasks().then(() => {
        answered = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      if (quit === "during the purge's wait") {
        // The app quits before any session left to close does, so the purge
        // never reaches its bound and every task keeps its record.
        expect(answered).toBe(false);
        expect(left()).toEqual(folders);
      } else {
        for (const crewmate of crewmates)
          if (crewmate.close === "during the purge's wait") await crewmate.lastCopy();
        if (late.length > 0) await vi.advanceTimersByTimeAsync(PURGE_SETTLE_MS);
        await purging;
        await vi.waitFor(() => {
          expect(left()).toEqual([]);
        });
        if (quit === "after a late session writes again") {
          for (const crewmate of late) await crewmate.writeAgain();
          expect(left()).toEqual(foldersOf(isLate));
        }
        if (quit === "once every closing session has closed") {
          for (const crewmate of late)
            await (crewmate.close === "never" ? crewmate.writeAgain() : crewmate.lastCopy());
          // A session that closed has its folder removed again in the run;
          // one that never closes keeps what it wrote.
          await vi.waitFor(() => {
            expect(left()).toEqual(foldersOf((close) => close === "never"));
          });
        }
      }

      // The next start reads the same database and folders; nothing of the
      // run that quit writes again.
      const restarted = new TaskService({ db });
      const holds = new PurgedFolderHolds(new SettingsStore(db));
      await removeLeftPurgedFolders(
        paths.crewmatesDir,
        holds,
        (taskId) => restarted.get(taskId) !== undefined,
      );
      if (quit === "during the purge's wait") {
        expect(restarted.list()).toHaveLength(2);
        expect(left()).toEqual(folders);
      } else {
        expect(restarted.list()).toEqual([]);
        expect(left()).toEqual([]);
      }
      expect(holds.held()).toEqual([]);
    },
  );
});

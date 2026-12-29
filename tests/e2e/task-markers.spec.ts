import { expect, test } from "@playwright/test";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { openDatabase } from "../../src/core/storage/db";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { waitForFirstmateIdle } from "./crew";
import { seedRepo } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { mockSpawnGoal } from "./mockProvider";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { served, wholeAnswers } from "./providerRequest";
import {
  firstmateAnswers,
  MARKERS_COMMANDS_TITLE,
  MARKERS_TASK_TITLE,
  taskMarkerCommands,
  taskMarkers,
} from "./scenarios/taskMarkers";
import { pressWindowKey, typeInto } from "./windowKeys";

/**
 * A task's markers (INF-16593's approved plan, part task-markers;
 * docs/task-record.md, "A task's markers"): short strings a task's filer
 * gives it so later work finds it. In the running app a crewmate files a
 * follow-up with markers and finds it by one marker, by a prefix and by its
 * key; the first mate files a task with markers, sets its list exactly, and
 * drops the follow-up into it with replaced_by, after which the live task is
 * found by the follow-up's markers, each naming the key it came from. Its
 * data is one disposable project in the launcher's private home.
 */

type Row = {
  key: string;
  status: string;
  markers?: string[];
  matching_markers?: { marker: string; from?: string }[];
};

/** A tasks list's rows: its heading, then the rows as JSON. */
function rowsOf(answer: string | undefined): Row[] {
  const start = answer?.indexOf("\n[") ?? -1;
  if (!answer || start < 0) throw new Error(`Not a tasks answer: ${answer}`);
  return JSON.parse(answer.slice(start + 1)) as Row[];
}

async function ask(app: LaunchedApp, words: string, calls: ScriptedCall[]): Promise<string[]> {
  if (!app.mockProvider) throw new Error("Asking Firstmate needs the mock provider");
  await waitForFirstmateIdle(app.page);
  const answer = app.mockProvider.scriptFirstmateTurn(
    served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
    calls,
  );
  const input = promptInput(app.page);
  await pressWindowKey(app.app, "l", ["meta"]);
  await expect(input).toBeFocused();
  await typeInto(input, words);
  await input.press("Enter");
  await expect
    .poll(answer.outcome, { timeout: 30_000 })
    .toMatchObject({ state: "closed", results: calls.map(() => expect.any(String)) });
  return answer.outcome().results;
}

test("a crewmate's and the first mate's markers find their tasks, carried on through replaced_by", async () => {
  test.setTimeout(240_000);
  const userDataDir = scratchDir("infinitary-task-markers-");
  const { repoDir } = seedRepo(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, { id: "repo-harbour", path: repoDir, name: "harbour", key: "HAR", runsOn: null });
  db.close();

  const heard: string[][] = [];
  const steps: string[][] = [];
  const launched = await launchApp({
    withMockProvider: true,
    userDataDir,
    scenarios: [taskMarkers(heard), firstmateAnswers(steps)],
  });
  try {
    let followupKey = "";
    await test.step("a crewmate's follow-up is found by its marker, its prefix and its key, and a bad marker files nothing", async () => {
      await ask(launched, `Start ${MARKERS_TASK_TITLE}.`, [
        {
          name: "spawn_crewmate",
          args: {
            title: MARKERS_TASK_TITLE,
            goal: mockSpawnGoal(MARKERS_TASK_TITLE),
            user_words: "sweep the meter's open issues",
            repo_id: "repo-harbour",
          },
        },
      ]);
      await expect.poll(() => heard.length, { timeout: 90_000 }).toBe(2);
      const [filed, refused] = heard[0] ?? [];
      followupKey = /Filed follow-up ([A-Z]+-\d+)/.exec(filed ?? "")?.[1] ?? "";
      expect(followupKey, filed).not.toBe("");
      expect(refused).toContain(
        'Nothing was filed. The marker "item 2072" holds a space or a character outside printable ASCII. A marker is 1 to 64 printable ASCII characters with no spaces, such as item:2065.',
      );

      const [byMarker, byPrefix, byKey] = heard[1] ?? [];
      expect(rowsOf(byMarker)).toEqual([
        expect.objectContaining({ key: followupKey, matching_markers: [{ marker: "item:2065" }] }),
      ]);
      expect(rowsOf(byPrefix)).toEqual([
        expect.objectContaining({
          key: followupKey,
          matching_markers: [{ marker: "item:2065" }, { marker: "item:2071" }],
        }),
      ]);
      expect(JSON.parse(byKey ?? "")).toMatchObject({
        key: followupKey,
        markers: ["item:2065", "item:2071"],
      });
    });

    await test.step("the first mate's exact list and a drop through replaced_by carry the follow-up's markers on", async () => {
      const [created] = await ask(launched, "File the wider press count.", [
        {
          name: "create_task",
          args: {
            title: "Count every press on the meter once",
            goal: "Every press counts once.",
            user_words: "file the wider press count",
            repo_id: "repo-harbour",
            start_policy: "on-request",
            markers: ["item:2080", "sweep:2026-12"],
          },
        },
      ]);
      const key = /\b(HAR-\d+)\b/.exec(created ?? "")?.[1] ?? "";
      expect(key, created).not.toBe("");
      const [updated, dropped] = await ask(launched, "Fold the long presses into it.", [
        { name: "update_task", args: { task: key, markers: ["item:2080"] } },
        {
          name: "update_task",
          args: {
            task: followupKey,
            drop: true,
            reason: "The wider press count does it.",
            replaced_by: key,
          },
        },
      ]);
      expect(updated).toContain(`${key}'s markers: item:2080.`);
      expect(dropped).toContain(followupKey);

      const answered = await ask(launched, "Find the press issues.", [
        { name: "tasks", args: { marker_prefix: "item:" } },
        { name: "tasks", args: { marker_prefix: "item:", status: "live" } },
        { name: "tasks", args: { marker: "sweep:2026-12" } },
      ]);
      const [all, live, swept] = wholeAnswers(steps, answered);
      const carried = expect.objectContaining({
        key,
        matching_markers: [
          { marker: "item:2080" },
          { marker: "item:2065", from: followupKey },
          { marker: "item:2071", from: followupKey },
        ],
      });
      expect(rowsOf(live)).toEqual([carried]);
      expect(
        rowsOf(all)
          .map((row) => row.key)
          .sort(),
      ).toEqual([followupKey, key].sort());
      expect(swept).toBe("No tasks match.");
    });
  } finally {
    await launched.close();
  }
});

test("a crewmate's markers file and find through its shell commands, a one-row marker list kept as a list", async () => {
  test.setTimeout(240_000);
  const userDataDir = scratchDir("infinitary-task-marker-commands-");
  const { repoDir } = seedRepo(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, { id: "repo-hatch", path: repoDir, name: "hatch", key: "HAT", runsOn: null });
  db.close();

  const heard: string[][] = [];
  const launched = await launchApp({
    withMockProvider: true,
    userDataDir,
    scenarios: [taskMarkerCommands(heard)],
  });
  try {
    await ask(launched, `Start ${MARKERS_COMMANDS_TITLE}.`, [
      {
        name: "spawn_crewmate",
        args: {
          title: MARKERS_COMMANDS_TITLE,
          goal: mockSpawnGoal(MARKERS_COMMANDS_TITLE),
          user_words: "sweep the hatch's open issues",
          repo_id: "repo-hatch",
        },
      },
    ]);
    await expect.poll(() => heard.length, { timeout: 90_000 }).toBe(2);
    const [filed] = heard[0] ?? [];
    const key = /Filed follow-up (HAT-\d+)/.exec(filed ?? "")?.[1] ?? "";
    expect(key, filed).not.toBe("");

    const [byMarker, byPrefix, byKey] = heard[1] ?? [];
    // A one-row page keeps the list's own fields, as a longer page does.
    expect(byMarker).toContain("shown: 1");
    expect(byMarker).toContain(key);
    expect(byMarker).toContain("item:2090");
    expect(byPrefix).toContain("shown: 1");
    expect(byPrefix).toContain("item:2091");
    expect(byKey).toContain("item:2090");
    expect(byKey).toContain("item:2091");
  } finally {
    await launched.close();
  }
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HEARTBEAT_RULE_ID } from "@shared/heartbeat";
import { describe, expect, it } from "vitest";
import { tmpUserData } from "../../../tests/helpers/migrations";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { Scheduler } from "../orchestrator/scheduler";
import { Runbooks } from "../runbooks/runbooks";
import { openDatabase } from "./db";
import { MIGRATIONS } from "./migrations";
import { addRunbookRuleColumns } from "./runbookRuleMigration";
import { ScheduleStore } from "./scheduleStore";
import { SettingsStore } from "./settingsStore";

const MINUTE = 60_000;
/** Dec 21, 2026, 4:00 PM UTC. */
const T0 = Date.UTC(2026, 11, 21, 16, 0);
const RUNBOOKS = join(__dirname, "../../../resources/runbooks");
/** The line the build before this step served, which now sits in the runbook's rule file. */
const HEARTBEAT_LINE = readFileSync(
  join(RUNBOOKS, "heartbeat", "rules", "heartbeat.md"),
  "utf8",
).trim();
const RUNBOOK_RULES_VERSION = MIGRATIONS.indexOf(addRunbookRuleColumns) + 1;

/**
 * INF-16678's approved plan, part runbook-rules: Heartbeat moves onto the
 * path runbooks bring rules by and keeps its id, history and pause state. The
 * saved row is what the build before this step kept for a person who paused
 * Heartbeat after one beat: the rule under its reserved id, paused, with its
 * run.
 */
describe("Heartbeat's saved rule as the Heartbeat runbook's own", () => {
  it("keeps a paused heartbeat rule's id, run and pause, and marks it brought by the runbook", () => {
    const dir = tmpUserData();
    const older = openDatabase(dir, RUNBOOK_RULES_VERSION - 1);
    const olderStore = new ScheduleStore(older);
    olderStore.insert({
      id: HEARTBEAT_RULE_ID,
      spec: { kind: "every", minutes: 55 },
      prompt: HEARTBEAT_LINE,
      nextFire: T0 + 55 * MINUTE,
      createdAt: T0 - 60 * MINUTE,
      captainRequested: true,
      name: "Heartbeat",
      state: "enabled",
      revision: 1,
    });
    olderStore.recordFire(
      {
        scheduleId: HEARTBEAT_RULE_ID,
        revision: 1,
        plannedAt: T0,
        firedAt: T0,
        catchUp: false,
        missed: 0,
        prompt: HEARTBEAT_LINE,
      },
      { nextFire: T0 + 55 * MINUTE, state: "enabled" },
      T0,
      () => null,
    );
    const saved = olderStore.get(HEARTBEAT_RULE_ID);
    if (!saved) throw new Error("The older build kept no heartbeat rule.");
    olderStore.save({ ...saved, state: "paused" });
    older.close();

    const db = openDatabase(dir);
    const settings = new SettingsStore(db);
    const books = new Runbooks(
      RUNBOOKS,
      settings,
      () => [],
      join(scratchDir("inf-runbook-rule-migration-"), "runbooks"),
      () => [],
      () => true,
      () => ({}),
    );
    books.set("heartbeat", true);
    const store = new ScheduleStore(db);
    const scheduler = new Scheduler({
      store,
      notify: () => {},
      broadcastEvent: () => {},
      now: () => T0 + MINUTE,
      runbookRules: () => books.rules(),
    });
    scheduler.keepRunbookRules();
    scheduler.tick(T0 + 120 * MINUTE);

    expect(store.list().map((rule) => rule.id)).toEqual([HEARTBEAT_RULE_ID]);
    expect(store.get(HEARTBEAT_RULE_ID)).toMatchObject({
      state: "paused",
      runbook: { id: "heartbeat", key: "heartbeat" },
      spec: { kind: "every", minutes: 55 },
      prompt: HEARTBEAT_LINE,
      revision: 1,
    });
    expect(scheduler.history(HEARTBEAT_RULE_ID).map((run) => run.firedAt)).toEqual([T0]);
    books.close();
    db.close();
  });
});

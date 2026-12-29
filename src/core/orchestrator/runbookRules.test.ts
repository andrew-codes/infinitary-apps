/**
 * Rules a runbook brings (INF-16678's approved plan, part runbook-rules;
 * docs/automation.md, "Rules a runbook brings"): a built-in or personal
 * runbook's `rules` folder brings automation rules while it serves, the
 * first mate may tie a rule it makes to a runbook, and added and project
 * runbooks bring none. The runbooks are the real bundle and real folders a
 * person would write, read by the real reader, over the real Scheduler and
 * its SQLite store.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HEARTBEAT_RULE_ID } from "@shared/heartbeat";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createScheduleTools } from "../pi/scheduleTools";
import { checkProjectRunbook } from "../projectFiles/runbookFolders";
import { RUNBOOK_RULES_REFUSAL } from "../runbooks/runbookFiles";
import { Runbooks } from "../runbooks/runbooks";
import { openInMemoryDatabase } from "../storage/db";
import { ScheduleStore } from "../storage/scheduleStore";
import { SettingsStore } from "../storage/settingsStore";
import { broughtRuleRefusal } from "./runbookRuleKeeper";
import { Scheduler } from "./scheduler";

const MINUTE = 60_000;
/** Dec 21, 2026, 4:00 PM UTC: a Monday, so a weekly rule's next run is days away. */
const T0 = Date.UTC(2026, 11, 21, 16, 0);
const root = join(__dirname, "../../../resources/runbooks");

/** A runbook folder as a person writes one: its manifest, a guide and its rules' pairs. */
function writeRunbook(
  dir: string,
  manifest: Record<string, unknown>,
  rules: Record<string, { json: unknown; md: string }>,
): void {
  mkdirSync(join(dir, "rules"), { recursive: true });
  writeFileSync(join(dir, "runbook.json"), JSON.stringify(manifest));
  writeFileSync(join(dir, "guide.md"), "# Guide\n");
  for (const [key, rule] of Object.entries(rules)) {
    writeFileSync(join(dir, "rules", `${key}.json`), JSON.stringify(rule.json));
    writeFileSync(join(dir, "rules", `${key}.md`), rule.md);
  }
}

const REVIEW = {
  id: "weekly-review",
  name: "Weekly review",
  description: "A weekly look at how the week went.",
  author: "You",
  version: "1.0.0",
  firstmate: "guide.md",
};
const REVIEW_RULES = {
  plan: {
    json: { name: "Plan the weekly review", when: { kind: "once" } },
    md: "Ask which projects the weekly review should read.",
  },
  review: {
    json: {
      name: "Weekly review",
      when: { kind: "weekly", days: ["monday"], times: ["06:00"], timeZone: "America/Los_Angeles" },
    },
    md: "Read last week's cards and propose one change.",
  },
};

function fixture(options: { installed?: string[]; locks?: Record<string, boolean> } = {}) {
  const db = openInMemoryDatabase();
  const clock = { now: T0 };
  const personal = join(scratchDir("inf-runbook-rules-"), "runbooks");
  const settings = new SettingsStore(db);
  const locks = options.locks ?? {};
  const books = new Runbooks(
    root,
    settings,
    () => options.installed ?? [],
    personal,
    () => [],
    () => true,
    () => locks,
  );
  const store = new ScheduleStore(db);
  const notes: string[] = [];
  const scheduler = new Scheduler({
    store,
    notify: () => {},
    broadcastEvent: (event) => {
      if (event.type === "firstmate_note") notes.push(event.text);
    },
    now: () => clock.now,
    runbookRules: () => books.rules(),
  });
  books.subscribe(() => scheduler.keepRunbookRules());
  scheduler.keepRunbookRules();
  /** A personal runbook written by hand, read afresh as the folder's watch would have it read. */
  const own = (manifest: Record<string, unknown>, rules: typeof REVIEW_RULES | object) => {
    writeRunbook(
      join(personal, manifest.id as string),
      manifest,
      rules as Record<string, { json: unknown; md: string }>,
    );
    books.reread();
  };
  const ids = () => store.list().map((rule) => rule.id);
  return { db, clock, personal, settings, books, store, scheduler, notes, own, ids };
}

describe("rules a runbook brings", () => {
  it("brings the Heartbeat runbook's rule with its switch, keeps its id and runs, and removes it when off", () => {
    const f = fixture();
    expect(f.ids()).toEqual([]);
    f.books.set("heartbeat", true);
    expect(f.store.get(HEARTBEAT_RULE_ID)).toMatchObject({
      spec: { kind: "every", minutes: 55 },
      state: "enabled",
      captainRequested: true,
      name: "Heartbeat",
      runbook: { id: "heartbeat", key: "heartbeat" },
    });
    f.store.recordFire(
      {
        scheduleId: HEARTBEAT_RULE_ID,
        revision: 1,
        plannedAt: T0,
        firedAt: T0,
        catchUp: false,
        missed: 0,
        prompt: "A beat.",
      },
      { nextFire: T0 + 55 * MINUTE, state: "enabled" },
      T0,
      () => null,
    );
    f.books.set("heartbeat", false);
    expect(f.ids()).toEqual([]);
    f.books.set("heartbeat", true);
    expect(f.ids()).toEqual([HEARTBEAT_RULE_ID]);
    expect(f.scheduler.history(HEARTBEAT_RULE_ID).map((run) => run.firedAt)).toEqual([T0]);
  });

  it("keeps a paused rule paused across a restart and every later keep", () => {
    const f = fixture();
    f.books.set("heartbeat", true);
    f.scheduler.pause(HEARTBEAT_RULE_ID);
    const restarted = new Scheduler({
      store: new ScheduleStore(f.db),
      notify: () => {},
      broadcastEvent: () => {},
      now: () => f.clock.now,
      runbookRules: () => f.books.rules(),
    });
    restarted.keepRunbookRules();
    restarted.tick(T0 + 60 * MINUTE);
    expect(f.store.get(HEARTBEAT_RULE_ID)?.state).toBe("paused");
    restarted.resume(HEARTBEAT_RULE_ID);
    expect(f.store.get(HEARTBEAT_RULE_ID)?.state).toBe("enabled");
  });

  it("refuses an edit or a delete of a brought rule naming its runbook, and leaves the rule as it was", () => {
    const f = fixture();
    f.own(REVIEW, REVIEW_RULES);
    f.books.set("weekly-review", true);
    const id = "weekly-review/review";
    const before = f.store.get(id);
    const refusal = broughtRuleRefusal("Weekly review");
    expect(refusal).toBe(
      "This automation comes with the Weekly review runbook, so it cannot be edited or deleted. Pause it, or turn the runbook off in Settings, Runbooks.",
    );
    expect(() => f.scheduler.update(id, { prompt: "Something else." })).toThrow(refusal);
    expect(() => f.scheduler.cancel(id)).toThrow(refusal);
    expect(f.store.get(id)).toEqual(before);
  });

  it("runs a once rule with no time at the first tick after it is brought, and not again after a restart", () => {
    const f = fixture();
    f.own(REVIEW, REVIEW_RULES);
    f.books.set("weekly-review", true);
    expect(f.store.get("weekly-review/plan")?.spec).toEqual({ kind: "once", at: T0 });
    f.clock.now = T0 + MINUTE;
    f.scheduler.tick(f.clock.now);
    f.scheduler.tick(f.clock.now + MINUTE);
    const restarted = new Scheduler({
      store: new ScheduleStore(f.db),
      notify: () => {},
      broadcastEvent: () => {},
      now: () => f.clock.now + 2 * MINUTE,
      runbookRules: () => f.books.rules(),
    });
    restarted.keepRunbookRules();
    restarted.tick(f.clock.now + 2 * MINUTE);
    expect(f.scheduler.history("weekly-review/plan").map((run) => run.firedAt)).toEqual([
      T0 + MINUTE,
    ]);
    expect(f.store.get("weekly-review/plan")?.state).toBe("completed");
    expect(f.store.get("weekly-review/review")?.state).toBe("enabled");
  });

  it("follows a personal runbook's edited rule file as a new revision and keeps the rule's pause", () => {
    const f = fixture();
    f.own(REVIEW, REVIEW_RULES);
    f.books.set("weekly-review", true);
    f.scheduler.pause("weekly-review/review");
    f.own(REVIEW, {
      ...REVIEW_RULES,
      review: { ...REVIEW_RULES.review, md: "Read last week's cards and propose two changes." },
    });
    f.scheduler.tick(T0 + MINUTE);
    expect(f.store.get("weekly-review/review")).toMatchObject({
      prompt: "Read last week's cards and propose two changes.",
      revision: 2,
      state: "paused",
    });
  });

  // Review finding follow-completed-once-reschedule: a rule whose file names
  // a new schedule starts as a rule brought with that schedule would.
  it("runs a finished once rule again once its file names a schedule still ahead", () => {
    const f = fixture();
    f.own(REVIEW, REVIEW_RULES);
    f.books.set("weekly-review", true);
    f.clock.now = T0 + MINUTE;
    f.scheduler.tick(f.clock.now);
    expect(f.store.get("weekly-review/plan")?.state).toBe("completed");
    f.own(REVIEW, {
      ...REVIEW_RULES,
      plan: {
        ...REVIEW_RULES.plan,
        json: { ...REVIEW_RULES.plan.json, when: { kind: "every", minutes: 60 } },
      },
    });
    f.clock.now = T0 + 2 * MINUTE;
    f.scheduler.tick(f.clock.now);
    expect(f.store.get("weekly-review/plan")?.state).toBe("enabled");
    f.clock.now = T0 + 2 * MINUTE + 60 * MINUTE;
    f.scheduler.tick(f.clock.now);
    // History reads newest first.
    expect(f.scheduler.history("weekly-review/plan").map((run) => run.firedAt)).toEqual([
      T0 + 62 * MINUTE,
      T0 + MINUTE,
    ]);
  });

  it("never fires a rule whose file moves it to a once time already past", () => {
    const f = fixture();
    f.own(REVIEW, REVIEW_RULES);
    f.books.set("weekly-review", true);
    f.clock.now = T0 + 10 * MINUTE;
    f.own(REVIEW, {
      ...REVIEW_RULES,
      review: {
        ...REVIEW_RULES.review,
        json: { name: "Weekly review", when: { kind: "once", at: "2026-12-21T16:05:00Z" } },
      },
    });
    f.scheduler.tick(f.clock.now);
    f.scheduler.tick(f.clock.now + MINUTE);
    expect(f.store.get("weekly-review/review")?.state).toBe("completed");
    expect(f.scheduler.history("weekly-review/review")).toEqual([]);
  });

  // The approved plan: "Turning it on again brings the fixed rules and the planning card back".
  it("runs a once rule with no time again when its runbook is turned off and on", () => {
    const f = fixture();
    f.own(REVIEW, REVIEW_RULES);
    f.books.set("weekly-review", true);
    f.clock.now = T0 + MINUTE;
    f.scheduler.tick(f.clock.now);
    f.books.set("weekly-review", false);
    expect(f.ids()).toEqual([]);
    f.clock.now = T0 + 10 * MINUTE;
    f.books.set("weekly-review", true);
    expect(f.store.get("weekly-review/review")?.state).toBe("enabled");
    f.clock.now = T0 + 11 * MINUTE;
    f.scheduler.tick(f.clock.now);
    expect(f.scheduler.history("weekly-review/plan").map((run) => run.firedAt)).toEqual([
      T0 + 11 * MINUTE,
      T0 + MINUTE,
    ]);
  });

  it("keeps a built-in's rule under its id through a personal copy, and removes it once the copy drops it", () => {
    const f = fixture();
    f.books.set("heartbeat", true);
    f.books.copy("heartbeat", "my-heartbeat", "My heartbeat");
    f.books.set("my-heartbeat", true);
    expect(f.books.isOn("heartbeat")).toBe(false);
    expect(f.ids()).toEqual([HEARTBEAT_RULE_ID]);
    expect(f.scheduler.runbookName(f.store.get(HEARTBEAT_RULE_ID) ?? {})).toBe("My heartbeat");
    rmSync(join(f.personal, "my-heartbeat", "rules"), { recursive: true });
    f.books.reread();
    f.scheduler.tick(T0 + MINUTE);
    expect(f.ids()).toEqual([]);
  });

  it("brings the built-in's Heartbeat rule for a copy made before runbooks brought rules", () => {
    const f = fixture();
    f.own(
      {
        id: "old-heartbeat",
        name: "Old heartbeat",
        description: "A copy from an earlier version.",
        author: "You",
        version: "1.0.0",
        firstmate: "guide.md",
        wakes: ["heartbeat"],
        replaces: "heartbeat",
      },
      {},
    );
    rmSync(join(f.personal, "old-heartbeat", "rules"), { recursive: true });
    f.books.reread();
    f.books.set("old-heartbeat", true);
    expect(f.store.get(HEARTBEAT_RULE_ID)).toMatchObject({
      spec: { kind: "every", minutes: 55 },
      runbook: { id: "heartbeat", key: "heartbeat" },
    });
  });

  it("removes a runbook's rules while the policy locks it off, and brings them back when the lock goes", () => {
    const locks: Record<string, boolean> = {};
    const f = fixture({ locks });
    f.books.set("heartbeat", true);
    locks.heartbeat = false;
    f.books.policyChanged();
    expect(f.ids()).toEqual([]);
    delete locks.heartbeat;
    f.books.policyChanged();
    expect(f.ids()).toEqual([HEARTBEAT_RULE_ID]);
  });

  it("never takes over a rule a person made", () => {
    const f = fixture();
    f.store.insert({
      id: HEARTBEAT_RULE_ID,
      spec: { kind: "every", minutes: 30 },
      prompt: "My own check.",
      nextFire: T0 + 30 * MINUTE,
      createdAt: T0,
      captainRequested: true,
      state: "enabled",
      revision: 1,
    });
    f.books.set("heartbeat", true);
    f.books.set("heartbeat", false);
    expect(f.store.get(HEARTBEAT_RULE_ID)).toMatchObject({
      prompt: "My own check.",
      spec: { kind: "every", minutes: 30 },
    });
    expect(f.store.get(HEARTBEAT_RULE_ID)?.runbook).toBeUndefined();
  });
});

describe("rules the first mate ties to a runbook", () => {
  function tools(f: ReturnType<typeof fixture>) {
    const [schedule] = createScheduleTools({
      create: (spec, prompt, extra) =>
        f.scheduler.create(spec, prompt, true, extra.name, undefined, {
          ...(extra.runbook ? { runbook: extra.runbook } : {}),
        }),
      cancel: async (id) => f.scheduler.cancel(id),
    });
    if (!schedule) throw new Error("no schedule_prompt");
    return schedule;
  }

  it("ties a rule made from schedule_prompt to an on runbook and removes it when the runbook goes off", async () => {
    const f = fixture();
    f.books.set("heartbeat", true);
    const schedule = tools(f);
    await schedule.run({
      prompt: "Review the backlog of this project.",
      daily_at: "07:00",
      time_zone: "America/Los_Angeles",
      name: "Backlog upkeep",
      runbook: "heartbeat",
    });
    const tied = f.store.list().find((rule) => rule.name === "Backlog upkeep");
    expect(tied?.runbook).toEqual({ id: "heartbeat" });
    // A tied rule is the first mate's own, so the person may still edit it.
    f.scheduler.update(tied?.id ?? "", { name: "Backlog upkeep, weekdays" });
    f.books.set("heartbeat", false);
    expect(f.ids()).toEqual([]);
  });

  it("refuses a tie to a runbook that is off, naming those that are on", async () => {
    const f = fixture();
    const schedule = tools(f);
    await expect(
      schedule.run({ prompt: "Review the backlog.", every_minutes: 60, runbook: "heartbeat" }),
    ).rejects.toThrow('No runbook "heartbeat" is on to tie this automation to.');
    expect(f.ids()).toEqual([]);
  });
});

describe("runbooks that may not bring rules", () => {
  it("reads an added runbook holding rules as unreadable, saying why, and brings none of them", () => {
    const added = join(scratchDir("inf-added-runbook-"), "weekly-review");
    writeRunbook(added, REVIEW, REVIEW_RULES);
    const f = fixture({ installed: [added] });
    const row = f.books.list().find((book) => book.path === added);
    expect(row?.error).toBe(RUNBOOK_RULES_REFUSAL);
    expect(f.books.rules().rules.map((one) => one.id)).not.toContain("weekly-review/review");
    expect(f.ids()).toEqual([]);
  });

  it("reads a project's runbook holding rules as unreadable, saying why", async () => {
    const dir = join(scratchDir("inf-project-runbook-"), "weekly-review");
    const { author: _author, version: _version, ...manifest } = REVIEW;
    writeRunbook(dir, manifest, REVIEW_RULES);
    const checked = await checkProjectRunbook(
      dir,
      "weekly-review",
      { author: "a repository", version: "0123456" },
      ["heartbeat"],
    );
    expect("error" in checked ? checked.error : undefined).toBe(RUNBOOK_RULES_REFUSAL);
  });
});

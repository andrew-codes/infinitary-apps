/**
 * The rule INF-16678's approved plan, part runbook-rules, gives for every
 * order of events: a rule a runbook brings or ties exists exactly while that
 * runbook serves, and only built-in or personal runbooks bring rules.
 *
 * A bounded check: every order of three steps from the twelve below runs on
 * the real Runbooks reader over the real bundle, a personal folder and an
 * added runbook that holds rules, with the real Scheduler and its SQLite
 * store. After each step the saved runbook rules are compared with the
 * rules the folders on disk hold for the runbooks Settings shows on, read
 * here straight from the files rather than through the reader under test.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { Runbooks } from "../runbooks/runbooks";
import { ScheduleStore } from "../storage/scheduleStore";
import { SettingsStore } from "../storage/settingsStore";
import { Scheduler } from "./scheduler";

const MINUTE = 60_000;
const T0 = Date.UTC(2026, 11, 21, 16, 0);
const root = join(__dirname, "../../../resources/runbooks");

const STEPS = [
  "heartbeat-on",
  "heartbeat-off",
  "copy",
  "copy-on",
  "copy-off",
  "copy-drops-rule",
  "lock-off",
  "unlock",
  "own-on",
  "own-off",
  "tie",
  "restart",
] as const;
type Step = (typeof STEPS)[number];
const LENGTH = 3;

const OWN = {
  id: "weekly-review",
  name: "Weekly review",
  description: "A weekly look at how the week went.",
  author: "You",
  version: "1.0.0",
  firstmate: "guide.md",
};

function writeRunbook(dir: string, manifest: Record<string, unknown>): void {
  mkdirSync(join(dir, "rules"), { recursive: true });
  writeFileSync(join(dir, "runbook.json"), JSON.stringify(manifest));
  writeFileSync(join(dir, "guide.md"), "# Guide\n");
  writeFileSync(
    join(dir, "rules", "plan.json"),
    JSON.stringify({ name: "Plan", when: { kind: "once" } }),
  );
  writeFileSync(join(dir, "rules", "plan.md"), "Ask what the review should read.");
  writeFileSync(
    join(dir, "rules", "review.json"),
    JSON.stringify({
      name: "Review",
      when: { kind: "weekly", days: ["monday"], times: ["06:00"] },
    }),
  );
  writeFileSync(join(dir, "rules", "review.md"), "Read last week's cards.");
}

/** The ids the folder's rule files give, read from disk: `<lineage>/<key>`, or the lineage alone when they match. */
function idsOnDisk(dir: string): string[] {
  const manifest = JSON.parse(readFileSync(join(dir, "runbook.json"), "utf8"));
  const lineage: string = manifest.replaces ?? manifest.id;
  const rules = join(dir, "rules");
  if (!existsSync(rules)) return [];
  return readdirSync(rules)
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.slice(0, -".json".length))
    .map((key) => (key === lineage ? lineage : `${lineage}/${key}`));
}

function world() {
  const db = freshDatabase();
  const scratch = scratchDir("inf-runbook-rules-orders-");
  const personal = join(scratch, "runbooks");
  const added = join(scratch, "added", "added-review");
  writeRunbook(added, { ...OWN, id: "added-review", name: "Added review" });
  writeRunbook(join(personal, OWN.id), OWN);
  const locks: Record<string, boolean> = {};
  const clock = { now: T0 };
  const open = () => {
    const books = new Runbooks(
      root,
      new SettingsStore(db),
      () => [added],
      personal,
      () => [],
      () => true,
      () => locks,
    );
    const store = new ScheduleStore(db);
    const scheduler = new Scheduler({
      store,
      notify: () => {},
      broadcastEvent: () => {},
      now: () => clock.now,
      runbookRules: () => books.rules(),
    });
    books.subscribe(() => scheduler.keepRunbookRules());
    scheduler.keepRunbookRules();
    return { books, store, scheduler };
  };
  let app = open();
  let tied = 0;
  /** What Settings shows on, each with the folder it reads; added runbooks included. */
  const on = () =>
    app.books
      .list()
      .filter((view) => view.enabled && (view.source === "builtin" || view.source === "personal"));
  const folder = (view: { id: string; source?: string; path?: string }) =>
    view.source === "personal" ? (view.path as string) : join(root, view.id);
  const lineageServes = (lineage: string) =>
    on().some((view) => {
      const manifest = JSON.parse(readFileSync(join(folder(view), "runbook.json"), "utf8"));
      return (manifest.replaces ?? manifest.id) === lineage;
    });
  const expected = () => ({
    brought: [...new Set(on().flatMap((view) => idsOnDisk(folder(view))))].sort(),
    tied,
  });
  const actual = () => {
    const rules = app.store.list().filter((rule) => rule.runbook);
    return {
      brought: rules
        .filter((rule) => rule.runbook?.key !== undefined)
        .map((rule) => rule.id)
        .sort(),
      tied: rules.filter((rule) => rule.runbook?.key === undefined).length,
    };
  };
  /** A step the app refuses, such as a switch under a lock, changes nothing and the rule still holds. */
  const refused = (act: () => void) => {
    try {
      act();
    } catch {
      return;
    }
  };
  const tie = () =>
    app.scheduler.create({ kind: "every", minutes: 60 }, "A tied rule.", true, "Tied", undefined, {
      runbook: "heartbeat",
    });
  const step = (one: Step) => {
    clock.now += MINUTE;
    switch (one) {
      case "heartbeat-on":
      case "heartbeat-off":
        refused(() => app.books.set("heartbeat", one === "heartbeat-on"));
        break;
      case "copy":
        refused(() => app.books.copy("heartbeat", "my-heartbeat", "My heartbeat"));
        break;
      case "copy-on":
      case "copy-off":
        refused(() => app.books.set("my-heartbeat", one === "copy-on"));
        break;
      case "copy-drops-rule":
        rmSync(join(personal, "my-heartbeat", "rules"), { recursive: true, force: true });
        app.books.reread();
        app.scheduler.tick(clock.now);
        break;
      case "lock-off":
        locks.heartbeat = false;
        app.books.policyChanged();
        break;
      case "unlock":
        delete locks.heartbeat;
        app.books.policyChanged();
        break;
      case "own-on":
      case "own-off":
        refused(() => app.books.set(OWN.id, one === "own-on"));
        break;
      case "tie":
        if (lineageServes("heartbeat")) {
          tie();
          tied += 1;
        } else expect(tie).toThrow(/No runbook "heartbeat" is on/);
        break;
      case "restart":
        app.books.close();
        app = open();
        app.scheduler.tick(clock.now);
        break;
    }
    if (!lineageServes("heartbeat")) tied = 0;
  };
  const close = () => {
    app.books.close();
    db.close();
    rmSync(scratch, { recursive: true, force: true });
  };
  return { step, expected, actual, close };
}

function* orders(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of STEPS) for (const rest of orders(length - 1)) yield [head, ...rest];
}

// One test per first step keeps each within the runner's time and memory;
// together they run every order of LENGTH steps.
describe(`a runbook's rules exist exactly while it serves, after every step of every order of ${LENGTH} of the ${STEPS.length} steps`, () => {
  for (const head of STEPS)
    it(`holds for every order starting with ${head}`, () => {
      let cases = 0;
      for (const rest of orders(LENGTH - 1)) {
        const order = [head, ...rest];
        const w = world();
        try {
          order.forEach((one, after) => {
            w.step(one);
            expect({ order, after, ...w.actual() }).toEqual({ order, after, ...w.expected() });
          });
        } finally {
          w.close();
        }
        cases += 1;
      }
      expect(cases).toBe(STEPS.length ** (LENGTH - 1));
    }, 60_000);
});

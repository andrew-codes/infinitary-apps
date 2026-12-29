import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { boundTool } from "../session/tools";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import type { AutomationOrigin } from "../tasks/taskOrigin";
import { TaskService } from "../tasks/taskService";
import { callSource, withAskAttribution } from "./askAttribution";
import { AskCapture, type TurnOrigin } from "./askCapture";
import { takenBackOf } from "./takeBack";

// INF-2010: unrelated work in the same turn must not acquire the captain's
// prototype request. Exercise the shared action boundary, not text matching.
function setup() {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true });
  seedTask(tasks, { id: "measurement", title: "Measure visible-app latency", status: "idle" });
  seedTask(tasks, { id: "prototype", title: "Prototype You asked treatments", status: "idle" });
  const actedOn: string[] = [];
  const capture = new AskCapture(tasks, (taskId) => actedOn.push(taskId));
  const request = capture.open({
    text: "the \"you asked\" section is helpful, but it's current UI looks odd. something about its font type doesn't feel quite right. have opus prototype a few different treatment for me to decide",
  });
  return { db, tasks, capture, request, actedOn };
}

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("per-action request attribution", () => {
  it("keeps an awaited operational action source-free while another action addresses the read request", async () => {
    const { db, tasks, capture, request, actedOn } = setup();
    const entered = deferred();
    const resume = deferred();
    const tool = withAskAttribution(
      boundTool({
        name: "spawn_crewmate",
        label: "Spawn",
        description: "Start work",
        parameters: Type.Object({ task: Type.String() }),
        run: async ({ task }) => {
          if (task === "measurement") {
            entered.resolve();
            await resume.promise;
          }
          capture.attach(task, "spawn_crewmate");
          return { text: "started" };
        },
      }),
      capture,
      (id) => id === request.id,
    );
    let operational: Promise<unknown> | undefined;
    try {
      operational = tool.run({ task: "measurement", ask_id: "" });
      await entered.promise;
      await tool.run({ task: "prototype", ask_id: request.id });
      resume.resolve();
      await operational;
      expect(tasks.capture.asksFor("measurement")).toEqual([]);
      expect(tasks.capture.asksFor("prototype").map((ask) => ask.id)).toEqual([request.id]);
      expect(actedOn).toEqual(["prototype", "measurement"]);
      expect(capture.current()?.id).toBe(request.id);
    } finally {
      resume.resolve();
      await operational?.catch(() => {});
      db.close();
    }
  });

  it("pins the default read request before an await and restores it after a failed unrelated action", async () => {
    const { db, tasks, capture, request } = setup();
    const entered = deferred();
    const resume = deferred();
    const tool = withAskAttribution(
      boundTool({
        name: "steer_crewmate",
        label: "Steer",
        description: "Guide work",
        parameters: Type.Object({ fail: Type.Optional(Type.Boolean()) }),
        run: async ({ fail }) => {
          if (fail) {
            expect(capture.current()).toBeUndefined();
            throw new Error("start refused");
          }
          entered.resolve();
          await resume.promise;
          capture.attach("prototype", "steer_crewmate");
          return { text: "guided" };
        },
      }),
      capture,
      (id) => id === request.id,
    );
    let action: Promise<unknown> | undefined;
    try {
      await expect(tool.run({ ask_id: "", fail: true })).rejects.toThrow("start refused");
      expect(capture.current()?.id).toBe(request.id);
      action = tool.run({});
      await entered.promise;
      capture.select(undefined); // A read witness changes the turn while this action awaits.
      resume.resolve();
      await action;
      expect(tasks.capture.asksFor("prototype").map((ask) => ask.id)).toEqual([request.id]);
      expect(capture.current()).toBeUndefined();
    } finally {
      resume.resolve();
      await action?.catch(() => {});
      db.close();
    }
  });

  it("refuses an unread message before running the action", async () => {
    const { db, capture } = setup();
    let ran = false;
    const unread = capture.open({ text: "is this a bug?" });
    const tool = withAskAttribution(
      boundTool({
        name: "create_task",
        label: "File",
        description: "Record work",
        parameters: Type.Object({}),
        run: async () => {
          ran = true;
          return { text: "filed" };
        },
      }),
      capture,
      () => false,
    );
    try {
      expect(() => tool.run({ ask_id: unread.id })).toThrow("this turn has read");
      expect(ran).toBe(false);
    } finally {
      db.close();
    }
  });

  // INF-6115: a card or reply made with a named ask_id is recorded for that
  // message alone, never for every message the turn read; INF-6769: one
  // answer naming several messages is recorded for each of them.
  it("names the messages an action's ask_id named, and none when it named none", async () => {
    const { db, capture, request } = setup();
    const other = capture.open({ text: "and the phone layout?" });
    const named: (readonly string[])[] = [];
    const tool = withAskAttribution(
      boundTool({
        name: "emit_card",
        label: "Card",
        description: "Show a card",
        parameters: Type.Object({}),
        run: async () => {
          named.push(capture.namedAsks());
          return { text: "shown" };
        },
      }),
      capture,
      (id) => id === request.id || id === other.id,
    );
    try {
      await tool.run({ ask_id: request.id });
      await tool.run({});
      await tool.run({ ask_id: "" });
      await tool.run({ ask_id: [request.id, other.id] });
      expect(named).toEqual([[request.id], [], [], [request.id, other.id]]);
    } finally {
      db.close();
    }
  });
});

// INF-8162's rule, from the goal "keeps that run as its saved origin even
// when a message of the captain's is still open in the same turn, or the
// start is refused until the first mate names which one the work answers":
// work filed in a turn that read an automation's run keeps a run it names,
// takes a captain's message only when it names it, and the host never picks
// between them. A card choice keeps the core's ask_id line: named beside a
// message, the message is the work's source. Checked in every combination of
// what a filing names and what its turn read from up to two runs, one card
// choice and one message, so no seed is needed.
describe("a filing's one source", () => {
  const intake: AutomationOrigin = {
    kind: "automation",
    ruleId: "91e2cfe0",
    name: "Outside intake",
    run: 1277,
  };
  const audit: AutomationOrigin = {
    kind: "automation",
    ruleId: "r-audit",
    name: "Nightly session audit",
    run: 88,
  };
  // The names `origin` takes for each run: its rule's id, and that id and its number.
  const ran = (run: AutomationOrigin): TurnOrigin => ({
    origin: run,
    refs: [run.ruleId, `${run.ruleId}#${run.run}`],
  });
  const click: TurnOrigin = {
    origin: {
      kind: "chose",
      cardId: "card-intake-plan",
      card: "Plan the meter's wake-up check",
      choice: "Start it",
    },
    refs: ["card-intake-plan"],
  };
  const names: Record<string, AutomationOrigin> = {
    "91e2cfe0#1277": intake,
    "91e2cfe0": intake,
    "r-audit#88": audit,
  };

  it("keeps a named run, takes a message only by name, and never picks between them", async () => {
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true });
    let read: TurnOrigin[] = [];
    const capture = new AskCapture(tasks, undefined, () => read);
    let cases = 0;
    try {
      for (const name of ["spawn_crewmate", "create_task"])
        for (const sources of [
          [],
          [ran(intake)],
          [ran(audit)],
          [ran(intake), ran(audit)],
          [click],
          [ran(intake), click],
          [ran(audit), click],
          [ran(intake), ran(audit), click],
        ])
          for (const messageRead of [false, true])
            for (const asks of ["omitted", "empty", "message", "list"] as const)
              for (const origin of [
                undefined,
                "",
                "91e2cfe0#1277",
                "91e2cfe0",
                "r-audit#88",
                "card-intake-plan",
              ]) {
                cases += 1;
                const taskId = `case-${cases}`;
                const message = capture.open({
                  text: "where are we on supporting antigravity as first mate seat?",
                });
                capture.select(messageRead ? message.id : undefined);
                read = sources;
                const tool = withAskAttribution(
                  boundTool({
                    name,
                    label: "File",
                    description: "File or start work",
                    parameters: Type.Object({}),
                    run: async () => {
                      seedTask(tasks, {
                        id: taskId,
                        title: "Outside intake round",
                        status: "idle",
                      });
                      capture.attach(taskId, name, true);
                      return { text: "filed" };
                    },
                  }),
                  capture,
                  (id) => messageRead && id === message.id,
                );
                const askId = {
                  omitted: undefined,
                  empty: "",
                  message: message.id,
                  list: [message.id],
                }[asks];
                let refused = false;
                try {
                  await tool.run({
                    ...(askId !== undefined ? { ask_id: askId } : {}),
                    ...(origin !== undefined ? { origin } : {}),
                  });
                } catch {
                  refused = true;
                }
                const runs = sources.flatMap(({ origin: one }) =>
                  one.kind === "automation" ? [one] : [],
                );
                const label = `${name}, read ${sources.map(({ refs }) => refs[0]).join("+") || "nothing"}, message read ${messageRead}, ask_id ${asks}, origin ${origin}`;
                const filed = tasks.get(taskId) !== undefined;
                const attached = tasks.capture.asksFor(taskId).some((ask) => ask.id === message.id);
                const saved = tasks.capture.savedOrigin(taskId);
                const kept = tasks.capture.automationStart(taskId);
                const namedMessage = asks === "message" || asks === "list";
                const namedRun = origin ? runs.find((run) => run === names[origin]) : undefined;
                const namedClick = origin === "card-intake-plan" && sources.includes(click);
                expect(filed, label).toBe(!refused);
                expect(attached && saved !== undefined, label).toBe(false);
                if (runs.length > 0) expect(!attached || namedMessage, label).toBe(true);
                if (filed && namedRun)
                  expect({ ruleId: kept?.ruleId, run: kept?.run, attached }, label).toEqual({
                    ruleId: namedRun.ruleId,
                    run: namedRun.run,
                    attached: false,
                  });
                if (filed && runs.length === 1 && !attached && !namedClick)
                  expect(kept?.ruleId, label).toBe(runs[0]?.ruleId);
                if (namedRun && namedMessage) expect(refused, label).toBe(true);
                if (
                  (namedMessage && messageRead && !origin) ||
                  (namedRun && !namedMessage) ||
                  (namedClick && (!namedMessage || messageRead))
                )
                  expect(filed, label).toBe(true);
                if (namedClick && namedMessage && messageRead) expect(attached, label).toBe(true);
                if (namedClick && !namedMessage) expect(saved, label).toEqual(click.origin);
                if (runs.length > 0 && messageRead && asks === "omitted" && !origin)
                  expect(refused, label).toBe(true);
                if (sources.length === 0 && messageRead && asks === "omitted" && !origin)
                  expect(attached, label).toBe(true);
              }
      expect(cases).toBe(768);
    } finally {
      db.close();
    }
  });
});

// INF-8248's rule, from the goal "a first mate tool call that sets ask_id to
// "" is saved in no captain message's delivery record": an action is saved
// for the messages its ask_id names; for none when it gives ask_id "", or an
// origin and no ask_id; and for every message the turn read only when it
// names neither. Checked in every combination of three tools,
// up to two read messages, one run or one card choice read, seven ask_id
// forms and four origin forms.
describe("the messages an action's delivery is saved for", () => {
  const run: TurnOrigin = {
    origin: { kind: "automation", ruleId: "91e2cfe0", name: "Outside intake", run: 1277 },
    refs: ["91e2cfe0", "91e2cfe0#1277"],
  };
  const click: TurnOrigin = {
    origin: {
      kind: "chose",
      cardId: "card-intake-plan",
      card: "Plan the meter's wake-up check",
      choice: "Start it",
    },
    refs: ["card-intake-plan"],
  };

  it("credits only the named messages, none for an empty ask_id or a lone origin, and every read one otherwise", async () => {
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true });
    let sources: TurnOrigin[] = [];
    const capture = new AskCapture(tasks, undefined, () => sources);
    const first = capture.open({ text: "where are we on the phone layout?" });
    const second = capture.open({ text: "and the tablet one?" });
    expect(tasks.capture.takeBack(second.id)).toBe(true);
    let cases = 0;
    const ran = { empty: 0, loneOrigin: 0, omitted: 0, named: 0 };
    let refused = 0;
    try {
      for (const name of ["emit_card", "create_task", "settle_task"])
        for (const read of [[], [first.id], [first.id, second.id]])
          for (const held of [[], [run], [click]])
            for (const asks of [
              "omitted",
              "empty",
              "first",
              "second",
              "list",
              "both",
              "repeated",
            ] as const)
              for (const origin of [undefined, "", "91e2cfe0#1277", "card-intake-plan"]) {
                cases += 1;
                sources = held;
                const readSet = new Set(read);
                capture.select(read.at(-1));
                let credited: readonly string[] | undefined;
                const tool = withAskAttribution(
                  boundTool({
                    name,
                    label: "Act",
                    description: "Act on the turn",
                    parameters: Type.Object({}),
                    run: async () => {
                      credited = capture.credited(readSet);
                      return { text: "done" };
                    },
                  }),
                  capture,
                  (id) => readSet.has(id),
                );
                const askId = {
                  omitted: undefined,
                  empty: "",
                  first: first.id,
                  second: second.id,
                  list: [first.id],
                  both: [first.id, second.id],
                  repeated: [first.id, first.id],
                }[asks];
                const params = {
                  ...(askId !== undefined ? { ask_id: askId } : {}),
                  ...(origin !== undefined ? { origin } : {}),
                };
                // A refusal throws before any promise exists, so only try
                // catches it; a refused call saves nothing and is skipped.
                try {
                  await tool.run(params);
                } catch {
                  refused += 1;
                }
                const label = `${name}, read ${read.length} message(s), held ${held.map(({ refs }) => refs[0]).join("+") || "nothing"}, ask_id ${asks}, origin ${origin}`;
                if (credited === undefined) continue;
                const named = Array.isArray(askId) ? [...new Set(askId)] : askId ? [askId] : [];
                const expected =
                  named.length > 0 ? named : asks === "empty" || origin ? [] : [...readSet];
                expect(credited, label).toEqual(expected);
                const before = capture.credited(readSet, callSource(params));
                expect(before, label).toEqual(credited);
                expect(takenBackOf(tasks, before), label).toBe(
                  expected.includes(second.id) ? second.id : undefined,
                );
                if (read.length === 0) continue;
                if (named.length > 0) ran.named += 1;
                else if (asks === "empty") ran.empty += 1;
                else if (origin) ran.loneOrigin += 1;
                else ran.omitted += 1;
              }
      expect(cases).toBe(756);
      // Each way of naming ran with a message read, and some calls were
      // refused, so neither the record nor the refusals went unchecked.
      for (const [way, count] of Object.entries(ran)) expect(count, way).toBeGreaterThan(0);
      expect(refused).toBeGreaterThan(0);
    } finally {
      db.close();
    }
  });
});

// INF-9278: when a running turn holds an accepted mid-turn captain steer that
// has not yet been marked read beside any read report, card choice or
// automation run, starting or filing work without naming ask_id or origin is
// refused (naming the message and each source), while naming the message with
// ask_id, passing empty ask_id, or naming a read source with origin succeeds.
describe("an unread mid-turn steer beside another source", () => {
  const reportOrigin: TurnOrigin = {
    origin: { kind: "report", taskId: "t-8785" },
    refs: ["t-8785", "INF-8785"],
  };
  const clickOrigin: TurnOrigin = {
    origin: {
      kind: "chose",
      cardId: "card-run-91e2cfe0",
      card: "Outside intake",
      choice: "Plan it",
    },
    refs: ["card-run-91e2cfe0"],
  };
  const runOrigin: TurnOrigin = {
    origin: { kind: "automation", ruleId: "91e2cfe0", name: "Outside intake", run: 42 },
    refs: ["91e2cfe0", "91e2cfe0#42"],
  };

  it("refuses unnamed filing beside a read report, naming the steered message and the report", async () => {
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true });
    let read: TurnOrigin[] = [reportOrigin];
    const capture = new AskCapture(tasks, undefined, () => read);
    const steered = capture.open({ text: "actually i'd like to plan this one" });
    capture.select(undefined);
    let ran = false;
    const tool = withAskAttribution(
      boundTool({
        name: "spawn_crewmate",
        label: "Spawn",
        description: "Start work",
        parameters: Type.Object({ id: Type.String() }),
        run: async ({ id }) => {
          ran = true;
          seedTask(tasks, { id, title: "Plan issue #287", status: "idle" });
          capture.attach(id, "spawn_crewmate", true);
          return { text: "started" };
        },
      }),
      capture,
      (id) => id === steered.id,
      undefined,
      () => [steered.id],
    );
    try {
      expect(() => tool.run({ id: "refused" })).toThrow(new RegExp(`${steered.id}.*INF-8785`));
      expect(ran).toBe(false);
      await tool.run({ id: "by-ask", ask_id: steered.id });
      expect(tasks.capture.asksFor("by-ask").map((ask) => ask.id)).toEqual([steered.id]);
      expect(tasks.capture.savedOrigin("by-ask")).toBeUndefined();
      await tool.run({ id: "unrelated", ask_id: "" });
      expect(tasks.capture.asksFor("unrelated")).toEqual([]);
      expect(tasks.capture.savedOrigin("unrelated")).toEqual({ kind: "report", taskId: "t-8785" });
      await tool.run({ id: "by-origin", origin: "INF-8785" });
      expect(tasks.capture.asksFor("by-origin")).toEqual([]);
      expect(tasks.capture.savedOrigin("by-origin")).toEqual({ kind: "report", taskId: "t-8785" });
      // Clearing read sources lifts the refusal when no other source competes.
      read = [];
      await tool.run({ id: "solo" });
      expect(tasks.get("solo")).toBeDefined();
    } finally {
      db.close();
    }
  });

  // Bounded check over every combination of filing tool, read sources (report,
  // card choice, automation run and pairs), unread steer count (0, 1, 2),
  // ask_id (omitted, empty, steer id, list) and origin (omitted, empty, each
  // source ref) on the real withAskAttribution + AskCapture + TaskService.
  it("enforces the unread-steer refusal across every bounded combination of sources and declarations", async () => {
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, strict: true });
    let read: TurnOrigin[] = [];
    let unread: string[] = [];
    const capture = new AskCapture(tasks, undefined, () => read);
    let cases = 0;
    try {
      for (const name of ["spawn_crewmate", "create_task"])
        for (const sources of [
          [],
          [reportOrigin],
          [clickOrigin],
          [runOrigin],
          [reportOrigin, clickOrigin],
          [reportOrigin, runOrigin],
        ])
          for (const steerCount of [0, 1, 2] as const)
            for (const asks of ["omitted", "empty", "steer", "list"] as const)
              for (const origin of [
                undefined,
                "",
                "INF-8785",
                "card-run-91e2cfe0",
                "91e2cfe0#42",
              ]) {
                cases += 1;
                const taskId = `steer-case-${cases}`;
                const s1 = capture.open({ text: "actually i'd like to plan this one" });
                const s2 = capture.open({ text: "also check the phone" });
                capture.select(undefined);
                read = sources;
                unread = steerCount === 0 ? [] : steerCount === 1 ? [s1.id] : [s1.id, s2.id];
                const tool = withAskAttribution(
                  boundTool({
                    name,
                    label: "File",
                    description: "File or start work",
                    parameters: Type.Object({}),
                    run: async () => {
                      seedTask(tasks, { id: taskId, title: "Plan work", status: "idle" });
                      capture.attach(taskId, name, true);
                      return { text: "filed" };
                    },
                  }),
                  capture,
                  (id) => unread.includes(id),
                  undefined,
                  () => unread,
                );
                const askId = {
                  omitted: undefined,
                  empty: "",
                  steer: s1.id,
                  list: [s1.id],
                }[asks];
                let error: string | undefined;
                try {
                  await tool.run({
                    ...(askId !== undefined ? { ask_id: askId } : {}),
                    ...(origin !== undefined ? { origin } : {}),
                  });
                } catch (caught) {
                  error = caught instanceof Error ? caught.message : String(caught);
                }
                const label = `${name}, sources=${sources.map((s) => s.refs.at(-1)).join("+") || "none"}, steers=${steerCount}, ask=${asks}, origin=${origin ?? "none"}`;
                const filed = tasks.get(taskId) !== undefined;
                const namesOrigin = origin !== undefined && origin !== "";
                const namesMessage = asks === "steer" || asks === "list";
                const originMatches =
                  namesOrigin && sources.some((entry) => entry.refs.includes(origin));
                const namedRun = origin === "91e2cfe0#42" && sources.includes(runOrigin);
                expect(filed, label).toBe(error === undefined);
                // Core rule: unread steer beside any read source with neither ask_id nor origin is always refused.
                if (steerCount > 0 && sources.length > 0 && asks === "omitted" && !namesOrigin) {
                  expect(error, label).toBeDefined();
                  for (const id of unread) expect(error, label).toContain(id);
                  for (const src of sources) {
                    const expectedRef =
                      src.origin.kind === "automation"
                        ? `${src.origin.ruleId}#${src.origin.run}`
                        : (src.refs.at(-1) ?? "");
                    expect(error, label).toContain(expectedRef);
                  }
                }
                // Naming a held steer without a conflicting run always succeeds and attaches it.
                if (
                  steerCount > 0 &&
                  namesMessage &&
                  (!namesOrigin || (originMatches && !namedRun))
                ) {
                  expect(filed, label).toBe(true);
                  expect(
                    tasks.capture.asksFor(taskId).map((a) => a.id),
                    label,
                  ).toEqual([s1.id]);
                }
                // Explicit empty ask_id with a single non-ambiguous source succeeds and saves that source.
                if (steerCount > 0 && asks === "empty" && !namesOrigin && sources.length === 1) {
                  expect(filed, label).toBe(true);
                  expect(tasks.capture.asksFor(taskId), label).toEqual([]);
                  expect(tasks.capture.savedOrigin(taskId), label).toEqual(sources[0]?.origin);
                }
                // Naming a read origin without a message always succeeds and saves that origin.
                if (originMatches && (asks === "omitted" || asks === "empty")) {
                  expect(filed, label).toBe(true);
                  expect(tasks.capture.asksFor(taskId), label).toEqual([]);
                  expect(tasks.capture.savedOrigin(taskId), label).toEqual(
                    sources.find((entry) => entry.refs.includes(origin ?? ""))?.origin,
                  );
                }
              }
      expect(cases).toBe(720);
    } finally {
      db.close();
    }
  });

  // INF-9094 part 4: an unknown origin refusal names the automation runs, card choices
  // and crewmate reports the turn read (and bounds long lists).
  it("lists read automation runs, card choices and crewmate reports when origin is unknown", async () => {
    const db = openInMemoryDatabase();
    try {
      const tasks = new TaskService({ db, strict: true });
      let read: TurnOrigin[] = [];
      const capture = new AskCapture(tasks, undefined, () => read);
      const tool = withAskAttribution(
        boundTool({
          name: "create_task",
          label: "File",
          description: "File work",
          parameters: Type.Object({}),
          run: async () => ({ text: "filed" }),
        }),
        capture,
        () => false,
      );

      // With no sources read, the refusal says none were read.
      expect(() => tool.run({ origin: "wrong-id" })).toThrow(
        /origin "wrong-id".*this turn read none/,
      );

      // With one run, one card choice and one report read, all three appear.
      read = [
        {
          origin: { kind: "automation", ruleId: "r-audit", name: "Weekly audit", run: 7 },
          refs: ["r-audit", "r-audit#7"],
        },
        {
          origin: {
            kind: "chose",
            cardId: "card-plan-1",
            card: "Approve the plan",
            choice: "Approve",
          },
          refs: ["card-plan-1"],
        },
        {
          origin: { kind: "report", taskId: "t-9" },
          refs: ["t-9", "INF-9"],
        },
      ];
      let message = "";
      try {
        await tool.run({ origin: "wrong-id" });
      } catch (err) {
        message = (err as Error).message;
      }
      expect(message).toContain('origin "wrong-id"');
      expect(message).toContain('r-audit#7 ("Weekly audit")');
      expect(message).toContain("card-plan-1");
      expect(message).toContain("INF-9");

      // A long list prints total count, first 10 names and how to read the rest.
      read = Array.from({ length: 12 }, (_, i) => ({
        origin: { kind: "report" as const, taskId: `t-${i + 1}` },
        refs: [`t-${i + 1}`, `INF-${i + 1}`],
      }));
      let longMessage = "";
      try {
        await tool.run({ origin: "wrong-id" });
      } catch (err) {
        longMessage = (err as Error).message;
      }
      expect(longMessage).toContain("12 total, first 10:");
      expect(longMessage).toContain("INF-10");
      expect(longMessage).not.toContain("INF-11");
      expect(longMessage).toContain("2 more");
    } finally {
      db.close();
    }
  });
});

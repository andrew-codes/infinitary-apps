import { inLanguage } from "@shared/i18n/current";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "./seedTask";
import { TaskProtocol } from "./taskProtocol";
import { TaskService } from "./taskService";
import { taskWaitsOf } from "./taskWaits";

// INF-2197 item 3 / INF-2215: all standing waits, no inferred deadlines or historical declarations.
describe("approved desktop task wait projection", () => {
  it("keeps simultaneous current watches, a held dependency and an owned job with their own events", () => {
    const db = openInMemoryDatabase();
    try {
      const tasks = new TaskService({ db, strict: true, now: () => 1_000_000 });
      seedTask(tasks, {
        id: "owner",
        title: "Build the website",
        status: "queued",
        startPolicy: "on-request",
      });
      seedTask(tasks, { id: "work", title: "Publish the website", status: "completed" });
      tasks.turns.recordReport("work", {
        text: "Waiting for the website build.",
        declared: { checkBack: { minutes: 5, waitingFor: "Website build" } },
      });
      seedDelivery(tasks, "work", {
        headSha: "website-head",
        ciWatch: { head: "website-head", since: 900000, nextAt: 1060000, tries: 1 },
        runWatches: [
          { runId: 42, attempt: 1, name: "Website checks", since: 950000, nextAt: 1120000 },
        ],
      });
      const owner = mustTask(tasks, "owner");
      const waits = taskWaitsOf({
        record: mustTask(tasks, "work"),
        holding: [owner],
        since: { [owner.key]: 960000 },
        decision: false,
        facts: {
          job: true,
          timerOwned: true,
          hold: { class: "no_headroom", provider: "Codex", resetsAt: 1600000 },
        },
      });
      expect(waits.map((wait) => [wait.kind, wait.next?.kind, wait.next?.at])).toEqual([
        ["dependency", undefined, undefined],
        // The pace moves a watch's next read, so neither names one (review of INF-18530).
        ["checks", undefined, undefined],
        ["run", undefined, undefined],
        ["job", "check-back", 1300000],
        ["allowance", "reset", 1600000],
      ]);
      expect(waits[0]).toMatchObject({ taskKeys: [owner.key], since: 960000 });
      expect(waits.find((wait) => wait.kind === "job")?.label).toBe("Website build");
    } finally {
      db.close();
    }
  });

  // Review of INF-18530: at a slow pace, or held until the host's reset, a watch rests past its
  // saved soonest read, which the task then showed as overdue.
  it.each([
    ["at a round every 5 minutes", 4 * 60_000],
    ["held until the hour's reset", 50 * 60_000],
  ])("names no overdue read for watches %s", (_, late) => {
    const db = openInMemoryDatabase();
    try {
      const now = 10_000_000;
      const tasks = new TaskService({ db, strict: true, now: () => now });
      seedTask(tasks, { id: "work", title: "Publish the website", status: "completed" });
      seedDelivery(tasks, "work", {
        headSha: "website-head",
        ciWatch: { head: "website-head", since: 900000, nextAt: now - late, tries: 1 },
        runWatches: [
          { runId: 42, attempt: 1, name: "Website checks", since: 950000, nextAt: now - late },
        ],
      });
      const waits = taskWaitsOf({
        record: mustTask(tasks, "work"),
        holding: [],
        since: {},
        decision: false,
      });
      expect(waits).toEqual([
        { id: "checks:website-head", kind: "checks", label: "Checks", since: 900000 },
        { id: "run:42:1", kind: "run", label: "Website checks", since: 950000 },
      ]);
    } finally {
      db.close();
    }
  });

  it("does not turn an unowned timer, an old check-back or a stale head into a promise", () => {
    const db = openInMemoryDatabase();
    try {
      const tasks = new TaskService({ db, strict: true, now: () => 1_000_000 });
      seedTask(tasks, { id: "work", title: "Wait for the build", status: "completed" });
      tasks.turns.recordReport("work", {
        text: "Look again later.",
        declared: { checkBack: { minutes: 5, waitingFor: "Build" } },
      });
      seedDelivery(tasks, "work", {
        headSha: "new-head",
        ciWatch: { head: "old-head", since: 900000, nextAt: 1060000, tries: 1 },
      });
      const project = () =>
        taskWaitsOf({
          record: mustTask(tasks, "work"),
          holding: [],
          since: {},
          decision: false,
          facts: { job: false, timerOwned: false },
        });
      expect(project()).toEqual([]);
      tasks.placement.setGate("work", null);
      expect(project()).toEqual([]);
      const job = taskWaitsOf({
        record: mustTask(tasks, "work"),
        holding: [],
        since: {},
        decision: false,
        facts: { job: true, timerOwned: false },
      });
      expect(job).toEqual([{ id: "job", kind: "job", label: "Background work" }]);
      tasks.placement.setGate("work", { kind: "captain" });
      seedDelivery(tasks, "work", { captainWait: { at: 1000000, reason: "Review the build" } });
      const active = taskWaitsOf({
        record: mustTask(tasks, "work"),
        holding: [],
        since: {},
        decision: false,
        posture: { state: "active", reason: "checks" },
      });
      expect(active.some((wait) => wait.kind === "decision")).toBe(false);
      const paused = taskWaitsOf({
        record: mustTask(tasks, "work"),
        holding: [],
        since: {},
        decision: false,
        posture: { state: "idle", reason: "captain" },
      });
      expect(paused.map((wait) => wait.kind)).toEqual(["decision"]);
      tasks.close("work", { status: "done", reason: "finished", actor: "host" });
      expect(project()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("records a gate time without inferring an allowance reset, and keeps Backlog waiting for Start", () => {
    const db = openInMemoryDatabase();
    try {
      let now = 1_000_000;
      const tasks = new TaskService({ db, strict: true, now: () => now });
      seedTask(tasks, {
        id: "work",
        title: "Publish after review",
        status: "queued",
        startPolicy: "on-request",
        gate: { kind: "at-time", until: 1300000 },
      });
      const project = () =>
        taskWaitsOf({ record: mustTask(tasks, "work"), holding: [], since: {}, decision: false });
      expect(project().map((wait) => [wait.kind, wait.next])).toEqual([
        ["start", { kind: "start", at: 1300000 }],
        ["backlog", undefined],
      ]);
      // INF-2215 retains each source's recorded-since time, never a creation-time guess.
      expect(project().find((wait) => wait.kind === "backlog")?.since).toBeUndefined();
      now = 1_010_000;
      expect(tasks.starts.setQueued("work", "queue-task", { actor: "captain" })).toEqual({
        ok: true,
        changed: true,
      });
      const policyAt = 1_020_000;
      now = policyAt;
      expect(tasks.starts.setQueued("work", "unqueue-task", { actor: "captain" })).toEqual({
        ok: true,
        changed: true,
      });
      expect(project().find((wait) => wait.kind === "backlog")?.since).toBe(policyAt);
      tasks.placement.setGate("work", { kind: "quota-reset", ref: "openai-codex" });
      expect(project().find((wait) => wait.kind === "allowance")?.next).toBeUndefined();
      seedTask(tasks, { id: "parked", title: "Keep the website work", status: "completed" });
      tasks.turns.recordReport("parked", {
        text: "The build continues.",
        declared: { checkBack: { minutes: 5, waitingFor: "Website build" } },
      });
      tasks.starts.setQueued("parked", "unqueue-task", { actor: "captain" });
      const parked = taskWaitsOf({
        record: mustTask(tasks, "parked"),
        holding: [],
        since: {},
        decision: false,
        facts: { job: true, timerOwned: true },
      });
      expect(parked.find((wait) => wait.kind === "backlog")?.label).toBe("Waiting for Start");
      expect(parked.every((wait) => wait.next === undefined)).toBe(true);
    } finally {
      db.close();
    }
  });
});

// The captain's ask to rename the premium level to on demand: the gate keeps its saved ref,
// bucket:premium, and the record's wait names the level on demand.
it("names a level gate's wait by the level's word, never its saved value", () => {
  const db = openInMemoryDatabase();
  try {
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, {
      id: "map",
      title: "Redraw the harbour map",
      status: "queued",
      shape: { kind: "implement", premium_ask: true },
      gate: { kind: "quota-reset", ref: "bucket:premium" },
    });
    const label = () =>
      taskWaitsOf({ record: mustTask(tasks, "map"), holding: [], since: {}, decision: false }).find(
        (wait) => wait.kind === "allowance",
      )?.label;
    expect(label()).toBe("On demand model allowance");
    tasks.placement.setGate("map", {
      kind: "quota-reset",
      ref: "bucket:premium",
      cause: "pictures",
    });
    expect(label()).toBe("On demand model that reads pictures");
    tasks.placement.setGate("map", { kind: "quota-reset", ref: "bucket:high", cause: "empty" });
    expect(label()).toBe("Hard model");
  } finally {
    db.close();
  }
});

// INF-19229: every allowance wait reads in the reader's language, the level by its own label.
it("words each allowance wait in the language the core speaks", () => {
  const db = openInMemoryDatabase();
  try {
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, {
      id: "chart",
      title: "Chart the harbour",
      status: "queued",
      gate: { kind: "quota-reset", ref: "bucket:high" },
    });
    seedTask(tasks, { id: "rig", title: "Rig the mast", status: "queued" });
    const allowance = (
      id: string,
      language: string,
      facts?: Parameters<typeof taskWaitsOf>[0]["facts"],
    ) =>
      inLanguage(
        language,
        () =>
          taskWaitsOf({
            record: mustTask(tasks, id),
            holding: [],
            since: {},
            decision: false,
            ...(facts ? { facts } : {}),
          }).find((wait) => wait.kind === "allowance")?.label,
      );
    const shapes = (language: string) => {
      const read: (string | undefined)[] = [];
      tasks.placement.setGate("chart", { kind: "quota-reset", ref: "bucket:high" });
      read.push(allowance("chart", language));
      tasks.placement.setGate("chart", {
        kind: "quota-reset",
        ref: "bucket:medium",
        cause: "pictures",
      });
      read.push(allowance("chart", language));
      tasks.placement.setGate("chart", { kind: "quota-reset", ref: "bucket:low", cause: "empty" });
      read.push(allowance("chart", language));
      tasks.placement.setGate("chart", { kind: "quota-reset", ref: CLAUDE_PROVIDER_ID });
      read.push(allowance("chart", language));
      tasks.placement.setGate("chart", { kind: "quota-reset" });
      read.push(allowance("chart", language));
      read.push(
        allowance("rig", language, {
          job: false,
          timerOwned: false,
          hold: { class: "no_headroom", provider: "Claude" },
        }),
      );
      return read;
    };
    expect(shapes("en")).toEqual([
      "Hard model allowance",
      "Normal model that reads pictures",
      "Simple model",
      "Claude allowance",
      "Plan allowance",
      "Claude allowance",
    ]);
    expect(shapes("de")).toEqual([
      "Kontingent eines Modells der Stufe Schwer",
      "Modell der Stufe Normal, das Bilder liest",
      "Modell der Stufe Einfach",
      "Kontingent von Claude",
      "Kontingent des Tarifs",
      "Kontingent von Claude",
    ]);
    expect(shapes("ja")).toEqual([
      "難しい のモデルの利用枠",
      "画像を読める 普通 のモデル",
      "簡単 のモデル",
      "Claude の利用枠",
      "プランの利用枠",
      "Claude の利用枠",
    ]);
    expect(shapes("ar")).toEqual([
      "رصيد نموذج من مستوى صعبة",
      "نموذج من مستوى عادية يقرأ الصور",
      "نموذج من مستوى بسيطة",
      "رصيد Claude",
      "رصيد الباقة",
      "رصيد Claude",
    ]);
  } finally {
    db.close();
  }
});

// INF-2186 is the approved shared-read seam: adding waits must not introduce per-row reads.
it("publishes fresh dependency waits from the cached graph and retains untouched row identities", () => {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true, now: () => 1_000_000 });
  let reads = 0;
  const protocol = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
    waitFacts: () => {
      reads++;
      return { job: false, timerOwned: false };
    },
    workPosture: () => ({ state: "active", reason: "turn" }),
  });
  try {
    seedTask(tasks, {
      id: "owner",
      title: "Build website",
      status: "queued",
      startPolicy: "on-request",
    });
    seedTask(tasks, { id: "work", title: "Publish website", status: "completed" });
    seedTask(tasks, { id: "other", title: "Read release notes", status: "completed" });
    tasks.graph.link("owner", "work", "blocks", "crewmate", true);
    const first = protocol.board();
    const kept = first.tasks.find((row) => row.id === "other");
    expect(first.tasks.find((row) => row.id === "work")?.waits?.[0]?.kind).toBe("dependency");
    reads = 0;
    for (let i = 0; i < 40; i++) expect(protocol.board().tasks).toBe(first.tasks);
    expect(reads).toBe(0);
    tasks.close("owner", { status: "done", reason: "finished", actor: "host" });
    const next = protocol.board();
    expect(next.tasks.find((row) => row.id === "work")?.waits).toEqual([]);
    expect(next.tasks.find((row) => row.id === "other")).toBe(kept);
  } finally {
    protocol.dispose();
    db.close();
  }
});

// A task header read "Background work" with no time while background work ran: the host
// knew when it started, and the wait dropped it.
describe("a job wait with no check-back", () => {
  it("carries when the work started, and a check-back that owns the wait keeps its own time", () => {
    const db = openInMemoryDatabase();
    try {
      const tasks = new TaskService({ db, strict: true, now: () => 1_000_000 });
      seedTask(tasks, { id: "work", title: "Build", status: "running" });
      const record = mustTask(tasks, "work");
      const started = Date.parse("2026-11-28T00:51:15Z");
      const waits = taskWaitsOf({
        record,
        holding: [],
        since: {},
        decision: false,
        facts: { job: true, timerOwned: false, jobSince: started },
      });
      expect(waits.find((wait) => wait.kind === "job")).toEqual({
        id: "job",
        kind: "job",
        label: "Background work",
        since: started,
      });
      const none = taskWaitsOf({
        record,
        holding: [],
        since: {},
        decision: false,
        facts: { job: true, timerOwned: false },
      });
      expect(none.find((wait) => wait.kind === "job")).not.toHaveProperty("since");
    } finally {
      db.close();
    }
  });
  it("keeps an owning check-back's own time over a different job start", () => {
    const db = openInMemoryDatabase();
    try {
      const tasks = new TaskService({ db, strict: true, now: () => 1_000_000 });
      seedTask(tasks, { id: "work", title: "Publish the website", status: "completed" });
      tasks.turns.recordReport("work", {
        text: "Waiting for the website build.",
        declared: { checkBack: { minutes: 5, waitingFor: "Website build" } },
      });
      const waits = taskWaitsOf({
        record: mustTask(tasks, "work"),
        holding: [],
        since: {},
        decision: false,
        facts: { job: true, timerOwned: true, jobSince: 123_000 },
      });
      const job = waits.find((wait) => wait.kind === "job");
      expect(job).toMatchObject({
        label: "Website build",
        next: { kind: "check-back", at: 1_300_000 },
      });
      expect(job?.since).toBe(1_000_000);
    } finally {
      db.close();
    }
  });
});

// The approved plan for outside request #1840: a step only the person can do
// has no Start, so its record never says it waits for one.
it("never says a step only the person can do waits for Start", () => {
  const db = openInMemoryDatabase();
  try {
    const tasks = new TaskService({ db, strict: true, now: () => 1_000_000 });
    seedTask(tasks, { id: "office", title: "Plan the chart", status: "completed" });
    seedTask(tasks, { id: "pier", title: "Survey the pier", status: "queued" });
    seedTask(tasks, {
      id: "chart",
      title: "Chart the pier",
      status: "queued",
      startPolicy: "on-request",
    });
    tasks.delivery.declareRequiredActions(
      "office",
      {
        cardId: "card-sign",
        offerId: "offer-sign",
        actions: [
          {
            id: "sign",
            target: "the harbour office",
            title: "Sign the pier's chart",
            consequence: "Until then the chart stays unpublished.",
            instructions: ["Sign it at the harbour office."],
            criterion: "The office has the signed chart.",
            prerequisites: ["pier"],
            completion: { kind: "manual", label: "I signed it" },
          },
        ],
      },
      true,
    );
    const step = tasks.listOpen().find((task) => task.delivery?.captainAction);
    if (!step) throw new Error("the step was not filed");
    const kinds = (id: string) =>
      taskWaitsOf({
        record: mustTask(tasks, id),
        holding: tasks.graph.waitingOn(id),
        since: {},
        decision: false,
      }).map((wait) => wait.kind);
    expect(step.startPolicy).toBe("on-request");
    expect(kinds(step.id)).toEqual(["dependency"]);
    expect(kinds("chart")).toEqual(["backlog"]);
  } finally {
    db.close();
  }
});

function mustTask(tasks: TaskService, id: string) {
  const record = tasks.get(id);
  if (!record) throw new Error(`Missing task ${id}`);
  return record;
}

// #357: a stop the crew declared keeps started work in the backlog, and the board's
// tile, which shows the backlog wait's label, names who stopped it and why.
it("names a crew stop on the backlog wait the board's tile shows", () => {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true, now: () => 1_000_000 });
  const protocol = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
    waitFacts: () => ({ job: false, timerOwned: false }),
    workPosture: () => ({ state: "idle", reason: "turn" }),
  });
  try {
    seedTask(tasks, { id: "work", title: "Pin the release workflow's runner", status: "idle" });
    seedTask(tasks, { id: "plain", title: "Read release notes", status: "idle" });
    const why = "CONTRIBUTING.md says a release workflow change waits for a maintainer";
    tasks.starts.setQueued("work", "unqueue-task", {
      actor: "crewmate",
      reason: why,
      stop: { by: "crewmate", why, until: "a maintainer replies" },
    });
    tasks.starts.setQueued("plain", "unqueue-task", { actor: "captain" });
    const backlog = (id: string) =>
      protocol
        .board()
        .tasks.find((row) => row.id === id)
        ?.waits?.find((wait) => wait.kind === "backlog")?.label;
    expect(backlog("work")).toBe(
      "Stopped by its crewmate · CONTRIBUTING.md says a release workflow change waits for a maintainer",
    );
    expect(backlog("plain")).toBe("Waiting for Start");
    // INF-18136: the label reads in the language the core speaks.
    expect(inLanguage("de", () => backlog("plain"))).toBe("Wartet auf Starten");
  } finally {
    protocol.dispose();
    db.close();
  }
});

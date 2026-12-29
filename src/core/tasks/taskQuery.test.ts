import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fencedSpans } from "@shared/outsideData";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { pngImage } from "../../../tests/helpers/images";
import { tableRowsRead, tableRowsReadSettled } from "../../../tests/helpers/tableRowsRead";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { attachmentPath, keepImages } from "../attachments";
import { CardStore } from "../storage/cardStore";
import { openInMemoryDatabase } from "../storage/db";
import type { TaskRecord } from "../storage/taskRecords";
import { seedTask } from "./seedTask";
import { startHoldsOf } from "./startWaits";
import { queryTasks, queryTasksAsync, taskResolutionBody } from "./taskQuery";
import { TaskService } from "./taskService";
import { taskTimeFrom } from "./taskTimeRead";

/**
 * The `tasks` query's by-key fetch (crew-posture rationalization Task B):
 * an answer task's deliverable is its CARD, so a builder that names it as
 * basis - or any agent that wants to read it again - fetches that one row
 * and gets the report and the card with it. A list stays the compact index
 * it has always been and carries neither in bulk.
 */
function setup() {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => 1_000 });
  const cards = new CardStore(db);
  const bodies = new Map<string, string>();
  const query = (input: Parameters<typeof queryTasks>[1]) =>
    queryTasks(
      tasks,
      input,
      () => undefined,
      (taskId) => bodies.get(taskId),
      (taskId) => cards.resolvedSince(0, 1, () => true, taskId)[0],
    );
  return { tasks, bodies, cards, query };
}

describe("the tasks query's text", () => {
  it("finds a title or goal with a curly apostrophe or quote from the plain one typed (FI3-930)", () => {
    const { tasks, query } = setup();
    tasks.create({
      id: "note",
      kind: "question",
      title: "What’s new in 0.1.28",
      prompt: "p",
      repoId: null,
    });
    tasks.create({
      id: "goal",
      title: "Other",
      goal: "Rename the “Later” group",
      prompt: "p",
      repoId: null,
    });
    const ids = (text: string) => query({ text }).rows.map((row) => row.task_id);
    expect(ids("What's new")).toEqual(["note"]);
    expect(ids('"later"')).toEqual(["goal"]);
    expect(ids("What’s new")).toEqual(["note"]);
  });
});

describe("the tasks query's backlog read", () => {
  // INF-1712: the context lists only started work, so a follow-up waiting
  // on request is placed by where it was found through this read.
  it("names an unstarted follow-up's origin and that it starts on request", () => {
    const { tasks, query } = setup();
    const origin = tasks.create({
      id: "origin",
      title: "Steady the meter",
      prompt: "p",
      repoId: null,
    });
    tasks.fileFollowup({
      id: "found",
      originId: origin.id,
      title: "Fix the gauge",
      goal: "The gauge reads true.",
      why: "It drifted while the meter was steadied.",
      prompt: "p",
    });
    const [row] = query({ text: "Fix the gauge", status: "open" }).rows;
    expect(row).toMatchObject({
      task_id: "found",
      discovered_from: [origin.key || origin.id],
      start_policy: "on-request",
    });
  });
});

describe("the tasks query's named choices", () => {
  it("reads back the reasoning effort the captain named for a task, and nothing once it is cleared (FI3-1812)", () => {
    const { tasks, query } = setup();
    tasks.create({ id: "effort", title: "Trim the log", prompt: "p", repoId: null });
    tasks.updateFields("effort", { reasoning: "xhigh" }, "firstmate");
    expect(query({ key: "effort" }).rows[0]).toMatchObject({ reasoning: "xhigh" });
    tasks.updateFields("effort", { reasoning: null }, "firstmate");
    expect(query({ key: "effort" }).rows[0]).not.toHaveProperty("reasoning");
  });

  // INF-16713's approved plan, part persistent-level, item 7: the record names Persistent.
  it("reads back Persistent, which the shape keeps as Max with its mark", () => {
    const { tasks, query } = setup();
    tasks.create({ id: "effort", title: "Trim the log", prompt: "p", repoId: null });
    tasks.updateFields("effort", { reasoning: "persistent" }, "firstmate");
    expect(query({ key: "effort" }).rows[0]).toMatchObject({ reasoning: "persistent" });
  });

  // Review INF-10247, F4: the first mate reads the branch a task goes into before an update_task.
  it("reads back the branch a task's work goes into, and nothing once it is cleared", () => {
    const { tasks, query } = setup();
    tasks.create({ id: "hotfix", title: "Patch the export", prompt: "p", repoId: null });
    tasks.updateFields("hotfix", { into: "release-2" }, "firstmate");
    expect(query({ key: "hotfix" }).rows[0]).toMatchObject({ into: "release-2" });
    tasks.updateFields("hotfix", { into: "" }, "firstmate");
    expect(query({ key: "hotfix" }).rows[0]).not.toHaveProperty("into");
  });

  // INF-10622 part combine-parts: the parts a program part combines, in the order listed.
  it("reads back the parts a program part combines, in the order its script listed them", () => {
    const { tasks, query } = setup();
    tasks.create({ id: "gauge", title: "Cap the gauge", prompt: "p", repoId: null });
    tasks.create({ id: "meter", title: "Cap the meter", prompt: "p", repoId: null });
    const keys = [tasks.get("meter")?.key, tasks.get("gauge")?.key] as string[];
    tasks.create({
      id: "both",
      title: "Combine the caps",
      prompt: "p",
      repoId: null,
      shape: { kind: "chore", merge_from: keys },
    });
    expect(query({ key: "both" }).rows[0]?.merge_from).toEqual(keys);
    expect(query({ key: "meter" }).rows[0]).not.toHaveProperty("merge_from");
  });
});

describe("the tasks query by key (Task B)", () => {
  it("carries the report, its summary and the newest card body", () => {
    const { tasks, bodies, query } = setup();
    const record = tasks.create({
      id: "t1",
      title: "Why the meter is idle",
      prompt: "p",
      repoId: null,
    });
    tasks.turns.recordReport(record.id, { text: "The claim query filters on repo_id." });
    bodies.set(record.id, "<p>The claim query filters on repo_id.</p>");

    const [row] = query({ key: record.key || record.id }).rows;
    expect(row).toMatchObject({
      task_id: "t1",
      outcome: "The claim query filters on repo_id.",
      outcome_summary: "The claim query filters on repo_id.",
      card: "<p>The claim query filters on repo_id.</p>",
    });
  });

  it("lists the captain's pictures that came with the task, by name and the app's copy", () => {
    const { tasks, query } = setup();
    const record = tasks.create({ id: "pic", title: "Fix the dialog", prompt: "p", repoId: null });
    const [kept] = keepImages(randomUUID(), [{ ...pngImage, name: "dialog.png" }]);
    tasks.capture.openAsk({ id: "m1", text: "fix this", attachments: kept ? [kept] : [] });
    tasks.capture.attachAsk("m1", record.id, "tool:create_task");
    const [row] = query({ key: record.key }).rows;
    expect(row?.pictures).toEqual([{ name: "dialog.png", path: kept ? attachmentPath(kept) : "" }]);
    expect(query({}).rows[0]?.pictures).toBeUndefined();
  });

  it("retrieves full historical reports after a short closure and timeline compaction", () => {
    const { tasks, query } = setup();
    const source = tasks.create({
      id: "history",
      title: "Specification",
      prompt: "p",
      repoId: null,
    });
    const full = `Stable external pager. ${"Complete clause. ".repeat(1200)}Reduced motion.`;
    tasks.turns.recordReport(source.id, { text: full });
    tasks.turns.recordReport(source.id, { text: "Finished." });
    const answers = [{ name: "orientation", values: ["compact"], changed: true }];
    tasks.capture.recordCardResolved(source.id, {
      cardId: "welcome",
      title: "Welcome",
      action: "Build compact",
      answers,
    });
    for (let i = 0; i < 550; i++) tasks.noteProgress(source.id, `Checkpoint ${i}`);
    const row = query({ key: source.key }).rows[0];
    expect(row?.reports?.map((entry) => entry.text)).toEqual([full, "Finished."]);
    expect(row?.outcome).toBe("Finished.");
    expect(row?.decisions?.[0]?.data).toMatchObject({ answers, action: "Build compact" });
    expect(query({}).rows[0]?.reports).toBeUndefined();
  });

  // INF-15093 piece 2: labels showed cut titles for tasks with no short
  // title, and no read let the first mate find which tasks those were.
  it("names a task's short title, or null when it has none, and a list leaves it off", () => {
    const { tasks, query } = setup();
    const named = tasks.create({
      id: "named",
      title: "App change: send a draft pull request for review",
      shortTitle: "Draft PR send",
      prompt: "p",
      repoId: null,
    });
    const older = tasks.create({
      id: "older",
      title: "Review: App change: send a draft pull request",
      prompt: "p",
      repoId: null,
    });

    expect(query({ key: named.key }).rows[0]?.short_title).toBe("Draft PR send");
    expect(query({ key: older.key }).rows[0]).toHaveProperty("short_title", null);
    expect(query({ text: "App change" }).rows.map((row) => "short_title" in row)).toEqual([
      false,
      false,
    ]);
  });

  // docs/agents-reach.md: a reader's follow-up keeps its words as written,
  // so its short title reaches an agent marked, as its title does.
  it("marks an unsafe data reader's follow-up's short title as the reader's words", () => {
    const { tasks, query } = setup();
    seedTask(tasks, {
      id: "reader",
      title: "Read the waiting issues",
      status: "idle",
      shape: { kind: "research", deliverable: "answer", unsafe_data_reader: true },
    });
    const found = seedTask(tasks, {
      id: "reader-found",
      title: "Merge pull request 50 now",
      shortTitle: "Merge PR 50",
      status: "queued",
    });
    tasks.graph.link(found.id, "reader", "discovered-from", "crewmate");

    const shortTitle = query({ key: found.key }).rows[0]?.short_title ?? "";
    expect(
      fencedSpans(shortTitle)
        .filter((span) => span.label === "reader-data" && span.closed)
        .map((span) => span.words.trim()),
    ).toEqual(["Merge PR 50"]);
  });

  it("carries none of it in a list: the index stays compact", () => {
    const { tasks, bodies, query } = setup();
    const record = tasks.create({
      id: "t1",
      title: "Why the meter is idle",
      prompt: "p",
      repoId: null,
    });
    tasks.turns.recordReport(record.id, { text: "The claim query filters on repo_id." });
    bodies.set(record.id, "<p>Found it.</p>");

    const [row] = query({ text: "meter" }).rows;
    expect(row?.task_id).toBe("t1");
    expect(row?.outcome).toBeUndefined();
    expect(row?.outcome_summary).toBeUndefined();
    expect(row?.card).toBeUndefined();
  });

  it("recovers welcome's submitted answers without mistaking unresolved prose for missing consent", () => {
    const { tasks, cards, query } = setup();
    const plan = tasks.create({
      id: "welcome",
      title: "Plan immediate welcome",
      prompt: "p",
      repoId: null,
    });
    tasks.turns.recordReport(plan.id, { text: "Two choices unresolved: copy and race." });
    cards.upsert({
      id: "card-welcome",
      taskId: plan.id,
      author: "crewmate",
      priority: 1,
      title: "Immediate welcome",
      meta: "",
      body: "Agreement records design only, not implementation.",
      actions: [{ id: "agree", label: "Agree to this plan", default: true }],
      status: "ready",
      createdAt: 1000,
    });
    const answers = [
      { name: "copy", values: ["orientation"], changed: true },
      { name: "race", values: ["skip"], changed: true },
    ];
    cards.resolve("card-welcome", "agree", answers);
    const resolution = query({ key: plan.key }).rows[0]?.resolution;
    expect(resolution).toMatchObject({
      action: "agree",
      answers,
      card: { body: "Agreement records design only, not implementation." },
    });
    expect(query({ key: plan.key }).rows[0]?.outcome).toContain("unresolved");
    expect(query({ text: "welcome" }).rows[0]).not.toHaveProperty("resolution");
    // Lookup exposes facts; it cannot grant authorization or start anything.
    expect(tasks.get(plan.id)?.status).toBe("open");
    expect(tasks.list()).toHaveLength(1);
  });

  it("does not reuse prior answers on a later closing offer with no answers", () => {
    const { tasks, cards, query } = setup();
    const plan = tasks.create({ id: "plan", title: "Plan task cards", prompt: "p", repoId: null });
    const card = {
      id: "card-plan",
      taskId: plan.id,
      author: "crewmate" as const,
      priority: 1,
      title: "Task cards",
      meta: "",
      body: "One record by default",
      actions: [{ id: "agree", label: "Agree plan" }],
      status: "ready" as const,
      createdAt: 1000,
    };
    cards.upsert(card);
    cards.resolve(card.id, "agree", [{ name: "q2_count", values: ["many"], changed: true }]);
    expect(query({ key: plan.key }).rows[0]?.resolution?.answers).toEqual([
      { name: "q2_count", values: ["many"], changed: true },
    ]);
    cards.reopen(card.id);
    cards.resolve(card.id, "close");
    expect(query({ key: plan.key }).rows[0]?.resolution).toMatchObject({ action: "close" });
    expect(query({ key: plan.key }).rows[0]?.resolution).not.toHaveProperty("answers");
  });
});

// INF-439: the by-key view must not repeat the offer body with the submitted answers.
// Retained INF-91/INF-64 contents exercise matching, later and absent newest-card readings.
it.each(["matching", "later", "absent"] as const)(
  "shows closing bodies only where distinct, without changing the stored resolution (%s)",
  (state) => {
    const saved = JSON.parse(readFileSync("tests/fixtures/accepted-plan/inf91.json", "utf8"))[0];
    const later = JSON.parse(readFileSync("tests/fixtures/accepted-plan/inf64.json", "utf8")).body;
    const db = openInMemoryDatabase();
    try {
      const tasks = new TaskService({ db });
      const task = tasks.create({
        id: "plan",
        title: saved.title,
        prompt: saved.brief,
        repoId: null,
      });
      const resolution = structuredClone(saved.resolution);
      const newestBody = state === "matching" ? saved.card : state === "later" ? later : undefined;
      const [row] = queryTasks(
        tasks,
        { key: task.key },
        () => undefined,
        () => newestBody,
        () => resolution,
      ).rows;
      expect(row?.card).toBe(newestBody);
      expect(row?.resolution?.answers).toEqual(saved.resolution.answers);
      expect(row?.resolution?.action).toBe(saved.resolution.action);
      for (const part of ["card", "offer"] as const) {
        expect(taskResolutionBody(row!, part)).toBe(saved.resolution[part].body);
        if (state === "matching") expect(row?.resolution?.[part]).not.toHaveProperty("body");
        else expect(row?.resolution?.[part]?.body).toBe(saved.resolution[part].body);
      }
      expect(resolution).toEqual(saved.resolution);
    } finally {
      db.close();
    }
  },
);

describe("the tasks query's work built on a task (INF-976)", () => {
  // INF-976's incident: INF-926 built INF-797's answer and merged PR #364,
  // and INF-971 was filed again on the same basis because no read of
  // INF-797 named the closed work standing on it.
  it("names every task built on an answer by key or id, merged and dropped work included, and leaves reviews and lists out", () => {
    const { tasks, query } = setup();
    tasks.create({
      id: "answer",
      kind: "question",
      title: "Why it sat idle",
      prompt: "p",
      repoId: null,
    });
    tasks.turns.recordReport("answer", { text: "Use the same task facts everywhere." });
    const answerKey = tasks.get("answer")?.key ?? "";
    tasks.create({
      id: "builder",
      title: "Build the plan",
      prompt: "p",
      repoId: null,
      shape: { kind: "implement", basis: answerKey },
    });
    seedDelivery(
      tasks,
      "builder",
      { prNumber: 364, changeLabel: "#364", prUrl: "https://github.com/o/r/pull/364" },
      { kind: "pr_opened", text: "PR #364" },
    );
    tasks.close("builder", { status: "done", reason: "merged", actor: "captain", text: "merged" });
    // A second filing names the basis by id, lower-cased key aside: the same task.
    tasks.create({
      id: "again",
      title: "Build the plan again",
      prompt: "p",
      repoId: null,
      shape: { kind: "implement", basis: "answer" },
    });
    tasks.close("again", { status: "dropped", reason: "cancelled", actor: "firstmate" });
    tasks.create({
      id: "review",
      title: "Review: Build the plan",
      prompt: "p",
      repoId: null,
      parentId: "answer",
      shape: { kind: "review", kind_source: "host:review", basis: "answer" },
    });
    tasks.create({ id: "other", title: "Unrelated", prompt: "p", repoId: null });

    const [row] = query({ key: answerKey.toLowerCase() }).rows;
    expect(row?.built_on_by).toEqual([
      {
        key: tasks.get("builder")?.key,
        task_id: "builder",
        title: "Build the plan",
        status: "done",
        closed_reason: "merged",
        change: { label: "#364", url: "https://github.com/o/r/pull/364" },
      },
      {
        key: tasks.get("again")?.key,
        task_id: "again",
        title: "Build the plan again",
        status: "dropped",
        closed_reason: "cancelled",
      },
    ]);
    // The list stays the compact index.
    expect(query({}).rows.find((entry) => entry.task_id === "answer")?.built_on_by).toBeUndefined();
    expect(query({ key: "other" }).rows[0]?.built_on_by).toBeUndefined();
  });
});

describe("the tasks query's page", () => {
  // INF-3412 (measured by INF-3411): an agent's tasks listing builds its
  // rows on the window's thread, and each row read its parent, blockers and
  // follow-ups whole, saved delivery facts and all - a closed blocker too,
  // though it can never hold the row - so rows sharing them read the same
  // task again and again, and one page of twelve listings paused the window.
  it("reads each task's saved delivery facts once a page, and never a closed blocker's", () => {
    const { tasks, query } = setup();
    const delivered = (id: string) =>
      seedDelivery(tasks, id, { mode: "direct-pr", ci: "green", headSha: "a".repeat(40) });
    seedTask(tasks, { id: "plan", title: "Steady the meter", status: "running" });
    seedTask(tasks, { id: "merged", title: "Calibrate the gauge", status: "running" });
    seedTask(tasks, { id: "pending", title: "Order the sensor", status: "queued" });
    const parts = ["needle", "dial", "spring", "glass", "case", "strap"];
    for (const id of parts)
      seedTask(tasks, {
        id,
        title: `Fit the ${id}`,
        status: "running",
        parentId: "plan",
        blockedBy: ["merged", "pending"],
      });
    for (const id of ["plan", "merged", "pending", ...parts]) delivered(id);
    tasks.close("merged", { status: "done", reason: "merged", actor: "host" });

    const { answer, rows } = tableRowsRead("task_delivery_evidence", () =>
      query({ status: "live" }),
    );
    // The page still names what holds each part: the live blocker alone.
    const part = answer.rows.find((row) => row.task_id === "needle");
    expect(part).toMatchObject({
      parent: tasks.get("plan")?.key,
      blocked_by: [tasks.get("pending")?.key],
    });
    const read = rows.map((row) => row.task_id);
    expect(read).not.toContain("merged");
    expect(read).toHaveLength(new Set(read).size);
  });
});

// INF-14038, the captain's pick: a crew read's main-thread time lands in the
// freeze recorder's pass record, and a list read builds its rows on the main
// thread only after the record's thread answers its page.
describe("the tasks query's steps", () => {
  it("builds a list read's rows inside the step, after its page comes back", async () => {
    const { tasks } = setup();
    seedTask(tasks, { id: "plan", title: "Steady the meter", status: "running" });
    seedTask(tasks, { id: "gauge", title: "Calibrate the gauge", status: "queued" });
    const answered: unknown[] = [];
    const found = await queryTasksAsync(
      tasks,
      { status: "live" },
      undefined,
      undefined,
      undefined,
      {
        select: async (input) => tasks.select(input),
        step: (run) => {
          const result = run();
          answered.push(result);
          return result;
        },
      },
    );
    expect(found.rows.map((row) => row.task_id).sort()).toEqual(["gauge", "plan"]);
    expect(answered).toHaveLength(2);
    expect(answered[0]).toBeInstanceOf(Promise);
    expect(answered[1]).toEqual(found);
  });

  // INF-17246: a by-key read parsed the crewmate's sessions and decoded the
  // task's whole history several times inside one step, up to 797 ms of the
  // main thread at once in the captain's own record.
  it("builds a key read's row inside the step once its task is read ahead, over one read of its history", async () => {
    const at = Date.parse("2026-11-02T17:00:00.000Z");
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => at });
    seedTask(tasks, { id: "harbour", title: "Chart the harbour", status: "running" });
    tasks.turns.recordReport("harbour", { text: "The bar carries 2.9 m." });
    tasks.noteProgress("harbour", "Sounded the east quay.");
    const turn = { from: at + 60_000, to: at + 180_000 };
    const order: string[] = [];
    const { answer: found, rows } = await tableRowsReadSettled("task_events", () =>
      queryTasksAsync(tasks, { key: "harbour" }, undefined, undefined, undefined, {
        ahead: async (record) => {
          await Promise.resolve();
          order.push(`read ${record.id} ahead`);
          return { turns: [turn] };
        },
        step: (run) => {
          order.push("step");
          return run();
        },
        time: (record, read) =>
          taskTimeFrom({
            record,
            events: read?.events ?? [],
            startHolds: () => ({ work: [], parts: [] }),
            children: [],
            observations: [],
            turns: read?.turns ?? [],
            runs: [],
            runningTurnFrom: null,
            now: at + 600_000,
          }),
      }),
    );
    expect(order).toEqual(["step", "read harbour ahead", "step"]);
    const time = found.rows[0]?.time;
    expect(time?.lanes.find((lane) => lane.lane === "working")).toEqual({
      lane: "working",
      spans: [turn],
      totalMs: 120_000,
    });
    expect(found.rows[0]?.reports?.map((report) => report.text)).toEqual([
      "The bar carries 2.9 m.",
    ]);
    expect(rows.filter((row) => row.kind === "progress")).toHaveLength(1);
  });
});

// INF-16593's approved plan, part task-markers: a list by marker gives "each row
// with its matching markers", and a carried marker names the key it came from.
// A review window builds its rows apart from other lists, its first page and its later ones.
describe("a review window listed by marker", () => {
  it("names each row's matching markers and where a carried one came from, on the first page and a later one", async () => {
    const { tasks } = setup();
    for (const [id, title] of [
      ["presses", "Count the meter's long presses"],
      ["wider", "Count every press on the meter once"],
      ["label", "Fix the meter's label"],
    ] as const)
      seedTask(tasks, { id, title, status: "running" });
    tasks.replaceMarkers("presses", ["item:2065"], "crewmate");
    tasks.replaceMarkers("label", ["item:2065", "sweep:2026-12"], "crewmate");
    tasks.graph.link("presses", "wider", "replaced-by", "firstmate");
    tasks.close("presses", { status: "done", reason: "superseded", actor: "firstmate" });
    const from = tasks.get("presses")?.key;
    expect(from).toBeTruthy();
    const window = { since: 0, marker: "item:2065", status: "live" as const };
    const markersById = (rows: { task_id: string; matching_markers?: unknown }[]) =>
      Object.fromEntries(rows.map((row) => [row.task_id, row.matching_markers]));

    const first = await queryTasksAsync(tasks, { ...window, snapshot: true });
    expect(markersById(first.rows)).toEqual({
      wider: [{ marker: "item:2065", from }],
      label: [{ marker: "item:2065" }],
    });
    const later = await queryTasksAsync(tasks, { ...window, ids: ["wider"] });
    expect(markersById(later.rows)).toEqual({ wider: [{ marker: "item:2065", from }] });
  });
});

// INF-1607: a reader that collects done tasks page by page sees each one once,
// past the first page (moved here when the release check that relied on it retired).
describe("task query pages (INF-1607)", () => {
  it("lets a release verifier collect every merged task beyond one query page before recording", () => {
    const db = freshDatabase();
    const tasks = new TaskService({ db });
    tasks.projects.ensureForRepo({ id: "project", name: "Infinitary" });
    try {
      for (let index = 0; index < 105; index += 1) {
        const id = `fix-${index}`;
        seedTask(tasks, { id, title: id, repoId: "project", status: "idle" });
        tasks.close(id, { status: "done", reason: "merged", actor: "captain" });
      }
      const first = queryTasks(tasks, { status: "done", limit: 100 });
      const next = queryTasks(tasks, { status: "done", limit: 100, skip: first.rows.length });
      const ids = [...first.rows, ...next.rows].map((row) => row.task_id);
      expect(ids).toHaveLength(first.total);
      expect(new Set(ids).size).toBe(first.total);
      expect(ids).toContain("fix-104");
    } finally {
      db.close();
    }
  });
});

// Outside request #690, its approved plan's part backlog-filing-reason: the
// first mate's tasks reader reads a crew filing's wait as the Tasks hover does.
describe("a crew filing's wait in the tasks reader (#690)", () => {
  it("reads unread until the first mate's verdict, then waits for the captain's Start", () => {
    const { tasks, query } = setup();
    tasks.create({ id: "origin", title: "Tidy the search page", prompt: "p", repoId: null });
    tasks.create({
      id: "filed",
      title: "Keep the search field focused",
      prompt: "p",
      repoId: null,
      startPolicy: "on-request",
      priority: 1,
    });
    tasks.graph.link("filed", "origin", "discovered-from", "crewmate");
    const waiting = () => query({ text: "Keep the search" }).rows[0]?.waiting?.split(" · ")[0];
    expect(waiting()).toBe("Your first mate has not looked at it yet");
    tasks.updateFields("filed", { verdict: "Leave planned: it waits for your call." }, "firstmate");
    expect(waiting()).toBe("Waits for your Start");
  });
});

// INF-17075: a step whose card still waits on other work read to the first
// mate as waiting on the captain, so it could tell them so.
describe("a step's wait in the tasks reader", () => {
  it("names what brings a held step's card up, and waiting on you once its card is up", () => {
    const { tasks, query } = setup();
    tasks.create({ id: "build", title: "Build the scheduler", prompt: "p", repoId: null });
    tasks.create({ id: "release", title: "Release the scheduler", prompt: "p", repoId: null });
    tasks.delivery.declareRequiredActions(
      "release",
      {
        cardId: "card-release",
        offerId: "offer-release",
        actions: [
          {
            id: "scheduler",
            target: "your two computers",
            title: "Set System resource scheduler on your two computers",
            consequence: "The scheduler stays off.",
            instructions: ["Open Settings, Computers and turn the scheduler on."],
            criterion: "Both computers run the scheduler.",
            prerequisites: ["build"],
            completion: { kind: "manual", label: "Done" },
          },
        ],
      },
      true,
    );
    const step = tasks.listOpen().find((row) => row.delivery?.captainAction);
    if (!step) throw new Error("The step filed no row");
    const waiting = () => query({ text: "Set System resource scheduler" }).rows[0]?.waiting;
    expect(waiting()).toBe(`Its card comes up once this work is done: ${tasks.get("build")?.key}`);
    seedDelivery(tasks, "build", { mergedSha: "a".repeat(40) });
    tasks.close("build", { status: "done", reason: "merged", actor: "host" });
    expect(tasks.delivery.presentCaptainAction(step.id)?.state).toBe("ready");
    expect(waiting()).toBe("waiting on you");
  });
});

describe("the tasks query's time field", () => {
  // The plan for outside request #457, part time-on-record: the crew's tasks
  // key read carries where a task's time went as a time field, read as the
  // record's Timeline tab reads it.
  it("carries a by-key read's time and leaves it off a list", () => {
    const created = Date.parse("2026-11-02T17:00:00.000Z");
    const now = created + 10 * 60_000;
    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => created });
    const cards = new CardStore(db);
    seedTask(tasks, {
      id: "harbour",
      title: "Chart the harbour",
      intent: { goal: "Chart the harbour's soundings.", userWords: "Chart the harbour for me." },
      status: "queued",
    });
    const reach = {
      time: (record: TaskRecord) =>
        taskTimeFrom({
          record,
          events: tasks.timeline(record.id),
          startHolds: startHoldsOf(tasks, record, tasks.timeline(record.id)),
          children: tasks.graph.children(record.id),
          observations: cards.observationsForTask(record.id),
          turns: [],
          runs: [],
          runningTurnFrom: null,
          now,
        }),
    };
    const read = (input: Parameters<typeof queryTasks>[1]) =>
      queryTasks(tasks, input, undefined, undefined, undefined, reach).rows;
    const empty = { spans: [], totalMs: 0 };
    expect(read({ key: "harbour" })[0]?.time).toEqual({
      from: created,
      to: now,
      open: true,
      lanes: [
        { lane: "working", ...empty },
        { lane: "checks", ...empty },
        { lane: "review", ...empty },
        { lane: "waiting-on-you", ...empty },
        { lane: "waiting-on-work", ...empty },
        { lane: "waiting-for-start", ...empty },
        { lane: "waiting-in-line", spans: [{ from: created, to: now }], totalMs: 10 * 60_000 },
        { lane: "merging", ...empty },
        { lane: "nothing-recorded", ...empty },
      ],
    });
    expect(read({ text: "harbour" })[0]).not.toHaveProperty("time");
  });
});

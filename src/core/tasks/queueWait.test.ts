import { setCurrentLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { speakLanguage } from "@shared/i18n/load";
import { taskStatusOf } from "@shared/taskPresentation";
import { afterEach, describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { queueWaitOf } from "./queueWait";
import { TaskProtocol } from "./taskProtocol";
import { queryTasks } from "./taskQuery";
import { TaskService } from "./taskService";

/** Finding 4 of the nightly product audit: a task names its wait and when it began. */
function fixture() {
  const db = openInMemoryDatabase();
  let at = 1_800_000_000_000;
  const tasks = new TaskService({ db, repos: { get: () => undefined }, now: () => at });
  const protocol = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
  });
  const create = (id: string, startPolicy: "on-request" | "when-ready" = "on-request") =>
    tasks.create({ id, title: id, prompt: "", repoId: null, startPolicy });
  const view = (id: string) => protocol.detail(id);
  const line = (id: string) => {
    const shown = view(id);
    const read = queryTasks(tasks, { key: id }, () => undefined).rows[0];
    expect(read?.waiting).toBe(shown.queueWait?.line);
    if (shown.queueWait) expect(taskStatusOf(shown).reason).toBe(shown.queueWait.line);
    return shown.queueWait;
  };
  return {
    db,
    protocol,
    tasks,
    create,
    view,
    line,
    now: () => at,
    tick: () => {
      at += 60_000;
    },
  };
}

describe("queued task wait facts (nightly audit finding 4)", () => {
  // INF-7341's plan, part 2, and its review: a wait on an answered plan's parts is dated from
  // the answer, or from the wait's own link when it came later ("relationships date their own waits").
  it("dates a wait on an answered plan's parts from the later of the answer and its own link", () => {
    const f = fixture();
    try {
      const plan = f.tasks.create({
        id: "plan",
        title: "Plan the sign-in",
        prompt: "",
        repoId: null,
        startPolicy: "on-request",
        shape: { kind: "research", deliverable: "answer" },
      });
      f.tasks.delivery.declareRequiredActions(plan.id, {
        cardId: "card-plan",
        offerId: "offer-plan",
        actions: [],
        chain: {
          parts: [{ id: "guard", title: "Add the guard", goal: "Guard the sign-in.", needs: [] }],
          stepNeeds: {},
        },
      });
      const early = f.create("early", "when-ready");
      f.tasks.graph.link(plan.id, early.id, "blocks", "firstmate");
      f.tick();
      f.tasks.close(plan.id, { status: "done", reason: "answered", actor: "host" });
      const answeredAt = f.now();
      f.tick();
      const late = f.create("late", "when-ready");
      f.tick();
      f.tasks.graph.link(plan.id, late.id, "blocks", "firstmate");
      const linkedAt = f.now();

      expect(f.line(early.id)).toMatchObject({
        line: expect.stringMatching(/^Waiting for the plan's parts to be filed · since /),
        since: answeredAt,
      });
      expect(f.line(late.id)?.since).toBe(linkedAt);
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  // INF-2255: the captain's queueWaitOf/viewOf board freeze. A task waiting
  // on many real prerequisites must not search all their edges for each date.
  it("reads prerequisite dates once while preserving the queue wait and its oldest holding edge", () => {
    const f = fixture();
    try {
      const build = f.create("build", "when-ready");
      for (let index = 0; index < 40; index++) {
        const part = f.create(`prerequisite-${index}`);
        f.tick();
        f.tasks.graph.link(part.id, build.id, "blocks", "firstmate");
      }
      const blockers = f.tasks.graph.blockers(build.id);
      const links = f.tasks.graph.linksTo(build.id);
      let visits = 0;
      const tracked = links.map(
        (link) =>
          new Proxy(link, {
            get(target, key, receiver) {
              if (key === "type") visits += 1;
              return Reflect.get(target, key, receiver);
            },
          }),
      );
      const wait = queueWaitOf(build, blockers, tracked);
      expect(wait?.since).toBe(Math.min(...links.map((link) => link.createdAt)));
      for (const blocker of blockers) expect(wait?.line).toContain(blocker.key);
      expect(f.view(build.id).queueWait).toEqual(wait);
      console.info(
        JSON.stringify({
          intent: "INF-2255 queue wait dates",
          prerequisites: blockers.length,
          edgeVisits: visits,
        }),
      );
      expect(visits).toBe(links.length);
      const first = blockers[0]!;
      f.tasks.close(first.id, { status: "done", reason: "settled", actor: "host" });
      expect(f.view(build.id).queueWait?.since).toBe(
        Math.min(...links.filter((link) => link.fromId !== first.id).map((link) => link.createdAt)),
      );
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("shares the first mate’s go and original time across reads, edits and restart", () => {
    const f = fixture();
    try {
      f.create("plan");
      const original = f.line("plan");
      expect(original).toMatchObject({ since: f.now() });
      expect(original?.line).toContain("Waiting for the first mate’s go");
      f.tick();
      f.tasks.updateFields("plan", { title: "Refined project plan" }, "firstmate");
      expect(f.line("plan")).toEqual(original);
      const restarted = new TaskService({ db: f.db, repos: { get: () => undefined }, now: f.now });
      expect(queryTasks(restarted, { key: "plan" }, () => undefined).rows[0]?.waiting).toBe(
        original?.line,
      );
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("dates placement once per kind, not once per reading, and removes the line after starting", () => {
    const f = fixture();
    try {
      f.create("build", "when-ready");
      f.tick();
      const since = f.now();
      f.tasks.placement.setPlacementWait("build", {
        kind: "room",
        words: "Waiting for a computer with room",
      });
      expect(f.line("build")).toMatchObject({ since });
      f.tick();
      f.tasks.placement.setPlacementWait("build", {
        kind: "room",
        words: "Waiting for room on Studio",
      });
      expect(f.line("build")).toMatchObject({ since });
      expect(f.line("build")?.line).toContain("Studio");
      f.tasks.placement.setPlacementWait("build", {
        kind: "model",
        words: "Waiting for a computer with a model",
      });
      expect(f.line("build")).toMatchObject({ since: f.now() });
      f.tasks.starts.dispatch("build", {
        workspace: { repoDir: "", worktreeDir: "", branch: "" },
        accountId: null,
        assignee: "crewmate",
      });
      expect(f.view("build").queueWait).toBeUndefined();
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("names every prerequisite, dates the relationship, and does not call a dropped prerequisite ready", () => {
    const f = fixture();
    try {
      const plan = f.create("plan");
      const design = f.create("design");
      f.create("build", "when-ready");
      f.tick();
      const since = f.now();
      f.tasks.graph.link("plan", "build", "blocks", "firstmate");
      f.tick();
      f.tasks.graph.link("design", "build", "blocks", "firstmate");
      expect(f.line("build")).toMatchObject({ since });
      expect(f.line("build")?.line).toContain(plan.key);
      expect(f.line("build")?.line).toContain(design.key);
      f.tasks.close("plan", { status: "dropped", reason: "cancelled", actor: "host" });
      expect(f.line("build")?.line).toContain(`${plan.key} (dropped)`);
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  // INF-8950 finding 7: a "tell me when" wait sat ten hours on two tasks
  // nobody had started, and its line wrote them like running work.
  it("marks a prerequisite nobody started, and drops the mark once it starts", () => {
    const f = fixture();
    try {
      const fix = f.create("fix");
      f.create("tell", "when-ready");
      f.tasks.graph.link("fix", "tell", "blocks", "firstmate");
      expect(f.line("tell")?.line).toMatch(
        new RegExp(`^Waiting for ${fix.key} \\(not started\\) · `),
      );
      expect(f.view("tell").waits?.map((wait) => wait.label)).toContain(`${fix.key} (not started)`);
      f.tasks.starts.dispatch("fix", {
        workspace: { repoDir: "", worktreeDir: "", branch: "" },
        accountId: null,
        assignee: "crewmate",
      });
      expect(f.line("tell")?.line).toMatch(new RegExp(`^Waiting for ${fix.key} · `));
      expect(f.view("tell").waits?.map((wait) => wait.label)).toContain(fix.key);
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("dates only holding parts and dates the next wait when the final part finishes", () => {
    const f = fixture();
    try {
      const parent = f.create("parent");
      f.tick();
      f.tasks.create({
        id: "old-part",
        title: "Earlier part",
        prompt: "",
        repoId: parent.repoId,
        parentId: parent.id,
      });
      f.tasks.close("old-part", { status: "done", reason: "finished", actor: "host" });
      f.tick();
      f.tasks.create({
        id: "next-part",
        title: "Remaining part",
        prompt: "",
        repoId: parent.repoId,
        parentId: parent.id,
      });
      expect(f.line("parent")).toMatchObject({ since: f.now() });
      expect(f.line("parent")?.line).toContain("Waiting for its parts");
      f.tick();
      f.tasks.close("next-part", { status: "done", reason: "finished", actor: "host" });
      expect(f.line("parent")).toMatchObject({ since: f.now() });
      expect(f.line("parent")?.line).toContain("Waiting for the first mate’s go");
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("dates a new gate and its removal without resetting on unrelated changes", () => {
    const f = fixture();
    try {
      f.create("build", "when-ready");
      f.tick();
      const since = f.now();
      // A date by the running computer's own clock, so the line reads alike in every time zone.
      const until = new Date(2027, 0, 16, 9, 30).getTime();
      f.tasks.placement.setGate("build", { kind: "at-time", until });
      // The captain's pick of a queued row's words (candidate 10 of the practice
      // audit): when it starts, with no second time beside it.
      expect(f.line("build")).toEqual({
        line: "Starts Jan 16, 9:30 AM",
        starts: until,
        since,
      });
      f.tick();
      f.tasks.updateFields("build", { priority: 0 }, "firstmate");
      expect(f.line("build")?.since).toBe(since);
      f.tasks.placement.setGate("build", {
        kind: "at-time",
        until,
        reason: "Updated explanation",
      });
      expect(f.line("build")?.since).toBe(since);
      f.tasks.placement.setGate("build", null);
      expect(f.line("build")?.since).toBe(f.now());
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });
  // The captain's ask to rename the premium level to on demand: the gate keeps its saved ref,
  // bucket:premium, and the board's tile names the level On demand.
  it("names a level gate's models in the level's words, never its saved value", () => {
    const f = fixture();
    try {
      f.create("map", "when-ready");
      f.tasks.placement.setGate("map", { kind: "quota-reset", ref: "bucket:premium" });
      expect(f.line("map")?.line).toContain("Waiting for an on demand model with allowance");
      f.tasks.placement.setGate("map", {
        kind: "quota-reset",
        ref: "bucket:high",
        cause: "pictures",
      });
      expect(f.line("map")?.line).toContain(
        "Waiting for a model for hard tasks that reads pictures",
      );
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });
  it("dates a released prerequisite and a failed preparation rather than using the filing time", () => {
    const f = fixture();
    try {
      f.create("plan");
      f.create("build");
      f.tasks.graph.link("plan", "build", "blocks", "firstmate");
      f.tick();
      f.tasks.graph.unlink("plan", "build", "blocks", "firstmate");
      expect(f.line("build")?.since).toBe(f.now());
      f.tasks.starts.beginStartAttempt("build");
      expect(f.view("build").queueWait).toBeUndefined();
      expect(
        queryTasks(f.tasks, { key: "build" }, () => undefined).rows[0]?.waiting,
      ).toBeUndefined();
      f.tick();
      f.tasks.starts.returnStart("build", {
        kind: "failed",
        reason: "The project folder could not be prepared",
      });
      expect(f.view("build").queueWait?.since).toBe(f.now());
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("words a wait's start in the time zone the computer is in when it is read", async () => {
    const f = fixture();
    const zone = process.env.TZ;
    try {
      f.create("plan");
      f.create("build", "when-ready");
      // At 08:00 UTC: 5 PM in Tokyo, midnight in Los Angeles.
      f.tasks.graph.link("plan", "build", "blocks", "firstmate");
      const lineIn = async (timeZone: string) => {
        process.env.TZ = timeZone;
        await Promise.resolve();
        return f.view("build").queueWait?.line;
      };
      expect(await lineIn("Asia/Tokyo")).toMatch(/5:00/);
      expect(await lineIn("America/Los_Angeles")).toMatch(/12:00/);
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
      f.protocol.dispose();
      f.db.close();
    }
  });
  // Outside request #690, its approved plan's part backlog-filing-reason: a
  // follow-up a crewmate filed says, wherever its wait is read, whether the
  // first mate has looked at it, and once it has, that it waits for the
  // captain's Start with that verdict beside it.
  describe("a crew filing's wait (#690)", () => {
    const VERDICT =
      "Leave planned: it changes the settings page, so it waits for your call on the old layout.";
    const HIGH = 1;
    const NORMAL = 2;
    const file = (f: ReturnType<typeof fixture>, id: string, priority = HIGH) => {
      f.create("origin", "when-ready");
      f.create(id);
      f.tasks.graph.link(id, "origin", "discovered-from", "crewmate");
      f.tasks.updateFields(id, { priority }, "firstmate");
    };
    const words = (id: string, f: ReturnType<typeof fixture>) => {
      const shown = f.view(id);
      return {
        line: shown.queueWait?.line.split(" · ")[0],
        said: shown.queueWait?.said,
        tile: shown.waits?.find((wait) => wait.kind === "backlog")?.label,
        filing: shown.crewFiling,
      };
    };

    it("reads unread until the first mate's verdict, then waits for the captain's Start", () => {
      const f = fixture();
      try {
        file(f, "filed");
        const unread = f.line("filed");
        expect(words("filed", f)).toEqual({
          line: "Your first mate has not looked at it yet",
          said: { m: "taskQueueWaitFilingUnread" },
          tile: "Your first mate has not looked at it yet",
          filing: { state: "unread" },
        });
        f.tick();
        f.tasks.updateFields("filed", { verdict: VERDICT }, "firstmate");
        expect(words("filed", f)).toEqual({
          line: "Waits for your Start",
          said: { m: "taskQueueWaitFilingYours" },
          tile: "Waits for your Start",
          filing: { state: "yours", verdict: VERDICT },
        });
        // The verdict moves the words, never the time the wait began.
        expect(f.line("filed")?.since).toBe(unread?.since);
        f.tasks.updateFields("filed", { verdict: "" }, "firstmate");
        expect(words("filed", f).filing).toEqual({ state: "unread" });
      } finally {
        f.protocol.dispose();
        f.db.close();
      }
    });

    // INF-17646's plan, part followup-priority: a normal filing's words no
    // longer say the first mate has not looked at it, since nobody asks them to.
    it("waits for the captain's Start from the first when it is normal, and again once a high one is lowered", () => {
      const f = fixture();
      try {
        file(f, "filed", NORMAL);
        const waitsForStart = {
          line: "Waits for your Start",
          said: { m: "taskQueueWaitFilingYours" },
          tile: "Waits for your Start",
          filing: { state: "yours" },
        };
        expect(words("filed", f)).toEqual(waitsForStart);
        f.tasks.updateFields("filed", { priority: HIGH }, "firstmate");
        expect(words("filed", f).filing).toEqual({ state: "unread" });
        f.tasks.updateFields("filed", { priority: NORMAL }, "firstmate");
        expect(words("filed", f)).toEqual(waitsForStart);
      } finally {
        f.protocol.dispose();
        f.db.close();
      }
    });

    it("keeps the first mate's go for work the captain asked for, stopped or gave the first mate", () => {
      const f = fixture();
      try {
        f.create("asked");
        f.create("origin", "when-ready");
        f.create("by-first-mate");
        f.tasks.graph.link("by-first-mate", "origin", "discovered-from", "firstmate");
        f.create("stopped", "when-ready");
        f.tasks.graph.link("stopped", "origin", "discovered-from", "crewmate");
        f.tasks.updateFields("stopped", { startPolicy: "on-request" }, "captain");
        f.tasks.create({
          id: "assigned",
          title: "assigned",
          prompt: "",
          repoId: null,
          startPolicy: "on-request",
          shape: { kind: "implement", doer: "firstmate" },
        });
        f.tasks.graph.link("assigned", "origin", "discovered-from", "crewmate");
        for (const id of ["asked", "by-first-mate", "stopped", "assigned"]) {
          expect(f.view(id).crewFiling, id).toBeUndefined();
          expect(words(id, f).said, id).toEqual({ m: "taskQueueWaitFirstmateGo" });
        }
        expect(f.line("asked")?.line).toContain("Waiting for the first mate’s go");
        expect(f.line("stopped")?.line).toContain("Waiting for the first mate’s go");
      } finally {
        f.protocol.dispose();
        f.db.close();
      }
    });
  });
});

// INF-16076: two parts whose start failed read "queued, Waiting for INF-15804" for four hours,
// so nobody saw that nothing would start them once that wait closed.
describe("a failed start ahead of the wait it still has", () => {
  const reason =
    "This task starts on INF-15804's approved version, whose working copy is on another computer, so it starts only where INF-15804 runs: set its Runs on to that computer.";

  function failedBehind() {
    const f = fixture();
    const base = f.create("base");
    f.tasks.starts.dispatch("base", {
      workspace: { repoDir: "", worktreeDir: "", branch: "" },
      accountId: null,
      assignee: "crewmate",
    });
    f.create("part", "when-ready");
    f.tasks.graph.link("base", "part", "blocks", "firstmate");
    f.tick();
    f.tasks.starts.beginStartAttempt("part");
    f.tasks.starts.returnStart("part", { kind: "failed", reason });
    const failedAt = f.now();
    f.tick();
    return { f, base, failedAt };
  }

  it("names the failed start first, then the task it still waits for, dated from the failure", () => {
    const { f, base, failedAt } = failedBehind();
    try {
      const shown = f.view("part").queueWait;
      expect(shown?.line.split(" · ")[0]).toBe(
        `Could not start. ${reason} Also: Waiting for ${base.key}`,
      );
      expect(shown?.since).toBe(failedAt);
      expect(shown?.said).toEqual({
        m: "taskQueueWaitCouldNotStartAlso",
        a: { reason, wait: `Waiting for ${base.key}` },
      });
      // The first mate's task reader reads the same line.
      expect(queryTasks(f.tasks, { key: "part" }, () => undefined).rows[0]?.waiting).toBe(
        shown?.line,
      );
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("says the failed start alone once its wait has closed", () => {
    const { f } = failedBehind();
    try {
      f.tasks.close("base", { status: "done", reason: "merged", actor: "host" });
      expect(f.view("part").queueWait?.line.split(" · ")[0]).toBe(`Could not start. ${reason}`);
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });
});

// INF-18137: every start wait a queued task shows reads in the window's
// language, saved with its fact so the phone words it in its own, while
// the first mate's task reader keeps English.
describe("a start wait in the window's language", () => {
  afterEach(() => setCurrentLanguage(SOURCE_LANGUAGE));

  it("words each wait and its date in German, its fact saved and the reader's line English", async () => {
    const f = fixture();
    try {
      f.create("go");
      f.create("ready", "when-ready");
      f.create("first");
      f.create("behind", "when-ready");
      f.tasks.graph.link("first", "behind", "blocks", "firstmate");
      f.create("level", "when-ready");
      f.tasks.placement.setGate("level", {
        kind: "quota-reset",
        ref: "bucket:high",
        cause: "pictures",
      });
      f.create("gone", "when-ready");
      f.create("after-gone", "when-ready");
      f.tasks.graph.link("gone", "after-gone", "blocks", "firstmate");
      f.tasks.close("gone", { status: "dropped", reason: "cancelled", actor: "captain" });
      const english = (id: string) =>
        queryTasks(f.tasks, { key: id }, () => undefined).rows[0]?.waiting;
      const before = Object.fromEntries(
        ["go", "ready", "behind", "level", "after-gone"].map((id) => [id, english(id)]),
      );
      await speakLanguage("de");
      const shown = (id: string) => f.view(id).queueWait;
      const firstKey = f.tasks.get("first")?.key || "first";
      const goneKey = f.tasks.get("gone")?.key || "gone";
      expect(shown("go")?.line).toMatch(/^Wartet auf das Startsignal des ersten Offiziers · seit /);
      expect(shown("go")?.said).toEqual({ m: "taskQueueWaitFirstmateGo" });
      expect(shown("ready")?.line).toMatch(/^Wartet auf einen Computer, der sie startet · seit /);
      expect(shown("ready")?.said).toEqual({ m: "taskQueueWaitComputer" });
      expect(shown("behind")?.line).toMatch(
        new RegExp(`^Wartet auf ${firstKey} \\(nicht gestartet\\) · seit `),
      );
      // A mark beside a key is worded here, so the wait keeps no fact.
      expect(shown("behind")?.said).toBeUndefined();
      expect(shown("level")?.line).toMatch(
        /^Wartet auf ein Modell für schwere Aufgaben, das Bilder liest · /,
      );
      expect(shown("level")?.said).toEqual({ m: "taskQueueWaitLevelHighPictures" });
      expect(shown("after-gone")?.line).toMatch(
        new RegExp(`^Wartet auf ${goneKey} \\(aufgegeben\\) · `),
      );
      for (const id of ["go", "ready", "behind", "level", "after-gone"]) {
        expect(shown(id)?.line, id).not.toContain("Waiting");
        expect(taskStatusOf(f.view(id)).reason, id).toBe(shown(id)?.line);
        // The first mate's reader reads the same wait in English.
        expect(english(id), id).toBe(before[id]);
      }
      expect(before.go).toMatch(/^Waiting for the first mate’s go · since /);
      expect(before.ready).toMatch(/^Waiting for a computer to start it · since /);
      expect(before.behind).toMatch(
        new RegExp(`^Waiting for ${firstKey} \\(not started\\) · since `),
      );
      expect(before.level).toMatch(/^Waiting for a model for hard tasks that reads pictures · /);
      expect(before["after-gone"]).toMatch(new RegExp(`^Waiting for ${goneKey} \\(dropped\\) · `));
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BATCH_CHECK } from "@shared/batches";
import { inLanguage } from "@shared/i18n/current";
import { englishOf, wordedLine } from "@shared/i18n/said";
import { CREWMATE_TAB_VIA } from "@shared/provenance";
import { DROP_BEFORE_START, DROPPED_BEFORE_START_ACTIVITY } from "@shared/recordDrop";
import { type TaskActivityLine, type TaskEventView, taskEventKindSchema } from "@shared/tasks";
import { CAPTAIN_COMMAND, THROUGH_THE_COMMAND, THROUGH_THE_VOICE } from "@shared/through";
import { describe, expect, it } from "vitest";
import { CREWMATE_TAB_STEER_LEAD } from "../orchestrator/captainWakes";
import { crewmateRenewedNote } from "../orchestrator/crewSession";
import { renderWake, replyWordsSpan, type TypedWake } from "../orchestrator/wakes";
import {
  ACTIVITY_PLACES,
  type ConcernedEventView,
  condenseActivity,
  reportHeadline,
} from "./recordActivity";

let id = 0;
function event(
  kind: TaskEventView["kind"],
  text: string,
  data: Record<string, unknown> | null = null,
  actor: TaskEventView["actor"] = "host",
): TaskEventView {
  id += 1;
  return { id, at: id * 1000, actor, kind, text, data, ref: null, feed: false };
}

const label = (model: string) => (model === "openai/gpt-6-sol" ? "GPT-6 Sol" : model);
const read = (events: TaskEventView[]) =>
  condenseActivity(events, label).map((row) => [row.kind, row.text]);
const folds = (events: TaskEventView[]) =>
  condenseActivity(events, label).map((row) => [
    row.text,
    (row.folded ?? []).map((line) => line.text),
  ]);

describe("the record's condensed activity", () => {
  it("keeps check facts without a separate current verdict while leaving old event data intact (INF-1555 F12)", () => {
    const checks = {
      headSha: "pr604-version",
      absenceDeclared: false,
      items: [{ name: "unit-tests", state: "failure" }],
    };
    const events = [
      event("ci", "CI red", { ci: "red", checks, crewVerdict: "ready" }),
      event("ci", "CI red", { ci: "red", checks, crewVerdict: "red" }),
    ];
    expect(read(events)).toEqual([["ci", "Checks: failed."]]);
    expect(events.map((event) => event.data?.crewVerdict)).toEqual(["ready", "red"]);
  });

  it("folds host chores and non-terminal status under the row they led to, keeping what the crew and the captain said", () => {
    const events = [
      event("note", "a warm working copy was reused"),
      event("briefed", "Complete pinned scope with long card and report history"),
      event("note", "left a note for the captain", null, "crewmate"),
      event("status", "starting", { gate: null }),
      event("status", "held until the reset", { gate: { kind: "quota-reset" } }),
      event("ask", "how is it going?", null, "captain"),
      event("status", "dropped - not needed", { status: "dropped", reason: "cancelled" }),
    ];
    expect(read(events)).toEqual([
      ["note", "left a note for the captain"],
      ["ask", "how is it going?"],
      ["status", "dropped - not needed"],
    ]);
    expect(folds(events)).toEqual([
      ["left a note for the captain", ["a warm working copy was reused"]],
      ["how is it going?", ["starting", "held until the reset"]],
      ["dropped - not needed", []],
    ]);
  });

  it("keeps a returned start's saved fact on its folded status line", () => {
    const fact = { m: "placePremiumModelWait", a: { model: "openrouter/meter-1" } };
    const rows = condenseActivity(
      [
        event("status", "Waiting: openrouter/meter-1, the model named for this task.", {
          said: fact,
        }),
        event("ask", "how is it going?", null, "captain"),
      ],
      label,
    );
    expect(rows[0]?.folded?.[0]?.said).toEqual(fact);
  });

  it("shows a note its writer declared news and folds one declared bookkeeping, whoever wrote it", () => {
    expect(
      folds([
        event("dispatched", "crewmate 3 started", { assignee: "crewmate 3" }),
        event("note", "a fresh working copy of main at 1a2b3c4", { news: false }),
        event("note", "The captain approved merging #977 at 9f8e7d6.", { news: true }),
        event("note", "Cannot merge #977: it has a conflict.", { news: true, problem: "conflict" }),
        event("status", "done", { status: "done", reason: "merged" }),
        event("note", "working copy removed", { news: false }),
      ]),
    ).toEqual([
      ["crewmate 3 started.", []],
      [
        "The captain approved merging #977 at 9f8e7d6.",
        ["a fresh working copy of main at 1a2b3c4"],
      ],
      ["Cannot merge #977: it has a conflict.", []],
      // What no row followed yet folds under the newest one.
      ["done", ["working copy removed"]],
    ]);
  });

  it("reads a reply the captain typed under a card as the captain's words and the card's title", () => {
    const reply: TypedWake = {
      facts: {
        kind: "thread-reply",
        card: { id: "card-7", title: "The Mac check failed again" },
        words: "merge the fix first, then rerun it",
      },
    };
    const text = renderWake(reply);
    const steer = (data: Record<string, unknown>) => event("steered", text, data, "captain");
    const words = replyWordsSpan(reply);
    expect(words).toBeDefined();
    const titles = (cardId: string) =>
      cardId === "card-7" ? "The Mac check failed again" : undefined;
    expect(
      condenseActivity(
        [
          steer({ via: "thread", cardId: "card-7", words }),
          steer({ via: "thread", cardId: "card-gone", words }),
          // Recorded before the span was: the whole message still reads.
          steer({ via: "thread", cardId: "card-7" }),
        ],
        label,
        { cardTitle: titles },
      ).map((row) => row.text),
    ).toEqual([
      'You replied under "The Mac check failed again": merge the fix first, then rerun it',
      "You replied under a card: merge the fix first, then rerun it",
      text,
    ]);
    // Any other steer has no span: the record reads its message.
    expect(replyWordsSpan("Rebase on main first.")).toBeUndefined();
  });

  it("reads a line the captain typed in the Crewmate tab as his own words", () => {
    const typed: TypedWake = {
      facts: { kind: "crewmate-tab-line", words: "keep the toggle reachable with Tab" },
    };
    const text = renderWake(typed);
    const words = replyWordsSpan(typed);
    // The crewmate is told it was typed in the tab, then his words verbatim.
    expect(text.startsWith(CREWMATE_TAB_STEER_LEAD)).toBe(true);
    expect(words && text.slice(words.from, words.to)).toBe("keep the toggle reachable with Tab");
    expect(
      condenseActivity(
        [event("steered", text, { via: CREWMATE_TAB_VIA, cardId: null, words }, "captain")],
        label,
      ).map((row) => row.text),
    ).toEqual(["You told the crewmate: keep the toggle reachable with Tab"]);
  });

  it("names the panel a move came from, when a panel made it on the captain's click (FI3-1014 piece 4)", () => {
    expect(
      read([
        event(
          "note",
          "You queued this task. It starts by itself when nothing holds it.",
          { startPolicy: "when-ready", via: "task-card", panel: "Task desk" },
          "captain",
        ),
        event(
          "note",
          "You moved this task back to the backlog. It waits for your word.",
          { startPolicy: "on-request", via: "task-card" },
          "captain",
        ),
      ]),
    ).toEqual([
      [
        "note",
        "You queued this task. It starts by itself when nothing holds it. From the Task desk panel.",
      ],
      ["note", "You moved this task back to the backlog. It waits for your word."],
    ]);
  });

  it("says a move to another model by the models' names, and why when the backend moved it (FI3-967)", () => {
    const named = (model: string) =>
      ({
        "anthropic-claude/claude-opus-5-5": "Claude Opus 5.5",
        "anthropic-claude/claude-opus-4-8": "Claude Opus 4.8",
      })[model] ?? model;
    expect(
      condenseActivity(
        [
          event("note", "moved from claude-opus-5-5 to claude-opus-4-8 after ...", {
            servedModel: "anthropic-claude/claude-opus-4-8",
            from: "anthropic-claude/claude-opus-5-5",
            fallback: { from: "anthropic-claude/claude-opus-5-5", category: "cyber" },
          }),
          event("note", "moved from claude-opus-4-8 to claude-opus-5-5", {
            servedModel: "anthropic-claude/claude-opus-5-5",
            from: "anthropic-claude/claude-opus-4-8",
          }),
        ],
        named,
      ).map((row) => row.text),
    ).toEqual([
      "Moved from Claude Opus 5.5 to Claude Opus 4.8 after Claude Opus 5.5's safeguards stopped a reply.",
      "Moved from Claude Opus 4.8 to Claude Opus 5.5.",
    ]);
  });

  it("reads a captain drop of unstarted work as who closed it, from the typed fact", () => {
    expect(
      read([
        event(
          "status",
          "dropped - No longer wanted",
          { status: "dropped", reason: "cancelled", [DROP_BEFORE_START]: true },
          "captain",
        ),
      ]),
    ).toEqual([["status", DROPPED_BEFORE_START_ACTIVITY]]);
  });

  it("reads historical check results and folds repeats without reviving an allowance", () => {
    const events = [
      event("pr_opened", "Pushed the branch fm/task-ab12 to origin", {
        changeLabel: "fm/task-ab12",
      }),
      event("ci", "CI red", { ci: "red", ciRounds: 1 }),
      event("ci", "CI red", { ci: "red", ciRounds: 1 }),
      event("ci", "CI no-pr", { ci: "no-pr" }),
      event("ci", "CI pending", { ci: "pending" }),
      event("ci", "CI red", { ci: "red", ciRounds: 2 }),
    ];
    expect(read(events)).toEqual([
      ["pr_opened", "Pushed the branch fm/task-ab12."],
      ["ci", "The checks failed on branch fm/task-ab12, recorded round 1."],
      ["ci", "The checks are running on branch fm/task-ab12."],
      ["ci", "The checks failed on branch fm/task-ab12, recorded round 2."],
    ]);
    expect(folds(events)[2]?.[1]).toEqual([
      "The checks failed on branch fm/task-ab12, recorded round 1.",
      "The checks failed on branch fm/task-ab12.",
    ]);
  });

  it("says a pull request merged outside the app as that, not as a check result", () => {
    expect(
      read([
        event("pr_opened", "PR #23", { changeLabel: "#23", prNumber: 23 }),
        event("ci", "CI green", { ci: "green" }),
        event("ci", "CI merged", { ci: "merged" }),
      ]),
    ).toEqual([
      ["pr_opened", "Opened pull request #23."],
      ["ci", "The checks passed on pull request #23."],
      ["ci", "The pull request #23 was merged outside the app."],
    ]);
  });

  it("folds the progress line just before a report under it, and reads the report as its headline", () => {
    const events = [
      event("dispatched", "crewmate 3 started", { assignee: "crewmate 3", model: null }),
      event("note", "dependencies installed", { news: false }),
      event("progress", "Tests pass; writing it up.", null, "crewmate"),
      event("report", "Intent\nFix it.\nWhat changed\nFixed the search. More.", {}, "crewmate"),
      event("progress", "Rebased.", null, "crewmate"),
      event("report", "Rebased and green.", { summary: "Rebased; green again." }, "crewmate"),
    ];
    expect(read(events)).toEqual([
      ["dispatched", "crewmate 3 started."],
      ["report", "Fixed the search."],
      ["report", "Rebased; green again."],
    ]);
    // The report no longer hides the update before it.
    expect(folds(events)).toEqual([
      ["crewmate 3 started.", []],
      ["Fixed the search.", ["dependencies installed", "Tests pass; writing it up."]],
      ["Rebased; green again.", ["Rebased."]],
    ]);
  });

  it("folds what the crewmate did under the row it led to, and what it did since under the newest row", () => {
    const events = [
      event("dispatched", "crewmate 3 started", { assignee: "crewmate 3" }),
      event("progress", "The journey opens the panel too early.", null, "crewmate"),
      event("progress", "Passes alone; running it three times.", null, "crewmate"),
      event("report", "It passed three runs.", { summary: "It passed three runs." }, "crewmate"),
    ];
    const [dispatched, found, rerun, report] = events.map((each) => each.at) as [
      number,
      number,
      number,
      number,
    ];
    const did = (at: number, text: string) => ({ at, text });
    const actions = [
      did(dispatched + 100, "Read the failing journey's log"),
      did(found + 100, "Edited tests/e2e/knowledge-references.spec.ts"),
      did(rerun + 100, "Run the journey three times in a row"),
      did(report, "Push the branch"),
      did(report + 100, "Open the pull request's page"),
    ];
    const rows = condenseActivity(events, label, { actions });
    expect(
      rows.map((row) => [
        row.text,
        (row.folded ?? []).map((line) => line.text),
        (row.actions ?? []).map((line) => line.text),
      ]),
    ).toEqual([
      ["crewmate 3 started.", [], []],
      ["The journey opens the panel too early.", [], ["Read the failing journey's log"]],
      // The update the report restates folds under it, and so does what led to that update.
      [
        "It passed three runs.",
        ["Passes alone; running it three times."],
        [
          "Edited tests/e2e/knowledge-references.spec.ts",
          "Run the journey three times in a row",
          "Push the branch",
          "Open the pull request's page",
        ],
      ],
    ]);
  });

  it("marks the words that name a pull request with a page, on the task's own lines and a linked task's", () => {
    const page = "https://github.com/o/r/pull/965";
    const events = [
      event("pr_opened", "opened #965", { prNumber: 965, changeLabel: "#965", prUrl: page }),
      event("ci", "CI red", { ci: "red" }),
      event("progress", "Fixed the lint the checks found on #965.", null, "crewmate"),
      event("progress", "Read #9650 and #977 for context.", null, "crewmate"),
      event("merged", `Merged #965 on GitHub. ${page}`, { status: "done", reason: "merged" }),
    ];
    const waitedOn = {
      ...event("merged", "merged", { prNumber: 977 }),
      from: {
        id: "other",
        key: "FI3-9",
        change: "#977",
        changeUrl: "https://github.com/o/r/pull/977",
      },
      relation: "blocker" as const,
    };
    const rows = condenseActivity(events, label, { concerned: [waitedOn] });
    const linked = rows.map((row) => [
      row.text,
      row.change && row.text.slice(row.change.from, row.change.to),
      row.change?.url,
    ]);
    expect(linked).toEqual([
      ["Opened pull request #965.", "pull request #965", page],
      ["The checks failed on pull request #965.", "pull request #965", page],
      ["Fixed the lint the checks found on #965.", "#965", page],
      // Another number, or the number inside a longer one, is not this pull request.
      ["Read #9650 and #977 for context.", undefined, undefined],
      // The host's receipt names the pull request once, linked, not its address.
      ["Merged pull request #965.", "pull request #965", page],
      [
        "FI3-9, which this task waits for, merged pull request #977.",
        "pull request #977",
        "https://github.com/o/r/pull/977",
      ],
    ]);
  });

  // INF-3676: a computer that controls the first mate names the first mate's computer where
  // the record's own words say this computer, and leaves the captain's and a crewmate's alone.
  it("marks the lines in the first mate's computer's own words, never the captain's or a crewmate's", () => {
    const events = [
      event("note", "a warm working copy on this computer was reused", { news: false }),
      event("note", "No sign-in for harbour.example is saved on this computer.", { news: true }),
      event("progress", "Checked the soundings on this computer.", null, "crewmate"),
      event("ask", "Keep it on this computer.", null, "captain"),
      event("note", "Moved it back to this computer.", { news: true }, "firstmate"),
      event("steered", "Carry on with the soundings.", null, "supervisor"),
    ];
    const unblocked = {
      ...event("status", "done", { status: "done", reason: "merged" }),
      from: { id: "other", key: "FI3-9" },
      relation: "blocker" as const,
    };
    const marked = (line: TaskActivityLine) => [line.text, line.saidHere === true];
    expect(
      condenseActivity(events, label, { concerned: [unblocked] }).map((row) => [
        ...marked(row),
        (row.folded ?? []).map(marked),
      ]),
    ).toEqual([
      [
        "No sign-in for harbour.example is saved on this computer.",
        true,
        [["a warm working copy on this computer was reused", true]],
      ],
      ["Checked the soundings on this computer.", false, []],
      ["Keep it on this computer.", false, []],
      ["Moved it back to this computer.", true, []],
      ["Carry on with the soundings.", true, []],
      ["FI3-9, which this task waits for, closed.", true, []],
    ]);
  });

  it("links no pull request without a page on the web, nor a branch a plain Git host keeps", () => {
    for (const data of [
      { prNumber: 12, changeLabel: "#12" },
      { prNumber: 12, changeLabel: "#12", prUrl: "http://example.test/pull/12" },
      { changeLabel: "fm/task-ab12" },
    ]) {
      const rows = condenseActivity([event("pr_opened", "opened", data)], label);
      expect(rows.map((row) => row.change)).toEqual([undefined]);
    }
  });

  it("folds what the crewmate did only under the task's own rows, never under another task's", () => {
    const events = [
      event("dispatched", "crewmate 3 started", { assignee: "crewmate 3" }),
      event("progress", "Reading the log.", null, "crewmate"),
    ];
    const [started, reading] = events.map((each) => each.at) as [number, number];
    const blocker = {
      ...event("merged", "merged", { prNumber: 9 }),
      at: started + 10,
      from: { id: "other", key: "FI3-9" },
      relation: "blocker" as const,
    };
    const rows = condenseActivity(events, label, {
      concerned: [blocker],
      actions: [
        { at: started + 5, text: "Read the log" },
        { at: reading + 5, text: "Run the tests" },
      ],
    });
    expect(rows.map((row) => [row.kind, row.actions?.map((line) => line.text)])).toEqual([
      ["dispatched", undefined],
      ["merged", undefined],
      ["progress", ["Read the log", "Run the tests"]],
    ]);
  });

  // INF-15848, after outside issue #2119: a project whose repository uses
  // SHA-256 names its commits with 64 hex digits, and the record names a
  // reviewed version of one by its first seven, as it does a SHA-1 commit.
  it("names a SHA-256 project's reviewed version by its first seven digits", () => {
    // "feat: a blue footer", committed in a repository made with `git init --object-format=sha256`.
    const head = "428104b79f58766bc31d07ca2cbedf7501773ffae37c0146878038dd5a7307e9";
    const handoff = { stage: "fix", head, from: "WEB-2", findings: 1, round: 1 };
    const steer = { via: "supervision", decision: null, cardId: null, inboxId: null, handoff };
    expect(
      read([
        event("steered", "Host handoff from the review: fix one finding.", {
          ...steer,
          outcome: "recorded-held",
        }),
        event("steered", "Host handoff from the review: fix one finding.", {
          ...steer,
          outcome: "mid-turn",
        }),
      ]),
    ).toEqual([
      ["steered", "The app held a review handoff at 428104b until the crewmate could take it."],
      [
        "steered",
        "Review round 1 at 428104b found 1 thing to fix; the app sent it to the crewmate.",
      ],
    ]);
  });

  it("prefers a report's own summary, re-reading one stored with its Intent heading", () => {
    const report =
      "**Intent:** find tasks by key.\n**What changed:** Search reads keys. Tests too.";
    expect(reportHeadline(report, "Search reads keys now.")).toBe("Search reads keys now.");
    expect(reportHeadline(report, "**Intent:** find tasks by key.")).toBe("Search reads keys.");
    expect(reportHeadline(report, null)).toBe("Search reads keys.");
    expect(reportHeadline("Done. All green.", undefined)).toBe("Done.");
  });

  it("leaves out only the evidence: every other event is a row or folds under one, once", () => {
    // Every kind, in every shape its typed facts can take here.
    const shapes: [
      TaskEventView["kind"],
      Record<string, unknown> | null,
      TaskEventView["actor"],
    ][] = [];
    for (const kind of taskEventKindSchema.options) {
      shapes.push([kind, null, "host"], [kind, null, "crewmate"]);
    }
    shapes.push(
      ["note", { news: true }, "host"],
      ["note", { news: false }, "crewmate"],
      ["note", { servedModel: "openai/gpt-6-sol" }, "host"],
      ["status", { status: "done" }, "host"],
      ["status", { status: "dropped", [DROP_BEFORE_START]: true }, "captain"],
      ["ci", { ci: "green" }, "host"],
      ["ci", { ci: "green" }, "host"],
      ["ci", { ci: "no-pr" }, "host"],
      ["progress", null, "crewmate"],
      ["report", { summary: "Done." }, "crewmate"],
      ["steered", { words: { from: 0, to: 3 }, cardId: "c" }, "captain"],
      ["pr_opened", { prNumber: 4 }, "crewmate"],
    );
    const minor = shapes.filter(([kind, data]) => ACTIVITY_PLACES[kind] === "folded" && !data);
    const rest = shapes.filter((shape) => !minor.includes(shape));
    const orders = [shapes, [...shapes].reverse(), [...minor, ...rest], minor];
    for (const order of orders) {
      const events = order.map(([kind, data, actor]) => event(kind, `${kind} text`, data, actor));
      // What the crewmate did: before each event, at some, and after the last.
      const actions = events.flatMap(({ at }, index) => [
        { at: at - 500, text: `action ${index} before` },
        ...(index % 3 === 0 ? [{ at, text: `action ${index} at` }] : []),
      ]);
      actions.push({ at: (events.at(-1)?.at ?? 0) + 500, text: "action after" });
      const rows = condenseActivity(events, label, { cardTitle: () => "A card", actions });
      const read = rows.flatMap((row) => [row.id, ...(row.folded ?? []).map((line) => line.id)]);
      const kept = events.filter((each) => ACTIVITY_PLACES[each.kind] !== "evidence");
      expect([...read].sort((a, b) => a - b)).toEqual(kept.map((each) => each.id));
      expect(rows.flatMap((row) => row.actions ?? [])).toEqual(actions);
      for (const row of rows.slice(0, -1)) {
        for (const action of row.actions ?? []) expect(action.at).toBeLessThanOrEqual(row.at);
      }
    }
  });

  it("gives every kind the place the table in docs/task-record.md gives it", () => {
    const doc = readFileSync(join(__dirname, "../../../docs/task-record.md"), "utf8");
    const section = doc.slice(doc.indexOf("## What Activity holds"));
    const table = Object.fromEntries(
      [...section.matchAll(/^\| `([a-z_]+)` \| (row|folded|evidence) \|/gm)].map((match) => [
        match[1],
        match[2],
      ]),
    );
    expect(table).toEqual(ACTIVITY_PLACES);
  });
});

/** French typography's no-break space, inside « » and before a colon. */
const NBSP = " ";

// Intent: INF-15271's goal - a task record's Activity tab shows its own event
// lines, such as created "..." and crewmate started., in the window's
// language, while agents' reads keep English. Each line the reader words
// itself carries a fact whose English is the line agents read.
describe("the record's own event lines in the window's language", () => {
  const named = (model: string) =>
    ({
      "anthropic/claude-opus-5-5": "Claude Opus 5.5",
      "anthropic/claude-sonnet-5-5": "Claude Sonnet 5.5",
    })[model] ?? model;
  const french = (rows: readonly TaskActivityLine[]) =>
    rows.map((row) => {
      expect(row.said && englishOf(row.said)).toBe(row.text);
      return inLanguage("fr", () => wordedLine(row));
    });

  // Saved-line contract: walk the published kinds, including a note from the real restart writer.
  it("keeps every event kind factual, verbatim or evidence, and words each producer in the reader's language", () => {
    const line = crewmateRenewedNote({ from: "old", changed: ["instructions"] });
    expect(line).toEqual({
      text: "It moved to a new conversation, because the global instructions and skills its earlier one started with changed. The earlier one is kept.",
      said: { m: "taskRecordRenewedPersonal" },
    });
    expect(inLanguage("de", () => wordedLine(line))).toBe(
      "Sie läuft in einem neuen Gespräch weiter, weil sich die globalen Anweisungen und Skills geändert haben, mit denen das frühere begann. Das frühere bleibt erhalten.",
    );
    const fixtures: Record<
      TaskEventView["kind"],
      [string, string | null, Record<string, unknown>?]
    > = {
      created: ['created "Check the practice release"', "recordCreated"],
      ask: ["Check the practice release", null],
      answered: ["Use the full checklist.", null],
      briefed: ["Check both computers.", null],
      dispatched: ["started", "recordStartedCrewmate"],
      steered: [
        "Check Linux too.",
        "recordToldCrewmate",
        { via: CREWMATE_TAB_VIA, words: { from: 0, to: "Check Linux too.".length } },
      ],
      progress: ["Checked the Linux build.", null],
      report: ["Both builds passed.", null],
      failed: ["Build failed.", null],
      card_raised: ["Which build should ship?", null],
      card_resolved: ["Use the unsigned build", null],
      status: [
        "dropped - No longer wanted",
        "recordClosedBeforeStart",
        { status: "dropped", [DROP_BEFORE_START]: true },
      ],
      linked: ["Waits on INF-12", null],
      unlinked: ["No longer waits on INF-12", null],
      moved: ["Moved to the Mac", null],
      pr_opened: ["PR #612", "recordOpenedPullRequest", { prNumber: 612, changeLabel: "#612" }],
      ci: ["Checks passed.", "recordChecksPassed", { ci: "green" }],
      landed: ["Merged #612", null],
      merged: ["Merged #612", "recordMergedPullRequest", { prNumber: 612, changeLabel: "#612" }],
      triaged: ["Ready to start.", null],
      note: [line.text, "taskRecordRenewedPersonal", { said: line.said }],
      compacted: ["Summarized the conversation.", null],
      interrupted: ["Stopped the build.", null],
      decided: ["Use the signed build.", null],
      escalated: ["The build needs a choice.", null],
      review: ["No findings.", null],
      cap_reset: ["The allowance reset.", null],
      replied: ["Both passed.", "recordCrewmateRepliedUntitled"],
    };
    for (const kind of taskEventKindSchema.options) {
      const [text, message, data] = fixtures[kind];
      const lines = condenseActivity(
        [event(kind, text, data, kind === "status" || kind === "steered" ? "captain" : "crewmate")],
        named,
      );
      if (kind === "briefed" || kind === "decided") {
        expect(lines, kind).toEqual([]);
        continue;
      }
      expect(lines, kind).toHaveLength(1);
      const [row] = lines;
      expect(row?.said?.m ?? null, kind).toBe(message);
      if (row?.said) expect(englishOf(row.said), kind).toBe(row.text);
      else expect(row?.text, kind).toBe(text);
      if (kind === "ci") expect(row?.text).toBe("The checks passed.");
    }
    {
      const tab: TypedWake = {
        facts: { kind: "crewmate-tab-line", words: "Check the Linux build too." },
      };
      const reply: TypedWake = {
        facts: {
          kind: "thread-reply",
          card: { id: "card-7", title: "Keep the queue flush or the retry?" },
          words: "Which one is faster?",
        },
      };
      const page = "https://github.com/o/r/pull/612";
      const rows = condenseActivity(
        [
          event("created", 'created "Check the practice release on both computers"', {
            key: "INF-12",
            kind: "work",
            status: "queued",
          }),
          event("dispatched", "crewmate 12 started on anthropic/claude-opus-5-5", {
            assignee: "crewmate 12",
            model: "anthropic/claude-opus-5-5",
          }),
          event("dispatched", "started", {}),
          event(
            "steered",
            renderWake(tab),
            { via: CREWMATE_TAB_VIA, cardId: null, words: replyWordsSpan(tab) },
            "captain",
          ),
          event("note", "Moved from Opus 5.5 to Sonnet 5.5", {
            servedModel: "anthropic/claude-sonnet-5-5",
            from: "anthropic/claude-opus-5-5",
          }),
          event(
            "steered",
            renderWake(reply),
            { via: "thread", cardId: "card-7", words: replyWordsSpan(reply) },
            "captain",
          ),
          event(
            "replied",
            "The flush is faster by a minute on the Mac.",
            { cardId: "card-7" },
            "crewmate",
          ),
          event("replied", "Merge the flush first.", {}, "firstmate"),
          event("pr_opened", `PR #612 ${page}`, {
            prNumber: 612,
            changeLabel: "#612",
            prUrl: page,
          }),
          event("merged", `Merged #612 on GitHub. ${page}`, { status: "done", reason: "merged" }),
        ],
        named,
        {
          cardTitle: (cardId) =>
            cardId === "card-7" ? "Keep the queue flush or the retry?" : undefined,
        },
      );
      expect(french(rows)).toEqual([
        `Tâche créée${NBSP}: «${NBSP}Check the practice release on both computers${NBSP}»`,
        "crewmate 12 a démarré avec Claude Opus 5.5.",
        "Un équipier a démarré.",
        `Vous avez dit à l’équipier${NBSP}: Check the Linux build too.`,
        "Passage de Claude Opus 5.5 à Claude Sonnet 5.5.",
        `Vous avez répondu sous «${NBSP}Keep the queue flush or the retry?${NBSP}»${NBSP}: Which one is faster?`,
        `L’équipier a répondu sous «${NBSP}Keep the queue flush or the retry?${NBSP}»${NBSP}: The flush is faster by a minute on the Mac.`,
        `Le second a répondu sous une carte${NBSP}: Merge the flush first.`,
        "Demande de tirage #612 ouverte.",
        "Demande de tirage #612 fusionnée.",
      ]);
    }
    {
      const rows = condenseActivity(
        [
          event(
            "status",
            "dropped - No longer wanted",
            {
              status: "dropped",
              reason: "cancelled",
              [DROP_BEFORE_START]: true,
              through: THROUGH_THE_COMMAND,
            },
            "captain",
          ),
        ],
        named,
      );
      expect(rows.map((row) => row.text)).toEqual([
        `${DROPPED_BEFORE_START_ACTIVITY} From ${CAPTAIN_COMMAND}.`,
      ]);
      expect(french(rows)).toEqual([
        `Vous avez fermé cette tâche avant son démarrage. Depuis ${CAPTAIN_COMMAND}.`,
      ]);
    }
    {
      const spoken = (words: string) => {
        const reply: TypedWake = {
          facts: {
            kind: "thread-reply",
            card: { id: "card-7", title: "Keep the queue flush or the retry?" },
            words,
          },
        };
        return event(
          "steered",
          renderWake(reply),
          {
            via: "thread",
            cardId: "card-7",
            words: replyWordsSpan(reply),
            through: THROUGH_THE_VOICE,
          },
          "captain",
        );
      };
      const rows = condenseActivity(
        [spoken("Which one is faster?"), spoken("Merge the flush first")],
        named,
        {
          cardTitle: (cardId) =>
            cardId === "card-7" ? "Keep the queue flush or the retry?" : undefined,
        },
      );
      expect(rows.map((row) => row.text)).toEqual([
        'You replied under "Keep the queue flush or the retry?": Which one is faster? Said on a call.',
        'You replied under "Keep the queue flush or the retry?": Merge the flush first. Said on a call.',
      ]);
      expect(french(rows)).toEqual([
        `Vous avez répondu sous «${NBSP}Keep the queue flush or the retry?${NBSP}»${NBSP}: Which one is faster? Dit pendant un appel.`,
        `Vous avez répondu sous «${NBSP}Keep the queue flush or the retry?${NBSP}»${NBSP}: Merge the flush first. Dit pendant un appel.`,
      ]);
    }
  });

  // INF-15287: the checks lines read in the window's language too, a
  // reading's tally included, while the line agents read stays English in a
  // home that speaks another language.
  const check = (name: string, state: string, more: Record<string, boolean> = {}) => ({
    name,
    state,
    ...more,
  });

  it("words the checks lines of a pull request, a reading's tally included, its English kept for agents", () => {
    const page = "https://github.com/o/r/pull/612";
    const rows = inLanguage("fr", () =>
      condenseActivity(
        [
          event("pr_opened", `PR #612 ${page}`, {
            prNumber: 612,
            changeLabel: "#612",
            prUrl: page,
          }),
          event("ci", "CI red", {
            ci: "red",
            checks: {
              headSha: "9f3c2a1",
              prNumber: 612,
              absenceDeclared: false,
              items: [
                check("unit (linux)", "success"),
                check("unit (mac)", "success"),
                check("lint", "success"),
                check("journeys (linux)", "failure"),
                check("phone", "skipped"),
                check("android", "skipped"),
              ],
            },
          }),
          event("ci", "CI red", { ci: "red", ciRounds: 1 }),
          event("ci", "CI pending", {
            ci: "pending",
            checks: {
              headSha: "4be81d0",
              prNumber: 612,
              absenceDeclared: false,
              items: [
                check(BATCH_CHECK, "pending"),
                check("unit (linux)", "success"),
                check("unit (mac)", "success"),
                check("lint", "success"),
                check("journeys (linux)", "success"),
                check("phone", "skipped"),
                check("android", "skipped"),
              ],
            },
          }),
          event("ci", "CI green", { ci: "green" }),
          event("ci", "CI merged", { ci: "merged" }),
        ],
        named,
      ),
    );
    expect(rows.map((row) => row.text)).toEqual([
      "Opened pull request #612.",
      "Checks: 3 passed · 1 failed · 2 skipped on pull request #612.",
      "The checks failed on pull request #612, recorded round 1.",
      "Checks: waiting for its batch · 4 passed · 2 skipped on pull request #612.",
      "The checks passed on pull request #612.",
      "The pull request #612 was merged outside the app.",
    ]);
    expect(french(rows)).toEqual([
      "Demande de tirage #612 ouverte.",
      `Vérifications de la demande de tirage #612${NBSP}: 3 réussies · 1 échouée · 2 ignorées.`,
      "Les vérifications de la demande de tirage #612 ont échoué, tour 1 enregistré.",
      `Vérifications de la demande de tirage #612${NBSP}: en attente de son lot · 4 réussies · 2 ignorées.`,
      "Les vérifications de la demande de tirage #612 ont réussi.",
      "La demande de tirage #612 a été fusionnée en dehors de l’app.",
    ]);
  });

  it("words every state a reading counts on a branch, what kept it from being whole, and a reading of one check", () => {
    const branch = condenseActivity(
      [
        event("pr_opened", "Pushed the branch fm/task-ab12 to origin", {
          changeLabel: "fm/task-ab12",
        }),
        event("ci", "CI red", {
          ci: "red",
          checks: {
            headSha: "c07d5e2",
            absenceDeclared: false,
            complete: false,
            problem: "rate limited",
            items: [
              check("unit", "success"),
              check("lint", "failure"),
              check("docs", "error"),
              check("bench", "cancelled"),
              check("journeys", "timed_out"),
              check("deploy approval", "action_required"),
              check("security approval", "action_required"),
              check("windows", "startup_failure"),
              check("coverage", "stale"),
              check("phone", "skipped"),
              check("report bot", "neutral"),
              check("android", "pending"),
              check("build (windows)", "pending", { manual: true, expected: true }),
              check("deploy preview", "pending", { manual: true }),
              check("release notes", "pending", { manual: true }),
              check("nightly", "neutral", { failureAllowed: true }),
            ],
          },
        }),
      ],
      named,
    );
    expect(branch.map((row) => row.text)).toEqual([
      "Pushed the branch fm/task-ab12.",
      "Checks: 1 passed · 1 failed · 1 error · 1 cancelled · 1 timed out · 2 needs a decision · 1 did not start · 1 out of date · 1 skipped · 1 neutral · 1 running · 1 required, not reported · 2 waiting to be started · 1 allowed to fail · cannot read all checks: rate limited on branch fm/task-ab12.",
    ]);
    expect(branch.map((row) => inLanguage("de", () => wordedLine(row)))).toEqual([
      "Branch fm/task-ab12 gepusht.",
      "Überprüfungen bei Branch fm/task-ab12: 1 erfolgreich · 1 fehlgeschlagen · 1 Fehler · 1 abgebrochen · 1 Zeit überschritten · 2 brauchen eine Entscheidung · 1 nicht gestartet · 1 veraltet · 1 übersprungen · 1 neutral · 1 laufend · 1 erforderlich, nicht gemeldet · 2 warten auf Start · 1 Fehlschlag erlaubt · nicht alle Überprüfungen lesbar: rate limited.",
    ]);
    const alone = condenseActivity(
      [
        event("ci", "CI red", {
          ci: "red",
          checks: { headSha: "5a1e9b4", absenceDeclared: false, items: [check("unit", "failure")] },
        }),
        event("ci", "CI green", {
          ci: "green",
          checks: { headSha: "77d02c3", absenceDeclared: true, items: [] },
        }),
      ],
      named,
    );
    expect(alone.map((row) => row.text)).toEqual(["Checks: failed.", "Checks: no checks."]);
    expect(french(alone)).toEqual([
      `Vérifications${NBSP}: échouée.`,
      `Vérifications${NBSP}: aucune vérification.`,
    ]);
  });

  // INF-16391: a check its CI has not started reads as waiting in its CI's
  // queue on the checks line, in the window's language too.
  it("words checks waiting in their CI's queue apart from running ones", () => {
    const rows = condenseActivity(
      [
        event("pr_opened", "Pushed the branch fm/task-ab12 to origin", {
          changeLabel: "fm/task-ab12",
        }),
        event("ci", "CI pending", {
          ci: "pending",
          checks: {
            headSha: "c07d5e2",
            absenceDeclared: false,
            items: [
              check("lint", "success"),
              check("unit", "pending", { queued: true }),
              check("journeys", "pending", { queued: true }),
              check("android", "pending"),
            ],
          },
        }),
        event("ci", "CI pending", {
          ci: "pending",
          checks: {
            headSha: "5a1e9b4",
            absenceDeclared: false,
            items: [check("unit", "pending", { queued: true })],
          },
        }),
      ],
      named,
    );
    expect(rows.map((row) => row.text)).toEqual([
      "Pushed the branch fm/task-ab12.",
      "Checks: 1 passed · 2 waiting in its CI's queue · 1 running on branch fm/task-ab12.",
      "Checks: waiting in its CI's queue on branch fm/task-ab12.",
    ]);
    expect(rows.map((row) => inLanguage("de", () => wordedLine(row)))).toEqual([
      "Branch fm/task-ab12 gepusht.",
      "Überprüfungen bei Branch fm/task-ab12: 1 erfolgreich · 2 warten in der Warteschlange seiner CI · 1 laufend.",
      "Überprüfungen bei Branch fm/task-ab12: wartet in der Warteschlange seiner CI.",
    ]);
  });

  // INF-16315's goal: a reading's counts read grammatically for every count in
  // Polish and Russian, and agree with the feminine word for a check in French,
  // Spanish and Portuguese (Brazil). The counts pick each language's forms:
  // Polish 1, 2-4 and 22 apart from 5, 12 and 21; Russian 1 and 21 apart from
  // 2-4 and 22 apart from 5 and 12; the others 1 apart from the rest.
  it("agrees each count of a reading with its word, and a reading of one check with the word for a check", () => {
    const checks = (
      count: number,
      name: string,
      state: string,
      more: Record<string, boolean> = {},
    ) =>
      Array.from({ length: count }, (_, at) =>
        check(count === 1 ? name : `${name} ${at + 1}`, state, more),
      );
    const rows = condenseActivity(
      [
        event("ci", "CI red", {
          ci: "red",
          checks: {
            headSha: "3e8b1f0",
            absenceDeclared: false,
            items: [
              ...checks(1, "lint", "success"),
              ...checks(1, "build", "pending"),
              ...checks(5, "windows", "startup_failure"),
              ...checks(5, "deploy approval", "action_required"),
              ...checks(2, "journeys", "failure"),
              ...checks(22, "unit shard", "skipped"),
            ],
          },
        }),
        event("ci", "CI red", {
          ci: "red",
          checks: {
            headSha: "b41c7d9",
            absenceDeclared: false,
            items: [
              ...checks(21, "unit shard", "success"),
              ...checks(3, "journeys shard", "pending"),
              ...checks(5, "android shard", "pending", { queued: true }),
              ...checks(12, "phone shard", "skipped"),
              ...checks(2, "docs", "error"),
              ...checks(5, "bench", "cancelled"),
              ...checks(1, "soak", "timed_out"),
              ...checks(3, "coverage", "stale"),
              ...checks(5, "report bot", "neutral"),
              ...checks(2, "deploy preview", "pending", { manual: true }),
              ...checks(1, "nightly", "neutral", { failureAllowed: true }),
              ...checks(5, "build (windows)", "pending", { manual: true, expected: true }),
            ],
          },
        }),
        event("ci", "CI green", {
          ci: "green",
          checks: { headSha: "0d6a2e5", absenceDeclared: false, items: [check("unit", "success")] },
        }),
      ],
      named,
    );
    expect(rows.map((row) => row.text)).toEqual([
      "Checks: 1 passed · 1 running · 5 did not start · 5 needs a decision · 2 failed · 22 skipped.",
      "Checks: 21 passed · 3 running · 5 waiting in its CI's queue · 12 skipped · 2 error · 5 cancelled · 1 timed out · 3 out of date · 5 neutral · 2 waiting to be started · 1 allowed to fail · 5 required, not reported.",
      "Checks: passed.",
    ]);
    const worded = (tag: string) =>
      rows.map((row) => {
        expect(row.said && englishOf(row.said)).toBe(row.text);
        return inLanguage(tag, () => wordedLine(row));
      });
    expect(worded("pl")).toEqual([
      "Kontrole: 1 zaliczona · 1 trwa · 5 nie uruchomiło się · 5 wymaga decyzji · 2 niezaliczone · 22 pominięte.",
      "Kontrole: 21 zaliczonych · 3 trwają · 5 czeka w kolejce swojego CI · 12 pominiętych · 2 z błędem · 5 anulowanych · 1 przekroczyła limit czasu · 3 nieaktualne · 5 neutralnych · 2 czekają na uruchomienie · 1 może się nie powieść · 5 wymaganych, niezgłoszonych.",
      "Kontrole: zaliczona.",
    ]);
    expect(worded("ru")).toEqual([
      "Проверки: 1 пройдена · 1 выполняется · 5 не запустились · 5 ждут решения · 2 не пройдены · 22 пропущены.",
      "Проверки: 21 пройдена · 3 выполняются · 5 ждут в очереди своей CI · 12 пропущено · 2 с ошибкой · 5 отменено · 1 прервана по времени · 3 устарели · 5 нейтральных · 2 ждут запуска · 1 необязательная · 5 обязательны, не сообщили.",
      "Проверки: пройдена.",
    ]);
    expect(worded("fr")).toEqual([
      `Vérifications${NBSP}: 1 réussie · 1 en cours · 5 non démarrées · 5 en attente de décision · 2 échouées · 22 ignorées.`,
      `Vérifications${NBSP}: 21 réussies · 3 en cours · 5 en attente dans la file de sa CI · 12 ignorées · 2 en anomalie · 5 annulées · 1 expirée · 3 obsolètes · 5 neutres · 2 en attente de lancement · 1 autorisée à échouer · 5 obligatoires, non signalées.`,
      `Vérifications${NBSP}: réussie.`,
    ]);
    expect(worded("es")).toEqual([
      "Comprobaciones: 1 superada · 1 en curso · 5 no se iniciaron · 5 necesitan una decisión · 2 fallidas · 22 omitidas.",
      "Comprobaciones: 21 superadas · 3 en curso · 5 esperando en la cola de su CI · 12 omitidas · 2 con error · 5 canceladas · 1 con tiempo agotado · 3 desactualizadas · 5 neutras · 2 esperando inicio · 1 puede fallar · 5 obligatorias, sin informar.",
      "Comprobaciones: superada.",
    ]);
    expect(worded("pt-BR")).toEqual([
      "Verificações: 1 aprovada · 1 em execução · 5 não iniciaram · 5 precisam de uma decisão · 2 com falha · 22 puladas.",
      "Verificações: 21 aprovadas · 3 em execução · 5 aguardando na fila do seu CI · 12 puladas · 2 com erro · 5 canceladas · 1 com tempo esgotado · 3 desatualizadas · 5 neutras · 2 aguardando início · 1 pode falhar · 5 obrigatórias, não relatadas.",
      "Verificações: aprovada.",
    ]);
  });
});

describe("another task's lines in the window's language (INF-15288)", () => {
  /** Another task's event as the record reads it, saved before lines saved facts. */
  const from = (
    view: TaskEventView,
    key: string,
    relation: ConcernedEventView["relation"],
    rest: Partial<Pick<ConcernedEventView, "from" | "via">> = {},
  ): ConcernedEventView => ({ ...view, from: { id: key, key, ...rest.from }, relation, ...rest });

  it("words what happened to a linked task from its typed facts, and keeps a line it knows nothing of", () => {
    const concerned = [
      from(
        event("linked", 'waits for "Check the practice release" (INF-12)', { type: "blocks" }),
        "INF-9",
        "waiter",
      ),
      from(
        event("status", "dropped - The release moved to next week.", {
          status: "dropped",
          reason: "cancelled",
        }),
        "INF-14",
        "part",
      ),
      from(
        event("status", "superseded", { status: "dropped", reason: "superseded", replacedBy: "r" }),
        "INF-3",
        "replaced",
      ),
      from(
        event("merged", "merged", { status: "done", reason: "merged" }),
        "INF-6",
        "replacement",
        {
          from: { id: "r", key: "INF-6", change: "#977" },
          via: "INF-3",
        },
      ),
      from(event("note", "could not merge", { refused: "INF-12" }), "INF-9", "waiter"),
      from(event("escalated", "moved to a stronger model", null), "INF-14", "part"),
    ];
    const rows = condenseActivity([], label, {
      concerned,
      keyOf: (id) => (id === "r" ? "INF-6" : undefined),
    });
    expect(rows.map((row) => row.text)).toEqual([
      "INF-9 waits for this task.",
      "INF-14, a part of this task, was dropped: The release moved to next week.",
      "INF-3, which this task replaced, was dropped: INF-6 replaces it.",
      "INF-6, which replaced INF-3, merged pull request #977.",
      "INF-9, which waits for this task, could not merge.",
      "INF-14: moved to a stronger model",
    ]);
    expect(rows.map((row) => row.said && englishOf(row.said))).toEqual([
      ...rows.slice(0, 5).map((row) => row.text),
      undefined,
    ]);
    expect(inLanguage("fr", () => rows.map((row) => wordedLine(row)))).toEqual([
      "INF-9 attend cette tâche.",
      `INF-14, une partie de cette tâche, a été écartée${NBSP}: The release moved to next week.`,
      `INF-3, que cette tâche a remplacée, a été écartée${NBSP}: INF-6 la remplace.`,
      "INF-6, qui a remplacé INF-3, a fusionné la demande de tirage #977.",
      "INF-9, qui attend cette tâche, n’a pas pu être fusionnée.",
      "INF-14: moved to a stronger model",
    ]);
  });
});

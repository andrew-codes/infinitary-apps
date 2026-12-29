/**
 * Formal verification, bounded: a project's Show a note when work merges on
 * its own (docs/card-authoring.md, "Merge notes turned off"). The rule, from
 * the captain's ask that people can turn these notes off fully: off, no merge
 * without the person's click shows a note, and every other card shows exactly
 * as with it on.
 *
 * Every case drives a real CrewSupervisor (tests/helpers/crewHarness.ts) and
 * runs three times, with the switch off, on and never set. Each such run
 * builds a whole crew, so a test holds only a few cases: all of them in one
 * test passed its time limit on a loaded runner.
 */

import { type Card, onStage } from "@shared/cards";
import type { ContributionRoute } from "@shared/contributions";
import * as m from "@shared/i18n/messages.generated";
import { pastCardEndingWords } from "@shared/pastCard";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { heldStoryNote, MERGE_ACTION, mergeLineOf } from "../../../tests/helpers/heldStoryNote";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { TaskService } from "../tasks/taskService";
import type { AskThread } from "./askEnding";
import { CrewFacts } from "./crewFacts";
import type { CrewSupervisor } from "./crewSupervisor";
import { MERGES_NEXT_WORDS, mergedWords } from "./settleWords";

fakeCrewTimersEachTest();

const HEAD = "5ca2d466ee21f9733827383f23df81f3874e0d10";
const SENTENCE = "I merged the upload fix under your rule for main fixes.";
const LANDED_AT = Date.UTC(2027, 0, 5, 9, 30);

/** False is off, true is on, and undefined is a project saved before the switch existed. */
const SWITCHES = [false, true, undefined] as const;
type Switch = (typeof SWITCHES)[number];

/** Who the merge names: nobody's click for the first two, the person's for the others. */
const WHO = ["the app", "the first mate", "the person's sent merge", "the person's close"] as const;
/** How the settle that merged ends, each its own way onto the stack for a held note. */
const WAYS = ["stays open", "closes", "app starts again", "crewmate reports first"] as const;
/** What the held note already is to the person as its work merges. */
const NOTES = [
  "never shown",
  "named in the report",
  "replied to",
  "replied to and answered",
  "shown",
] as const;
const PROJECTS = ["their own", "someone else's"] as const;

type Case = {
  who: (typeof WHO)[number];
  way: (typeof WAYS)[number];
  note: (typeof NOTES)[number];
  project: (typeof PROJECTS)[number];
};

const UPSTREAM: ContributionRoute = {
  upstream: { id: 1, fullName: "octo/meter", origin: "https://github.com/octo/meter.git" },
  fork: { id: 2, fullName: "ann/meter", origin: "https://github.com/ann/meter.git" },
  destination: "upstream",
};

/** The rule's own reading of a case: the one kind of note the switch turns off. */
const leavesNoNote = (c: Case) =>
  (c.who === "the app" || c.who === "the first mate") &&
  c.note === "never shown" &&
  c.project === "their own";

type Seen = { title: string; body: string; actions: string[]; stage: boolean; place: string };

/** What the person can see of every card, without the ids each run makes afresh. */
const seenOf = (supervisor: CrewSupervisor, cards: Card[]): Seen[] =>
  cards
    .map((card) => ({
      title: card.title,
      body: card.body.replace(/data-task="[^"]*"/g, ""),
      actions: card.actions.map((action) => action.label),
      stage: onStage(card),
      place: supervisor.cards.place(card.id)?.place ?? "gone",
    }))
    .sort((a, b) => a.title.localeCompare(b.title));

async function land(c: Case, mergeNotes: Switch) {
  vi.setSystemTime(LANDED_AT);
  const h = await heldStoryNote(undefined, {}, mergeNotes);
  const { tasks, taskId, specs, crewmate, db, paths, workspace } = h;
  let supervisor: CrewSupervisor = h.supervisor;
  const noteId = (h.note() as Card).id;
  await specs[0]?.onCard?.({
    title: "Keep the old receipts?",
    body: "<p>Should old receipts stay?</p>",
    actions: [
      { id: "keep", label: "Keep them", default: true },
      { id: "drop", label: "Drop them" },
    ],
  });
  await tick();
  supervisor.addFirstmateCard({
    title: "Which release takes the fix?",
    body: "<p>Pick a release.</p>",
    actions: [{ id: "next", label: "The next one", default: true }],
  });
  if (c.note === "named in the report") {
    await supervisor.steer.steerCrewmate(taskId, "The checks passed; report.");
    await tick();
    await specs[0]?.onReport?.("The change is ready.", undefined, {
      wait: { reason: "read the completion note", cardId: noteId },
    });
    await endTurn(crewmate, taskId);
  }
  const asked = c.note === "replied to" || c.note === "replied to and answered";
  const question = asked
    ? supervisor.cards.addMessage(noteId, "captain", "Does this keep old receipts?")
    : undefined;
  if (question && c.note === "replied to and answered") {
    const answer = { answersMessage: question.id };
    supervisor.cards.addMessage(
      noteId,
      "crewmate",
      "Yes, it keeps them.",
      undefined,
      undefined,
      undefined,
      false,
      answer,
    );
    expect(supervisor.cards.get(noteId)?.awaiting).toBe("close-out");
  }
  if (c.note === "shown") {
    vi.spyOn(supervisor.facts, "taskAutonomy").mockReturnValue(false);
    supervisor.cards.showOpenCard(noteId);
    vi.spyOn(supervisor.facts, "taskAutonomy").mockReturnValue(true);
    expect(onStage(supervisor.cards.get(noteId) as Card)).toBe(true);
  }
  if (c.project === "someone else's") seedDelivery(tasks, taskId, { contribution: UPSTREAM });

  const settle = supervisor.settling.locks.claim(taskId, "merge-pr");
  if (c.who === "the person's sent merge")
    tasks.delivery.recordPermissionRecords(taskId, {
      mergeReviews: [
        {
          id: "review-1",
          kind: "github",
          host: "github.com",
          owner: "octo",
          name: "meter",
          number: 1,
          headSha: HEAD,
          base: "main",
          branch: tasks.get(taskId)?.branch ?? "",
          method: "squash",
          title: "The upload survives restart",
          at: Date.now(),
          receipt: { head: HEAD, at: Date.now(), by: "captain" },
        },
      ],
    });
  tasks.delivery.recordChangeEvidence(taskId, { ci: "merged", ciAt: Date.now() });
  const actor =
    c.who === "the person's close" ? "captain" : c.who === "the first mate" ? "firstmate" : "host";
  const end: { restarted?: CrewSupervisor } = {};
  if (c.way === "closes")
    await supervisor.settling.closing.closeTask(taskId, {
      status: "done",
      reason: "merged",
      actor,
      text: "Merged #1.",
    });
  if (c.way === "crewmate reports first") await endTurn(crewmate, taskId);
  if (c.way === "app starts again") {
    supervisor.disposeAll();
    const autonomy = vi.spyOn(CrewFacts.prototype, "taskAutonomy").mockReturnValue(true);
    supervisor = reboot(
      { paths, db, workspace },
      vi.fn(async () => fakeCrewmate()),
      { tasks: new TaskService({ db, strict: true }) },
    );
    autonomy.mockRestore();
    end.restarted = supervisor;
  } else settle.release();
  await tick();
  const cards = supervisor.cards.snapshot();
  const result = {
    note: cards.find((card) => card.id === noteId),
    past: supervisor.cards.past(noteId),
    others: seenOf(
      supervisor,
      cards.filter((card) => card.id !== noteId),
    ),
    all: seenOf(supervisor, cards),
    raised: h.tasks
      .timeline(taskId)
      .filter((event) => event.kind === "card_raised" && event.ref === noteId).length,
  };
  end.restarted?.disposeAll();
  if (!end.restarted) supervisor.disposeAll();
  return result;
}

describe("a project's merge notes switch, over every way a merge lands (bounded check)", () => {
  for (const way of WAYS)
    for (const who of WHO) {
      // The person's close is a close: only that way ends in one.
      if (who === "the person's close" && way !== "closes") continue;
      for (const note of NOTES)
        it(`off, ${way}, by ${who}, a note ${note}: only the note of a merge without a click stays away`, async () => {
          for (const project of PROJECTS) {
            const c: Case = { who, way, note, project };
            const at = JSON.stringify(c);
            const [off, on, unset] = [
              await land(c, false),
              await land(c, true),
              await land(c, undefined),
            ];
            expect(on.note, at).toBeDefined();
            expect(unset.all, at).toEqual(on.all);
            expect(off.others, at).toEqual(on.others);
            expect(off.others.length, at).toBeGreaterThan(0);
            if (!leavesNoNote(c)) {
              expect(off.all, at).toEqual(on.all);
              continue;
            }
            expect(onStage(on.note as Card), at).toBe(true);
            expect(off.note, at).toBeUndefined();
            expect(off.raised, at).toBe(0);
            // The task's record keeps the note as it would have shown, and says why it did not.
            expect(mergeLineOf(off.past as unknown as Card), at).toBe(mergeLineOf(on.note));
            expect(off.past?.body, at).toContain(mergedWords("", true).trim());
            expect(off.past?.body, at).not.toContain(MERGES_NEXT_WORDS);
            expect(pastCardEndingWords(off.past as NonNullable<typeof off.past>), at).toBe(
              m.pastEndingQuietMerge(),
            );
          }
        });
    }

  // The plan's words: the switch is read when the merge lands.
  it.each([
    [false, true, false],
    [true, false, true],
  ])(
    "reads the switch as the merge lands: %s then turned to %s, the note shows: %s",
    async (atLanding, after, shows) => {
      const { supervisor, tasks, taskId, note, repos } = await heldStoryNote(
        undefined,
        {},
        atLanding,
      );
      const settle = supervisor.settling.locks.claim(taskId, "merge-pr");
      tasks.delivery.recordChangeEvidence(taskId, { ci: "merged", ciAt: Date.now() });
      repos.configure("meter", { mergeNotes: after });
      // The pull request is read as merged again after the switch turned.
      tasks.delivery.recordChangeEvidence(taskId, { ci: "merged", ciAt: Date.now() + 1000 });
      settle.release();
      await tick();
      const held = note();
      expect(held !== undefined && onStage(held)).toBe(shows);
    },
  );

  // The plan: notes already shown are unchanged. A note they saw for one
  // merge, revised for the next, is still the note they are following.
  it("tells the next merge on a note they already saw, with the switch turned off between", async () => {
    const LATER = "9e1f6c2b7d4a8053e6c1b2a7f9d0e3c4b5a69788";
    const { supervisor, tasks, taskId, note, repos, emitCard, checksPass, crewmate } =
      await heldStoryNote();
    const noteId = (note() as Card).id;
    const mergeNow = async () => {
      const settle = supervisor.settling.locks.claim(taskId, "merge-pr");
      tasks.delivery.recordChangeEvidence(taskId, { ci: "merged", ciAt: Date.now() });
      settle.release();
      await tick();
    };
    await mergeNow();
    expect(onStage(note() as Card)).toBe(true);
    repos.configure("meter", { mergeNotes: false });
    tasks.delivery.updateChangePresentation(taskId, (saved) => {
      const [first] = saved?.revisions ?? [];
      const { publication } = saved ?? {};
      if (!saved || !first || !publication) throw new Error("No published story to revise");
      const next = { ...publication, revision: 2, head: LATER, number: 2 };
      return {
        ...saved,
        revisions: [first, { ...first, revision: 2, head: LATER }],
        publication: next,
        published: next,
      };
    });
    checksPass();
    seedDelivery(tasks, taskId, { headSha: LATER, prNumber: 2 });
    await emitCard.run({ id: noteId, title: "Ignored", presentation: 2, actions: [MERGE_ACTION] });
    expect(note()?.id).toBe(noteId);
    await mergeNow();
    await endTurn(crewmate, taskId);
    // This merge is one the switch turned off: only what they saw keeps its note.
    expect(supervisor.askEnding.leavesNoNote(taskId)).toBe(true);
    expect(onStage(note() as Card)).toBe(true);
    expect(mergeLineOf(note())).toContain(mergedWords("", true).trim());
  });
});

// The plan: drops stay as they are, so a message the quiet merge ended still hears of one.
it("tells a drop after a quiet merge, though the merge's note was never shown", async () => {
  const { supervisor, tasks, taskId, note } = await heldStoryNote(undefined, {}, false);
  const noteId = (note() as Card).id;
  const message = tasks.capture.openAsk({ id: "ask-upload", text: "keep each upload receipt" });
  tasks.capture.attachAsk(message.id, taskId, "tool:spawn_crewmate");
  const settle = supervisor.settling.locks.claim(taskId, "merge-pr");
  tasks.delivery.recordChangeEvidence(taskId, { ci: "merged", ciAt: Date.now() });
  settle.release();
  await tick();
  const thread = supervisor.askEnding.thread(message.id) as AskThread;
  expect(supervisor.askEnding.quietAnswer(thread)?.cardId).toBe(noteId);
  await supervisor.settling.closing.withClosingSentence(taskId, "I dropped the rest.", () =>
    supervisor.settling.closing.closeTask(taskId, {
      status: "dropped",
      reason: "discarded",
      actor: "firstmate",
      text: "I dropped the rest.",
    }),
  );
  await tick();
  const shown = supervisor.cards.snapshot().filter(onStage);
  expect(shown.map((card) => card.body)).toEqual([expect.stringContaining("I dropped the rest.")]);
});

describe("the first mate's closing note under the switch (bounded check)", () => {
  const OUTCOMES = ["merged", "released", "finished", "discarded"] as const;
  const ACTORS = ["firstmate", "host", "captain"] as const;
  /**
   * When the person wrote about the task: before the merge its close makes,
   * after a merge that kept it open, both, or only before such a merge.
   */
  const ASKED = ["never", "before", "after", "before and after", "before, merged first"] as const;

  async function close(
    outcome: (typeof OUTCOMES)[number],
    actor: (typeof ACTORS)[number],
    asked: (typeof ASKED)[number],
    mergeNotes: Switch,
  ) {
    vi.setSystemTime(LANDED_AT);
    const crewmate = fakeCrewmate();
    const h = setup(crewmate, {});
    const { supervisor, tasks } = h;
    h.db
      .prepare(
        "INSERT INTO repos (id, path, name, added_at, origin, delivery, autonomy, merge_notes) VALUES (?, ?, ?, ?, ?, 'direct-pr', 1, ?)",
      )
      .run(
        "meter",
        scratchDir("closing-note-project"),
        "Meter",
        1,
        "https://github.com/octo/meter.git",
        mergeNotes === undefined ? null : Number(mergeNotes),
      );
    const { taskId } = await supervisor.intake.commission({
      title: "Keep each upload receipt",
      intent: intentOf("keep each upload receipt"),
      shape: { rigor_ask: "quick" },
      repoId: "meter",
    });
    const before = asked !== "never" && asked !== "after";
    const mergedFirst = asked !== "never" && asked !== "before";
    const after = asked === "after" || asked === "before and after";
    const ask = (id: string, text: string) => {
      const message = tasks.capture.openAsk({ id, text });
      tasks.capture.attachAsk(message.id, taskId, "tool:spawn_crewmate");
    };
    if (before) ask("ask-receipts", "keep upload receipts");
    await endTurn(crewmate, taskId);
    const standing = new Set(supervisor.cards.snapshot().map((card) => card.id));
    seedDelivery(tasks, taskId, {
      headSha: HEAD,
      prNumber: 1,
      prUrl: "https://github.com/octo/meter/pull/1",
      ci: mergedFirst || outcome === "merged" || outcome === "released" ? "merged" : "green",
      ciAt: Date.now(),
    });
    if (mergedFirst) vi.setSystemTime(Date.now() + 60_000);
    if (after) {
      ask("ask-later", "does it keep receipts from last year too?");
    }
    await supervisor.settling.closing.withClosingSentence(taskId, SENTENCE, () =>
      supervisor.settling.closing.closeTask(taskId, {
        status: outcome === "discarded" ? "dropped" : "done",
        reason: outcome,
        actor,
        text: SENTENCE,
      }),
    );
    await tick();
    const cards = supervisor.cards.snapshot();
    const answers = [...(before ? ["ask-receipts"] : []), ...(after ? ["ask-later"] : [])].map(
      (id) => supervisor.askEnding.state(supervisor.askEnding.thread(id) as AskThread).kind,
    );
    const noNote = supervisor.askEnding.leavesNoNote(taskId);
    const seen = seenOf(supervisor, cards);
    supervisor.disposeAll();
    return { seen, added: cards.filter((card) => !standing.has(card.id)).length, answers, noNote };
  }

  for (const outcome of OUTCOMES)
    for (const actor of ACTORS)
      it(`${outcome} by ${actor}: stays away for a merge without a click alone, and the message it served still ends`, async () => {
        let kept = 0;
        for (const asked of ASKED) {
          const at = JSON.stringify({ outcome, actor, asked });
          const off = await close(outcome, actor, asked, false);
          const on = await close(outcome, actor, asked, true);
          expect((await close(outcome, actor, asked, undefined)).seen, at).toEqual(on.seen);
          expect(on.noNote, at).toBe(false);
          const after = asked === "after" || asked === "before and after";
          // The merge before a finish already told, or left untold, what the note would say.
          const finishesQuiet = outcome === "finished" && asked === "before, merged first";
          const quiet = (outcome === "merged" && actor !== "captain" && !after) || finishesQuiet;
          if (quiet) {
            expect(off.seen, at).toEqual([]);
            expect(off.noNote, at).toBe(true);
          } else {
            expect(off.seen, at).toEqual(on.seen);
            // The first mate is told no note went up only where none did.
            if (off.added > 0) expect(off.noNote, at).toBe(false);
            kept += on.added;
          }
          if (outcome !== "merged" || actor === "captain") continue;
          expect(on.added, at).toBe(1);
          // The note goes up as the later message's answer, not a missed message.
          expect(off.answers, at).not.toContain("missing");
          if (after) expect(off.answers.at(-1), at).toBe("waiting");
        }
        // Closes without the person's click leave notes here, so the comparison above has some to compare.
        if (actor !== "captain") expect(kept).toBeGreaterThan(0);
      });
});

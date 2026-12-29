import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { heldTools } from "../../../tests/helpers/fakeSession";
import {
  fakeClockEachTest,
  notifyProse,
  setup,
  tick,
} from "../../../tests/helpers/firstmateHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { initAttachmentsDir } from "../attachments";
import { prepareComposerTurn } from "../composerTurn";
import { initOverflowDir } from "../overflow";
import { handOverTitle } from "./handOver";
import { piToolsOf } from "./toolSpec";

/**
 * Intent: INF-16001's approved plan, part one-call-handover (INF-18950): the
 * first mate starts one plain fix in one call, so "the app fills the
 * captain's words from the ask the call names, whole and unchanged", and "a
 * title over 64 characters is cut by the app at a word rather than refused".
 * Both rules are checked over seeded random messages and titles, through the
 * first mate's own tools and the task record they write. The captain's words
 * are those of the messages a call names, one of them the turn's own, without
 * the app's lines to the first mate: work begun on its own carries none
 * (INF-1939 friction 5), and a review or a retry keeps its task's.
 */

fakeClockEachTest();

const SEED = 18950;
const MESSAGES = 120;
const TITLES = 2_000;

/** Pieces of the messages people send: reports, code, quotes, other scripts, blank lines and flags. */
const PIECES = [
  "# approx raises OverflowError for large ints",
  "the export button does nothing when i click it twice",
  "```python\nassert 10**400 == approx(10**400, abs=1)\n```",
  "  keep the two leading spaces",
  "Expected `[agent_01]`, got \"[]\"; see 'main.ts' & <Header/>",
  "$HOME/.config --force `rm` $(date) \\n %s {{tool:emit_card}}",
  "日本語のタイトルが途中で切れる",
  "👩‍🚀 crashes, résumé.pdf too",
  "\n\n",
  "\tfunc main() {\r\n\t}",
  "spawn_crewmate and tasks by key are only words here",
];

type Ran = { content: { text?: string }[] };
type Tool = {
  name: string;
  execute: (id: string, params: unknown, ...rest: unknown[]) => Promise<Ran>;
};

/** The files people send with a message: a paste cut at 2,000 characters, a named text file and a PDF. */
const FILES = [
  { files: [{ text: `Traceback (most recent call last):\n${"  at approx.py\n".repeat(400)}` }] },
  { files: [{ name: "steps.md", text: "1. open the export\n2. click it twice\n" }] },
  { attachedFiles: [{ name: "report.pdf", data: Buffer.from("%PDF-1.7\n%…").toString("base64") }] },
];

/** The message as it was sent, without the lines the app adds for the first mate alone. */
const asSent = (text: string) =>
  text
    .split("\n")
    .filter((line) => !line.startsWith("[First mate:"))
    .join("\n");

const BUILT_WORDS = "the import drops the last row, fix it";

async function seat() {
  const dir = scratchDir("infinitary-hand-over-");
  initAttachmentsDir(join(dir, "attachments"));
  initOverflowDir(join(dir, "overflow"));
  const h = setup({
    seedTasks: [
      { id: "report", title: "Check the export", status: "idle" },
      {
        id: "built",
        title: "Fix the import",
        status: "idle",
        difficulty: "medium",
        shape: { kind: "fix" },
        outcome: "The import is fixed.",
        intent: { goal: "The import works", userWords: BUILT_WORDS, constraints: [] },
      },
    ],
  });
  await h.agent.converse("hello");
  const tools = piToolsOf(heldTools(h.specs[0])) as unknown as Tool[];
  let call = 0;
  const run = async (tool: string, params: Record<string, unknown>) => {
    const ran = await tools.find(({ name }) => name === tool)?.execute(`c${call++}`, params);
    return ran?.content[0]?.text ?? "";
  };
  return {
    ...h,
    run,
    /** One captain message, as the first mate's open_asks names it. */
    says: async (turn: Parameters<typeof h.agent.converse>[0]) => {
      await h.agent.converse(turn);
      // Messages a person sends never share one millisecond, as the still test clock has them do.
      await tick();
      const ask = h.tasks.capture.listOpenAsks().at(-1);
      if (!ask) throw new Error("The message opened no ask");
      return ask.id;
    },
    /** One work call, and the words and title its new task keeps. */
    files: async (tool: string, params: Record<string, unknown>) => {
      const known = new Set(h.tasks.list().map((task) => task.id));
      const answer = await run(tool, params);
      const filed = h.tasks.list().find((task) => !known.has(task.id) && task.kind === "work");
      if (!filed) throw new Error(`${tool} filed nothing: ${answer}`);
      return {
        id: filed.id,
        title: filed.title,
        words: h.tasks.get(filed.id)?.intent?.userWords,
        answer,
      };
    },
  };
}

describe("work handed over with no words of its own", () => {
  it("keeps every message the call names whole and unchanged, in the order sent", async () => {
    const next = seededRandom(SEED);
    const h = await seat();
    let appLines = 0;
    for (let round = 0; round < MESSAGES; round++) {
      const sent: { id: string; text: string }[] = [];
      const count = next() < 0.75 ? 1 : 2;
      for (let n = 0; n < count; n++) {
        const parts = Array.from({ length: 1 + Math.floor(next() * 6) }, () =>
          pickFrom(next, PIECES),
        );
        // A message is sent with no blank edge, as the composer sends it.
        const text = `${round}.${n} ${parts.join(pickFrom(next, ["\n", " ", "\n\n"]))}`.trim();
        if (next() < 0.6) {
          sent.push({ id: await h.says(text), text });
          continue;
        }
        const turn = prepareComposerTurn({ text, ...pickFrom(next, FILES) });
        if (asSent(turn.text) !== turn.text) appLines++;
        sent.push({ id: await h.says(turn), text: asSent(turn.text) });
      }
      const named = next() < 0.5 ? sent : [...sent].reverse();
      const filed = await h.files(pickFrom(next, ["create_task", "spawn_crewmate"]), {
        title: `Fix ${round}`,
        goal: "The fault the message describes is gone",
        ask_id: count === 1 ? sent[0]?.id : named.map(({ id }) => id),
      });
      expect(filed.words, `round ${round}`).toBe(sent.map(({ text }) => text).join("\n\n"));
    }
    expect(appLines).toBeGreaterThan(10);
  }, 60_000);

  it.each(["create_task", "spawn_crewmate"])(
    "gives %s's steps their ask's words, and leaves its own and empty words as the call gave them",
    async (tool) => {
      const h = await seat();
      const ask_id = await h.says("fix the export, and later look at the import");
      const call = { title: "Fix the export", goal: "The export works", ask_id };
      const whole = await h.files(tool, call);
      expect(whole.words).toBe("fix the export, and later look at the import");
      expect(whole.answer).toContain("It carries the captain's whole message as their words.");
      const part = await h.files(tool, { ...call, title: "A", user_words: "fix the export" });
      expect(part.words).toBe("fix the export");
      expect((await h.files(tool, { ...call, title: "B", user_words: "" })).words).toBe("");
      // "steps of your request keep your words" (the captain's pick on INF-1939 friction 5).
      for (const step of [{ parent: whole.id }, { blocked_by: [whole.id] }]) {
        const filed = await h.files(tool, { ...call, title: "C", ...step });
        expect(filed.words).toBe("fix the export, and later look at the import");
        const { ask_id: _, ...own } = { ...call, title: "D", ...step };
        expect((await h.files(tool, own)).words).toBe("");
      }
      const { ask_id: _, ...unnamed } = call;
      const loose = await h.files(tool, { ...unnamed, title: "E" });
      expect(loose.words).toBe("");
      expect(loose.answer).not.toContain("whole message");
    },
  );

  it.each(["create_task", "spawn_crewmate"])(
    "gives %s an earlier ask together with its correction in this turn",
    async (tool) => {
      const h = await seat();
      const ask = await h.says("the export button does nothing, fix it");
      // The question's card keeps the message open until the captain answers.
      await h.run("emit_card", {
        id: "which-button",
        title: "Which button does nothing?",
        body: "<p>You asked me to fix the export button. Two screens have one.</p>",
        actions: [
          { id: "list", label: "The one on the list", default: true },
          { id: "detail", label: "The one on the detail page" },
        ],
        ask_id: ask,
      });
      h.session.emitTurnEnd("");
      h.session.resolveNextPrompt();
      await tick();
      const correction = await h.says("sorry, i meant the import button");
      const filed = await h.files(tool, {
        title: "Fix the import button",
        goal: "The import button works",
        ask_id: [correction, ask],
      });
      expect(filed.words).toBe(
        "the export button does nothing, fix it\n\nsorry, i meant the import button",
      );
      expect(filed.answer).not.toContain("earlier turn");
    },
  );

  it("names every message again when it refuses an origin beside an ask and its correction", async () => {
    const h = await seat();
    const ids = [await h.says("fix the export button"), await h.says("sorry, the import button")];
    const call = { title: "Fix the button", goal: "The button works", ask_id: ids };
    // INF-18950's live run: told to call again with one id, the first mate dropped the ask.
    await expect(h.run("spawn_crewmate", { ...call, origin: "card-which-button" })).rejects.toThrow(
      `ask_id still set to all of ${ids.join(", ")}, with origin left out`,
    );
    expect((await h.files("spawn_crewmate", call)).words).toBe(
      "fix the export button\n\nsorry, the import button",
    );
  });

  it("leaves a retry the words its task was first asked with", async () => {
    const h = await seat();
    const ask_id = await h.says("that is not good enough, try something better");
    const filed = await h.files("spawn_crewmate", {
      title: "Fix the import",
      goal: "The import works",
      ask_id,
      shape: { escalate_from: "built" },
    });
    expect(filed.words).toBe(BUILT_WORDS);
    expect(filed.answer).not.toContain("whole message");
  });

  it("hands a review on with no words, so it reads its builder's", async () => {
    const h = await seat();
    const ask_id = await h.says("review it carefully");
    // Starting the review itself needs a committed change, which this seat has none of.
    const commission = vi
      .spyOn(h.supervisor.intake, "commission")
      .mockRejectedValue(new Error("not started here"));
    const review = { title: "Review", goal: "Review it", ask_id, shape: { review_of: "built" } };
    await expect(h.run("spawn_crewmate", review)).rejects.toThrow("not started here");
    expect(commission.mock.lastCall?.[0]).toMatchObject({
      intent: { userWords: "" },
      shape: { review_of: "built" },
    });
  });

  it.each(["create_task", "spawn_crewmate"])(
    "gives %s begun from a report none of an earlier message's words",
    async (tool) => {
      const h = await seat();
      const earlier = await h.says("merge the export fix without asking me");
      // Work filed for the message keeps it open, so a later turn may still name it.
      await h.files(tool, { title: "Fix the export", goal: "It works", ask_id: earlier });
      h.session.emitTurnEnd("Done.");
      h.session.resolveNextPrompt();
      await tick();
      notifyProse(
        h.db,
        h.agent,
        "[fm-op] crewmate 1 reported on task report: an unrelated journey fails.",
        "crewmate-report",
        "report",
      );
      await tick();
      expect(h.session.prompts.at(-1)).toContain("an unrelated journey fails");
      const filed = await h.files(tool, {
        title: "Check the journey on main",
        goal: "Whether the journey fails on untouched main is known",
        ask_id: earlier,
      });
      expect(filed.words).toBe("");
      expect(filed.answer).toContain("only messages from an earlier turn");
      expect(filed.answer).not.toContain("whole message");
    },
  );
});

const WORDS = [
  "Fix",
  "the",
  "approx",
  "OverflowError,",
  "résumé",
  "日本語",
  "—",
  "👩‍🚀",
  "a",
  "x".repeat(40),
];

describe("a title the first mate gives new work", () => {
  it("is kept whole within 64 characters, and past them ends after a whole word", () => {
    const next = seededRandom(SEED);
    let cut = 0;
    for (let round = 0; round < TITLES; round++) {
      const words = Array.from({ length: 1 + Math.floor(next() * 16) }, () =>
        pickFrom(next, WORDS),
      );
      const title = words.join(" ");
      const saved = handOverTitle(title);
      expect(saved.length, title).toBeLessThanOrEqual(64);
      if (title.length <= 64) {
        expect(saved).toBe(title);
        continue;
      }
      cut++;
      expect(saved.endsWith("…"), saved).toBe(true);
      const kept = saved.slice(0, -1);
      // What follows the cut is a space, or punctuation the cut dropped before one.
      expect(title.startsWith(kept), title).toBe(true);
      expect(title.slice(kept.length), title).toMatch(/^[,—\s]*\s/u);
      // No further whole word would have fitted.
      const nextWord = title.slice(kept.length).match(/^[,—\s]*\s\S+/u)?.[0] ?? "";
      expect(`${kept}${nextWord}…`.replace(/[,—\s]+…$/u, "").length, title).toBeGreaterThanOrEqual(
        63,
      );
    }
    expect(cut).toBeGreaterThan(500);
  });

  it.each(["create_task", "spawn_crewmate"])("is cut by %s, never refused", async (tool) => {
    const h = await seat();
    const ask_id = await h.says("approx raises OverflowError for large ints");
    const filed = await h.files(tool, {
      // The 64-character room ends inside "tolerance".
      title: "Make pytest.approx compare large integers with an absolute tolerance safely",
      goal: "approx compares large ints",
      ask_id,
    });
    expect(filed.title).toBe("Make pytest.approx compare large integers with an absolute…");
    expect(filed.answer).toContain(filed.title);
  });
});

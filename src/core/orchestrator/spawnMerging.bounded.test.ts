/**
 * The rule behind the captain's "this is a batch repair which should have
 * auto-merged ... how would you fix it?" and their choice that the first
 * mate provide everything upfront at spawn, "so that we can save a wake and
 * a turn", as a bounded check on the first mate's own spawn_crewmate over a
 * real CrewSupervisor, knowledge collection and task record:
 *
 *   While the merge decision use is on and a standing direction heard from
 *   the captain is served to the work, the first mate's spawn of a change in
 *   a project that asks first, started now and saying nothing of its
 *   merging, is refused with nothing filed, naming both ways that pass;
 *   every other spawn is filed in that same call, starts in it unless it was
 *   queued, and waits on no ready-start wake.
 *
 * Every case up to the bound: four things the spawn says of merging
 * (nothing, left to the project on purpose, autonomy_ask true or false on
 * the captain's words), five kinds of work (a change in a project started
 * now, the same change queued for later, an answer in a project, work in
 * the project's folder, work with no project), and four states of the
 * directions (the merge use on with a heard direction, on with only an
 * unheard one, off with a heard one, on with none), each in a project that
 * asks first and in one that merges on its own.
 */
import { expect, it, vi } from "vitest";
import { fakeClockEachTest, setup, tick, toolsOf } from "../../../tests/helpers/firstmateHarness";
import type { KnowledgeService } from "../knowledge/knowledgeService";
import { DecisionStore } from "../storage/decisionStore";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";

fakeClockEachTest();

const MERGING = ["unsaid", "project", "words-on", "words-off"] as const;
const WORK = ["change", "queued", "answer", "folder", "no-project"] as const;
const DIRECTIONS = ["heard", "unheard", "use-off", "none"] as const;
const PROJECT = ["asks-first", "merges"] as const;

type Case = {
  merging: (typeof MERGING)[number];
  work: (typeof WORK)[number];
  directions: (typeof DIRECTIONS)[number];
  project: (typeof PROJECT)[number];
};

const CASES: Case[] = MERGING.flatMap((merging) =>
  WORK.flatMap((work) =>
    DIRECTIONS.flatMap((directions) =>
      PROJECT.map((project) => ({ merging, work, directions, project })),
    ),
  ),
);

/** Whether the rule above refuses the spawn, worked out from the case alone. */
const refused = (c: Case) =>
  c.merging === "unsaid" &&
  c.work === "change" &&
  c.directions === "heard" &&
  c.project === "asks-first";

const TITLE = "Repair the held batch";

async function run(c: Case): Promise<string[]> {
  const db = (await import("../../../tests/helpers/database")).freshDatabase();
  const h = setup({
    db,
    silent: true,
    crewKnowledge: true,
    mergeDecision: {
      models: {
        allowsUse: () => c.directions !== "use-off",
        switchMark: () => 0,
        decide: vi.fn(async () => ({})),
      },
      ledger: new DecisionStore(db),
      words: () => "",
      directions: () => [],
    },
  });
  const { repo } = await h.repos.setup({ kind: "init", name: "harbor" });
  h.repos.configure(repo.id, { autonomy: c.project === "merges" });
  // d:d-9yi5fx's item 1 in a project's words; scoped everywhere so work with no project is served it too.
  if (c.directions !== "none")
    (h.knowledge as KnowledgeService).directions.change({
      op: "add",
      id: "d-harbor-fixes",
      scope: "everywhere",
      text: "A pull request that is only a fix for a held batch merges on its own once all its checks pass. Everything else asks first.",
      reason: "The captain said so.",
      ...(c.directions === "unheard" ? {} : { heard: { from: "turn" as const } }),
    });
  await h.agent.converse("Repair the held batch.");
  const spawn = toolsOf(h.specs).get("spawn_crewmate");
  if (!spawn) throw Error("Missing spawn_crewmate");
  const shape = {
    ...(c.merging === "words-on" ? { autonomy_ask: true } : {}),
    ...(c.merging === "words-off" ? { autonomy_ask: false } : {}),
    ...(c.work === "folder" ? { in_folder: true } : {}),
  };
  const params = {
    title: TITLE,
    goal:
      c.work === "answer"
        ? "Find why the batch held."
        : "Fix the failing check that holds the batch.",
    ...(c.work === "answer" ? { constraints: [{ kind: "read-only" }] } : {}),
    ...(c.work === "no-project" ? {} : { repo_id: repo.id }),
    ...(Object.keys(shape).length ? { shape } : {}),
    ...(c.work === "queued"
      ? { start_after: { at_time: new Date(Date.now() + 86_400_000).toISOString() } }
      : {}),
    ...(c.merging === "project" ? { leave_merging_to_project: true } : {}),
  };
  let answer: string;
  try {
    answer = (await spawn.execute("spawn_crewmate", params)).content[0]?.text ?? "";
  } catch (e) {
    answer = String(e);
  }
  await tick();

  const broken: string[] = [];
  const filed = h.tasks.list().find((task) => task.title === TITLE);
  if (refused(c)) {
    if (!/Nothing spawned: its merging was left unset/.test(answer))
      broken.push(`not refused: ${answer.slice(0, 120)}`);
    if (!answer.includes("direction_item") || !answer.includes("leave_merging_to_project true"))
      broken.push("the refusal does not name both ways that pass");
    if (filed) broken.push("a refused spawn filed a task");
    return broken;
  }
  if (!filed) return [`nothing filed: ${answer.slice(0, 160)}`];
  const wakes = new InboxStore(h.db)
    .allFor(FIRSTMATE_RECIPIENT)
    .filter(
      (row) =>
        row.ref === filed.id &&
        (row.facts as { kind?: string } | undefined)?.kind === "ready-start",
    );
  if (wakes.length) broken.push("it waits on a ready-start wake");
  if (c.work === "queued") {
    if (h.crewSessions.length) broken.push("a queued spawn started");
  } else {
    try {
      await vi.waitFor(() => expect(h.crewSessions.length).toBeGreaterThan(0));
    } catch {
      broken.push(`it never started (${h.tasks.get(filed.id)?.status})`);
    }
  }
  return broken;
}

it(`refuses only a change started now in a project that asks first that says nothing of its merging while a heard direction applies, in every one of the ${CASES.length} cases`, async () => {
  const failures: string[] = [];
  for (const c of CASES) {
    const broken = await run(c);
    if (broken.length)
      failures.push(
        `${c.merging} / ${c.work} / ${c.directions} / ${c.project}: ${broken.join("; ")}`,
      );
  }
  expect(failures).toEqual([]);
}, 300_000);

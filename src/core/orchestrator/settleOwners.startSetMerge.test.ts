/**
 * INF-15301's approved plan, part start-merge-setting, with the captain's pick
 * "Set at start; only a named exception or risk rule holds it": a task the
 * first mate set at its start to merge by itself under a heard direction's
 * item shows its merge card, the app reads the merge question, and merges at
 * green on an unsure answer, naming the direction and item on the card; the
 * merge question's ask naming that direction, or an unclear kept reading of
 * it, keeps the card for the captain's click with the reason on it. Drives a
 * real CrewSupervisor and change delivery through the kept merge fixture
 * (tests/helpers/crewHarnessGit.ts), a real project folder.
 */

import type { DecisionAnswer } from "@shared/decisions";
import { describe, expect, it, vi } from "vitest";
import {
  completionBody,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  SETTLE_MERGE,
  type SetupExtras,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import {
  APPROVED,
  approved,
  cleanFacts,
  editPolicies,
  gitRepo,
} from "../../../tests/helpers/crewHarnessGit";
import { beforeWordsQuestion, wordsRead } from "../../../tests/helpers/mergeReadings";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { ComputerCopiesSide } from "../computers/copies";
import { nativeServing } from "../decisions/decisionModel";
import type { EventScreenModels } from "../decisions/eventScreen";
import { MERGE_DECISION_DEADLINE_MS, type MergeDirection } from "../decisions/mergeQuestion";
import type { MergeWords } from "../decisions/mergeWords";
import { KnowledgeService } from "../knowledge/knowledgeService";
import { DecisionStore } from "../storage/decisionStore";
import { TaskService } from "../tasks/taskService";
import { createChangeDelivery } from "./changeDelivery";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

const FIXES = {
  id: "d-meter-fixes",
  text: "In meter, a pull request that is only one of these merges on its own once all its checks pass: 1. A fix for a held batch. 2. Tests added or repaired, never weakened. Everything else asks first.",
  revision: 1,
  origin: "captain-turn" as const,
  heard: { from: "turn" as const },
  scope: "meter",
};

/** Recorded in the directions store while an approval waits. */
const NEW = { id: "d-meter-new", text: "In meter, never merge anything yourself." };

const DOCS = {
  ...FIXES,
  id: "d-meter-docs",
  text: "In meter, ask me before merging any change to the docs.",
};

/**
 * The merge question answering `merge`, each direction's risk reading
 * answering `reading`, and its words about merging read as `words` says, those
 * of NEW, which `record` adds, or with `late` of every direction, only once
 * `hear` is called. It answers from `turnOn`.
 */
function directionsRead(
  reading: string,
  merge: Pick<DecisionAnswer, "value" | "outcome">,
  words: Partial<Record<string, MergeWords | "failed">>,
  late = false,
) {
  let knowledge: KnowledgeService | undefined;
  const directions = (): MergeDirection[] => [
    FIXES,
    DOCS,
    ...(knowledge?.directions.standing({ kind: "firstmate", origin: "agent", canCreate: false }) ??
      []),
  ];
  let on = false;
  let hear = () => {};
  const heard = new Promise<void>((resolve) => {
    hear = resolve;
  });
  const decide = vi.fn<EventScreenModels["decide"]>(async (_caller, state, questions) => {
    const id = String(state.facts.direction ?? "").match(/d-meter-\w+/)?.[0] ?? "";
    if (id === NEW.id || (late && Object.hasOwn(questions, "words"))) await heard;
    const said = wordsRead(questions, words[id]);
    if (said) return said;
    const serving = nativeServing(questions, "meter-decision-model");
    return Object.fromEntries(
      Object.keys(questions).map((id) => [
        id,
        id === "merge"
          ? { ...merge, version: serving.versions.merge ?? "" }
          : { value: reading, outcome: "answered" as const, version: serving.versions[id] ?? "" },
      ]),
    );
  });
  const extras = {
    mergeDecision: (db) => ({
      models: { allowsUse: () => on, switchMark: () => 0, decide },
      ledger: new DecisionStore(db),
      words: () => "Repair the held batch",
      directions,
      everyDirection: directions,
    }),
    knowledge: (registry) => {
      knowledge = new KnowledgeService({
        projects: { get: (id) => registry.get(id), list: () => registry.list() },
      });
      return knowledge;
    },
    copiesOf: () =>
      ({
        fileStats: async () => [{ path: "src/meter/batch.ts", status: "M", added: 6, deleted: 2 }],
      }) as unknown as ComputerCopiesSide,
  } satisfies SetupExtras;
  const record = (scope: string) =>
    knowledge?.directions.change({
      op: "add",
      ...NEW,
      scope,
      reason: "The captain said so.",
      heard: { from: "turn" },
    });
  const turnOn = () => {
    on = true;
  };
  return { extras, record, hear, turnOn };
}

/**
 * A start-set task's merge card, offered as `directionsRead` answers. With
 * `unread`, NEW was recorded just before, so the offer runs out of time
 * waiting for it; with `waiting`, another settle holds the merge back; with
 * `project`, the project's own setting merges, not one set at the start.
 */
async function offered(
  reading: string,
  merge: Pick<DecisionAnswer, "value" | "outcome">,
  words: Partial<Record<string, MergeWords | "failed">> = {},
  { waiting = false, unread = false, project = false } = {},
) {
  const read = directionsRead(reading, merge, words);
  const h = await approved(read.extras);
  if (project) h.repos.configure(h.tasks.get(h.taskId)?.repoId ?? "", { autonomy: true });
  else
    h.tasks.updateFields(
      h.taskId,
      {
        policies: {
          autonomy: true,
          autonomyDirection: { id: FIXES.id, revision: FIXES.revision, item: "1" },
        },
      },
      "firstmate",
    );
  read.turnOn();
  // The fixture's first card went up before the task was set to merge by
  // itself; an open merge card for the same pull request would supersede the
  // app's approval of the new one.
  h.supervisor.closeCard(h.card.id, { kind: "crewmate", taskId: h.taskId }, "replaced");
  await h.supervisor.steer.steerCrewmate(h.taskId, "show the merge card again");
  // Another settle holding the task keeps the app's approval standing, as a place in line does.
  const settling = waiting ? h.supervisor.settling.locks.claim(h.taskId, "merge-pr") : undefined;
  const record = () => read.record(h.tasks.get(h.taskId)?.repoId ?? "");
  if (unread) {
    record();
    await tick();
  }
  const emitted = h.emit("Ready to merge the batch fix");
  if (unread) await vi.advanceTimersByTimeAsync(MERGE_DECISION_DEADLINE_MS);
  await emitted;
  h.crewmate.finishPrompt();
  await tick();
  const card = () => h.cards().find((entry) => entry.title === "Ready to merge the batch fix");
  return { h, card, record, settling, hear: read.hear };
}

describe("a task set at its start to merge by itself under a direction", () => {
  it("merges at green on an unsure answer and names the direction and item on its card", async () => {
    const { h, card } = await offered("none", { value: "unsure", outcome: "abstained" });
    await vi.waitFor(() => expect(h.forge.merges).toEqual([APPROVED]));
    expect(card()?.body).toContain(
      "Set by your first mate at the start, from item 1 of your direction d:d-meter-fixes.",
    );
  });

  // The second reading is INF-18586's: set at its start under one direction, the answer named
  // another that lets listed changes merge and says everything else asks first.
  it.each(["asks", "permits"] as const)(
    "merges when the merge question answers ask naming another direction, whose words read as %s",
    async (words) => {
      const { h, card } = await offered(
        "none",
        { value: `ask:d:${DOCS.id}`, outcome: "answered" },
        { [DOCS.id]: words },
      );
      await vi.waitFor(() => expect(h.forge.merges).toEqual([APPROVED]));
      expect(card()?.actions).toEqual([]);
    },
  );

  it("keeps the card for the captain when the merge question answers ask naming that direction", async () => {
    const { h, card } = await offered("none", {
      value: `ask:d:${FIXES.id}`,
      outcome: "answered",
    });
    await vi.waitFor(() => expect(card()?.actions.length).toBeGreaterThan(0));
    expect(card()?.body).toContain("Your direction d:d-meter-fixes leaves this merge to you.");
    expect(h.forge.merges).toEqual([]);
  });

  it("keeps the card for the captain when the direction's kept reading is unsure", async () => {
    const { h, card } = await offered("unsure", { value: "unsure", outcome: "abstained" });
    await vi.waitFor(() => expect(card()?.actions.length).toBeGreaterThan(0));
    expect(card()?.body).toContain(
      "The decision model has no clear reading of what your direction d:d-meter-fixes says about merging, so this merge asks you.",
    );
    expect(h.forge.merges).toEqual([]);
  });

  // INF-18256's report: the first mate set a merge at a task's start under a
  // direction on how work is done, and another direction's ban went unheard.
  it("keeps the card for the captain when the direction set at start says nothing about merging", async () => {
    const { h, card } = await offered(
      "none",
      { value: "none", outcome: "answered" },
      { [FIXES.id]: "nothing" },
    );
    await vi.waitFor(() => expect(card()?.actions.length).toBeGreaterThan(0));
    expect(card()?.body).toContain(
      "Your direction d:d-meter-fixes does not say that changes may merge without you, so this merge asks you.",
    );
    expect(h.forge.merges).toEqual([]);
  });

  it.each([
    [
      "forbids every merge",
      "bans-all",
      { value: "none", outcome: "answered" },
      "Your direction d:d-meter-docs leaves this merge to you.",
    ],
    [
      "forbids some merges and the question names it",
      "bans-some",
      { value: `ask:d:${DOCS.id}`, outcome: "answered" },
      "Your direction d:d-meter-docs leaves this merge to you.",
    ],
    [
      "forbids some merges and the question cannot tell",
      "bans-some",
      { value: "unsure", outcome: "answered" },
      "The decision model could not tell whether your direction d:d-meter-docs forbids this merge, so this merge asks you.",
    ],
  ] as const)(
    "keeps the card for the captain when another direction %s",
    async (_name, words, merge, line) => {
      const { h, card } = await offered("none", merge, { [DOCS.id]: words });
      await vi.waitFor(() => expect(card()?.actions.length).toBeGreaterThan(0));
      expect(card()?.body).toContain(line);
      expect(h.forge.merges).toEqual([]);
    },
  );

  // The same report: the setting's approval may wait its turn, so a ban recorded meanwhile must still reach it.
  it.each([
    ["ends, naming a ban, and merges nothing", "bans-all"],
    ["merges once the direction reads as no ban", "nothing"],
  ] as const)(
    "holds an approval still waiting to merge until a direction recorded meanwhile is read, then %s",
    async (_name, words) => {
      const { h, record, settling, hear } = await offered(
        "none",
        { value: "none", outcome: "answered" },
        { [NEW.id]: words },
        { waiting: true },
      );
      await vi.waitFor(() =>
        expect(h.authorization()).toMatchObject({ status: "standing", issuer: "autonomy" }),
      );
      record();
      await tick();
      settling?.release();
      for (let i = 0; i < 20; i++) await tick();
      expect(h.forge.merges).toEqual([]);
      expect(h.authorization()).toMatchObject({ status: "standing" });
      hear();
      if (words === "nothing") {
        await vi.waitFor(() => expect(h.forge.merges).toEqual([APPROVED]));
        return;
      }
      await vi.waitFor(() =>
        expect(h.authorization()).toMatchObject({
          status: "revoked",
          reason: "direction d:d-meter-new leaves this merge to you",
        }),
      );
      expect(h.forge.merges).toEqual([]);
    },
  );

  // Its batch would leave the change out without ending the approval, so nobody would hear that it waits.
  it("ends an approval waiting on its checks once a ban recorded meanwhile is read", async () => {
    const { h, record, settling, hear } = await offered(
      "none",
      { value: "none", outcome: "answered" },
      { [NEW.id]: "bans-all" },
      { waiting: true },
    );
    h.forge.states = ["pending"];
    settling?.release();
    for (let i = 0; i < 20; i++) await tick();
    expect(h.authorization()).toMatchObject({ status: "standing", issuer: "autonomy" });
    record();
    hear();
    await vi.waitFor(() =>
      expect(h.authorization()).toMatchObject({
        status: "revoked",
        reason: "direction d:d-meter-new leaves this merge to you",
      }),
    );
    expect(h.forge.merges).toEqual([]);
  });

  it("merges when another direction forbids only merges the question says this is not", async () => {
    const { h } = await offered(
      "none",
      { value: "none", outcome: "answered" },
      { [DOCS.id]: "bans-some" },
    );
    await vi.waitFor(() => expect(h.forge.merges).toEqual([APPROVED]));
  });

  // The second review of INF-19882: such a card went up past its offer's
  // deadline while a direction was first read, and nothing came back to it, so
  // a merge the setting makes (INF-15048) waited for a click for good.
  it.each([
    ["says nothing about merging", "nothing", [APPROVED]],
    ["cannot be read", "failed", [APPROVED]],
    ["forbids every merge", "bans-all", []],
  ] as const)(
    "comes back to a card shown while a direction was first read, once that direction %s",
    async (_name, words, merges) => {
      const { h, card, hear } = await offered(
        "none",
        { value: "none", outcome: "answered" },
        { [NEW.id]: words },
        { unread: true },
      );
      const buttons = card()?.actions.length;
      expect(buttons).toBeGreaterThan(0);
      hear();
      if (merges.length > 0) await vi.waitFor(() => expect(h.forge.merges).toEqual(merges));
      for (let i = 0; i < 20; i++) await tick();
      expect(h.forge.merges).toEqual(merges);
      expect(card()?.actions.length ?? 0).toBe(merges.length ? 0 : buttons);
    },
  );

  // The same wait, met by a card already up when the first mate sets the task to merge.
  it.each([
    ["merges once the direction reads as no ban", "nothing", [APPROVED]],
    ["stays with the captain once it reads as a ban", "bans-all", []],
  ] as const)(
    "holds a card already up when merging is set while a direction is first read, then %s",
    async (_name, words, merges) => {
      const read = directionsRead(
        "none",
        { value: "none", outcome: "answered" },
        { [NEW.id]: words },
      );
      const h = await approved(read.extras);
      const card = () => h.cards().find((entry) => entry.id === h.card.id);
      read.turnOn();
      read.record(h.tasks.get(h.taskId)?.repoId ?? "");
      await tick();
      await editPolicies(h, {
        autonomy: true,
        autonomyDirection: { id: FIXES.id, revision: FIXES.revision, item: "1" },
      });
      for (let i = 0; i < 20; i++) await tick();
      expect(h.forge.merges).toEqual([]);
      expect(card()?.actions).toEqual(h.card.actions);
      read.hear();
      if (merges.length > 0) await vi.waitFor(() => expect(h.forge.merges).toEqual(merges));
      for (let i = 0; i < 20; i++) await tick();
      expect(h.forge.merges).toEqual(merges);
      expect(card()?.actions ?? []).toEqual(merges.length ? [] : h.card.actions);
    },
  );

  // An approval kept while the merge question was off names no version it was asked at, and was
  // ended here instead of waiting.
  it("keeps an approval given before the merge question was on while a direction is first read, then merges", async () => {
    const read = directionsRead(
      "none",
      { value: "none", outcome: "answered" },
      { [NEW.id]: "nothing" },
    );
    const h = await approved(read.extras);
    const settling = h.supervisor.settling.locks.claim(h.taskId, "merge-pr");
    await editPolicies(h, {
      autonomy: true,
      autonomyDirection: { id: FIXES.id, revision: FIXES.revision, item: "1" },
    });
    expect(h.authorization()).toMatchObject({ status: "standing", issuer: "autonomy" });
    expect(h.authorization()?.questionHead).toBeUndefined();
    read.turnOn();
    read.record(h.tasks.get(h.taskId)?.repoId ?? "");
    await tick();
    settling.release();
    for (let i = 0; i < 20; i++) await tick();
    expect(h.forge.merges).toEqual([]);
    expect(h.authorization()).toMatchObject({ status: "standing" });
    read.hear();
    await vi.waitFor(() => expect(h.forge.merges).toEqual([APPROVED]));
  });
});

/**
 * The app opened again over that record as an update's first start finds it
 * (`beforeWordsQuestion`), each direction's words answering as `words` says
 * once `hear` is called.
 */
async function updated(
  h: Awaited<ReturnType<typeof offered>>["h"],
  words: Partial<Record<string, MergeWords | "failed">>,
) {
  await h.supervisor.disposeAll();
  beforeWordsQuestion(h.db, true);
  const read = directionsRead("none", { value: "none", outcome: "answered" }, words, true);
  read.turnOn();
  const tasks = new TaskService({ db: h.db, strict: true });
  const delivery = createChangeDelivery({
    tasks,
    repos: h.repos,
    forgeFor: () => h.forge,
    validateRange: async () => {},
    lineageFacts: async () => cleanFacts,
  });
  const supervisor = reboot(
    { paths: h.paths, db: h.db, workspace: h.workspace },
    vi.fn(async () => fakeCrewmate()),
    {
      repos: h.repos,
      tasks,
      mergePullRequest: (id, guard, beforeDispatch) =>
        delivery.merges.merge(id, guard, beforeDispatch),
      mergeDecision: read.extras.mergeDecision(h.db),
      copiesOf: read.extras.copiesOf,
    },
  );
  supervisor.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
  return {
    supervisor,
    hear: read.hear,
    authorization: () => tasks.get(h.taskId)?.delivery?.mergeAuthorization,
  };
}

/**
 * INF-20895's report: at the first start of an update, seven approved changes
 * left the merge line at once, their settings and code unchanged, since the
 * app had not yet read what the direction they were started under says about
 * merging. Such an approval waits for that read, and only what it says ends it.
 */
describe("an approval standing at an update's first start, before any direction's words are read", () => {
  const merged = { status: "consumed" };
  const ended = (reason: string) => ({ status: "revoked", reason });
  it.each([
    ["set at start", "permits merges", "permits", merged],
    [
      "set at start",
      "forbids every merge",
      "bans-all",
      ended("direction d:d-meter-fixes leaves this merge to you"),
    ],
    [
      "set at start",
      "says nothing about merging",
      "nothing",
      ended("direction d:d-meter-fixes leaves this merge to you"),
    ],
    [
      "set at start",
      "cannot be told apart",
      "unsure",
      ended("this task no longer merges on its own"),
    ],
    ["set at start", "cannot be read", "failed", ended("this task no longer merges on its own")],
    ["the project's own", "says nothing about merging", "nothing", merged],
    ["the project's own", "cannot be read", "failed", merged],
    [
      "the project's own",
      "forbids every merge",
      "bans-all",
      ended("direction d:d-meter-fixes leaves this merge to you"),
    ],
  ] as const)(
    "waits in place where the setting is %s, until the direction %s",
    async (setting, _name, words, after) => {
      const { h, settling } = await offered(
        "none",
        { value: "none", outcome: "answered" },
        {},
        { waiting: true, project: setting === "the project's own" },
      );
      await vi.waitFor(() =>
        expect(h.authorization()).toMatchObject({ status: "standing", issuer: "autonomy" }),
      );
      const { supervisor, hear, authorization } = await updated(h, { [FIXES.id]: words });
      try {
        for (let i = 0; i < 20; i++) await tick();
        expect(authorization()).toMatchObject({ status: "standing", issuer: "autonomy" });
        expect(h.forge.merges).toEqual([]);
        hear();
        await vi.waitFor(() => expect(authorization()).toMatchObject(after));
        expect(h.forge.merges).toEqual(after === merged ? [APPROVED] : []);
      } finally {
        settling?.release();
        await supervisor.disposeAll();
      }
    },
  );
});

// The class of that finding: with no host to keep its approval, the merge is
// sent at the turn's end, and refused there it was never tried again.
describe("a project that merges by itself where the app keeps no approval", () => {
  it.each([
    ["merges once the direction reads as no ban", "nothing"],
    ["gives the card its buttons back once it reads as a ban", "bans-all"],
  ] as const)(
    "waits at the turn's end for a direction recorded meanwhile, then %s",
    async (_name, words) => {
      const project = gitRepo("meter");
      const read = directionsRead(
        "none",
        { value: "none", outcome: "answered" },
        { [NEW.id]: words },
      );
      const crewmate = fakeCrewmate();
      const mergePullRequest = vi.fn(async () => ({ ok: true, text: "Change #7 is in." }));
      const { supervisor, tasks, repos, specs, cards } = setup(crewmate, {
        ...read.extras,
        mergePullRequest,
      });
      try {
        const { repo } = await repos.setup({
          kind: "adopt",
          path: project.dir,
          name: project.name,
        });
        repos.configure(repo.id, { delivery: "direct-pr", autonomy: true });
        const { taskId } = await supervisor.intake.commission({
          title: "Repair the held batch",
          intent: intentOf("repair the held batch"),
          repoId: repo.id,
        });
        await tick();
        seedDelivery(tasks, taskId, { headSha: APPROVED });
        read.turnOn();
        specs[0]?.onCard?.({
          requiredActions: [],
          title: "Ready to merge the batch fix",
          body: completionBody("<p>The batch fix passes its checks.</p>"),
          actions: [{ id: "ship", label: "Ship it", default: true, effect: SETTLE_MERGE }],
        });
        const waiting = () => tasks.get(taskId)?.pendingSettle;
        await vi.waitFor(() => expect(waiting()).toMatchObject({ actor: "app" }));
        read.record(repo.id);
        await tick();
        crewmate.finishPrompt();
        for (let i = 0; i < 20; i++) await tick();
        expect(mergePullRequest).not.toHaveBeenCalled();
        expect(waiting()).toMatchObject({ actor: "app" });
        read.hear();
        await vi.waitFor(() => expect(waiting()).toBeFalsy());
        for (let i = 0; i < 20; i++) await tick();
        expect(mergePullRequest).toHaveBeenCalledTimes(words === "nothing" ? 1 : 0);
        if (words === "bans-all")
          expect(
            cards()
              .find((card) => card.taskId === taskId)
              ?.actions.some((action) => action.effect?.kind === "merge"),
          ).toBe(true);
      } finally {
        project.dispose();
      }
    },
  );
});

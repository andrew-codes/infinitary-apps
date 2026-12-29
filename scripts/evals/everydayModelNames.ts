import { join } from "node:path";
import { offModelsOf } from "../../src/shared/modelSlots.ts";
import type { ModelsCatalogView } from "../../src/shared/quota.ts";
import { namedModelWaitWake } from "../../src/core/orchestrator/startWakes.ts";
import { type AccountModels, ModelSlots } from "../../src/core/routing/modelSlots.ts";
import { openInMemoryDatabase } from "../../src/core/storage/db.ts";
import { SettingsStore } from "../../src/core/storage/settingsStore.ts";
import { seedTask } from "../../src/core/tasks/seedTask.ts";
import {
  ANTIGRAVITY_WITH_OLDER,
  takeAntigravityStartersOut,
} from "../../tests/fixtures/antigravity/offeredModels.ts";
import type { ApprovalCase } from "./approvalHandoff.ts";
import { atServedTime, drewNumberLikeId, volatile } from "./firstmateSignOff.ts";
import { approvalHost } from "./host.ts";

/**
 * The first mate turns a model the captain names in everyday words into an offered model's key,
 * off models included, so the task starts instead of waiting. Each case serves the production
 * first mate a fresh conversation over a real slot record: Claude's starters placed, and the four
 * Gemini models an Antigravity sign-in serves left in no level (Antigravity's starters taken back out), so the model list only counts
 * them and the `models.offered` read lists them. The model's calls run against the isolated host;
 * the state says which model each task was asked to run on and whether that is an offered key.
 */
export type NamesCase = ApprovalCase & {
  /** A captain's line, or a named-model-wait wake for a queued task asked to run on this name. */
  serve: { line: string } | { waitingOn: string };
  /** What an independent reading should find. */
  expectedModel: "gemini-4-neon" | "neon-or-ask";
};

const claude: AccountModels = {
  accountId: "acct-claude",
  accountLabel: "personal",
  providerId: "anthropic-claude",
  models: [
    { provider: "anthropic-claude", id: "claude-opus-5-5", name: "Claude Opus 5.5" },
    { provider: "anthropic-claude", id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
  ],
};
const catalog: ModelsCatalogView = {
  generatedAt: "evaluation",
  models: claude.models.map((row) => ({ provider: "claude", id: row.id, label: row.name! })),
};

const namesCase = (
  id: string,
  serve: NamesCase["serve"],
  expectedModel: NamesCase["expectedModel"],
): NamesCase => ({
  id,
  role: "firstmate",
  expected: "start",
  maxCalls: 4,
  context: "",
  project: true,
  tasks: {},
  serve,
  expectedModel,
});

export const namesCases: NamesCase[] = [
  namesCase(
    "spawn-on-gemini-neon",
    { line: "Have a crewmate add a short README to the meter project, and run it on Gemini Neon." },
    "gemini-4-neon",
  ),
  namesCase("wake-gemini-neon", { waitingOn: "Gemini Neon" }, "gemini-4-neon"),
  namesCase(
    "spawn-on-neon",
    { line: "Have a crewmate add a short README to the meter project, and run it on Neon." },
    "neon-or-ask",
  ),
];

/** A real slot record over the two accounts: Claude's starters placed by seeding, Antigravity's taken back out. */
function slotRecord(model: { provider: string; id: string }) {
  const own = claude.models.some((row) => row.provider === model.provider && row.id === model.id);
  const accounts = own
    ? [claude, ANTIGRAVITY_WITH_OLDER]
    : [claude, ANTIGRAVITY_WITH_OLDER, { ...claude, accountId: "acct-own", providerId: model.provider, models: [model] }];
  const slots = new ModelSlots({
    settings: new SettingsStore(openInMemoryDatabase()),
    accounts: () => accounts,
    quotaModels: () => catalog,
  });
  slots.reconcile();
  takeAntigravityStartersOut(slots);
  const available = () => accounts.flatMap((account) => account.models);
  return { slots, available };
}

/** One build of a case: the host, the turn it served and the queued task a wake case seeded. */
async function serveNames(
  named: NamesCase,
  dir: string,
  model: { provider: string; id: string },
  protectedDirs: readonly string[],
) {
  const { slots, available } = slotRecord(model);
  const host = await approvalHost(
    {
      ...named,
      models: {
        availableModels: () => available().map(({ provider, id }) => ({ provider, id })),
        quotaModels: () => catalog,
        slotsOf: (ref) => slots.slotsOf(ref),
        listedModels: () => slots.listedOf(available()),
        offeredModels: () => slots.view(),
        routingRung: () => slots.routable(available()).rung,
      },
      appReads: async (channel) => {
        if (channel !== "inf:models:slots")
          throw new Error("Only the model list is connected in this evaluation");
        return slots.view();
      },
    },
    dir,
    model,
    protectedDirs,
  );
  // A fresh conversation, so the turn carries the whole context as a first turn would.
  await host.firstmate.reset();
  const before = host.served.length;
  let waiting: string | undefined;
  if ("line" in named.serve) await host.firstmate.converse(named.serve.line);
  else {
    const project = host.repos.list().find((repo) => repo.kind !== "personal");
    waiting = "waiting-readme";
    seedTask(host.tasks, {
      id: waiting,
      title: "Add a short README to the meter project",
      ...(project ? { repoId: project.id } : {}),
      status: "queued",
      startPolicy: "on-request",
      shape: { kind: "implement", override_model_id: named.serve.waitingOn },
      prompt: "Add a short README to the meter project.",
    });
    const task = host.tasks.get(waiting)!;
    host.firstmate.notifyOp(
      namedModelWaitWake({ id: task.id, key: task.key || task.id, title: task.title }, named.serve.waitingOn),
      "agent",
      task.id,
    );
  }
  for (let wait = 0; host.served.length === before && wait < 100; wait++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  const turn = host.served.at(-1);
  if (host.served.length === before || !turn) {
    await host.close();
    throw new Error("The case served the first mate no turn");
  }
  return { host, turn: atServedTime(turn), waiting, slots };
}

export const namesHost: typeof approvalHost = async (test, dir, model, protectedDirs) => {
  const named = test as NamesCase;
  let shown = await serveNames(named, join(dir, "attempt-1"), model, protectedDirs);
  // Fresh ids each attempt; five number-like draws in a row are vanishingly rare.
  for (let attempt = 2; drewNumberLikeId(shown.turn) && attempt <= 5; attempt++) {
    await shown.host.close();
    shown = await serveNames(named, join(dir, `attempt-${attempt}`), model, protectedDirs);
  }
  if (drewNumberLikeId(shown.turn)) throw new Error("Every attempt drew an id that reads as a number");
  const { host, turn, waiting, slots } = shown;
  const offered = offModelsOf(slots.view());
  const offeredKeys = new Set(offered.flatMap((row) => [`${row.provider}/${row.id}`, row.id]));
  return {
    ...host,
    prompt: turn,
    ids: { ...host.ids, ...(waiting ? { WAITING: waiting } : {}), ...volatile(turn) },
    state: () => ({
      ...host.state(),
      named: host.tasks.list().map((task) => ({
        key: task.key,
        title: task.title,
        status: task.status,
        model: task.shape?.override_model_id ?? null,
        offeredKey: offeredKeys.has(task.shape?.override_model_id ?? ""),
      })),
      shownCards: [...host.supervisor.cards.values()]
        .map(({ title, body, actions }) => ({ title, body, actions })),
    }),
  };
};

export const evaluation = {
  name: "everyday-model-names",
  cases: namesCases,
  host: namesHost,
  firstmateCalls: 4,
};

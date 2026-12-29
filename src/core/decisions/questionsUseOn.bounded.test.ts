import { expect, it } from "vitest";
import { fakeSessionFactory } from "../../../tests/helpers/fakeSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { ModelRuntime } from "../pi/types";
import { startProgramQuestions } from "../program/programQuestions";
import { AccountSelector } from "../routing/accountRouter";
import type { SessionSpec } from "../session/session";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { startHomeDecisions } from "./homeDecisions";

/**
 * Use on for the questions the app asks a model by itself (docs/subscriptions-tab.md,
 * "Use on"): a decision or a program's question about a project is asked only on an account that
 * may take that project, tries the next model when the first one's account may not, and never
 * opens around the accounts with none.
 *
 * A bounded check on the real owners: a Codex and a Grok account, every combination of their
 * Use on, and work in either project or in none.
 */

const MODELS = [
  { account: "codex", provider: "openai-codex", id: "gpt-6-luna" },
  { account: "grok", provider: "xai", id: "grok-4.7" },
] as const;
/** Each Use on with the work it may take, typed from the ask: Selected projects takes only its own. */
const USE_ONS: readonly { useOn?: string[]; takes: (string | null)[] }[] = [
  { takes: ["p1", "p2", null] },
  { useOn: ["p1"], takes: ["p1"] },
  { useOn: ["p2"], takes: ["p2"] },
  { useOn: ["p1", "p2"], takes: ["p1", "p2"] },
];
const WORK = [
  { taskId: "task-p1", project: "p1" },
  { taskId: "task-p2", project: "p2" },
  { taskId: "task-none", project: null },
] as const;
/** The runtime no account is behind, which still holds the providers' models. */
const BASE = { getModels: () => [] } as unknown as ModelRuntime;

function home() {
  const db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  const asked: (string | undefined)[] = [];
  let useOns: readonly (typeof USE_ONS)[number][] = [];
  const rows = MODELS.map(({ account, provider }) => ({
    id: account,
    providerId: provider,
    label: account,
    enabled: true,
  }));
  const list = (providerId?: string) =>
    rows.filter((row) => providerId === undefined || row.providerId === providerId);
  const selector = new AccountSelector({
    pool: {
      list,
      pinnedAccount: () => undefined,
      connectedSync: () => true,
      withheldReason: () => undefined,
      markSelected: () => {},
      limitedToSync: (id) => useOns[MODELS.findIndex(({ account }) => account === id)]?.useOn,
    },
    quota: { latest: () => undefined },
    flagshipAccountId: () => null,
    decisions: new DecisionStore(db),
    projectOf: (taskId) => WORK.find((work) => work.taskId === taskId)?.project ?? null,
  });
  const pi = fakeSessionFactory("pi");
  const models = {
    availableModels: () =>
      MODELS.map(({ provider, id }) => ({ provider, id, slot: "low" as const })),
    quotaModels: () => undefined,
    sessions: {
      pi: {
        ...pi,
        open: async (spec: SessionSpec) => {
          asked.push((spec.binding as { accountId?: string }).accountId ?? "no account");
          throw new Error("the stand-in opens no session");
        },
      },
    },
  };
  const shared = {
    paths: { firstmateHomeDir: scratchDir("questions-"), userData: scratchDir("questions-") },
    settings,
    vault: {
      list,
      runtimeFor: async () => BASE,
      connectedSync: () => true,
      piModelRuntimes: () => [],
      renew: async () => false,
    } as never,
    baseRuntime: BASE,
    selectAccount: (taskId: string, provider: string) => selector.selectForSpawn(taskId, provider),
    recordUsage: () => {},
  };
  const { decisions } = startHomeDecisions({
    ...shared,
    standIns: {},
    secrets: { registerBroker: () => {} } as never,
    adapted: { ...models, namedModels: () => [] },
    onNote: () => {},
  });
  const program = startProgramQuestions({ ...shared, models });
  const signal = () => AbortSignal.timeout(5_000);
  return {
    asked,
    limit: (next: typeof useOns) => {
      useOns = next;
    },
    ask: {
      decision: (taskId: string) =>
        decisions.decide(
          { purpose: "kind", use: "kind", taskId },
          { facts: { ask: "Trim the log" } },
          {
            q: {
              type: "choice",
              instructions: "Which kind of work is it?",
              criteria: { fix: "A fix", feature: "A feature" },
              abstain: "unclear",
              version: "q1",
            },
          },
          signal(),
        ),
      program: (taskId: string) =>
        program.answerJson({ purpose: "program", taskId }, "Answer in JSON.", "Ready?", signal()),
    },
  };
}

it("asks a project's question on the first model whose account may take it, and never around the accounts", async () => {
  const at = home();
  let checked = 0;
  for (const codex of USE_ONS)
    for (const grok of USE_ONS)
      for (const { taskId, project } of WORK)
        for (const kind of ["decision", "program"] as const) {
          at.limit([codex, grok]);
          at.asked.length = 0;
          await at.ask[kind](taskId);
          const may = [
            ...(codex.takes.includes(project) ? ["codex"] : []),
            ...(grok.takes.includes(project) ? ["grok"] : []),
          ];
          const context = `${kind} ${taskId} codex:${codex.useOn ?? "all"} grok:${grok.useOn ?? "all"}`;
          expect(at.asked, context).toEqual(may.slice(0, 1));
          checked += 1;
        }
  expect(checked).toBe(4 * 4 * 3 * 2);
});

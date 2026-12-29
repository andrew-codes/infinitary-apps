import { AUTOMATIC_COMPUTER, PLACEMENT_FACTS_SINCE, placementUseOnWait } from "@shared/placement";
import type { WorkShape } from "@shared/routingPolicy";
import type { ComputerSignIns } from "@shared/signIns";
import { expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { facts, pickWorld } from "../../../tests/helpers/automaticPlacementWorld";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import type { WorkDevices } from "../placed/workDevices";
import type { QuotaService } from "../quota/quotaService";
import { ModelSlots } from "../routing/modelSlots";
import { Router } from "../routing/router";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { seedTask } from "../tasks/seedTask";

fakeCrewTimersEachTest();

/**
 * docs/subscriptions-tab.md, "Use on": the wait names the project and is said once, for a task
 * whose computer the app picks as for one whose computer is named. The real placement and the
 * real router answer a real start, with Codex the only placed model and Grok under Not in use,
 * signed in on both computers, and both Codex accounts limited to another project.
 */
const GPT = { provider: "openai-codex", id: "gpt-6.1-terra" };
const GROK = { provider: "xai", id: "grok-4.7" };

const account = (id: string, providerId: string, useOn?: string[]) => ({
  id,
  providerId,
  kind: "subscription_oauth" as const,
  label: id,
  enabled: true,
  connected: true,
  pinned: false,
  createdAt: 1,
  ...(useOn ? { useOn } : {}),
});

it.each<[string, WorkShape]>([
  ["the app's own choice of model", { kind: "fix", kind_source: "firstmate" }],
  ["a premium ask", { kind: "fix", kind_source: "firstmate", premium_ask: true }],
  ["the model named", { kind: "fix", kind_source: "firstmate", override_model_id: GPT.id }],
])(
  "says once that Use on leaves an Automatic task no model, choosing no computer, for %s",
  async (_name, shape) => {
    const db = openInMemoryDatabase();
    const settings = new SettingsStore(db);
    const slots = new ModelSlots({
      settings,
      accounts: () =>
        [GPT, GROK].map((ref) => ({
          accountId: ref.provider,
          accountLabel: ref.provider,
          providerId: ref.provider,
          models: [ref],
        })),
      quotaModels: () => undefined,
    });
    slots.setSlotMembership(`${GPT.provider}/${GPT.id}`, "medium", true);
    let limited = true;
    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: { latestModels: () => undefined, latest: () => undefined } as unknown as QuotaService,
      availableModels: () => [GPT, GROK],
      slots,
      servesProject: (provider) => !limited || provider !== GPT.provider,
    });
    const signIns: ComputerSignIns = {
      providers: [],
      accounts: [account("codex", GPT.provider, ["acme"]), account("grok", GROK.provider)],
      quota: null,
      served: [
        { accountId: "codex", models: [GPT] },
        { accountId: "grok", models: [GROK] },
      ],
    };
    let choose: ReturnType<typeof pickWorld>["placement"]["choose"] | undefined;
    const { supervisor, repos, tasks, events, sessionSpecs } = setup(fakeCrewmate(), {
      automatic: {
        choose: (...asked) => {
          if (!choose) throw new Error("Placement is not built yet.");
          return choose(...asked);
        },
      },
    });
    const w = pickWorld(undefined, {
      tasks,
      router,
      repo: (id) => repos.get(id),
      selectors: () => computerSelectors(() => signIns, { projectOf: () => "ledger" }),
      catalog: () => [GPT, GROK].map((ref) => ({ ...ref, name: ref.id })),
      work: {
        onWorkDevice: () => () => {},
        inReach: () => true,
        version: () => ({ contract: PLACEMENT_FACTS_SINCE }),
        ask: async () => ({ ...facts, physicalComputerId: "b".repeat(64), signIns }),
      } as unknown as WorkDevices,
    });
    choose = w.placement.choose.bind(w.placement);
    try {
      const { repo } = await repos.setup({ kind: "init", name: "ledger" });
      repos.configure(repo.id, { origin: "https://github.com/o/ledger.git" });
      repos.setRunsOn(repo.id, AUTOMATIC_COMPUTER);
      const task = seedTask(tasks, {
        id: "footer",
        title: "Fix the ledger footer",
        repoId: repo.id,
        status: "queued",
        startPolicy: "when-ready",
        shape,
      });
      const said = () =>
        events.flatMap((event) =>
          event.type === "firstmate_note" && event.taskId === task.id ? [event.text] : [],
        );
      const notes = () =>
        tasks.timeline(task.id).flatMap((row) => (row.kind === "note" ? [row.text] : []));

      await supervisor.starts.dispatchQueuedTask(task.id);
      await tick();
      const { words } = placementUseOnWait("ledger");
      expect(tasks.get(task.id)?.shape?.placement_wait?.words).toBe(words);
      expect(said()).toEqual([`"Fix the ledger footer": ${words}`]);
      // The ready sweep compares the same computers again a minute later.
      const noted = notes();
      await supervisor.starts.dispatchQueuedTask(task.id);
      await tick();
      expect(said()).toHaveLength(1);
      expect(notes()).toEqual(noted);
      expect(tasks.get(task.id)?.gate ?? null).toBeNull();
      expect(tasks.get(task.id)?.status).toBe("open");
      expect(sessionSpecs).toEqual([]);

      // With this computer's account allowed the project, the next sweep starts it there; Premium
      // holds no model here, so that ask would wait for its level instead.
      if (shape.premium_ask) return;
      limited = false;
      await supervisor.starts.dispatchQueuedTask(task.id);
      await tick();
      expect(sessionSpecs.map((spec) => spec.model)).toEqual([GPT]);
    } finally {
      w.dispose();
    }
  },
);

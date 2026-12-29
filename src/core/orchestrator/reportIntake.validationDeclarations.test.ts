/**
 * A crewmate's report that records live validation facts keeps every other
 * declaration it makes, as the same report with no validation record does
 * (INF-16748, filed while fixing INF-16745: a report carrying a validation
 * plan, request or effect-state record was taken as validation facts alone,
 * so its waits_on, work_wait, recovery_ways, result, captain_words_from,
 * handed files and check_back were dropped with no refusal).
 *
 * A bounded check: every field the report tool declares, each alone beside
 * a validation plan, driven through the crewmate's own report tool and read
 * back from the record once the turn ends. The table is typed over
 * `ReportDeclaration`, so a field added there fails the typecheck until it
 * has its case here.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileSizeWords } from "@shared/attachments";
import { CREWMATE_TAB_VIA } from "@shared/provenance";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { crewmateHandoverDir } from "../paths";
import { keepHandoverFiles } from "../tasks/handoverFiles";
import type { ReportDeclaration } from "../tasks/taskTurns";
import { seedProject } from "../workspace/seedProject";
import { unknownWaitRefusal } from "./reportIntake";

fakeCrewTimersEachTest();

const HEAD = "a".repeat(40);

const PLAN = {
  kind: "plan" as const,
  previousRevision: 0,
  reason: "The meter's count is read in the launched app.",
  scenarios: [
    {
      id: "count-press",
      source: "the captain's words",
      importance: "required" as const,
      action: "Press the meter eight times",
      expected: "The meter reads 8",
      adverse: "A missed press reads 7",
      environment: "The launched app on this Mac",
      signal: "The meter's count on screen",
      boundary: "A disposable app home",
    },
  ],
};

async function builder() {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: scratchDir("infinitary-meter-"),
    origin: "https://github.com/octo/meter.git",
    delivery: "direct-pr",
  });
  vi.mocked(h.workspace.branchHead).mockResolvedValue(HEAD);
  const { taskId } = await h.supervisor.intake.commission({
    title: "Correct the meter",
    intent: intentOf("make the meter count every press"),
    repoId: "meter",
  });
  await tick();
  const spec = h.specs.at(-1);
  if (!spec?.onReport || !spec.onFollowup) throw new Error("the crewmate's tools are not bound");
  const reportEvent = () => h.tasks.timeline(taskId).findLast((event) => event.kind === "report");
  return {
    ...h,
    crewmate,
    taskId,
    report: spec.onReport,
    followup: spec.onFollowup,
    reportEvent,
  };
}

type Env = Awaited<ReturnType<typeof builder>>;

/** What the report tool declares; `whole` and `captainWords` are the intake's own readings. */
type Field = keyof Omit<ReportDeclaration, "validation" | "whole" | "captainWords">;

type Case = {
  text: string;
  /** The field alone, with whatever the record needs before the report names it. */
  declare: (env: Env) => Promise<ReportDeclaration>;
  /** Where the record keeps it, read after the turn ends. */
  kept: (env: Env, declared: ReportDeclaration) => void;
};

const WORK_WAIT = {
  owner: "the meter's firmware team",
  end: "their next firmware build",
  observation: "The meter drops a press while its firmware debounces.",
  cheapestWay: "Ask the firmware team for the debounce build.",
  outside: true,
};

const RECOVERY_WAY = {
  action: "Save the story",
  approach: "workaround",
  hold: "story",
  evidence: "prepare_change was never called",
  nextFact: "The card goes up",
};

const CASES: Record<Field, Case> = {
  responses: {
    text: "The meter's count is read from its on-screen label.",
    declare: async (env) => {
      await env.supervisor.steer.steerCrewmate(
        env.taskId,
        "Where does the meter's count show?",
        "firstmate",
        { response: { mode: "expected", sourceSession: "firstmate-session" } },
      );
      const request = env.inbox.pendingResponses(env.taskId)[0];
      if (!request) throw new Error("no response was requested");
      return {
        responses: [{ requestId: request.id, responseId: "count-label", status: "answered" }],
      };
    },
    kept: (env, declared) => expect(env.reportEvent()?.data?.responses).toEqual(declared.responses),
  },
  workWait: {
    text: "Planned the count check; it waits for the firmware team's debounce build.",
    declare: async () => ({ workWait: WORK_WAIT }),
    kept: (env) => expect(env.reportEvent()?.data?.workWait).toEqual(WORK_WAIT),
  },
  recoveryWays: {
    text: "Planned the count check; the story is not saved yet.",
    declare: async () => ({ recoveryWays: [RECOVERY_WAY] }),
    kept: (env) => expect(env.reportEvent()?.data?.recoveryWays).toEqual([RECOVERY_WAY]),
  },
  wait: {
    text: "Planned the count check; the captain chooses the press count first.",
    declare: async () => ({ wait: { reason: "The captain chooses how many presses to count." } }),
    kept: (env) =>
      expect(env.reportEvent()?.data?.waitingOnCaptain).toEqual({
        reason: "The captain chooses how many presses to count.",
      }),
  },
  finished: {
    text: "The meter counts every press; the count check is planned for its review.",
    declare: async () => ({ finished: true }),
    kept: (env) => expect(env.reportEvent()?.data?.finished).toBe(true),
  },
  needsFirstmate: {
    text: "Planned the count check; the firmware task must start before it can run.",
    declare: async () => ({
      needsFirstmate: "Start the firmware task so the count check can run.",
    }),
    kept: (env) =>
      expect(env.reportEvent()?.data?.needsFirstmate).toBe(
        "Start the firmware task so the count check can run.",
      ),
  },
  captainWordsFrom: {
    text: "Planned the count check the captain asked for in the Crewmate tab.",
    declare: async (env) => {
      await env.supervisor.steer.steerFromCrewmateTab(env.taskId, "count eight presses, not ten");
      return { captainWordsFrom: CREWMATE_TAB_VIA };
    },
    kept: (env) =>
      expect(env.reportEvent()?.data?.captainWords).toMatchObject({
        from: CREWMATE_TAB_VIA,
        text: "count eight presses, not ten",
      }),
  },
  result: {
    text: "Planned the count check; the meter's count is the result.",
    declare: async () => ({ result: { presses: 8, counted: 8 } }),
    kept: (env) => expect(env.reportEvent()?.data?.result).toEqual({ presses: 8, counted: 8 }),
  },
  files: {
    text: "Planned the count check; the screenshot of the dropped press is attached.",
    declare: async (env) => {
      const picture = join(scratchDir("infinitary-handed-"), "dropped press.png");
      writeFileSync(picture, "a picture of the meter reading 7");
      const kept = await keepHandoverFiles([picture], crewmateHandoverDir(env.paths, env.taskId));
      return { files: kept };
    },
    kept: (env, declared) => {
      const [file] = declared.files ?? [];
      expect(env.reportEvent()?.text).toContain(
        `Files handed on, kept for infinitary-crew-axi steer files_from ${env.tasks.get(env.taskId)?.key}: ${file?.file} (${fileSizeWords(file?.size ?? 0)}).`,
      );
    },
  },
  checkBack: {
    text: "Planned the count check; the app's build is still running.",
    declare: async () => ({ checkBack: { minutes: 20, waitingFor: "the app's build" } }),
    kept: (env) =>
      expect(env.reportEvent()?.data?.checkBack).toMatchObject({ waitingFor: "the app's build" }),
  },
  waitsOn: {
    text: "Planned the count check; it waits on the sensor's calibration.",
    declare: async (env) => {
      env.followup({
        title: "Calibrate the sensor",
        goal: "The meter's press sensor reads every press.",
        why: "The count check needs a calibrated sensor.",
      });
      const sensor = env.tasks.list().find((row) => row.title === "Calibrate the sensor");
      if (!sensor) throw new Error("the follow-up was not filed");
      return { waitsOn: [sensor.key] };
    },
    kept: (env) =>
      expect(env.tasks.graph.blockers(env.taskId).map((task) => task.title)).toEqual([
        "Calibrate the sensor",
      ]),
  },
  stop: {
    text: "Planned the count check; the project's instructions say to ask before running it.",
    declare: async () => ({
      stop: {
        why: "The project's instructions say to ask before a device check.",
        until: "The captain's start.",
      },
    }),
    kept: (env) =>
      expect(
        env.tasks.timeline(env.taskId).findLast((event) => event.data?.crewStop)?.data?.crewStop,
      ).toEqual({
        by: "crewmate",
        why: "The project's instructions say to ask before a device check.",
        until: "The captain's start.",
      }),
  },
};

describe("a report that records validation facts", () => {
  for (const [field, { text, declare, kept }] of Object.entries(CASES)) {
    it(`keeps its ${field} beside a validation plan, with the plan`, async () => {
      const env = await builder();
      const declared = await declare(env);
      const receipt = await env.report(text, undefined, { validation: PLAN, ...declared });
      expect(receipt).toMatch(/^Reported\./);
      expect(receipt).toContain(
        "Validation recorded at scenario revision 1 (evidence revision 0).",
      );
      await endTurn(env.crewmate, env.taskId);
      expect(
        env.tasks.get(env.taskId)?.delivery?.liveValidation?.scenarios.map((row) => row.id),
      ).toEqual(["count-press"]);
      expect(env.reportEvent()?.text).toContain(text);
      kept(env, declared);
    });
  }

  it("records no validation when a declaration beside it is refused, so the same report without it is not refused as stale", async () => {
    const env = await builder();
    await expect(
      Promise.resolve(
        env.report("Planned the count check; it waits on the sensor's calibration.", undefined, {
          validation: PLAN,
          waitsOn: ["INF-999999"],
        }),
      ),
    ).rejects.toThrow(unknownWaitRefusal("INF-999999"));
    expect(env.tasks.get(env.taskId)?.delivery?.liveValidation).toBeUndefined();

    const receipt = await env.report("Planned the count check.", undefined, { validation: PLAN });
    expect(receipt).toMatch(
      /^Validation plan recorded at scenario revision 1 \(evidence revision 0\)\./,
    );
  });
});

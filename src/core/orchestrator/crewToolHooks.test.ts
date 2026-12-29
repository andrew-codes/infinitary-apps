/**
 * What a crewmate's session calls back into the host as `CrewToolHooks`
 * answers it: the sign-in where a project lives and the delivery tools a task
 * is handed, and session events that reach the feed as operational lines.
 * Each case drives a real CrewSupervisor through the crew harness
 * (tests/helpers/crewHarness.ts) and reads what it answers, the cards and the record.
 */

import { join } from "node:path";
import type { Card } from "@shared/cards";
import { forgeRefusedText, forgeSignInTitle, LOCAL_PROJECTS_UNAFFECTED } from "@shared/forges";
import { fixedHoldWords } from "@shared/holds";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  fakeQueuedSteerCrewmate,
  intentOf,
  queuedGuidanceLines,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { backgroundJobReceipt } from "../pi/bashWords";
import { LoadLine } from "../placed/loadLine";
import { UsageStore } from "../storage/usageStore";
import { seedTask } from "../tasks/seedTask";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { QUEUED_GUIDANCE_LINE } from "./crewTurns";

fakeCrewTimersEachTest();

/**
 * The app's own sign-in where projects live (git integration PR 1.2): the
 * one host card when the host refused it, the typed refusal a put-in gets
 * without one, and the crewmate's pair of tools where a change ships.
 */
describe("the sign-in where a project lives", () => {
  it("raises one host card on the host's refusal whose action starts the sign-in in Projects", () => {
    const { supervisor } = setup(fakeCrewmate());
    supervisor.cards.hostCards.addForgeSignInCard(
      "card-forge-github.com",
      "github.com",
      "GitHub",
      2,
    );
    supervisor.cards.hostCards.addForgeSignInCard(
      "card-forge-github.com",
      "github.com",
      "GitHub",
      2,
    );
    const raised = supervisor.cards
      .snapshot()
      .filter((card) => card.id === "card-forge-github.com");
    expect(raised).toHaveLength(1);
    const card = raised[0] as Card;
    expect(card.author).toBe("host");
    // cardService.hostCards.test.ts owns the card's words; this case owns that it goes up once.
    expect(card.title).toBe(forgeSignInTitle("GitHub", true));
    expect(card.body).toContain(forgeRefusedText("GitHub"));
    expect(card.body).toContain("2 pull requests");
    expect(card.body).toContain(LOCAL_PROJECTS_UNAFFECTED);
    expect(supervisor.cardActions.act(card.id, "sign-in").effect).toEqual({
      kind: "open",
      target: "projects",
      signIn: "github.com",
    });
  });

  it("refuses a put-in without the sign-in with its two ways, never a raw 401", async () => {
    const mergePullRequest = vi.fn(async () => ({
      ok: false,
      text: "Cannot merge yet - the checks could not be read.",
      problem: "Not signed in to GitHub (github.com)",
      signIn: { host: "github.com", name: "GitHub", repoId: "repo-1" },
    }));
    const { supervisor, tasks } = setup(fakeCrewmate(), { mergePullRequest });
    seedTask(tasks, {
      id: "signin-merge",
      title: "Ship the fix",
      status: "idle",
      worktreeDir: "/work/signin-merge",
    });
    vi.spyOn(supervisor.facts, "taskDelivery").mockReturnValue("direct-pr");
    const result = await supervisor.settling.settle.settleTaskDetailed(
      "signin-merge",
      "merge-pr",
      undefined,
      undefined,
      "captain",
    );
    expect(result.text).toBe(
      `Cannot merge: Not signed in to GitHub (github.com): merging "Ship the fix" needs the captain's GitHub sign-in, or the project kept on this computer. ${fixedHoldWords("sign-in")}`,
    );
    expect(result.refusal).toMatchObject({
      refused: "not-signed-in",
      task: { id: "signin-merge", title: "Ship the fix" },
      ways: [
        {
          label: "Sign in to GitHub",
          effect: { kind: "open", target: "projects", signIn: "github.com" },
        },
        {
          label: "Keep it on this computer",
          tool: "app_change",
          args: {
            action: "project-settings",
            value: { repoId: "repo-1", changes: { delivery: "local-only" } },
            evidence: "Keep it on this computer",
          },
        },
      ],
    });
    expect(tasks.get("signin-merge")?.status).not.toBe("done");
  });

  it("hands the crewmate open_change and check_change where its task ships a change", async () => {
    const crewmate = fakeCrewmate();
    const openChange = vi.fn(async () => "opened");
    const checkChange = vi.fn(async () => "crew verdict: green");
    const readWorkflow = vi.fn(async () => "workflow log");
    const downloadArtifact = vi.fn(async () => "downloaded ZIP");
    const { supervisor, specs } = setup(crewmate, {
      openChange,
      checkChange,
      readWorkflow,
      downloadArtifact,
    });
    const { taskId } = await supervisor.intake.commission({
      title: "Fix it",
      intent: intentOf("fix the thing"),
    });
    await tick();
    const spec = specs[0];
    expect(await spec?.onOpenChange?.({ title: "t", body: "b" })).toBe("opened");
    expect(await spec?.onCheckChange?.()).toBe("crew verdict: green");
    expect(openChange).toHaveBeenCalledWith(taskId, { title: "t", body: "b" });
    expect(checkChange).toHaveBeenCalledWith(taskId, undefined);
    expect(await spec?.onReadWorkflow?.({ runId: 10, jobId: 20 })).toBe("workflow log");
    expect(readWorkflow).toHaveBeenCalledWith(taskId, { runId: 10, jobId: 20 });
    expect(await spec?.onDownloadArtifact?.({ runId: 10, artifactId: 30 })).toBe("downloaded ZIP");
    expect(downloadArtifact).toHaveBeenCalledWith(taskId, { runId: 10, artifactId: 30 });
  });

  it("gives an answer task evidence tools but neither delivery tool: it ships nothing", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, specs } = setup(crewmate, {
      openChange: vi.fn(async () => "opened"),
      checkChange: vi.fn(async () => "green"),
      readWorkflow: vi.fn(async () => "workflow log"),
      downloadArtifact: vi.fn(async () => "downloaded ZIP"),
      webRead: vi.fn(async () => "page part"),
    });
    await supervisor.intake.commission({
      title: "Read the router",
      intent: {
        goal: "explain the ladder",
        userWords: "how does routing pick a model?",
        constraints: [{ kind: "read-only" }],
      },
    });
    await tick();
    expect(specs[0]?.onOpenChange).toBeUndefined();
    expect(specs[0]?.onCheckChange).toBeUndefined();
    expect(specs[0]?.onReadWorkflow).toBeDefined();
    expect(specs[0]?.onDownloadArtifact).toBeDefined();
    // web_read is an unsafe data reader's alone; every other crewmate keeps its own web reach.
    expect(specs[0]?.onWebRead).toBeUndefined();
  });

  // INF-2146 piece 2: an operation that reads a red workflow run reserves its one
  // rerun on its own record, as alpha 44's fix tasks could not.
  it("gives an operation check_change for a run's diagnosis and rerun, never its pull request reading", async () => {
    const crewmate = fakeCrewmate();
    const checkChange = vi.fn(async () => "pull request reading");
    const { supervisor, specs, tasks } = setup(crewmate, {
      openChange: vi.fn(async () => "opened"),
      checkChange,
      readWorkflow: vi.fn(async () => "workflow log"),
    });
    const { taskId } = await supervisor.intake.commission({
      title: "Rerun the nightly full check's failed Linux journeys",
      intent: {
        goal: "rerun the failed journeys of run 40862271620",
        userWords: "rerun the failed linux journeys on last night's full check",
        constraints: [{ kind: "operation" }],
      },
    });
    await tick();
    const head = "41163dc192c032c622880d19e1ecc3759cf276ad";
    const check = "linux-e2e / journeys (desktop 3/4)";
    // What read_workflow kept of verify run 77's second attempt.
    tasks.delivery.recordChangeEvidence(taskId, {
      ciRepair: {
        failures: [{ headSha: head, checks: ["mac", check] }],
        runs: [{ runId: 40862271620, headSha: head, attempt: 2, failed: ["mac", check] }],
        diagnoses: [],
        repairs: [],
      },
    });
    const spec = specs[0];
    expect(spec?.onOpenChange).toBeUndefined();
    const rerun = { headSha: head, check, evidence: "One rerun of the timed-out journeys shard" };
    expect(await spec?.onCheckChange?.({ rerun })).toBe(
      "Crew check declaration recorded with evidence. No merge was authorized.",
    );
    expect(tasks.get(taskId)?.delivery?.ciRepair?.rerun).toEqual({ ...rerun, runId: 40862271620 });
    expect(await spec?.onCheckChange?.({ pull: 4 })).toContain("ships no change");
    expect(checkChange).not.toHaveBeenCalled();
  });
});

/**
 * The captain's ask (INF-16387's approved plan, part scheduler-switch): with a computer's
 * System resource scheduler off, its crewmate keeps the load command for cancel, so its
 * background jobs' receipts still name how to stop them, and reads none of the line's words.
 */
describe("the load command while a computer's System resource scheduler is off", () => {
  it.each([
    { scheduler: "off", on: false },
    { scheduler: "on", on: true },
  ])("grants the load command with the scheduler $scheduler", async ({ on }) => {
    const folder = scratchDir("hooks-scheduler-");
    const line = new LoadLine({
      stateFile: join(folder, "holds.json"),
      processes: async () => [],
      groupExists: () => false,
    });
    try {
      const granted: Parameters<NonNullable<CrewSupervisorOptions["taskCommands"]>["grant"]>[1][] =
        [];
      const { supervisor, specs } = setup(fakeCrewmate(), {
        load: {
          forTask: (taskId) => line.forTask(taskId),
          available: () => true,
          scheduled: () => on,
        },
        taskCommands: {
          grant: (taskId, tools) => {
            granted.push(tools);
            return {
              env: { INFINITARY_AXI_KEY: `/channel/${taskId}.key` },
              path: ["/app/axi-bin"],
            };
          },
        },
      });
      await supervisor.intake.commission({ title: "Build it", intent: intentOf("build it") });
      await tick();
      const spec = specs[0];
      expect(spec?.load).toBe(true);
      expect(spec?.schedulerOff).toBe(on ? undefined : true);
      expect(granted.at(-1)?.load).toBeDefined();
      // The bash tool takes this flag as its receipt's `stoppable` (`createEventBashTool`).
      expect(backgroundJobReceipt("30d411a0", undefined, spec?.load)).toBe(
        "Still running as background job 30d411a0; you will receive the result when it exits. To stop it early, run `infinitary-load-axi cancel 30d411a0`.",
      );
    } finally {
      line.dispose();
    }
  });
});

describe("operational chatter is feed lines (interaction P0, WI-5)", () => {
  const fmOps = (ops: string[]) => ops.filter((line) => line.startsWith("[fm-op]"));

  it("queued guidance going out as the next turn is a feed line, not a Firstmate wake", async () => {
    const crewmate = fakeQueuedSteerCrewmate();
    const { supervisor, ops, events, tasks } = setup(crewmate);
    const { taskId } = await supervisor.intake.commission({
      title: "Tidy the meter test",
      intent: intentOf("Start"),
    });
    await tick();

    expect(await supervisor.steer.steerCrewmate(taskId, "also cover the reset")).toBe(
      "queued-next-turn",
    );
    crewmate.finishPrompt();
    await tick();

    expect(crewmate.promptCalls.at(-1)).toBe("also cover the reset");
    expect(fmOps(ops)).toEqual([]);
    expect(queuedGuidanceLines(tasks, taskId)).toEqual([
      expect.objectContaining({ kind: "note", feed: true, text: QUEUED_GUIDANCE_LINE }),
    ]);
    expect(events.filter((event) => event.type === "firstmate_note")).toEqual([]);
  });

  it("guidance a cancel leaves undelivered stays on the task's timeline and wakes nobody", async () => {
    const crewmate = fakeQueuedSteerCrewmate();
    const { supervisor, ops, tasks } = setup(crewmate);
    const { taskId } = await supervisor.intake.commission({
      title: "Tidy the meter test",
      intent: intentOf("Start"),
    });
    await tick();

    await supervisor.steer.steerCrewmate(taskId, "stop after the first file");
    // Cancel mid-turn: the lane still holds the steer when the turn ends.
    await supervisor.sessions.interruptCrewmate(taskId, "cancel");
    crewmate.failPrompt("aborted");
    await tick();

    expect(tasks.get(taskId)).toMatchObject({ status: "dropped", closedReason: "cancelled" });
    expect(fmOps(ops)).toEqual([]);
    const note = tasks.timeline(taskId).find((event) => event.kind === "note");
    expect(note).toMatchObject({ feed: true, data: { undelivered: 1 } });
    expect(note?.text).toContain("stop after the first file");
  });

  it("a background job that outlives its task is a feed line, not a Firstmate wake", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, ops, events } = setup(crewmate);
    const { taskId } = await supervisor.intake.commission({
      title: "Tidy the meter test",
      intent: intentOf("Start"),
    });
    await tick();
    await supervisor.sessions.interruptCrewmate(taskId, "cancel");
    crewmate.failPrompt("aborted");
    await tick();

    supervisor.watch.deliverJobResult(
      taskId,
      '[job] background job j1 finished: "pnpm test" exited 0',
    );
    expect(fmOps(ops)).toEqual([]);
    expect(events).toContainEqual({
      type: "firstmate_note",
      text: 'A background job finished after "Tidy the meter test" ended; its output was set aside.',
      taskId: expect.any(String),
    });
  });
});

/**
 * The possible-repetition wake (docs/tool-repetition.md): a crewmate's
 * unchanged failed calls wake the first mate with the newest ledger reading
 * of the crewmate's own requests, read as the home reads it (`homeCrew.ts`).
 */
describe("the possible-repetition wake", () => {
  it("quotes the crewmate's own newest reading, never the action review's row booked under its task after it", async () => {
    const crewmate = fakeCrewmate({
      model: { provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5" },
    });
    let at = Date.UTC(2026, 11, 22, 18, 0);
    const { supervisor, opWakes, db } = setup(crewmate, { usageLedger: { at: () => at } });
    const { taskId } = await supervisor.intake.commission({
      title: "Make the release test pass",
      intent: intentOf("Make the release test pass"),
    });
    await tick();

    const requests: number[] = [];
    for (let sequence = 1; sequence <= 3; sequence++) {
      // The crewmate's request that asks for the shell call...
      requests.push(at);
      crewmate.emit({
        type: "turn_end",
        taskId,
        usage: {
          input: 6,
          output: 212,
          cacheRead: 41_000 + sequence * 400,
          cacheWrite: 380,
          cacheLifetime: "1h",
        },
      });
      // ...the action review of that call, recorded when it answers, before
      // the call runs, as the decision service books it...
      at += 2_000;
      new UsageStore(db).record({
        taskId,
        accountId: "acct_claude",
        model: { provider: CLAUDE_PROVIDER_ID, id: "claude-haiku-5-5" },
        usage: { input: 3, output: 6, cacheRead: 735, cacheWrite: 5_018, cacheLifetime: "5m" },
        question: "action-review",
        at,
      });
      // ...and the call's observation once it ran, with the same failure each time.
      at += 3_000;
      crewmate.emit({
        type: "tool_observation",
        stream: "crewmate.jsonl",
        sequence,
        source: `crewmate.jsonl:call-${sequence}`,
        at,
        fact: {
          kind: "completed",
          callId: `call-${sequence}`,
          toolName: "Bash",
          operation: "pnpm-test-release",
          result: "the same failure",
          failed: true,
        },
      });
      at += 1_000;
    }
    await tick();

    const wakes = opWakes.filter(({ wake }) => wake.facts.kind === "possible-repetition");
    expect(wakes).toHaveLength(1);
    const facts = wakes[0]?.wake.facts;
    if (facts?.kind !== "possible-repetition") throw new Error("No possible-repetition wake");
    expect(facts.notice).toMatchObject({ count: 3, outcome: "failed" });
    expect(facts.usage).toMatchObject({
      at: requests[2],
      input: 6,
      output: 212,
      cache_read: 42_200,
      cache_write: 380,
    });
    expect(wakes[0]?.line).toContain(
      `Latest available usage reading (not a total): ${JSON.stringify(facts.usage)}.`,
    );
  });
});

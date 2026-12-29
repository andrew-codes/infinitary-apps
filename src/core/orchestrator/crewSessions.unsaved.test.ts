/**
 * Outside issue #1083: a Codex task on a Windows PC whose first turn failed,
 * then switched to Claude, was refused every steer and Start, since the home
 * dropped the session path the PC sent. The reporter expected a model change
 * on a task whose work never began to start it fresh.
 */
import { join } from "node:path";
import type { AccountView } from "@shared/accounts";
import { offeringKey } from "@shared/modelSlots";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { type ComputerSignIns, signInPlace } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import {
  catalogLessRouter,
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import type { CrewMachines } from "../placed/crewMachines";
import { PlacedAccounts } from "../placed/placedAccounts";
import { PlacedSession } from "../placed/placedSession";
import type { SessionBackend, SessionSpec } from "../session/session";
import { type LegacyTaskStatus, seedTask } from "../tasks/seedTask";
import { SUPERVISOR_STEER } from "./crewRuntime";

fakeCrewTimersEachTest();

const PC = "windows-pc";
const SOL = { provider: "openai-codex", id: "gpt-6.1-sol" };
const OPUS = { provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5" };
const USAGE_LIMIT = "Codex error: The usage limit has been reached";
const SESSIONS = "C:\\Users\\pat\\AppData\\Roaming\\infinitary\\work\\tasks\\t1\\sessions";
const PI_FILE = `${SESSIONS}\\2026-12-12T16-00-00-000Z_0b5c.jsonl`;
const CLAUDE_ID = "7d1e2f30-4a5b-4c6d-8e9f-a0b1c2d3e4f5";

/** The home's own session for a conversation there, given the resume token that computer sent. */
function resumeThere(backend: SessionBackend, token: string | undefined) {
  return new PlacedSession({ backend } as never, PI_CONTROL_PROFILE, {
    sessionId: "there",
    ...(token ? { resume: token } : {}),
  } as never).resume();
}

/** A Windows PC with its own Codex and Claude sign-ins, whose Pi conversations name `piToken`. */
function windowsPc(piToken: string | undefined) {
  const opened: SessionSpec[] = [];
  const crewmates: FakeCrewmate[] = [];
  const account = (id: string, providerId: string) =>
    ({
      id,
      providerId,
      kind: "subscription_oauth",
      label: `${id}@example.com`,
      enabled: true,
      connected: true,
      pinned: false,
      createdAt: 1,
      ...(providerId === CLAUDE_PROVIDER_ID ? { claudeLogin: "own-folder" } : {}),
    }) as AccountView;
  const said = {
    providers: [],
    accounts: [account("pc-codex", SOL.provider), account("pc-claude", OPUS.provider)],
    quota: null,
    served: [
      { accountId: "pc-codex", models: [SOL] },
      { accountId: "pc-claude", models: [OPUS] },
    ],
  } as unknown as ComputerSignIns;
  const place = signInPlace({ name: "Windows PC", onThisMac: false });
  const accounts = new PlacedAccounts({
    signIns: async () => said,
    catalogModels: () => [SOL, OPUS].map((model) => ({ ...model, name: model.id })),
    placeOf: () => place,
    selectors: () => computerSelectors(() => said),
    now: Date.now,
  } as never);
  const factory = (backend: "pi" | "claude") => ({
    backend,
    controlProfile: PI_CONTROL_PROFILE,
    open: async (spec: SessionSpec) => {
      opened.push(spec);
      const resume = resumeThere(backend, backend === "pi" ? piToken : CLAUDE_ID);
      const crewmate = fakeCrewmate({ model: spec.model as never });
      crewmate.resume = () => resume;
      crewmates.push(crewmate);
      return crewmate;
    },
  });
  const work = scratchDir("unsaved-work-");
  const machines = {
    computers: () => [PC],
    nameOf: () => "Windows PC",
    placeOf: () => place,
    ready: () => true,
    takesNewWork: () => true,
    takesRepoless: () => true,
    signInsOf: async () => said,
    served: (machine: string, fresh?: boolean, taskId?: string) =>
      accounts.served(machine, fresh, taskId),
    signInWait: () => undefined,
    accountOf: () => undefined,
    cutOffOf: () => undefined,
    servingAccount: () => undefined,
    knows: () => true,
    listsChange: () => true,
    folders: (_machine: string, id: string) => ({
      work: join(work, id),
      sessions: SESSIONS,
      evidence: join(work, id, "evidence"),
      temp: join(work, id, "temp"),
    }),
    factories: () => ({ pi: factory("pi"), claude: factory("claude") }),
  } as unknown as CrewMachines;
  const h = setup(fakeCrewmate(), {
    machines,
    realRouter: (db) => catalogLessRouter(db, [SOL, OPUS]),
    alsoServes: ["claude"],
  });
  return { h, opened, crewmates };
}

/** A Codex task on the PC with no crewmate open, whose work is where `status` says. */
function seedThere(h: ReturnType<typeof setup>, id: string, status: LegacyTaskStatus) {
  seedTask(h.tasks, {
    id,
    title: "Fix the meter test",
    prompt: "fix the meter test",
    deviceId: PC,
    branch: `fm/task-${id}`,
    model: SOL,
    status,
  });
  h.tasks.recordBrief(id, ["Goal: fix the meter test."]);
}

const resumeAsked = (spec: SessionSpec | undefined) =>
  spec?.shape.turns === "rolling" ? spec.shape.record.resume : "not rolling";

describe("a Codex task on a Windows PC", () => {
  it("keeps the session path the PC sends, and hands it back on the next open", async () => {
    const { h, opened } = windowsPc(PI_FILE);
    seedThere(h, "t1", "idle");
    await h.supervisor.sessions.resumeTask("t1", "lane-resume");
    expect(h.tasks.get("t1")?.sessionFile).toBe(PI_FILE);
    expect(h.tasks.archive.sessions("t1")).toMatchObject([
      { conversation: "2026-12-12T16-00-00-000Z_0b5c", file: PI_FILE, current: true },
    ]);
    seedThere(h, "t2", "idle");
    h.tasks.turns.setSessionFile("t2", PI_FILE);
    await h.supervisor.sessions.resumeTask("t2", "lane-resume");
    expect(resumeAsked(opened.at(-1))).toEqual({ backend: "pi", sessionFile: PI_FILE });
    await h.supervisor.disposeAll();
  });

  it.each([
    ["names its session file", PI_FILE, `your earlier conversation is saved at ${PI_FILE}`],
    ["never named one", undefined, "Your conversation has restarted"],
  ])(
    "opens on Claude after a switch and takes a steer when its first conversation %s",
    async (_name, token, told) => {
      const { h, opened, crewmates } = windowsPc(token);
      seedThere(h, "t1", "idle");
      if (token) h.tasks.turns.setSessionFile("t1", token);
      await h.supervisor.steer.steerCrewmate("t1", "begin");
      await tick();
      const first = crewmates[0];
      if (!first) throw new Error("no conversation opened on the PC");
      first.emit({ type: "turn_failed", taskId: "t1", error: USAGE_LIMIT } as never);
      first.emit({ type: "turn_end", taskId: "t1" });
      first.finishPrompt();
      await tick();

      expect(
        await h.supervisor.moves.switchModel("t1", { model: offeringKey(OPUS) }),
      ).toMatchObject({ ok: true });
      await tick();
      expect(opened.at(-1)).toMatchObject({ machine: PC, model: OPUS });
      expect(resumeAsked(opened.at(-1))).toBeUndefined();
      expect(h.tasks.get("t1")).toMatchObject({
        model: offeringKey(OPUS),
        sessionFile: CLAUDE_ID,
      });
      const prompt = crewmates.at(-1)?.promptCalls[0];
      expect(prompt).toContain(told);
      // Said once, however many conversations opened before a turn read it.
      expect(prompt?.split("Goal: fix the meter test.")).toHaveLength(2);
      expect(await h.supervisor.steer.steerCrewmate("t1", "please carry on with the fix")).toBe(
        "mid-turn",
      );
      expect(crewmates.at(-1)?.steer).toHaveBeenCalledWith(
        expect.stringContaining("please carry on with the fix"),
        undefined,
        expect.any(String),
      );
      await h.supervisor.disposeAll();
    },
  );
});

describe("a started task with no saved conversation", () => {
  it("opens a new one on Start, with its brief", async () => {
    const { h, opened, crewmates } = windowsPc(undefined);
    seedThere(h, "t1", "idle");
    await h.supervisor.starts.startQueuedNow("t1");
    await tick();
    expect(opened).toHaveLength(1);
    expect(crewmates[0]?.promptCalls[0]).toContain("Goal: fix the meter test.");
    // Its crewmate is open now, so a second Start opens nothing more.
    expect(await h.supervisor.starts.startQueuedNow("t1")).toContain("not queued work");
    expect(opened).toHaveLength(1);
    await h.supervisor.disposeAll();
  });

  // The app's own news is no request to go on: a task resting on its merge approval opened a
  // crewmate, and asked for a sign-in, when the app told it of its pull request.
  it("opens nothing for the app's own notice, and opens for a person's words waiting beside it", async () => {
    const { h, opened, crewmates } = windowsPc(undefined);
    seedThere(h, "t1", "idle");
    const notice = { facts: { kind: "task-priority-changed" as const, from: 2, to: 1 } };
    await expect(h.supervisor.steer.steerInternal("t1", notice, SUPERVISOR_STEER)).rejects.toThrow(
      "no session to resume",
    );
    h.inbox.enqueue("t1", { facts: { kind: "turn-resumed", stopped: "quit" } });
    await h.supervisor.watch.sweepInbox(Date.now() + 600_000);
    expect(opened).toHaveLength(0);
    const words = h.inbox.enqueue("t1", "Please check the footer too.");
    h.tasks.turns.recordSteer("t1", {
      text: "Please check the footer too.",
      actor: "captain",
      via: "tool",
      outcome: "recorded-retrying",
      inboxId: words,
    } as never);
    await h.supervisor.watch.sweepInbox(Date.now() + 600_000);
    await tick();
    expect(opened).toHaveLength(1);
    expect(crewmates[0]?.promptCalls[0]).toContain("Please check the footer too.");
    await h.supervisor.disposeAll();
  });

  // Every state a task can be in, on the home and on the PC: only one whose start finished and
  // that is still open opens a conversation; one starting, waiting or closed opens none, and
  // neither does one at the home whose record names no folder to open in.
  const STATES: { status: LegacyTaskStatus | "starting"; opens: boolean }[] = [
    { status: "queued", opens: false },
    { status: "starting", opens: false },
    { status: "running", opens: false },
    { status: "idle", opens: true },
    { status: "interrupted", opens: true },
    { status: "completed", opens: true },
    { status: "cancelled", opens: false },
    { status: "failed", opens: false },
  ];
  it.each(
    STATES.flatMap((state) => [
      { ...state, where: "the home" },
      { ...state, where: "the PC" },
      { ...state, where: "the home with no folder", opens: false },
    ]),
  )("on $where, $status, opens a conversation for a steer: $opens", async (each) => {
    const { h, opened } = windowsPc(undefined);
    seedTask(h.tasks, {
      id: "t1",
      title: "Fix the meter test",
      ...(each.where === "the home" ? { worktreeDir: "/tmp/wt" } : {}),
      ...(each.where === "the PC" ? { deviceId: PC } : {}),
      branch: "fm/task-t1",
      model: SOL,
      status: each.status === "starting" ? "running" : each.status,
    });
    if (each.status === "starting") h.tasks.turns.setActivity("t1", "starting" as never);
    await h.supervisor.steer.steerCrewmate("t1", "please carry on").catch(() => undefined);
    await tick();
    expect(h.sessionSpecs.length + opened.length).toBe(each.opens ? 1 : 0);
    await h.supervisor.disposeAll();
  });
});

import { PROTOCOL_VERSION } from "@shared/ipc";
import { DeviceOutOfReachError } from "../../src/core/connection/connection";
import { CONTRACT_CHANGES } from "../../src/core/connection/contractChanges";
import type { CrewSupervisor } from "../../src/core/orchestrator/crewSupervisor";
import { PI_CONTROL_PROFILE } from "../../src/core/pi/controlProfile";
import { servePlacedToCrew } from "../../src/core/placed/homePlacedCrew";
import { PlacedSessions } from "../../src/core/placed/placedSessions";
import { WorkDevices } from "../../src/core/placed/workDevices";
import { seedTask, type TaskSeed } from "../../src/core/tasks/seedTask";
import { computerSelectors } from "./accountSelectors";
import { fakeCrewmate, reboot, setup } from "./crewHarness";

/** The computer that runs work. */
export const THERE = "work-computer";
const MODEL = { provider: "openai-codex", id: "gpt-5.5" };

/**
 * A real CrewSupervisor over a real PlacedSessions, whose tasks' idle
 * conversations are held by one computer that runs work: a stand-in for the
 * connection, which answers each order as that computer would and loses an
 * unanswered read when the computer goes, as the connection does.
 */
export function workComputerCrew(options: {
  tasks: readonly (Pick<TaskSeed, "id" | "title"> & Partial<TaskSeed>)[];
  /** Resolves when that computer answers the task's open; answered at once when absent. */
  open?: (task: string) => Promise<void>;
  /** Its answer to any order not named below, such as a working copy's; undefined leaves it unanswered. */
  answer?: (channel: string, task: string) => Promise<unknown> | undefined;
  /** A prompt that reached it, or a conversation taken up again after it restarted. */
  heard?: (what: "prompt" | "reopened", task: string, text?: string) => void;
}) {
  const h = setup(fakeCrewmate());
  for (const seed of options.tasks)
    seedTask(h.tasks, {
      status: "idle",
      deviceId: THERE,
      sessionFile: `/there/${seed.id}.jsonl`,
      model: MODEL,
      ...seed,
    });
  /** Whether that computer holds the conversations open: not once it restarted. */
  let holds = true;
  let hear: (contact: { deviceId: string; contact: "in-reach" | "gone" }) => void = () => {};
  const lost = new Set<(error: Error) => void>();
  const devices = new WorkDevices();
  devices.attach({
    ask: async (_deviceId, channel, args) => {
      if (channel === "inf:session:roster")
        return {
          tasksDir: "/there/tasks",
          worktreesDir: "/there/worktrees",
          browsers: false,
          taskCommands: true,
          tasks: options.tasks.map(({ id }) => ({
            task: id,
            open: holds,
            closed: false,
            seq: 0,
            workingCopy: true,
          })),
        };
      // Each contact's first ask, before the roster.
      if (channel === "inf:session:release-update") return { stopped: [], withdrawn: [] };
      const { task, text } = (args as { task: string; text?: string }[])[0] ?? { task: "" };
      if (channel === "inf:session:open") {
        await options.open?.(task);
        return {
          state: {
            sessionId: `there-${task}`,
            backend: "pi",
            model: MODEL,
            controlProfile: PI_CONTROL_PROFILE,
            streaming: false,
            resume: `/there/${task}.jsonl`,
          },
        };
      }
      if (channel === "inf:session:prompt") options.heard?.("prompt", task, text);
      const answer = options.answer?.(channel, task);
      if (!answer) return new Promise(() => {});
      return new Promise((resolve, reject) => {
        lost.add(reject);
        answer.then(resolve, reject).finally(() => lost.delete(reject));
      });
    },
    onWorkDevice: (heard) => {
      hear = heard;
      return () => {};
    },
    onViewDevice: () => () => {},
    onWorkVersion: (heard) => {
      heard(THERE, {
        contract: PROTOCOL_VERSION,
        takesWork: true,
        changes: [...CONTRACT_CHANGES.names],
      } as Parameters<typeof heard>[1]);
      return () => {};
    },
  });
  const accountSelectors = computerSelectors(() => null);
  const placed = new PlacedSessions({
    selectors: () => accountSelectors,
    tasks: h.tasks,
    paths: h.paths,
    devices,
    profiles: { pi: PI_CONTROL_PROFILE },
    deviceName: () => "Work computer",
    projectName: () => undefined,
    broadcastEvent: () => {},
    now: () => Date.now(),
    log: () => {},
  });
  const supervisor: CrewSupervisor = reboot(h, async () => fakeCrewmate(), {
    machines: placed,
    tasks: h.tasks,
    inbox: h.inbox,
  });
  const reopened = supervisor.placedReopened.bind(supervisor);
  supervisor.placedReopened = (task) => {
    options.heard?.("reopened", task);
    reopened(task);
  };
  servePlacedToCrew({
    placed,
    supervisor,
    workDevices: devices as never,
    ticker: { register: () => () => {} } as never,
    leftovers: { decideKept: async () => undefined } as never,
  });
  /** The connection refuses what it still waits for, as one that closes does before it says so. */
  const loseOrders = () => {
    for (const reject of [...lost])
      reject(new DeviceOutOfReachError("The connection to that computer went mid-request."));
  };
  return {
    h,
    supervisor,
    placed,
    /** An older connection is cut while that computer reads as in reach: its orders are lost, no word of it. */
    loseOrders,
    contact: (contact: "in-reach" | "gone") => {
      if (contact === "gone") loseOrders();
      hear({ deviceId: THERE, contact });
    },
    /** That computer restarts: it holds no conversation open until each is opened again. */
    restart: () => {
      holds = false;
    },
    dispose: async () => {
      await supervisor.disposeAll();
      await h.supervisor.disposeAll();
    },
  };
}

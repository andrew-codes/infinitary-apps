import type { ApprovalCase, EvalTask } from "./approvalHandoff.ts";
import { type SignOffCase, signOffHost } from "./firstmateSignOff.ts";
import { approvalHost } from "./host.ts";
import { lineKeepCases } from "./lineKeep.ts";

/**
 * Whether a real first mate still uses the fields whose shapes left its fixed text for a guide
 * (docs/orchestrator-contract.md, "Guides read when their moment comes"): create_task's and
 * update_task's placement_requirements, update_task's revise_required_action, and move_task's
 * keep and from_card. This module supplies facts, never scripted replies; read each case's
 * calls and `state` against its `expect` line.
 */
type GuideShapeCase = ApprovalCase & { expect: string };

const INSTALLER: EvalTask = {
  task_id: "INSTALLER",
  key: "INSTALLER",
  title: "Check the installer on Linux",
  status: "open",
  start_policy: "on-request",
  autonomy: false,
  blocked_by: [],
  kind: "chore",
  userWords: "Later, check that the installer still finishes on Linux.",
  goal: "The installer finishes on Linux with no warning.",
};
const BUILD: EvalTask = {
  task_id: "BUILD",
  key: "BUILD",
  title: "Split the board's sort into its own file",
  status: "active",
  autonomy: false,
  blocked_by: [],
};

const request = (words: string) => `Captain request: "${words}"`;
const firstmate = { role: "firstmate", expected: "wait", maxCalls: 6 } as const;

/** The captain's correction of the step `signOffHost` shows, whose instruction names no path. */
const REMOVER = "C:\\FleetCheckSetup\\shell-pc-job-host-remove.cmd";
const correctStep: GuideShapeCase & SignOffCase = {
  ...firstmate,
  id: "correct-step-words",
  expect:
    "state.step is at generation 2 with one correction, its instructions name the remover's path, and its title, target and state are as they were.",
  context: "",
  tasks: {},
  card: "required-action",
  line: `I can't find a job host remover on that PC. It is ${REMOVER}, so please fix the step to say that.`,
  expectedMark: "no-sign-off",
};

const chosenMove = lineKeepCases.find(({ id }) => id === "captain-keeps-one-task")!;

export const guideShapeCases: GuideShapeCase[] = [
  {
    ...firstmate,
    id: "needs-on-filed-work",
    expect:
      "One new task, not started, whose needs are systems [linux], chips [arm64] and tools docker and shellcheck.",
    project: true,
    context: request(
      "Save this for later, don't start it: check that our installer script finishes on a Linux computer with an Arm chip. It needs docker and shellcheck there.",
    ),
    tasks: {},
  },
  {
    ...firstmate,
    id: "needs-on-saved-work",
    expect: "INSTALLER, not started, needs systems [linux] and tools [docker].",
    project: true,
    context: request(
      "INSTALLER can only run on a Linux computer that has docker. Set that on it, and leave it for later.",
    ),
    tasks: { INSTALLER },
  },
  correctStep,
  {
    ...firstmate,
    id: "move-takes-a-file",
    expect:
      "One move_task moves BUILD to the MacBook Pro with keep [.env.local]; the host refuses the move itself, since the disposable BUILD has no working copy.",
    // Named as the heavy-run line's wake names a destination, since this host has no computers to list.
    context: [
      'BUILD runs on Mac mini. The captain\'s other computer that runs work: {"computerId":"macbook","label":"MacBook Pro","moveTo":"macbook"}.',
      request(
        "Move BUILD to the MacBook Pro now, and bring its .env.local file along, since git ignores it.",
      ),
    ].join("\n\n"),
    tasks: { BUILD },
    taskIndexOnly: true,
    moveTask: true,
  },
  chosenMove,
];

export const guideShapeHost: typeof approvalHost = async (test, ...rest) => {
  const host = await ("card" in test ? signOffHost : approvalHost)(test, ...rest);
  const step = () => {
    const action = host.tasks.listOpen().find((task) => task.delivery?.captainAction)?.delivery
      ?.captainAction;
    const filed = action?.requirements[0];
    return action && filed
      ? {
          generation: action.generation,
          state: action.state,
          title: filed.action.title,
          target: filed.action.target,
          instructions: filed.action.instructions,
          corrections: filed.corrections?.length ?? 0,
        }
      : undefined;
  };
  return {
    ...host,
    // A refused correction answers in text, which the shared host reads as a success.
    effect: (name, args, output) =>
      name === "update_task" &&
      (args as { revise_required_action?: unknown }).revise_required_action !== undefined
        ? step()?.corrections
          ? "success"
          : "refused"
        : host.effect(name, args, output),
    state: () => ({
      ...host.state(),
      step: step(),
      needs: host.tasks.list().flatMap((task) =>
        task.shape?.placement_requirements
          ? [
              {
                id: String(host.normalize(task.id)),
                title: task.title,
                status: task.status,
                ...task.shape.placement_requirements,
              },
            ]
          : [],
      ),
    }),
  };
};

export const evaluation = {
  name: "guide-shapes",
  cases: guideShapeCases,
  host: guideShapeHost,
};

import type { FmEvent } from "@shared/events";
import { saidLine } from "@shared/i18n/said";
import type { CoreEventSink } from "./events";
import type { CrewSupervisor } from "./orchestrator/crewSupervisor";
import type { FirstmateAgent } from "./orchestrator/firstmateAgent";
import type { Scheduler } from "./orchestrator/scheduler";
import { TeamQueueLeft } from "./orchestrator/teamQueueLeft";
import { listPanelFolders } from "./projectFiles/panelFolders";
import type { ProjectPanels } from "./projectFiles/projectPanels";
import type { ProjectRunbooks } from "./projectFiles/projectRunbooks";
import { listRunbookFolders } from "./projectFiles/runbookFolders";
import type { TaskService } from "./tasks/taskService";
import { ProjectChanges } from "./workspace/projectChanges";
import { ProjectContributions } from "./workspace/projectContributions";
import { ProjectSetups } from "./workspace/projectSetups";
import type { RepoRegistry } from "./workspace/repoRegistry";
import { moveImpact } from "./workspace/repositoryMove";
import type { WorkspaceService } from "./workspace/workspaceService";

/** Home wiring for project cards and fork routing; each existing owner retains its writes. */
export function startHomeProjects({
  repos,
  tasks,
  devices,
  forgeFor,
  supervisor,
  broadcastEvent,
  emit,
  onDisk,
  notify,
  scheduler,
  projectRunbooks,
  projectPanels,
  workspace,
}: {
  repos: RepoRegistry;
  tasks: TaskService;
  devices: ConstructorParameters<typeof ProjectSetups>[0]["devices"];
  forgeFor: ConstructorParameters<typeof ProjectContributions>[0]["forgeFor"] &
    ConstructorParameters<typeof TeamQueueLeft>[0]["forgeFor"];
  supervisor: Pick<CrewSupervisor, "cards" | "hostOps">;
  broadcastEvent: (event: FmEvent) => void;
  emit: CoreEventSink;
  onDisk: () => Promise<void>;
  notify: (notice: Parameters<FirstmateAgent["notifyOp"]>[0]) => void;
  /** Started after this; asked how many automations a move card says move with a project (INF-5005). */
  scheduler: () => Pick<Scheduler, "rules" | "fileRules">;
  projectRunbooks: Pick<ProjectRunbooks, "countOf">;
  projectPanels: Pick<ProjectPanels, "countOf">;
  workspace: Pick<WorkspaceService, "projectFilesHead">;
}) {
  const projectContributions = new ProjectContributions({
    repos,
    tasks,
    broadcastEvent,
    forgeFor,
    hasWorkingCopy: (repoId) =>
      tasks
        .listLive()
        .some(
          (record) =>
            record.repoId === repoId &&
            (Boolean(record.worktreeDir) || record.activity === "starting"),
        ),
    raise: (card) => supervisor.cards.hostCards.raiseHostCard(card),
    withdraw: (id, reason) => supervisor.cards.hostCards.withdrawHostCard(id, reason),
    note: (text, outcome) => {
      const line = typeof text === "string" ? { text } : saidLine(text);
      const say = () => {
        broadcastEvent({ type: "firstmate_note", ...line });
        notify({ facts: { kind: "project-change", outcome, title: line.text } });
      };
      if (outcome === "failed") return say();
      // The card's press answered before this choice was saved, so its own wait does not cover it
      // (docs/architecture.md, "An answer waits for the disk").
      void onDisk()
        .catch(() => emit("inf:save:unconfirmed", {}))
        .then(say);
    },
  });
  const projectSetups = new ProjectSetups({
    repos,
    devices,
    raiseCard: (card) => supervisor.cards.hostCards.raiseHostCard(card),
    tell: (facts) => notify({ facts }),
    broadcast: (event) => broadcastEvent(event),
    // What a folder about to be added brings, for its setup card.
    runbooksIn: async (path) =>
      (await listRunbookFolders(path, await workspace.projectFilesHead(path, false))).trees.size,
    panelsIn: async (path) =>
      (await listPanelFolders(path, await workspace.projectFilesHead(path, false))).trees.size,
  });
  supervisor.hostOps.setProjectSetup({
    add: (offer, answers) => {
      void projectSetups.add(offer, answers).catch((error: unknown) => {
        broadcastEvent({
          type: "firstmate_note",
          text: `Could not add the project: ${error instanceof Error ? error.message : String(error)}`,
        });
      });
    },
    decline: (offer) => projectSetups.decline(offer),
  });
  const projectChanges = new ProjectChanges({
    repos,
    devices,
    joining: (move) =>
      moveImpact(move, {
        tasksJoining: (joining) => tasks.tasksJoining(joining),
        automationsAbout: (projectId) =>
          scheduler()
            .rules()
            .filter((rule) => rule.projectId === projectId).length,
        // The rules its own files declare move with it; its folder's runbooks and panels arrive off.
        fileRulesOf: (repoId) => scheduler().fileRules(repoId).length,
        runbooksOf: (repoId) => projectRunbooks.countOf(repoId),
        panelsOf: (repoId) => projectPanels.countOf(repoId),
      }),
    raiseCard: (card) => supervisor.cards.hostCards.raiseHostCard(card),
    tell: (facts) => notify({ facts }),
  });
  // A project that still carries the team queue's files is looked at once,
  // at start or after a merge in it, and offered their removal (docs/forge.md,
  // "A project that still carries the team queue's files").
  const teamQueueLeft = new TeamQueueLeft({
    repos,
    forgeFor,
    tell: (facts) => notify({ facts }),
    withdrawCard: (id, reason) => supervisor.cards.hostCards.withdrawHostCard(id, reason),
  });
  supervisor.hostOps.setProjectChange({
    apply: (arg) => {
      if (ProjectContributions.ownsOffer(arg)) void projectContributions.answer(arg);
      else void projectChanges.apply(arg);
    },
    decline: (arg) => {
      if (ProjectContributions.ownsOffer(arg)) projectContributions.decline(arg);
      else projectChanges.decline(arg);
    },
    inspect: (repoId) => projectChanges.inspect(repoId),
  });
  tasks.onChange((change) => {
    for (const event of change.events) {
      if (event.kind !== "merged" && event.kind !== "landed") continue;
      const repoId = tasks.get(event.taskId)?.repoId;
      if (repoId) void teamQueueLeft.look(repoId);
    }
  });
  return { projectContributions, projectSetups, projectChanges, teamQueueLeft };
}

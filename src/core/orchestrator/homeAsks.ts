import { type DeviceView, deviceRunsWork } from "@shared/devices";
import type { FmEvent } from "@shared/events";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { starterBuild } from "../devices/sourceArchive";
import type { WorkDevices } from "../placed/workDevices";
import { readSelfSourceIdentity } from "../selfSource/resolve";
import { ReleaseFacts } from "../tasks/releaseFacts";
import type { TaskProtocol } from "../tasks/taskProtocol";
import type { TaskService } from "../tasks/taskService";
import type { StarterSession } from "../update/devStarter";
import type { TagReader } from "../workspace/tagReader";
import { AskBoard } from "./askBoard";
import type { AskEnding } from "./askEnding";
import { TAG_LOOK_MS } from "./tagWaits";
import type { Ticker } from "./ticker";

/**
 * The home's Your asks (docs/task-board.md, "Your asks"): the read and the
 * release facts it carries, read again on the tag waits' cadence and with
 * the same tag reader, so one listing of a project's tags serves both.
 */
export function startHomeAsks(options: {
  tasks: TaskService;
  taskProtocol: Pick<TaskProtocol, "boardRead" | "viewsOf">;
  supervisor: {
    askEnding: Pick<AskEnding, "ownWorkOf">;
    inPlaceWork: { tagWaits: { reader: Pick<TagReader, "firstTag" | "firstHoldingAt"> } };
  };
  repos: { get(id: string): { path: string } | undefined };
  /** Where the home's source index is, which names the commit it runs. */
  sourceLocation: Parameters<typeof readSelfSourceIdentity>[0];
  /** The clean copy a development run started from, when it named one. */
  starter: StarterSession | null;
  devices: { list(): readonly DeviceView[] };
  work: Pick<WorkDevices, "version">;
  ticker: Pick<Ticker, "register" | "now">;
  broadcast: (event: FmEvent) => void;
}): { board: AskBoard; facts: ReleaseFacts; stop: () => void } {
  const { sourceLocation, starter, supervisor } = options;
  const homeBuild = () => {
    const identity = readSelfSourceIdentity(sourceLocation);
    return {
      version: identity.version ?? sourceLocation.version,
      commit: identity.commit,
      ...(starter ? { build: starterBuild(starter) } : {}),
    };
  };
  // Read once: the running build never changes under it.
  let home: ReturnType<typeof homeBuild> | undefined;
  const facts = new ReleaseFacts({
    tags: supervisor.inPlaceWork.tagWaits.reader,
    builds: () => {
      home ??= homeBuild();
      return {
        home: {
          contract: PROTOCOL_VERSION,
          app: home.version,
          ...(home.build ? { build: home.build } : {}),
          version: home.version,
          commit: home.commit,
        },
        computers: options.devices.list().flatMap((device) => {
          if (!deviceRunsWork(device.kind) || device.onThisMac) return [];
          const said = options.work.version(device.id);
          if (!said) return [];
          return [
            {
              name: device.name,
              side: {
                contract: said.contract,
                ...(said.app !== undefined ? { app: said.app } : {}),
                ...(said.build ? { build: said.build } : {}),
              },
            },
          ];
        }),
      };
    },
    changed: () => void board.refresh(),
  });
  const board: AskBoard = new AskBoard({
    tasks: options.tasks,
    ending: supervisor.askEnding,
    board: () => options.taskProtocol.boardRead(),
    views: (ids) => options.taskProtocol.viewsOf(ids),
    facts,
    // A folder that is gone answers no facts: git cannot read it (`ReleaseFacts`).
    folder: (repoId) => options.repos.get(repoId)?.path,
    now: options.ticker.now,
    moved: (seq) => options.broadcast({ type: "task_asks", seq }),
    later: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  });
  const unregister = options.ticker.register("ask-releases", TAG_LOOK_MS, () => facts.look());
  return {
    board,
    facts,
    stop: () => {
      unregister();
      board.dispose();
    },
  };
}

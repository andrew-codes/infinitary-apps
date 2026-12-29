import { type DeviceView, deviceRunsWork } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { failureLine } from "@shared/i18n/saidError";
import type { CoreInvokeChannel, InvokeRequest, InvokeResponse } from "@shared/ipc";
import {
  SET_ASIDE_ORDER,
  type SetAsideAnswer,
  type SetAsideRemove,
  type SetAsideThere,
  type SetAsideView,
  setAsideOrders,
} from "@shared/setAside";
import { DeviceOutOfReachError } from "../connection/connection";
import { contractChange, listsChange } from "../connection/contractChanges";
import type { CoreServices } from "../coreServices";
import type { AppPaths } from "../paths";
import type { WorkDevices } from "../placed/workDevices";
import type { WorkspaceService } from "../workspace/workspaceService";
import { SetAsideFolders } from "./setAside";

/** Computers that list and remove what a move set aside there (`set-aside-records.md`). */
const SET_ASIDE_RECORDS = contractChange("set-aside-records");

/** How long the row waits for one computer's answer, past that computer's own wait for its sizes; a later read asks it again. */
const ANSWER_WAIT_MS = 10_000;

/** One computer whose folders the row lists and removes the same way. */
type Place = {
  on: Pick<SetAsideView[number], "deviceId" | "computer">;
  list(): Promise<SetAsideThere[]>;
  /** Removes one folder there; answers why something in it could not be deleted, if it did not all go. */
  remove(move: string): Promise<string | undefined>;
};

/** Settings → General's row of what moves set aside, over every computer in reach. */
export type SetAsideControl = {
  view(): Promise<SetAsideView>;
  /**
   * Removes one folder for good on its computer; refused while something
   * still needs it, and throws what could not be deleted, naming the
   * computer, once the rest is gone.
   */
  remove(folder: SetAsideRemove): Promise<SetAsideView>;
};

/** The folders on the first mate's own computer and on each computer in reach, under one control (docs/devices.md, "What a move set aside"). */
export function homeSetAside({
  paths,
  devices,
  homeName,
  workDevices,
  workspace,
}: {
  paths: Pick<AppPaths, "userData" | "worktreeTrashDir">;
  devices: {
    list(): readonly Pick<DeviceView, "id" | "kind" | "name">[];
    takeOver(): string | null;
  };
  homeName: () => string;
  workDevices: Pick<WorkDevices, "ask" | "inReach" | "version">;
  workspace: Pick<WorkspaceService, "deleteInBackground">;
}): SetAsideControl {
  const folders = new SetAsideFolders({
    homeData: paths.userData,
    trashDir: paths.worktreeTrashDir,
    deleteInBackground: (dir) => workspace.deleteInBackground(dir),
    takeOver: () => devices.takeOver(),
    homeKey: () => null,
  });
  const ask = async (deviceId: string, remove?: string): Promise<SetAsideAnswer> =>
    setAsideOrders[SET_ASIDE_ORDER].response.parse(
      await workDevices.ask(deviceId, SET_ASIDE_ORDER, [remove === undefined ? {} : { remove }]),
    );
  const askInTime = async (deviceId: string): Promise<SetAsideThere[]> => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<SetAsideThere[]>((resolve) => {
      timer = setTimeout(() => resolve([]), ANSWER_WAIT_MS);
    });
    const asked = ask(deviceId).then(
      ({ folders: there }) => there,
      (caught: unknown) => {
        console.warn("[devices] a computer did not say what moves set aside there:", caught);
        return [];
      },
    );
    return Promise.race([asked, late]).finally(() => clearTimeout(timer));
  };
  /** Each computer that can answer now, by the id a folder of it names: none for the first mate's own. */
  const places = (): Map<string | undefined, Place> =>
    new Map<string | undefined, Place>([
      [
        undefined,
        {
          on: { computer: homeName() },
          list: () => folders.list(),
          remove: async (move) => {
            const [refusal] = await folders.remove(move);
            return refusal === undefined ? undefined : failureLine(refusal).text;
          },
        },
      ],
      ...devices
        .list()
        .filter(
          ({ id, kind }) =>
            deviceRunsWork(kind) &&
            workDevices.inReach(id) &&
            listsChange(workDevices.version(id)?.changes, SET_ASIDE_RECORDS),
        )
        .map(({ id, name }): [string, Place] => [
          id,
          {
            on: { deviceId: id, computer: name },
            list: () => askInTime(id),
            remove: async (move) => (await ask(id, move)).refused,
          },
        ]),
    ]);
  const view = async (): Promise<SetAsideView> => {
    const found = [...places().values()].map(async ({ on, list }) =>
      (await list()).map((folder) => ({ ...folder, ...on })),
    );
    return (await Promise.all(found)).flat();
  };
  return {
    view,
    remove: async ({ deviceId, move }) => {
      const place = places().get(deviceId);
      if (!place) throw new DeviceOutOfReachError();
      const reason = await place.remove(move);
      if (reason !== undefined)
        throw new Error(
          m.settingsGeneralKeptFilesRefusedOn({ computer: place.on.computer, reason }),
        );
      return view();
    },
  };
}

type SetAsideHandlers = {
  [C in Extract<CoreInvokeChannel, `inf:retention:set-aside:${string}`>]: (
    ...args: InvokeRequest<C>
  ) => Promise<InvokeResponse<C>>;
};

/** Settings → General's requests about what moves set aside. */
export function setAsideHandlers(
  services: Pick<
    CoreServices,
    "devices" | "ownComputerName" | "paths" | "workDevices" | "workspace"
  >,
): SetAsideHandlers {
  // One control for the app's run keeps each folder's measured size. It is made at the first
  // request, since the dispatcher reads its services only as requests need them.
  let made: SetAsideControl | undefined;
  const control = () => {
    made ??= homeSetAside({
      paths: services.paths,
      devices: services.devices,
      homeName: () => services.devices.names.own() ?? services.ownComputerName,
      workDevices: services.workDevices,
      workspace: services.workspace,
    });
    return made;
  };
  return {
    "inf:retention:set-aside:get": () => control().view(),
    "inf:retention:set-aside:remove": (folder) => control().remove(folder),
  };
}

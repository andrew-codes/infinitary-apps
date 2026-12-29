import type { DeviceView } from "@shared/devices";
import { deviceLabel, deviceRunsWork } from "@shared/devices";
import { type PrivacyWait, STOP_WAITING_ORDER, stopWaitingOrders } from "@shared/load";
import type { MacPrompt, MacQuestion } from "@shared/macosQuestions";
import { RESOURCE_READ_TIMEOUT_MS } from "@shared/resources";
import { askedFromAView, askingView, askingViewLists } from "../askedFromAView";
import { contractChange, listsChange } from "../connection/contractChanges";
import type { ComputerLoads } from "../placed/computerLoads";
import type { WorkDevices } from "../placed/workDevices";
import type { RunningQuestionWatch } from "../privacy/questionWatch";
import type { TaskRecord } from "../storage/taskRecords";
import { screenSharingAddressOf } from "./screenSharing";

/** A Mac's questions in its load reading, and the order that ends a waiting program (`load-privacy-waits.md`). */
export const LOAD_PRIVACY_WAITS = contractChange("load-privacy-waits");

type Device = Pick<DeviceView, "id" | "kind" | "name" | "remoteLogin" | "onThisMac"> & DeviceView;

/**
 * What a window shows and does about a question macOS asks on the home or on
 * a Mac that runs work (docs/macos-privacy.md, "In the window"). It reads what
 * each computer last said, and the computer that holds a program is the one
 * that checks and ends it.
 */
export class MacQuestions {
  constructor(
    private readonly options: {
      /** This computer's own watch; absent where macOS keeps no log. */
      here: RunningQuestionWatch | undefined;
      ownLabel: () => string;
      devices: () => readonly Device[];
      loads: Pick<ComputerLoads, "read" | "refresh">;
      work: Pick<WorkDevices, "ask" | "inReach" | "version">;
      livePeer: (deviceId: string) => string | undefined;
      task: (taskId: string) => Pick<TaskRecord, "status" | "deviceId"> | undefined;
      /** Reads every computer again, so a task's line follows what a stop changed. */
      read: () => void;
      timeoutMs?: number;
    },
  ) {}

  forTask(taskId: string): MacPrompt | null {
    const task = this.options.task(taskId);
    if (task?.status !== "active") return null;
    const computerId = task.deviceId || null;
    const wait = this.waits(computerId).find(
      (each) => each.taskId === taskId && each.state === "waiting",
    );
    if (!wait) return null;
    // An older window's one sentence names other apps' data and the home's own screen.
    if (askedFromAView() && !askingViewLists(LOAD_PRIVACY_WAITS))
      return computerId === null && wait.question === "app-data"
        ? { computer: this.options.ownLabel(), token: wait.id }
        : null;
    return { ...this.named(computerId, wait), token: wait.id };
  }

  /** Each Mac whose question still stands, once, also when the program it held has ended. */
  standing(): MacQuestion[] {
    const computers = [
      null,
      ...this.options
        .devices()
        .filter((device) => deviceRunsWork(device.kind))
        .map((device) => device.id),
    ];
    return computers.flatMap((computerId) => {
      const waits = this.waits(computerId);
      const wait =
        waits.find((each) => each.standing) ?? waits.find((each) => each.state === "waiting");
      return wait ? [this.named(computerId, wait)] : [];
    });
  }

  async stop(taskId: string, token: string): Promise<boolean> {
    const task = this.options.task(taskId);
    if (task?.status !== "active") return false;
    const { deviceId } = task;
    const stopped = deviceId
      ? await this.stopThere(deviceId, taskId, token)
      : ((await this.options.here?.stopCommand(taskId, token)) ?? false);
    if (stopped) this.options.read();
    return stopped;
  }

  /** The address this home holds for a Mac that runs work, for a window on another Mac. */
  screenAddress(computerId: string): string | null {
    const device = this.options.devices().find((each) => each.id === computerId);
    if (!device || !deviceRunsWork(device.kind) || askingView() === computerId) return null;
    const live = this.options.work.inReach(computerId)
      ? this.options.livePeer(computerId)
      : undefined;
    return screenSharingAddressOf(device, live);
  }

  private async stopThere(computerId: string, taskId: string, token: string): Promise<boolean> {
    const { work, loads } = this.options;
    if (
      !work.inReach(computerId) ||
      !listsChange(work.version(computerId)?.changes, LOAD_PRIVACY_WAITS)
    )
      return false;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const answer = await Promise.race([
      work.ask(computerId, STOP_WAITING_ORDER, [taskId, token]),
      new Promise<false>((done) => {
        limit = setTimeout(() => done(false), this.options.timeoutMs ?? RESOURCE_READ_TIMEOUT_MS);
      }),
    ]).finally(() => clearTimeout(limit));
    const stopped = stopWaitingOrders[STOP_WAITING_ORDER].response.parse(answer);
    // The window reads the question again right after this answer.
    if (stopped) await loads.refresh(computerId, true);
    return stopped;
  }

  private named(computerId: string | null, { question, program }: PrivacyWait): MacQuestion {
    if (computerId === null) return { computer: this.options.ownLabel(), question, program };
    const device = this.options.devices().find((each) => each.id === computerId);
    return {
      computer: device ? deviceLabel(device) : computerId,
      question,
      program,
      computerId,
      ...(this.screenAddress(computerId) ? { screenSharing: true as const } : {}),
    };
  }

  private waits(computerId: string | null): readonly PrivacyWait[] {
    if (computerId === null) return this.options.here?.reading() ?? [];
    return (
      (this.options.work.inReach(computerId) &&
        this.options.loads.read(computerId)?.privacyWaits) ||
      []
    );
  }
}

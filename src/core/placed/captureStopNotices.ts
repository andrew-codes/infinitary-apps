import { CAPTURE_DEVICES, type CaptureDevice, isCaptureDevice } from "@shared/captureDevices";
import { said, saidLine } from "@shared/i18n/said";
import type { ComputerResourcesView } from "@shared/resources";
import type { TypedWake } from "../orchestrator/wakes";

const ONCE_PREFIX = "capture-stopped:";

export type CaptureStopFacts = {
  kind: "capture-stopped";
  /** The Mac whose app stopped the program, as the captain names it. */
  label: string;
  device: CaptureDevice;
  /** Empty when macOS named no file. */
  program: string;
};

type Line = ReturnType<typeof saidLine>;

/**
 * Names each program a Mac's app stopped for opening a device
 * (docs/macos-privacy.md, "A crewmate's program, the microphone and the camera"): one
 * Activity line on its task and one wake to its crewmate, or one line in the
 * general Activity when no open task owns it, so no stop goes unnamed.
 */
export class CaptureStopNotices {
  private readonly told = new Set<string>();

  constructor(
    private readonly options: {
      /** Whether the task is open or active, so a crewmate can hear it. */
      open: (taskId: string) => boolean;
      /** Records the once-name on the task's lane, or on none (""); false when it was already there. */
      recordOnce: (taskId: string, once: string) => boolean;
      activity: (taskId: string, line: Line) => void;
      general: (line: Line) => void;
      steer: ((taskId: string, wake: TypedWake) => unknown) | undefined;
    },
  ) {}

  observe(view: ComputerResourcesView): void {
    for (const { computerId, label, load } of view.computers) {
      for (const { id, taskId, device, program } of load?.captureStops ?? []) {
        const once = `${ONCE_PREFIX}${computerId ?? "home"}:${id}`;
        // A newer computer may watch a device this build has no words for.
        if (this.told.has(once) || !isCaptureDevice(device)) continue;
        this.told.add(once);
        const owner = taskId !== undefined && this.options.open(taskId) ? taskId : undefined;
        if (!this.options.recordOnce(owner ?? "", once)) continue;
        const words = CAPTURE_DEVICES[device];
        const line = saidLine(program ? said(words.stopped, { program }) : said(words.stoppedAny));
        if (owner === undefined) {
          this.options.general(line);
          continue;
        }
        this.options.activity(owner, line);
        const facts: CaptureStopFacts = { kind: "capture-stopped", label, device, program };
        this.options.steer?.(owner, { facts });
      }
    }
  }
}

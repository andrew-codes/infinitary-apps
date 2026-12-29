import { onLocalNetwork } from "@core/connection/addresses";
import { JoinedHome } from "@core/devices/joinedHome";
import { folderHolder } from "@core/helper/lock";
import { type DeviceWorkSetup, WORK_REACH_GRACE_MS, type WorkSetupReport } from "@shared/workSetup";

/** What a window its home refused says of the work beside it. */
export type WorkHereReading = {
  /** That work runs here and its home told it that it may take work. */
  takesWork?: true;
  workSetup?: DeviceWorkSetup;
};

/** How often the work folder is read again: its run starts and hears its home with no word to the window. */
const WORK_HERE_LOOK_MS = 1_000;

/**
 * This computer's own work, as a window its home refused for Can control
 * being off reads it (docs/view.md, "A computer that cannot control"). The
 * home's list, which tells every other window whether its work is in reach,
 * never comes to this one, so it reads what the work keeps in its folder:
 * whether a run holds it, and what the home told that run it may do, which
 * it can only have heard once the home admitted it.
 */
export class ViewWorkHere {
  private found: { report: WorkSetupReport | null } | null = null;
  /** The last check's answer or the last look that saw the work run, whichever is later. */
  private since: number;
  private timer: NodeJS.Timeout | null = null;
  private said = "";
  private readonly now: () => number;

  constructor(
    private readonly options: {
      /** The work folder of this computer's own work. */
      workDir: string;
      /** This computer's id on its home's list. */
      deviceId: string;
      /** Where the window dials its home, whose host says whether macOS may hold the work's dial. */
      host: () => string;
      platform: string;
      /** The reading changed while it is watched. */
      changed: () => void;
      now?: () => number;
      lookMs?: number;
    },
  ) {
    this.now = options.now ?? Date.now;
    this.since = this.now();
  }

  /** What the window's own check found (`setUpWork`); null where nothing here sets work up. */
  checked(report: WorkSetupReport | null): void {
    this.found = { report };
    this.since = this.now();
  }

  /** Looks again until `rest`, while the home refuses this window. */
  watch(): void {
    if (this.timer) return;
    this.said = JSON.stringify(this.reading());
    this.timer = setInterval(() => {
      const said = JSON.stringify(this.reading());
      if (said === this.said) return;
      this.said = said;
      this.options.changed();
    }, this.options.lookMs ?? WORK_HERE_LOOK_MS);
    this.timer.unref?.();
  }

  rest(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  reading(): WorkHereReading {
    const { workDir, deviceId } = this.options;
    const folder = new JoinedHome(workDir, () => {});
    // Another first mate's work may hold the folder, which says nothing of this one's.
    const runs = folder.read()?.grant.deviceId === deviceId && folderHolder(workDir) !== null;
    const allowed = runs ? folder.readOwnAbilities(deviceId) : null;
    if (allowed) {
      this.since = this.now();
      return allowed.work ? { takesWork: true } : {};
    }
    const report = this.found?.report;
    if (report?.state === "blocked")
      return { workSetup: { state: "blocked", reason: report.reason ?? "not-reached" } };
    if (this.found && !report) return {};
    if (!this.found || this.now() - this.since < WORK_REACH_GRACE_MS)
      return { workSetup: { state: "starting" } };
    if (!runs) return { workSetup: { state: "blocked", reason: "not-running" } };
    const held = this.options.platform === "darwin" && onLocalNetwork(this.options.host());
    return { workSetup: { state: "blocked", reason: held ? "local-network" : "not-reached" } };
  }
}

import { takesWork } from "@shared/contractFeatures";
import { type StayDoorAnswer, StayRefused } from "@shared/stayDoors";
import type { WorkOrderRequest, WorkOrderResponse } from "@shared/work";
import {
  DeviceOutOfReachError,
  type HomeConnection,
  type RunningDeviceVersion,
  type ViewDeviceContact,
  type WorkDeviceContact,
  type WorkDeviceVersion,
} from "../connection/connection";
import { contractChange, listsChange } from "../connection/contractChanges";
import { SERVES_APP_COMMANDS } from "./placedSpecs";
import { STAY_NUMBERS, stampStay } from "./stays";

/** The channels of the orders a task's working copy takes (src/shared/work.ts). */
const WORKING_COPY_ORDER = "inf:working-copy:";

/** The task an order's arguments name, when they name one. */
function orderTask(args: unknown): string | undefined {
  const first = Array.isArray(args) ? (args[0] as unknown) : undefined;
  if (typeof first !== "object" || first === null) return undefined;
  const task = (first as { task?: unknown }).task;
  return typeof task === "string" ? task : undefined;
}

/**
 * A working copy there confirms the project's approved address before each
 * crewmate turn (`PlacedCopies.followProject`), which a computer can do only
 * once its hello lists this change (docs/helper.md, "Waiting for its update").
 */
export const FOLLOWS_PROJECT_ADDRESS = contractChange("placed-project-address");

/**
 * The core's way to the computers that run work for this home
 * (docs/helper.md, "Holding a conversation"): the connection's `ask` and
 * `onWorkDevice`, held in one place the core's parts read, with which Macs
 * that control this Firstmate are connected now (`onViewDevice`), which
 * Settings -> Devices says (docs/devices.md, "Settings -> Devices"). The
 * connection starts after the core, so the shell attaches it here once it
 * listens and the window opened; until then every ask is refused as out of
 * reach and no device is ever in reach. The attach hears every device the
 * connection welcomed meanwhile, so one that reconnected while the home
 * started is in reach at once.
 */

/** What the core needs of the home's connection. */
export type WorkDeviceLink = Pick<HomeConnection, "ask" | "onWorkDevice" | "onViewDevice"> &
  Partial<
    Pick<
      HomeConnection,
      | "settled"
      | "listening"
      | "onWorkVersion"
      | "onListening"
      | "onAppSent"
      | "runningVersions"
      | "hold"
      | "moved"
      | "goodbye"
      | "routes"
      | "welcomedNow"
      | "liveToView"
      | "framing"
      | "viewSupports"
      | "phoneSupports"
    >
  >;

export class WorkDevices {
  private link: WorkDeviceLink | null = null;
  private holding: string | null = null;
  private stopHearing: (() => void) | null = null;
  private readonly listeners = new Set<(contact: WorkDeviceContact) => void>();
  private readonly reached = new Set<string>();
  private readonly viewListeners = new Set<(contact: ViewDeviceContact) => void>();
  private readonly viewing = new Set<string>();
  private readonly versionListeners = new Set<
    (deviceId: string, version: WorkDeviceVersion | null) => void
  >();
  private readonly versions = new Map<string, WorkDeviceVersion>();
  private readonly listeningListeners = new Set<() => void>();
  private readonly sentListeners = new Set<(deviceId: string, bytes: number) => void>();
  /** Each computer's record-copy lane: settles once its last order queued has its answer. */
  private readonly copyLanes = new Map<string, Promise<void>>();

  /**
   * `stayFor` is the stay an order about a task to a computer is about
   * (`stays.ts`), named on every order to a computer that lists
   * `stay-numbers.md`; without it, no order names one. `door` is the
   * working copy door of the task an order names (`working-copy-order`,
   * docs/helper/stay-holder.md); without it, every order goes.
   */
  constructor(
    private readonly options: {
      stayFor?: (deviceId: string, task: string, landing?: boolean) => number | undefined;
      door?: (task: string) => StayDoorAnswer;
    } = {},
  ) {}

  /**
   * The connection listens now: asks go through it and its contacts are
   * heard. Returns the detach, which says every device in reach went.
   */
  attach(link: WorkDeviceLink): () => void {
    this.detach();
    this.link = link;
    if (this.holding !== null) link.hold?.(this.holding);
    const stopWork = link.onWorkDevice((contact) => this.hear(contact));
    const stopViews = link.onViewDevice((contact) => this.see(contact));
    const stopVersion = link.onWorkVersion?.((deviceId, version) => this.heard(deviceId, version));
    const stopListening = link.onListening?.(() => this.moved());
    const stopSent = link.onAppSent?.((deviceId, bytes) => {
      for (const listener of [...this.sentListeners]) listener(deviceId, bytes);
    });
    this.stopHearing = () => {
      stopWork();
      stopViews();
      stopVersion?.();
      stopListening?.();
      stopSent?.();
    };
    // A device the connection welcomed before this attach - while the
    // window opened, say - is heard now, its version before its contact,
    // as its welcome tells them.
    const welcomed = link.welcomedNow?.();
    for (const [deviceId, version] of welcomed?.versions ?? []) this.heard(deviceId, version);
    for (const deviceId of welcomed?.work ?? []) this.hear({ deviceId, contact: "in-reach" });
    for (const deviceId of welcomed?.views ?? []) this.see({ deviceId, contact: "in-reach" });
    return () => {
      if (this.link === link) this.detach();
    };
  }

  /**
   * Asks a computer in reach one order (src/shared/work.ts); refused at once
   * when none is. With `anyVersion` - the update, restart, download and source orders alone -
   * one connected that takes no work is asked too.
   */
  ask(
    deviceId: string,
    channel: string,
    args: unknown,
    options?: { anyVersion?: boolean; secret?: boolean },
  ): Promise<unknown> {
    if (!this.link) return Promise.reject(new DeviceOutOfReachError());
    // An order to a task's working copy passes its stay's door: while a
    // move, a close or a discard holds the stay, only that holder's own go;
    // once the stay ended, every one goes, as only the close's cleanup is left.
    const task = channel.startsWith(WORKING_COPY_ORDER) ? orderTask(args) : undefined;
    const door = task !== undefined ? this.options.door?.(task) : undefined;
    if (door && door.kind !== "pass") return Promise.reject(new StayRefused(door));
    const stayFor = this.options.stayFor;
    const named =
      stayFor && listsChange(this.versions.get(deviceId)?.changes, STAY_NUMBERS)
        ? stampStay(channel, args, (task, landing) => stayFor(deviceId, task, landing))
        : args;
    return options
      ? this.link.ask(deviceId, channel, named, options)
      : this.link.ask(deviceId, channel, named);
  }

  /**
   * Asks a computer one `inf:session:copy` order once every earlier one to
   * it, for any record it holds, has its answer or failed (docs/helper.md,
   * "The record's copy"). A computer answers every order it gets at once,
   * and its own ping waits behind those answers on its upload, so a return
   * that copied each held record together cut a slow link that drained
   * them for longer than its ping's patience (#1958). The order is named
   * only when its turn comes, so it starts from what the copy holds then.
   */
  askCopy(
    deviceId: string,
    order: () =>
      | WorkOrderRequest<"inf:session:copy">
      | Promise<WorkOrderRequest<"inf:session:copy">>,
  ): Promise<WorkOrderResponse<"inf:session:copy">> {
    const before = this.copyLanes.get(deviceId) ?? Promise.resolve();
    const run = before.then(
      async () =>
        this.ask(deviceId, "inf:session:copy", await order()) as Promise<
          WorkOrderResponse<"inf:session:copy">
        >,
    );
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    this.copyLanes.set(deviceId, settled);
    void settled.then(() => {
      if (this.copyLanes.get(deviceId) === settled) this.copyLanes.delete(deviceId);
    });
    return run;
  }

  /** How the connection would frame an order on `channel` to `deviceId` now (`HomeConnection.framing`). */
  framing(deviceId: string, channel: string): { id: number; spelled: string } | undefined {
    return this.link?.framing?.(deviceId, channel);
  }

  /** Hears each computer come into reach and go, across attaches; answers its own unsubscribe. */
  onWorkDevice(listener: (contact: WorkDeviceContact) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Resolves once the connection listens for what pairing holds now, so a
   * Mac the home hands a link to finds it listening; at once while none is
   * attached.
   */
  async settled(): Promise<void> {
    await this.link?.settled?.();
  }

  /**
   * Where the connection listens now, as `host:port`; none while none is
   * attached or it listens nowhere.
   */
  listening(): string[] {
    return this.link?.listening?.() ?? [];
  }

  /**
   * Hears each time where the connection listens changes, across attaches -
   * this Mac's address moved, say; answers its own unsubscribe.
   */
  onListening(listener: () => void): () => void {
    this.listeningListeners.add(listener);
    return () => {
      this.listeningListeners.delete(listener);
    };
  }

  /**
   * Refuses every change a device asks while the first mate moves away, with
   * `why`, or takes them again with null (docs/devices.md, "Moving the first
   * mate"). A connection attached later holds from its start.
   */
  hold(why: string | null): void {
    this.holding = why;
    this.link?.hold?.(why);
  }

  /**
   * Tells every connected device where the first mate moved; resolves once
   * each frame is on its way, within a bound.
   */
  async tellMoved(payload: unknown): Promise<void> {
    await this.link?.moved?.(payload);
  }

  /** Tells every connected device this computer is going to sleep (`inf:home:goodbye`). */
  async tellGoodbye(): Promise<void> {
    await this.link?.goodbye?.();
  }

  /** Tells every connected device where this home's copies would answer (`inf:home:routes`). */
  async tellRoutes(): Promise<void> {
    await this.link?.routes?.();
  }

  /** Live versions of every connected device, not just computers taking work. */
  runningVersions(): RunningDeviceVersion[] {
    return this.link?.runningVersions?.() ?? [];
  }

  /** The computer is welcomed and takes work now. */
  inReach(deviceId: string): boolean {
    return this.reached.has(deviceId);
  }

  /** Hears each Mac that controls this Firstmate connect and go, across attaches; answers its own unsubscribe. */
  onViewDevice(listener: (contact: ViewDeviceContact) => void): () => void {
    this.viewListeners.add(listener);
    return () => {
      this.viewListeners.delete(listener);
    };
  }

  /**
   * Sends each connected window of one Mac a live frame, such as its row's
   * Fix it (`work-setup`); false when none is connected to hear it.
   */
  liveToView(
    deviceId: string,
    channel: string,
    payload: unknown,
    change?: string,
    one?: boolean,
  ): boolean {
    return this.link?.liveToView?.(deviceId, channel, payload, change, one) ?? false;
  }

  viewSupports(device: string, change: string): boolean {
    return this.link?.viewSupports?.(device, change) ?? false;
  }

  phoneSupports(device: string, change: string): boolean {
    return this.link?.phoneSupports?.(device, change) ?? false;
  }

  /** The Mac that controls this Firstmate is connected now: Firstmate is open on it. */
  controlling(deviceId: string): boolean {
    return this.viewing.has(deviceId);
  }

  /**
   * What a connected computer said of its version, whether or not it takes
   * work; undefined while none of its connections is up.
   */
  version(deviceId: string): WorkDeviceVersion | undefined {
    return this.versions.get(deviceId);
  }

  /**
   * The connected computer takes work on the home's contract major
   * (`takesWork`), so it speaks every change that needs nothing newer; false
   * while none of its connections is up.
   */
  takesCurrentWork(deviceId: string): boolean {
    const version = this.versions.get(deviceId);
    return !!version && takesWork(version.contract);
  }

  /**
   * Whether the connected computer's hello did not list a change every
   * crewmate there needs: confirming the project's address before a turn
   * (`FOLLOWS_PROJECT_ADDRESS`), or serving the app's tools as commands
   * (`SERVES_APP_COMMANDS`, `appCommandsRefusal`). A task started there would
   * only be refused as behind (`ComputerBehindError`) and wait for its update;
   * false while none of its connections is up, which says nothing of its
   * version.
   */
  lacksTurnChange(deviceId: string): boolean {
    const version = this.versions.get(deviceId);
    return (
      !!version &&
      [FOLLOWS_PROJECT_ADDRESS, SERVES_APP_COMMANDS].some(
        (change) => !listsChange(version.changes, change),
      )
    );
  }

  /**
   * Hears each piece of Firstmate this home sends a computer on its list, by
   * that computer's id and the piece's bytes, across attaches; answers its
   * own unsubscribe.
   */
  onAppSent(listener: (deviceId: string, bytes: number) => void): () => void {
    this.sentListeners.add(listener);
    return () => {
      this.sentListeners.delete(listener);
    };
  }

  /** Hears each computer's version at each welcome, and null once it went; answers its own unsubscribe. */
  onVersion(listener: (deviceId: string, version: WorkDeviceVersion | null) => void): () => void {
    this.versionListeners.add(listener);
    return () => {
      this.versionListeners.delete(listener);
    };
  }

  private detach(): void {
    const listened = this.listening().length > 0;
    this.stopHearing?.();
    this.stopHearing = null;
    this.link = null;
    for (const deviceId of [...this.reached]) this.hear({ deviceId, contact: "gone" });
    for (const deviceId of [...this.viewing]) this.see({ deviceId, contact: "gone" });
    for (const deviceId of [...this.versions.keys()]) this.heard(deviceId, null);
    if (listened) this.moved();
  }

  private moved(): void {
    for (const listener of [...this.listeningListeners]) {
      try {
        listener();
      } catch (caught) {
        console.warn("[placed] a listening listener failed:", caught);
      }
    }
  }

  private heard(deviceId: string, version: WorkDeviceVersion | null): void {
    if (version) this.versions.set(deviceId, version);
    else this.versions.delete(deviceId);
    for (const listener of [...this.versionListeners]) {
      try {
        listener(deviceId, version);
      } catch (caught) {
        console.warn("[placed] a work version listener failed:", caught);
      }
    }
  }

  private hear(contact: WorkDeviceContact): void {
    if (contact.contact === "in-reach") this.reached.add(contact.deviceId);
    else this.reached.delete(contact.deviceId);
    for (const listener of [...this.listeners]) {
      try {
        listener(contact);
      } catch (caught) {
        console.warn("[placed] a work device listener failed:", caught);
      }
    }
  }

  private see(contact: ViewDeviceContact): void {
    if (contact.contact === "in-reach") this.viewing.add(contact.deviceId);
    else this.viewing.delete(contact.deviceId);
    for (const listener of [...this.viewListeners]) {
      try {
        listener(contact);
      } catch (caught) {
        console.warn("[placed] a view device listener failed:", caught);
      }
    }
  }
}

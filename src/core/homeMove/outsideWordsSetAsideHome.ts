import { type DeviceView, deviceRunsWork } from "@shared/devices";
import {
  SET_ASIDE_WORDS_CHANGE,
  SET_ASIDE_WORDS_ORDER,
  setAsideWordsOrders,
} from "@shared/outsideWordsSetAside";
import { contractChange, listsChange } from "../connection/contractChanges";
import { type OutsideDue, READ_HOUR_MS, type SetAsideOutside } from "../integrations";
import type { WorkDevices } from "../placed/workDevices";
import type { TaskRecord } from "../storage/taskRecords";
import { SetAsideWords } from "./outsideWordsSetAside";
import type { ClaudeClient } from "./setAsideRecords";
import { removeLeftStores } from "./setAsideTasks";

/** Computers that replace words from outside in the task folders set aside there (`set-aside-words.md`). */
const SET_ASIDE_WORDS = contractChange(SET_ASIDE_WORDS_CHANGE);

/** This computer among the places a pass reads; no device has an empty id. */
const HERE = "";

/**
 * The words from outside in what moves and joins set aside, on
 * the home and on each computer in reach that runs work
 * (docs/task-retention.md, "Words from outside"). Each place is read once
 * an hour, and at once on a delete; a computer out of reach or not updated
 * is asked at the first sweep after it is back, by then with any delete
 * made meanwhile. A slow place holds up no other place and no conversation.
 */
export class SetAsideEverywhere implements SetAsideOutside {
  /** When each place is read next; one never read is read now. */
  private readonly next = new Map<string, number>();
  private readonly running = new Map<string, Promise<readonly string[]>>();

  constructor(
    private readonly options: {
      here: Pick<SetAsideWords, "delete" | "deleteFiles">;
      work: Pick<WorkDevices, "ask" | "inReach" | "version">;
      /** The computers on the home's list that run work. */
      computers: () => readonly string[];
      now: () => number;
      log: (line: string) => void;
    },
  ) {}

  deleteFiles(taskId: string, files: readonly string[]): Promise<readonly string[]> {
    return this.options.here.deleteFiles(taskId, files);
  }

  /** The places whose hour is up, less one still reading. */
  async sweep(due: OutsideDue): Promise<void> {
    const now = this.options.now();
    await Promise.all(
      this.places()
        .filter((place) => !this.running.has(place) && (this.next.get(place) ?? now) <= now)
        .map((place) => this.read(place, due)),
    );
  }

  /** Every place in reach now, and the others at the first sweep they are back for; answers the tasks whose copies changed. */
  async delete(due: OutsideDue): Promise<ReadonlySet<string>> {
    this.next.clear();
    const changed = await Promise.all(this.places().map((place) => this.read(place, due)));
    return new Set(changed.flat());
  }

  private places(): string[] {
    const { work, computers } = this.options;
    return [
      HERE,
      ...computers().filter(
        (id) => work.inReach(id) && listsChange(work.version(id)?.changes, SET_ASIDE_WORDS),
      ),
    ];
  }

  /** One place's pass, after one still under way there; its failure is said and answers no task. */
  private read(place: string, due: OutsideDue): Promise<readonly string[]> {
    const before = this.running.get(place) ?? Promise.resolve([]);
    const run = before.then(async () => {
      try {
        const tasks =
          place === HERE ? await this.options.here.delete(due) : await this.ask(place, due);
        this.next.set(place, this.options.now() + READ_HOUR_MS);
        return tasks;
      } catch (error) {
        // One that went out of reach is asked again as soon as it is back; any other fault waits its hour.
        if (place === HERE || this.options.work.inReach(place))
          this.next.set(place, this.options.now() + READ_HOUR_MS);
        this.options.log(
          `[outside-data] set-aside folders${place && ` on ${place}`}: ${error instanceof Error ? error.message : String(error)}`,
        );
        return [];
      }
    });
    this.running.set(place, run);
    void run.then(() => {
      if (this.running.get(place) === run) this.running.delete(place);
    });
    return run;
  }

  private async ask(deviceId: string, due: OutsideDue): Promise<readonly string[]> {
    return setAsideWordsOrders[SET_ASIDE_WORDS_ORDER].response.parse(
      await this.options.work.ask(deviceId, SET_ASIDE_WORDS_ORDER, [due]),
    ).tasks;
  }
}

/**
 * The task folders set aside, as the home cleans them: the Antigravity
 * program's folders in those here go now, since a move or join sets folders
 * aside only around a start, and the words from outside of every place go at
 * the outside-data pass.
 */
export function homeSetAsideWords(
  homeData: string,
  work: Pick<WorkDevices, "ask" | "inReach" | "version">,
  devices: { list(): readonly Pick<DeviceView, "id" | "kind">[] },
  now: () => number,
  client: Omit<ClaudeClient, "cleansHere" | "firstMateHere">,
  task: (taskId: string) => Pick<TaskRecord, "deviceId"> | undefined,
): SetAsideOutside {
  const log = (line: string) => console.warn(`[infinitary] ${line}`);
  void removeLeftStores(homeData, log);
  const computers = () =>
    devices
      .list()
      .filter((device) => deviceRunsWork(device.kind))
      .map((device) => device.id);
  // As `SavedOutsideData` visits a task: one on a computer no longer on the list has only its copy here.
  const cleansHere = (taskId: string) => {
    const record = task(taskId);
    return record !== undefined && !computers().some((id) => id === record.deviceId);
  };
  return new SetAsideEverywhere({
    here: new SetAsideWords(homeData, log, { ...client, cleansHere }),
    work,
    computers,
    now,
    log,
  });
}

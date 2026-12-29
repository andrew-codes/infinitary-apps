import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { GOOGLE_DATA_KEPT } from "@shared/integrations";
import { fencedAnswer, GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { expect, it, vi } from "vitest";
import { outsidePlaces } from "../../../tests/helpers/outsidePlaces";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor, crewmateSessionsDir, crewmateTempDir } from "../paths";
import { openInMemoryDatabase } from "../storage/db";
import type { TaskRecord } from "../storage/taskRecords";
import { HANDOVER_IN_DIR_NAME } from "../tasks/handoverFiles";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import {
  dueRule,
  OutsideReads,
  removeSavedFiles,
  rewriteOutsideData,
  SavedOutsideData,
  textFilesUnder,
} from ".";

/**
 * INF-18755, over every walk of up to four steps from each start: "Google or
 * X content past its days, or deleted by the person, also goes from the task
 * folders a move leaves behind", and the words of a copy on a computer out of
 * reach "must not come back into the first mate's copy". The ledger, the
 * passes, the replacement in each file and the home's own folders are the
 * app's; the two computers are folders beside them.
 */

// Real folders and files on disk, up to 200 walks a case (docs/test-cohorts/folders-a-moved-task-left.md).
vi.setConfig({ testTimeout: 10_000 });

const DAY = 24 * 60 * 60 * 1000;
const READ_AT = Date.UTC(2026, 8, 20, 16, 5);
const TASK = "t-lena";
const COMPUTERS = ["mini", "studio"] as const;
type Computer = (typeof COMPUTERS)[number];

const STEPS = [
  "read",
  "leave for the first mate's computer",
  "leave for the other computer",
  "move to mini",
  "move to studio",
  "computers back",
  "days pass",
  "delete",
  "close",
] as const;
type Step = (typeof STEPS)[number];
const STARTS = [
  "on the first mate's computer",
  "on mini",
  "left mini on an older version",
] as const;
type Start = (typeof STARTS)[number];

const database = new TaskService({ db: openInMemoryDatabase(), strict: true });
seedTask(database, { id: TASK, title: "Answer Lena", status: "idle" });
const seeded = database.get(TASK) as TaskRecord;

class Walk {
  readonly wrong: string[] = [];
  private readonly root = scratchDir("fm-left-copies-");
  private readonly paths = appPathsFor(join(this.root, "userData"));
  private now = READ_AT;
  private words = 0;
  private stay = 1;
  private readonly readAt = new Map<string, number>();
  private deletedAt = 0;
  private readonly inReach = new Set<Computer>(COMPUTERS);
  private record: TaskRecord = seeded;
  private closed = false;
  /** The words this Mac's copy let go of. */
  private readonly gone = new Set<string>();

  constructor(start: Start) {
    if (start !== "on the first mate's computer") this.record = { ...seeded, deviceId: "mini" };
    this.read();
    if (start !== "left mini on an older version") return;
    // That version replaced the task's own words once past their days and followed nothing left behind.
    this.now += 31 * DAY;
    this.leave(undefined);
    this.inReach.add("mini");
    rmSync(this.sessions(), { recursive: true });
    rmSync(join(this.paths.integrationsDir, "outside-reads.json"));
    this.gone.add("words-1");
    // Its saved file's name went with the ledger's, so nothing can know it was from outside.
    rmSync(join(this.folder("mini"), "handover", "words-1.pdf"));
  }

  private get on(): Computer | undefined {
    return this.record.deviceId as Computer | undefined;
  }

  private folder(place: Computer | undefined): string {
    return place ? join(this.root, place) : this.root;
  }

  private sessions(place?: Computer): string {
    return place ? join(this.folder(place), "sessions") : crewmateSessionsDir(this.paths, TASK);
  }

  private handover(place?: Computer): string {
    return place
      ? join(this.folder(place), "handover")
      : join(crewmateTempDir(this.paths, TASK), HANDOVER_IN_DIR_NAME);
  }

  /** The words and saved files a place holds, by the word's name. */
  private held(place?: Computer): { words: string[]; files: string[] } {
    const text = textFilesUnder(this.sessions(place))
      .map((file) => readFileSync(file, "utf8"))
      .join("");
    const dir = this.handover(place);
    return {
      words: [...this.readAt.keys()].filter((name) => text.includes(`${name} from Lena`)),
      files: existsSync(dir) ? readdirSync(dir).map((name) => name.replace(".pdf", "")) : [],
    };
  }

  private left(): NonNullable<NonNullable<TaskRecord["shape"]>["away_copies"]> {
    return this.record.shape?.away_copies ?? [];
  }

  private leftOn(): Computer[] {
    return this.left()
      .filter((copy) => copy.kept?.removed === undefined)
      .map((copy) => copy.from as Computer);
  }

  private get reads(): OutsideReads {
    return new OutsideReads(this.paths.integrationsDir);
  }

  /** The pass of an app that just started: only the ledger's file remembers anything. */
  private pass(): SavedOutsideData {
    return new SavedOutsideData({
      paths: this.paths,
      reads: this.reads,
      task: (id) => (id === TASK ? this.record : undefined),
      tasks: () => [this.record],
      openTasks: () => (this.closed ? [] : [TASK]),
      tasksWithLeftCopies: () => (this.leftOn().length > 0 ? [TASK] : []),
      kept: () => [{ label: GOOGLE_DATA_FENCE, ...GOOGLE_DATA_KEPT }],
      legacy: () => [],
      claudeConfigDirs: () => [],
      firstmateClaudeSessions: () => [],
      conversations: { busy: () => false, release: async () => true, held: () => false },
      placed: async (record, due, files, filesOnly) => {
        const computer = record.deviceId as Computer;
        if (!this.inReach.has(computer)) return { computer, until: "reach" };
        await removeSavedFiles(this.handover(computer), files);
        if (filesOnly) return "unchanged";
        const replace = async (dir: string) => {
          let replaced = 0;
          for (const file of textFilesUnder(dir))
            replaced += await rewriteOutsideData(file, dueRule(due.kinds), due.legacy);
          return replaced;
        };
        const there = await replace(this.sessions(computer));
        // The home follows only the conversation its task runs now (`deleteOutside`).
        if (computer === this.on) await replace(this.sessions());
        return there > 0 ? "changed" : "unchanged";
      },
      places: outsidePlaces(),
      now: () => this.now,
      log: () => {},
    });
  }

  private read(): void {
    this.words += 1;
    const name = `words-${this.words}`;
    const at = this.now;
    this.readAt.set(name, at);
    const text = fencedAnswer(`${name} from Lena`, {
      label: GOOGLE_DATA_FENCE,
      value: "0123456789abcdef",
      at,
    });
    const line = JSON.stringify({
      type: "message",
      timestamp: new Date(at).toISOString(),
      message: { role: "toolResult", toolCallId: name, content: [{ type: "text", text }] },
    });
    // A conversation on a computer is copied home at its turn's end.
    for (const place of this.on ? [this.on, undefined] : [undefined]) {
      mkdirSync(this.sessions(place), { recursive: true });
      // Each move opens a new conversation, saved in a file of its own.
      const file = join(this.sessions(place), `s${this.stay}.jsonl`);
      writeFileSync(file, `${line}\n`, { flag: "a" });
    }
    mkdirSync(this.handover(this.on), { recursive: true });
    writeFileSync(join(this.handover(this.on), `${name}.pdf`), "made-up bytes");
    const { reads } = this;
    reads.note(TASK, at, GOOGLE_DATA_FENCE);
    reads.saved(TASK, `${name}.pdf`, GOOGLE_DATA_FENCE, at);
  }

  private leave(to: Computer | undefined): void {
    const from = this.on;
    if (!from) return;
    this.inReach.delete(from);
    const copy = { from, head: "0".repeat(40), at: this.now };
    this.record = {
      ...this.record,
      deviceId: to,
      shape: { ...this.record.shape, away_copies: [...this.left(), copy] },
    } as TaskRecord;
    this.arrive(to);
  }

  /** The task's record crosses with it; its hand-over folder does not. */
  private arrive(to: Computer | undefined): void {
    this.stay += 1;
    if (to && existsSync(this.sessions()))
      cpSync(this.sessions(), this.sessions(to), { recursive: true });
  }

  /** The copy left on `computer` goes, its record brought home first (`PlacedCopies.dropAwayCopy`). */
  private async removeLeft(computer: Computer): Promise<void> {
    await this.pass().leftRecordHome(TASK, computer, async () => {
      if (existsSync(this.sessions(computer)))
        cpSync(this.sessions(computer), this.sessions(), { recursive: true });
    });
    rmSync(this.folder(computer), { recursive: true, force: true });
    this.record = {
      ...this.record,
      shape: {
        ...this.record.shape,
        away_copies: this.left().map((copy) =>
          copy.from === computer ? { ...copy, kept: { at: this.now, removed: this.now } } : copy,
        ),
      },
    } as TaskRecord;
  }

  /** Takes `step`, or answers that it cannot happen from here. */
  async take(step: Step): Promise<boolean> {
    this.now += 60_000;
    const other = COMPUTERS.find((computer) => computer !== this.on) as Computer;
    if (step === "read") {
      if (this.closed || (this.on && !this.inReach.has(this.on))) return false;
      this.read();
    } else if (step.startsWith("leave")) {
      const to = step === "leave for the other computer" ? other : undefined;
      if (this.closed || !this.on) return false;
      if (to && (!this.inReach.has(to) || this.leftOn().includes(to))) return false;
      this.leave(to);
    } else if (step === "move to mini" || step === "move to studio") {
      const to = step === "move to mini" ? "mini" : "studio";
      if (this.closed || this.on === to || !this.inReach.has(to)) return false;
      if (this.on && !this.inReach.has(this.on)) return false;
      if (this.leftOn().includes(to)) await this.removeLeft(to);
      const from = this.on;
      this.record = { ...this.record, deviceId: to };
      this.arrive(to);
      if (from) rmSync(this.folder(from), { recursive: true, force: true });
    } else if (step === "computers back") {
      if (this.inReach.size === COMPUTERS.length) return false;
      for (const computer of COMPUTERS) this.inReach.add(computer);
      if (this.closed) for (const computer of this.leftOn()) await this.removeLeft(computer);
    } else if (step === "days pass") {
      this.now += 31 * DAY;
      await this.pass().sweep();
      this.checkCleaned(step);
    } else if (step === "delete") {
      this.deletedAt = this.now;
      const { elsewhere } = await this.pass().deleteNow();
      this.checkCleaned(step);
      const waits = COMPUTERS.some(
        (computer) => !this.inReach.has(computer) && this.held(computer).words.length > 0,
      );
      if (waits && !elsewhere) this.wrong.push("a delete says nothing of a copy out of reach");
    } else {
      if (this.closed) return false;
      this.closed = true;
      for (const computer of this.leftOn())
        if (this.inReach.has(computer)) await this.removeLeft(computer);
    }
    this.checkNoneCameBack(step);
    return true;
  }

  private due(name: string): boolean {
    const at = this.readAt.get(name) ?? 0;
    return at <= this.deletedAt || at + GOOGLE_DATA_KEPT.days * DAY < this.now - 60 * 60_000;
  }

  /** After a pass, no folder it can reach holds a word or file that is due. */
  private checkCleaned(step: string): void {
    for (const place of [undefined, ...this.inReach]) {
      const { words, files } = this.held(place);
      // The home's copy of a conversation on a computer out of reach waits for that computer.
      const waits = !place && this.on && !this.inReach.has(this.on);
      const due = [...(waits ? [] : words), ...files].filter((name) => this.due(name));
      if (due.length > 0) this.wrong.push(`${step}: ${place ?? "home"} still holds ${due}`);
    }
  }

  private checkNoneCameBack(step: string): void {
    const { words } = this.held();
    for (const name of this.readAt.keys())
      if (words.includes(name)) {
        if (this.gone.has(name)) this.wrong.push(`${step}: ${name} came back`);
      } else {
        this.gone.add(name);
        if (!this.due(name)) this.wrong.push(`${step}: ${name} went before it was due`);
      }
  }

  /** Every computer is back, and one more pass runs. */
  async end(): Promise<void> {
    for (const computer of COMPUTERS) this.inReach.add(computer);
    await this.pass().sweep();
    this.checkCleaned("the end");
    this.checkNoneCameBack("the end");
  }
}

/** Every walk of `length` more steps after `first`, less those taking one step twice running, which adds nothing. */
function walksFrom(first: Step, length: number): Step[][] {
  if (length === 0) return [[first]];
  return walksFrom(first, length - 1).flatMap((walk) =>
    STEPS.filter((step) => step !== walk.at(-1)).map((step) => [...walk, step]),
  );
}

/** Each start with every step it can take first, a case of its own so that none outgrows a test's time. */
const CASES: { start: Start; first: Step }[] = STARTS.flatMap((start) =>
  STEPS.filter((step) => {
    if (step === "computers back") return false;
    if (start === "on mini") return step !== "move to mini";
    return !step.startsWith("leave");
  }).map((first) => ({ start, first })),
);

it.each(CASES)(
  "leaves no due word or file in any folder a task's moves left, and brings none home again, $start, first: $first",
  async ({ start, first }) => {
    const wrong: unknown[] = [];
    let taken = 0;
    const impossible = new Set<string>();
    for (const steps of walksFrom(first, 3)) {
      if ([2, 3].some((length) => impossible.has(steps.slice(0, length).join()))) continue;
      const walk = new Walk(start);
      let possible = true;
      for (const [index, step] of steps.entries()) {
        possible = await walk.take(step);
        if (possible) continue;
        impossible.add(steps.slice(0, index + 1).join());
        break;
      }
      if (!possible) continue;
      taken += 1;
      await walk.end();
      if (walk.wrong.length > 0) wrong.push({ steps, wrong: walk.wrong });
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(taken).toBeGreaterThan(0);
  },
);

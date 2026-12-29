import { appendFileSync, existsSync, mkdirSync, readFileSync, utimesSync } from "node:fs";
import { dirname, join } from "node:path";
import { GOOGLE_DATA_KEPT } from "@shared/integrations";
import { GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { X_CONTENT, X_DATA_FENCE, X_DATA_KEPT_DAYS } from "@shared/x";
import { expect, it } from "vitest";
import { outsidePlaces } from "../../../tests/helpers/outsidePlaces";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor, crewmateSessionsDir } from "../paths";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { OutsideReads } from "./outsideReads";
import { SavedOutsideData } from "./savedOutsideData";

/**
 * INF-17920: "Google or X content past its days, or deleted by the person,
 * no longer stays in the Antigravity program's own conversation store". Two
 * rules, over every order of reading Google or X content, working, waiting,
 * deleting Google content, deleting it while a turn runs, and restarting the
 * app, up to BOUND steps and the minute's pass after them. The text beside
 * the store holds no marks, as when the program cut it, so the ledger alone
 * can say what is due:
 *
 * 1. Once a pass over an idle conversation ends, its store holds no word
 *    deleted before the pass or past its 30 days, counted from the end of the
 *    hour it was read in, the grain the ledger lines conversations up by.
 * 2. A store goes only when a word read since it began was due then, so a
 *    conversation begun after its words went is never lost for them.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const BOUND = 3;
const STEPS = [
  "read",
  "read-x",
  "work",
  "hour",
  "month",
  "delete",
  "delete-busy",
  "restart",
] as const;
type Step = (typeof STEPS)[number];
const TASK = "t-lena";
const START = Date.UTC(2026, 10, 1, 12, 20);

const hourEnd = (at: number) => (Math.floor(at / HOUR) + 1) * HOUR;

it(`keeps no due word in a store, and no store lost without one, over every order of up to ${BOUND} steps`, async () => {
  const root = scratchDir("infinitary-program-store-orders-");
  const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true });
  seedTask(tasks, { id: TASK, title: "Answer Lena", status: "idle" });
  let cases = 0;

  const run = async (steps: readonly Step[]) => {
    const paths = appPathsFor(join(root, String(cases++)));
    const sessions = crewmateSessionsDir(paths, TASK);
    const store = join(sessions, "antigravity/antigravity-cli/conversations/c1.db");
    const record = join(sessions, "c1.jsonl");
    const said = steps.join(", ");
    let now = START;
    let busy = false;
    // The test's own account: when each word was read, when the store of now began, the last delete.
    const read: { at: number; label: string }[] = [];
    let began: number | undefined;
    let deleted = Number.NEGATIVE_INFINITY;
    const isDeleted = ({ at, label }: (typeof read)[number]) =>
      label === GOOGLE_DATA_FENCE && at <= deleted;
    const isDue = (word: (typeof read)[number]) => isDeleted(word) || word.at <= now - 30 * DAY;
    const isOverdue = (word: (typeof read)[number]) =>
      isDeleted(word) || hourEnd(word.at) <= now - 30 * DAY;

    const open = () => {
      const reads = new OutsideReads(paths.integrationsDir);
      const saved = new SavedOutsideData({
        paths,
        reads,
        task: (id) => tasks.get(id),
        tasks: () => tasks.list(),
        openTasks: () => tasks.liveOrClosedSinceIds(Number.POSITIVE_INFINITY),
        kept: () => [
          { label: GOOGLE_DATA_FENCE, ...GOOGLE_DATA_KEPT },
          { label: X_DATA_FENCE, days: X_DATA_KEPT_DAYS, what: X_CONTENT },
        ],
        legacy: () => [],
        claudeConfigDirs: () => [],
        firstmateClaudeSessions: () => [],
        conversations: { busy: () => busy, release: async () => true, held: () => busy },
        placed: async () => "gone",
        places: outsidePlaces(),
        now: () => now,
        log: () => {},
      });
      return { reads, saved };
    };
    let app = open();

    const write = (text: string) => {
      mkdirSync(dirname(store), { recursive: true });
      if (!existsSync(store)) began = now;
      const line = {
        type: "message",
        message: { role: "toolResult", content: [{ type: "text", text }] },
      };
      appendFileSync(store, `${text}\n`);
      appendFileSync(record, `${JSON.stringify(line)}\n`);
      for (const file of [store, record]) utimesSync(file, now / 1000, now / 1000);
    };
    const passed = () => {
      if (!existsSync(store)) {
        if (began !== undefined) {
          const from = began;
          expect(
            read.some((word) => isDue(word) && word.at >= from),
            `lost: ${said}`,
          ).toBe(true);
        }
        began = undefined;
        return;
      }
      if (busy) return;
      const held = readFileSync(store, "utf8");
      const left = read.filter((word) => isOverdue(word) && held.includes(`word ${word.at}.`));
      expect(left, `kept: ${said}`).toEqual([]);
    };

    for (const step of [...steps, "sweep"] as const) {
      now += 60_000;
      if (step === "read" || step === "read-x") {
        const label = step === "read" ? GOOGLE_DATA_FENCE : X_DATA_FENCE;
        read.push({ at: now, label });
        app.reads.note(TASK, now, label);
        write(`word ${now}.`);
      } else if (step === "work") write("The print proof is aligned.");
      else if (step === "hour") now += HOUR;
      else if (step === "month") now += 30 * DAY;
      else if (step === "restart") app = open();
      else if (step === "sweep") {
        await app.saved.sweep();
        passed();
      } else {
        busy = step === "delete-busy";
        deleted = now;
        await app.saved.deleteNow(GOOGLE_DATA_FENCE);
        passed();
        busy = false;
      }
    }
  };

  const extend = async (steps: readonly Step[]): Promise<void> => {
    if (steps.length > 0) await run(steps);
    if (steps.length < BOUND) for (const step of STEPS) await extend([...steps, step]);
  };
  await extend([]);
  // 8 + 64 + 512 orders.
  expect(cases).toBe(584);
});

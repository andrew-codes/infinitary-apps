import { seedTask } from "@core/tasks/seedTask";
import { HERE } from "@shared/deviceNames";
import { dropConfirmLead } from "@shared/recordDrop";
import { type RecordStartInput, recordStartOf } from "@shared/recordStart";
import type { TaskService } from "../../src/core/tasks/taskService";
import {
  CLAUDE_CREW_PROMPT_MARKER,
  CLAUDE_STEER_MARKER,
  MOCK_CLAUDE_STEERED_REPORT,
} from "../e2e/crewScripts";
import {
  ANSWER_PROMPT_MARKER,
  RETRY_SILENT_MARKER,
  SILENT_ANSWER_MARKER,
} from "../e2e/mockProvider";
import { EARLIER_WORD, EARLIER_WORK } from "./earlierWork";

/** The board as the phone reads it: each row with the moves its record's rule allows. */
type BoardRead = {
  tasks: (RecordStartInput & {
    id: string;
    moves?: Record<string, { ok: boolean; text?: string }>;
  })[];
};

/**
 * INF-2928 piece 3's row for the talk-tasks part: a Backlog task that waits on the talk fixture's task, so the Mac's
 * row Start cannot run and says why, and a long press offers Queue it, that dim Start and Drop task. What the phone
 * must show is read from its owners: the row's moves as the board the phone reads carries them, and the record's
 * Drop task question. Beside it a finished task under Done, which the Mac's board offers no menu for and its Tasks
 * panel row still pins and unpins at rest, so its long press must too. INF-6022 adds a Backlog task whose start could
 * not begin: the phone's record must say why in its bar in the Mac's record's words, its reading of that task as the
 * board carries it. INF-14767: its reason, the start failure that found the starting ref missing
 * (`PlacedCopies.sourceRef`), says this computer of the computer `home` names, and the phone names it there.
 */
export async function seedRowMoves(
  tasks: TaskService,
  waitsOn: string,
  home: string,
  board: () => Promise<BoardRead>,
) {
  const row = seedTask(tasks, {
    id: "row-moves",
    title: "Mark the channel buoys",
    status: "queued",
    startPolicy: "on-request",
    blockedBy: [waitsOn],
  });
  const done = seedTask(tasks, {
    id: "row-moves-done",
    title: "Log the neap tides",
    status: "completed",
  });
  tasks.close(done.id, { status: "done", reason: "finished", actor: "host" });
  const failed = seedTask(tasks, {
    id: "start-failed",
    title: "Chart the sandbar",
    status: "queued",
    startPolicy: "on-request",
  });
  const missing = (on: string) =>
    `Mac Studio cannot get ${done.key}'s work: its starting ref refs/infinitary/kept/525d77ca is missing on ${on}.`;
  tasks.starts.returnStart(failed.id, { kind: "failed", reason: missing(HERE.this) });
  const read = (await board()).tasks;
  const startReason = read.find((task) => task.id === row.id)?.moves?.["start-task"]?.text;
  if (!startReason) throw new Error("The row's Start must say why it cannot run");
  const failedRead = read.find((task) => task.id === failed.id);
  if (failedRead?.startNotice?.reason !== missing(HERE.this))
    throw new Error("The board must carry why the start could not begin, as the Mac wrote it");
  const startNotice = recordStartOf(
    { ...failedRead, startNotice: { reason: missing(home) } },
    Date.now(),
  ).notice;
  return {
    id: row.id,
    key: row.key,
    startReason,
    drop: dropConfirmLead(row.key),
    done: done.id,
    startFailed: failed.id,
    startNotice,
  };
}

/**
 * INF-64 piece 5's task for the talk parts, `phone-work`, in Backlog: the existing provider holds a real Pi turn on it
 * until the captain steers or interrupts it.
 */
export function seedTalkWork(tasks: TaskService) {
  return seedTask(tasks, {
    id: "phone-work",
    title: "Count the harbour lights",
    status: "queued",
    startPolicy: "on-request",
    prompt: `Count the harbour lights ${CLAUDE_CREW_PROMPT_MARKER}.`,
    intent: {
      goal: "Count the harbour lights",
      userWords: `Count the harbour lights ${CLAUDE_CREW_PROMPT_MARKER}.`,
      constraints: [{ kind: "read-only" }],
    },
  });
}

export function seedTalkFixture(tasks: TaskService, heroId: string) {
  seedTalkWork(tasks);
  return {
    text: `Read my harbour note and ${ANSWER_PROMPT_MARKER}`,
    // Edit waits for this message's own notice, so neither its first turn nor its retry may cover it.
    takeBackWords: `Chart the buoys by colour; ${SILENT_ANSWER_MARKER}, ${RETRY_SILENT_MARKER}`,
    // The hero's creator owns its identity, independent of its title.
    visibleCardId: heroId,
    steer: CLAUDE_STEER_MARKER,
    report: MOCK_CLAUDE_STEERED_REPORT,
  };
}

/**
 * INF-6620 piece 5: the talk task's project gets three tags and the task carries feature, so the phone's Tasks search
 * shows the tag row and its record the Tags row.
 */
function seedTalkTags(tasks: TaskService, taskId: string) {
  const projectId = tasks.get(taskId)?.projectId ?? "";
  const tags: [name: string, description: string][] = [
    ["bug", "Something that used to work and is broken now."],
    ["feature", "Something new a person can do."],
    ["idea", "A thought to weigh before anyone builds it."],
  ];
  for (const [name, description] of tags)
    tasks.changeProjectTags({ op: "add", projectId, name, description });
  tasks.replaceTags(taskId, { names: ["feature"] }, "captain");
  return { tags: tasks.tagsOf(taskId) };
}

/**
 * INF-8383's plan, part 2: a dropped task whose report alone holds a word, so the phone's Tasks search lists it under
 * Earlier with where the word matched. Dropped, because the search leaves work finished in the last seven days to the
 * board. Answers its id, the word and its title.
 */
function seedEarlierReport(tasks: TaskService) {
  const { id, title, words } = EARLIER_WORK.report;
  seedTask(tasks, { id, title, status: "idle" });
  tasks.turns.recordReport(id, { text: words, summary: "Compared the formats" });
  tasks.close(id, { status: "dropped", reason: "cancelled", actor: "captain" });
  return { id, title, word: EARLIER_WORD };
}

/** One control request of the talk-tasks part's Tasks search, or undefined for one it does not own. */
export function talkTasksCommand(tasks: TaskService, command: string): unknown {
  if (command === "POST tags-fixture") return seedTalkTags(tasks, "phone-work");
  if (command === "POST earlier-report-fixture") return seedEarlierReport(tasks);
  return undefined;
}

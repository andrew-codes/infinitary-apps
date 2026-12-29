import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { seedCrewTranscript } from "./transcriptFixtures";

/**
 * A crewmate that printed a password while it worked and named it again in its report, with a second report whose
 * session the app no longer holds (docs/private-details.md, "Hidden secrets"). Every value is made up.
 *
 * @journey-area src/core/tasks/hiddenSecrets.ts
 */

export const SECRETS_TASK = "hidden-secrets";
export const SECRETS_TITLE = "Set up the studio's demo printer";
/** The password it set, named in its words, a command, that command's output, an edit and its report. */
export const PASSWORD = "lantern-4417-harbour";
export const TOKEN = "quiet-otter-90210";
/** Named only in a report no session holds. */
export const LOST = "paper-kite-3381";

export const PASSWORD_PIECE = `DEMO_PASSWORD=${PASSWORD}`;
export const REPORT_SUMMARY = `The demo printer answers, signed in with ${PASSWORD_PIECE}`;
export const REPORT_TEXT = [
  "The demo printer answers on the studio's network.",
  "",
  `I signed in with ${PASSWORD_PIECE} and printed a test page.`,
  "The queue is empty, and nothing else changed.",
].join("\n");
export const LOST_REPORT = `The first try stopped at PRINTER_TOKEN=${LOST} and printed nothing.`;

/** A crewmate that ran on another computer, whose session the first mate's computer keeps a copy of. */
export const ELSEWHERE_TASK = "hidden-secrets-elsewhere";
export const ELSEWHERE_WORDS =
  "The studio computer signed in with DEMO_PASSWORD=copper-finch-7702 today.";
export const ELSEWHERE_PIECE = "DEMO_PASSWORD=copper-finch-7702";
/** One whose session holds its report's words twice, over two values: no single sure match. */
export const UNSURE_TASK = "hidden-secrets-unsure";
export const UNSURE_TITLE = "Name the demo printer's queue";
export const UNSURE = ["amber-kite-1184", "amber-kite-1185"] as const;
const unsureReport = (value: string) => `The queue opens with QUEUE_PASSWORD=${value} from now on.`;

const SESSION = "5d0c7a52-3f7e-4a55-9b38-61c1d0b7e914";
const WORKTREE = "/work/demo-printer";

export function seededSecrets(): string {
  const userDataDir = scratchDir("infinitary-hidden-secrets-");
  const db = openDatabase(userDataDir);
  const base = Date.now() - 60 * 60_000;
  let at = base;
  const tasks = new TaskService({ db, strict: true, now: () => at });
  try {
    seedTask(tasks, {
      id: SECRETS_TASK,
      title: SECRETS_TITLE,
      intent: {
        goal: "The demo printer prints a test page.",
        userWords: "set up the demo printer",
      },
      status: "idle",
      worktreeDir: WORKTREE,
    });
    at = base + 60_000;
    tasks.turns.recordReport(SECRETS_TASK, { text: LOST_REPORT });
    at = base + 10 * 60_000;
    tasks.turns.recordReport(SECRETS_TASK, { text: REPORT_TEXT, summary: REPORT_SUMMARY });
    seedTask(tasks, {
      id: ELSEWHERE_TASK,
      title: "Sign the studio computer in",
      status: "idle",
      worktreeDir: WORKTREE,
      deviceId: "studio-computer",
      // Its session is on record, so the start reads its work as begun there, not as a start to try again.
      sessionFile: `${SESSION}.jsonl`,
    });
    seedTask(tasks, {
      id: UNSURE_TASK,
      title: UNSURE_TITLE,
      status: "idle",
      worktreeDir: WORKTREE,
    });
    tasks.turns.recordReport(UNSURE_TASK, { text: unsureReport(UNSURE[0]) });
  } finally {
    db.close();
  }

  const iso = (minutes: number) => new Date(base + minutes * 60_000).toISOString();
  const session = () => {
    const lines: object[] = [];
    const line = (minutes: number, type: string, message: object) =>
      lines.push({
        type,
        sessionId: SESSION,
        isSidechain: false,
        uuid: `u${lines.length}`,
        timestamp: iso(minutes),
        message,
      });
    const assistant = (minutes: number, block: object) =>
      line(minutes, "assistant", { id: `m${lines.length}`, role: "assistant", content: [block] });
    return {
      lines,
      brief: (goal: string) => line(2, "user", { role: "user", content: `Goal: ${goal}` }),
      said: (minutes: number, text: string) => assistant(minutes, { type: "text", text }),
      call: (minutes: number, id: string, name: string, input: object) =>
        assistant(minutes, { type: "tool_use", id, name, input }),
      result: (minutes: number, id: string, content: string) =>
        line(minutes, "user", {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: id, content }],
        }),
    };
  };

  const printer = session();
  printer.brief("the demo printer prints a test page.");
  printer.said(3, `I'll sign in with ${PASSWORD_PIECE} first, then print a test page.`);
  printer.call(4, "sign-in", "Bash", {
    command: `${PASSWORD_PIECE} ./printer sign-in --queue front-office`,
  });
  printer.result(
    5,
    "sign-in",
    `Signed in to the front office queue\nremembered ${PASSWORD_PIECE}\nissued PRINTER_TOKEN=${TOKEN}\nready`,
  );
  printer.call(6, "keep", "Edit", {
    file_path: `${WORKTREE}/printer.env`,
    old_string: "QUEUE=back-office\n",
    new_string: `QUEUE=front-office\n${PASSWORD_PIECE}\n`,
  });
  printer.result(7, "keep", `The file ${WORKTREE}/printer.env has been updated.`);
  printer.call(10, "report", "mcp__infinitary__report", {
    text: REPORT_TEXT,
    summary: REPORT_SUMMARY,
  });
  seedCrewTranscript(userDataDir, SECRETS_TASK, `${SESSION}.jsonl`, printer.lines);

  const elsewhere = session();
  elsewhere.brief("the studio computer signs in to the demo printer.");
  elsewhere.said(3, ELSEWHERE_WORDS);
  seedCrewTranscript(userDataDir, ELSEWHERE_TASK, `${SESSION}.jsonl`, elsewhere.lines);

  const unsure = session();
  unsure.brief("the demo printer's queue has a name.");
  for (const value of UNSURE) unsure.said(3, unsureReport(value));
  seedCrewTranscript(userDataDir, UNSURE_TASK, `${SESSION}.jsonl`, unsure.lines);
  return userDataDir;
}

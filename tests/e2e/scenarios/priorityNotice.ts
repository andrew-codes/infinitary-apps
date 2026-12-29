import { PRIORITY_NOTICE_LEAD } from "../../../src/core/orchestrator/priorityNotice";
import type { Scenario } from "../mockProvider";
import { calledTool, sinceLastUser } from "../providerRequest";

/**
 * A crewmate that waits on a check-back while the first mate edits its task
 * (docs/report-sort.md, "The priority notice"). The captain's words name the
 * one edit each first mate turn makes; the crewmate reports its check-back
 * once and answers every notice in plain words, without a report.
 */
export const PRIORITY_NOTICE_TITLE = "Publish the meter release";
export const PRIORITY_NOTICE_WAIT = "the queued release check";
export const PRIORITY_NOTICE_ANSWER = "Noted; nothing I asked for still waits its turn.";

/** The captain's words for each edit, which the stand-in first mate reads. */
export const askPriority = (key: string, priority: number) => `Set ${key} to priority ${priority}.`;
export const askTitle = (key: string, title: string) => `Rename ${key} to "${title}".`;

export const priorityNotice: Scenario = () => (request) => {
  const { body, isFirstmate, wantsStream, hasToolResults } = request;
  if (!wantsStream) return undefined;
  const turn = sinceLastUser(body);
  if (isFirstmate) {
    const priority = /Set ([A-Z][A-Z0-9]*-\d+) to priority (\d)\./.exec(turn.user);
    const title = /Rename ([A-Z][A-Z0-9]*-\d+) to "([^"]+)"\./.exec(turn.user);
    if (!priority && !title) return undefined;
    if (hasToolResults) return { text: "Done." };
    const args = priority
      ? { task: priority[1] ?? "", priority: Number(priority[2]) }
      : { task: title?.[1] ?? "", title: title?.[2] ?? "" };
    return { calls: [{ name: "update_task", args }] };
  }
  if (!body.includes(PRIORITY_NOTICE_TITLE)) return undefined;
  if (turn.user.includes(PRIORITY_NOTICE_LEAD)) return { text: PRIORITY_NOTICE_ANSWER };
  if (calledTool(body, "report")) return { text: "The release waits for its check." };
  return {
    calls: [
      {
        name: "report",
        args: {
          text: "The release waits for its check.",
          check_back: { minutes: 90, waiting_for: PRIORITY_NOTICE_WAIT },
        },
      },
    ],
  };
};

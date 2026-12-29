import type { Scenario } from "../mockProvider";
import {
  isTaskRequest,
  latestServedTurn,
  providerToolCalls,
  sinceLastUser,
} from "../providerRequest";

/**
 * A task's markers (docs/task-record.md, "A task's markers"): the crewmate
 * of the task with this title files a follow-up with two markers and one
 * with a marker the app refuses, then reads the tasks tool by one marker,
 * by a prefix and by the follow-up's key. Each batch of tool answers it
 * hears goes on the journey's log, oldest first.
 */
export const MARKERS_TASK_TITLE = "Sweep the meter's open issues";
export const MARKERS_FOLLOWUP_TITLE = "Count the meter's long presses once";

export function taskMarkers(heard: string[][]): Scenario {
  return () =>
    ({ body, isFirstmate, wantsStream, hasToolResults }) => {
      if (!wantsStream || isFirstmate || !isTaskRequest(body, MARKERS_TASK_TITLE)) return undefined;
      const called = providerToolCalls(body).map((call) => call.name);
      const filed = called.filter((name) => name === "file_followup").length;
      const read = called.filter((name) => name === "tasks").length;
      if (filed === 0)
        return {
          calls: [
            {
              name: "file_followup",
              args: {
                title: MARKERS_FOLLOWUP_TITLE,
                goal: "A long press counts once.",
                why: "Issue 2065 reports long presses counted twice.",
                markers: ["item:2065", "item:2071"],
              },
            },
            {
              name: "file_followup",
              args: {
                title: "Count the meter's short presses",
                goal: "A short press counts once.",
                why: "Issue 2072 reports short presses missed.",
                markers: ["item 2072"],
              },
            },
          ],
        };
      if (!hasToolResults) return undefined;
      const { results } = sinceLastUser(body);
      if (read === 0) {
        heard.push(results);
        const key =
          /Filed follow-up ([A-Z][A-Z0-9]*-\d+)/.exec(results.join("\n"))?.[1] ?? "missing";
        return {
          calls: [
            { name: "tasks", args: { marker: "item:2065" } },
            { name: "tasks", args: { marker_prefix: "item:" } },
            { name: "tasks", args: { key } },
          ],
        };
      }
      // The turn's results run on from the follow-ups, so the reads are its last three.
      if (read === 3 && heard.length === 1) heard.push(results.slice(-3));
      return { text: "Filed the follow-up and found it by its markers." };
    };
}

/**
 * The same, with each command written as flags in Pi's own shell
 * (docs/axi-commands.md): the crewmate of the task with this title files
 * through `infinitary-task-axi followup --markers`, then lists by `--marker`,
 * whose page is one row, and by `--marker-prefix`, and reads the follow-up by
 * `--key`.
 */
export const MARKERS_COMMANDS_TITLE = "Sweep the hatch's open issues through its shell";

export function taskMarkerCommands(heard: string[][]): Scenario {
  return () =>
    ({ body, isFirstmate, wantsStream, hasToolResults, anthropicMessages }) => {
      if (!wantsStream || isFirstmate || anthropicMessages) return undefined;
      if (!isTaskRequest(body, MARKERS_COMMANDS_TITLE)) return undefined;
      const ran = providerToolCalls(body).length;
      if (ran === 0)
        return {
          calls: [
            {
              name: "bash",
              args: {
                command:
                  "infinitary-task-axi followup --title 'Grease the hatch hinges' --goal 'Every hinge turns freely.' --why 'Issue 2090 reports a stiff hinge.' --markers item:2090 --markers item:2091",
              },
            },
          ],
        };
      if (!hasToolResults) return undefined;
      const { results } = sinceLastUser(body);
      if (ran === 1) heard.push(results.slice(-1));
      const key = /Filed follow-up ([A-Z][A-Z0-9]*-\d+)/.exec(results.join("\n"))?.[1] ?? "missing";
      // One read a step: each command is a process of its own that answers within the shell's
      // 3 seconds, and three started at once on a slow Mac all ran out of them.
      const command = [
        "infinitary-task-axi tasks --marker item:2090",
        "infinitary-task-axi tasks --marker-prefix item:209",
        `infinitary-task-axi tasks --key ${key}`,
      ][ran - 1];
      if (command) return { calls: [{ name: "bash", args: { command } }] };
      if (ran === 4 && heard.length === 1) heard.push(results.slice(-3));
      return { text: "Filed the follow-up through the shell and found it by its markers." };
    };
}

/**
 * The first mate's tool answers as the app served them, each step's results
 * on the log, oldest first. A scripted turn's own outcome clips each answer
 * for diagnostics, so a journey that parses a whole answer reads it here.
 * It answers nothing, and is asked first so it sees every first mate step.
 */
export function firstmateAnswers(log: string[][]): Scenario {
  return Object.assign(
    () =>
      ({ body, isFirstmate, hasToolResults }: Parameters<ReturnType<Scenario>>[0]) => {
        if (isFirstmate && hasToolResults) log.push(latestServedTurn(body)?.toolResults ?? []);
        return undefined;
      },
    { answersFirst: true as const },
  );
}

import { inLanguage } from "@shared/i18n/current";
import { englishOf } from "@shared/i18n/said";
import { wordedActivity } from "@shared/i18n/wordedActivity";
import type { TaskActivityLine, TaskActivityRow } from "@shared/tasks";
import { TaskProtocol } from "../../src/core/tasks/taskProtocol";
import type { TaskService } from "../../src/core/tasks/taskService";
import { TaskTimeline } from "../../src/core/tasks/taskTimeline";

/**
 * A task's Activity lines of one kind as the record reads them and as a
 * window in `language` words them, folded lines included, oldest first,
 * each with whether its saved fact's English is the text agents read.
 */
export function activityWords(
  tasks: TaskService,
  id: string,
  kind: TaskActivityLine["kind"],
  language: string,
): { english: string[]; worded: string[]; factsMatch: boolean[] } {
  const protocol = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
    now: () => Date.now(),
    coalesceMs: 0,
    timeline: new TaskTimeline({ tasks }),
  });
  const detail = protocol.detail(id);
  const ofKind = (log: TaskActivityRow[]) =>
    log
      .flatMap((row) => [row, ...(row.folded ?? [])])
      .filter((line) => line.kind === kind)
      .sort((a, b) => a.at - b.at || a.id - b.id);
  const read = ofKind(detail.activityLog);
  const worded = inLanguage(language, () => wordedActivity(detail));
  return {
    english: read.map((line) => line.text),
    worded: ofKind(worded.activityLog).map((line) => line.text),
    factsMatch: read.map((line) => line.said !== undefined && englishOf(line.said) === line.text),
  };
}

/** The newest of those lines, as `activityWords` reads it. */
export function lastLine(words: ReturnType<typeof activityWords>): {
  english: string | undefined;
  worded: string | undefined;
  factsMatch: boolean | undefined;
} {
  return {
    english: words.english.at(-1),
    worded: words.worded.at(-1),
    factsMatch: words.factsMatch.at(-1),
  };
}

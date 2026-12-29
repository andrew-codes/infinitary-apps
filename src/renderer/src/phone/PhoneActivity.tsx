import type { PanelFeedLine } from "@infinitary/contracts";
import { formatDateTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { feedRelativeAge } from "@shared/relativeAge";
import { useEffect, useMemo, useState } from "react";
import {
  feedKeysOf,
  focusedKeyOf,
  linesInFocus,
  semanticKind,
} from "../../../panels/activity/feedRows";
import { useProjectFocus } from "../app/projectFocus";
import { useShellStore } from "../app/store";
import { useBoardTasks } from "../character/crew/useCrewBoard";
import { appReadExecutor } from "../plugins/reads/appExecutor";

/** Activity, newest first (design skill PhoneView): a kind dot, the task's key, the computer's words and an age. */
export function PhoneActivity() {
  const [lines, setLines] = useState<readonly PanelFeedLine[] | null>(null);
  useEffect(
    () =>
      appReadExecutor().subscribe(
        "feed.recent",
        {},
        { onValue: (value) => setLines(value as readonly PanelFeedLine[]), onError: () => {} },
      ),
    [],
  );
  const now = useMinute();
  const { pills, focus } = useProjectFocus();
  const rows = useMemo(() => {
    const shown = linesInFocus(lines ?? [], focusedKeyOf(pills?.projects ?? null, focus));
    const keys = feedKeysOf(shown);
    return shown.map((line, at) => ({ line, key: keys[at] ?? String(at) })).reverse();
  }, [lines, pills, focus]);
  const tasks = useBoardTasks();
  const ids = useMemo(() => new Map(tasks.map((task) => [task.key, task.id])), [tasks]);
  const openRecord = useShellStore((s) => s.openRecord);
  if (lines === null) return null;
  if (rows.length === 0) return <p className="phone-empty">{m.phoneActivityEmpty()}</p>;
  return (
    <ol className="phone-activity" data-phone-activity="">
      {rows.map(({ line, key }) => {
        const task = line.taskKey === undefined ? undefined : ids.get(line.taskKey);
        const words = (
          <>
            <i data-kind={semanticKind(line.kind)} />
            <span className="phone-activity-words">
              {line.taskKey && <code>{line.taskKey}</code>} {line.text}
            </span>
            <time dateTime={new Date(line.at).toISOString()} title={formatDateTime(line.at)}>
              {feedRelativeAge(line.at, now)}
            </time>
          </>
        );
        return (
          <li key={key}>
            {task ? (
              <button
                type="button"
                className="phone-activity-row"
                aria-description={m.phoneActivityOpenTaskHint()}
                onClick={() => openRecord(task)}
              >
                {words}
              </button>
            ) : (
              <div className="phone-activity-row">{words}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** The time the ages are drawn at, a new value each minute. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

import type { PanelTaskRow } from "@infinitary/contracts";
import {
  focusWithRing,
  useMinute,
  waitChainWords,
  waitRecordedTime,
  waitStopsOf,
} from "@infinitary/ui";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type AskLine, type AskPage, askLinesOf } from "./boardAsks";
import { BoardPager, countWords, focusWhenAble, pageRangeWords } from "./boardParts";
import * as m from "./messages.generated";

/**
 * Your asks as the board draws it (docs/task-board.md, "Your asks"): a page
 * of asks, each You asked and its time, its words on two lines and its done
 * count, then its lines - each task as a list row, and the fold its done
 * work sits in. The lines are one Tab stop: ↑ ↓ Home End move through the
 * page, turning to the next or previous page at either end, and Enter opens
 * a task as a tile does or opens a fold.
 */
export function BoardAsksView({
  page,
  face,
  onOpen,
  onFold,
  onPage,
  focusFirst,
  onLanded,
}: {
  page: AskPage;
  /** A task's head, title and status, as a list row of the board draws them. */
  face: (task: PanelTaskRow, word: string) => ReactNode;
  onOpen: (task: PanelTaskRow) => void;
  onFold: (askId: string) => void;
  onPage: (page: number) => void;
  /**
   * Above zero while a key asks focus onto the first line; `onLanded` lets
   * it go, so a later switch to this view by a click lands nowhere.
   */
  focusFirst: number;
  onLanded: () => void;
}) {
  const now = useMinute();
  const rootRef = useRef<HTMLElement>(null);
  const lines = askLinesOf(page);
  const [current, setCurrent] = useState<string | null>(null);
  // The lines' one Tab stop: the line last focused while it is drawn, else the first.
  const stop =
    current && lines.some((line) => line.id === current) ? current : (lines[0]?.id ?? null);
  /** A line to focus once the page holding it is drawn: "first", "last" or a line's id. */
  const [landing, setLanding] = useState<{ at: string; n: number } | null>(null);

  const lineOf = (id: string) =>
    rootRef.current?.querySelector<HTMLElement>(`[data-board-ask-line="${CSS.escape(id)}"]`) ??
    null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: each ask is answered once, as it comes
  useLayoutEffect(() => {
    if (focusFirst === 0) return;
    setLanding((last) => ({ at: "first", n: (last?.n ?? 0) + 1 }));
    onLanded();
  }, [focusFirst]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each landing is answered once, against the lines as drawn
  useLayoutEffect(() => {
    if (!landing) return;
    const id =
      landing.at === "first" ? lines[0]?.id : landing.at === "last" ? lines.at(-1)?.id : landing.at;
    if (!id || !lineOf(id)) return;
    setLanding(null);
    focusWhenAble(() => lineOf(id));
  }, [landing, page]);

  const onKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const from = (event.target as HTMLElement).getAttribute("data-board-ask-line");
    if (!from) return;
    const index = lines.findIndex((line) => line.id === from);
    if (index < 0) return;
    let next: number | null = null;
    // i18n-exempt: not shown (the keys' names)
    if (event.key === "ArrowDown") next = index + 1;
    else if (event.key === "ArrowUp") next = index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = lines.length - 1;
    else return;
    event.preventDefault();
    if (next >= lines.length) {
      if (page.page < page.pages - 1) {
        onPage(page.page + 1);
        setLanding((last) => ({ at: "first", n: (last?.n ?? 0) + 1 }));
      }
      return;
    }
    if (next < 0) {
      if (page.page > 0) {
        onPage(page.page - 1);
        setLanding((last) => ({ at: "last", n: (last?.n ?? 0) + 1 }));
      }
      return;
    }
    const id = lines[next]?.id;
    const element = id ? lineOf(id) : null;
    if (element) focusWithRing(element);
  };

  const line = (entry: AskLine) => {
    const common = {
      "data-board-ask-line": entry.id,
      tabIndex: stop === entry.id ? 0 : -1,
      onFocus: () => setCurrent(entry.id),
    };
    if (entry.kind === "done") {
      return (
        <button
          key={entry.id}
          type="button"
          className="fm-board-ask-fold"
          aria-expanded={entry.open ? "true" : "false"}
          {...common}
          onClick={() => onFold(entry.askId)}
        >
          <span className="fm-board-ask-fold-count">
            {m.nowPanelBoardAskFold({ count: entry.count })}
          </span>
          {!entry.open && <span className="fm-board-ask-fold-keys">{entry.keys}</span>}
        </button>
      );
    }
    const stops = waitStopsOf(entry.task);
    const chain = stops ? waitChainWords(stops.line, now) : undefined;
    const notes = [entry.release, chain].filter(Boolean).join(" · ");
    return (
      <button
        key={entry.id}
        type="button"
        className="fm-board-tile fm-board-ask-task"
        data-board-row=""
        data-board-ask-key={entry.task.key}
        data-board-ask-folded={entry.folded ? "" : undefined}
        aria-label={[entry.task.key, entry.task.title, entry.status, notes]
          .filter(Boolean)
          .join(" · ")}
        {...common}
        onClick={() => onOpen(entry.task)}
      >
        {face(entry.task, entry.word)}
        {notes && (
          <span className="fm-board-ask-note" data-board-ask-note="">
            {notes}
          </span>
        )}
      </button>
    );
  };

  const range = pageRangeWords(page);
  const lane = m.nowPanelBoardViewAsks();
  const pager = <BoardPager name="asks" lane={lane} at={page} onTurn={onPage} />;

  return (
    <section
      ref={rootRef}
      className="fm-board-list fm-board-asks"
      data-board-list="asks"
      aria-label={m.nowPanelBoardAsksLabel({ count: page.total })}
    >
      <div className="fm-board-list-head">
        <div className="fm-board-lane-head" data-board-lane-head="asks">
          <span className="fm-board-lane-label">{lane}</span>
          <span className="fm-board-n" data-board-count="asks">
            {page.total}
          </span>
          {pager}
        </div>
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrows move between the lines inside */}
      <div
        key={`asks:${page.page}`}
        className="fm-board-list-rows fm-board-asks-rows"
        data-board-list-rows=""
        onKeyDown={onKey}
      >
        {page.rows.length === 0 ? (
          <div className="fm-board-empty" data-board-empty="asks">
            {m.nowPanelBoardEmptyAsks()}
          </div>
        ) : (
          page.rows.map((row) => (
            <article key={row.ask.id} className="fm-board-ask" data-board-ask={row.ask.id}>
              <header className="fm-board-ask-head">
                <span className="fm-board-ask-when" data-board-ask-when="">
                  {m.nowPanelBoardAskedAt({ when: waitRecordedTime(row.ask.at, now) })}
                </span>
                <span className="fm-board-n" data-board-ask-done="">
                  {m.nowPanelBoardAskDone({
                    done: countWords(row.done),
                    total: countWords(row.tasks.length),
                  })}
                </span>
              </header>
              <p className="fm-board-ask-words" data-board-ask-words="">
                {row.words}
              </p>
              <div className="fm-board-rows fm-board-ask-lines">{row.lines.map(line)}</div>
            </article>
          ))
        )}
      </div>
      {page.total > 0 && (
        <div className="fm-board-list-foot">
          <span className="fm-board-n" data-board-range="asks">
            {range}
          </span>
          {pager}
        </div>
      )}
    </section>
  );
}

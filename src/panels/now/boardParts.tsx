import { focusWithRing } from "@infinitary/ui";
import * as m from "./messages.generated";

/**
 * What the board's lanes and Your asks draw alike (docs/task-board.md):
 * where a page sits, its Previous and Next, and focus that waits until the
 * page can take it.
 */

/** A page's place in its lane or list, as `boardPageOf` and `askPageOf` give it. */
type PagePlace = { page: number; pages: number; first: number; last: number; total: number };

/**
 * A count in the language the frame document names for numbers
 * (`data-locale`, docs/i18n.md "Formats"), or the runtime's own when it
 * names none.
 */
export function countWords(value: number): string {
  return value.toLocaleString(
    globalThis.document?.documentElement.getAttribute("data-locale") ?? undefined,
  );
}

/** "21–40 of 300": where a page sits in its lane. */
export function pageRangeWords(at: PagePlace): string {
  return m.nowPanelBoardRange({
    first: countWords(at.first),
    last: countWords(at.last),
    total: countWords(at.total),
  });
}

/**
 * Focuses what `find` names once this page may take focus - the app gives
 * it focus once a key has put the card up and it is drawn; until then a
 * page's own script cannot take it - trying each frame for up to two
 * seconds. A press of the header's button gives the page no focus, so focus
 * stays where it was.
 */
export function focusWhenAble(find: () => HTMLElement | null, frames = 120): void {
  const element = find();
  if (element) {
    focusWithRing(element);
    if (element.ownerDocument.activeElement === element) return;
  }
  if (frames > 0) requestAnimationFrame(() => focusWhenAble(find, frames - 1));
}

/** Previous and Next for a lane's pages: dim, never gone, at either end, so focus stays on them. */
export function BoardPager({
  name,
  lane,
  at,
  onTurn,
}: {
  /** The lane's id on its buttons' hooks. */
  name: string;
  /** The lane's name, in the buttons' labels. */
  lane: string;
  at: PagePlace;
  onTurn: (page: number) => void;
}) {
  if (at.pages <= 1) return null;
  const turn = (page: number) => {
    if (page < 0 || page >= at.pages) return;
    onTurn(page);
  };
  return (
    <span className="fm-board-pager">
      <button
        type="button"
        className="fm-board-page"
        data-board-page-prev={name}
        aria-disabled={at.page === 0 ? "true" : undefined}
        aria-label={m.nowPanelBoardPreviousPage({ lane })}
        onClick={() => turn(at.page - 1)}
      >
        {m.nowPanelBoardPrevious()}
      </button>
      <button
        type="button"
        className="fm-board-page"
        data-board-page-next={name}
        aria-disabled={at.page === at.pages - 1 ? "true" : undefined}
        aria-label={m.nowPanelBoardNextPage({ lane })}
        onClick={() => turn(at.page + 1)}
      >
        {m.nowPanelBoardNext()}
      </button>
    </span>
  );
}

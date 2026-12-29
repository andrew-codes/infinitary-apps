import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import type { MouseEvent } from "react";
import { useShellStore } from "../app/store";
import { StatusDot } from "../design/core/StatusDot";
import { askTabFocus } from "./taskTabs";
import { useTurnDoing } from "./useReplyDoing";
import "./cardThread.css";

const chevron = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="m9 18 6-6-6-6" />
  </svg>
);

/**
 * The working row on a card its crewmate answers before anyone wrote under
 * it (docs/card-threads.md, "Working before a thread"; the design skill's
 * components/cards/CardThread.prompt.md): with no thread there is no
 * thread's working row, so while the crewmate's turn runs this row sits
 * where a folded thread's latest line would - the list's still ember dot,
 * `working`, and what the crewmate does in this turn. It opens the task's
 * Crewmate tab in front of the card, which Hide returns to.
 *
 * Unlike the thread's status line (INF-7551) it holds no room once the
 * turn ends: the captain asked that the gap close, so the field goes back
 * under the hairline.
 */
export function WorkingBeforeThread({
  card,
  working,
}: {
  card: Pick<Card, "id" | "taskId">;
  working: boolean;
}) {
  const doing = useTurnDoing(working ? card.taskId : undefined);
  const taskId = card.taskId;
  if (!working || !taskId) return null;
  const open = (event: MouseEvent) => {
    // A key's press hands the focus to the Crewmate tab's strip, as a tab
    // key does (`goToTab`).
    if (event.detail === 0) askTabFocus();
    useShellStore.getState().openCrewmateView(taskId, { cardId: card.id });
  };
  return (
    <div data-working-before-thread="" style={{ minWidth: 0 }}>
      <button
        type="button"
        data-working-cue={card.id}
        aria-label={m.cardWorkingCueLabel()}
        onClick={open}
      >
        <span data-working-cue-dot="" aria-hidden="true">
          <StatusDot tone="busy" label="" nativeTitle={false} />
        </span>
        <span data-working-cue-state="">{m.cardThreadWorking()}</span>
        <span data-working-cue-doing="">{doing ?? ""}</span>
        {chevron}
      </button>
    </div>
  );
}

import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { useSyncExternalStore } from "react";
import { cardStage, cardStageUnreadSnapshot, subscribeCardStage } from "../app/cardStage";
import { newCardIndex, newCardOrigin, stackOf, unreadAround } from "../app/stack";
import { useShellStore } from "../app/store";
import { RowMenu } from "../design/core/RowMenu";
import { CHECK, CHEVRON } from "./icons";

/**
 * The pager beside the message box (design skill PhoneView): two chevrons
 * around the count, which opens the current titles, and "N new". It drives
 * the card layer's own paging (`app/cardStage.ts`), as the window's keys do.
 */
export function PhonePager() {
  const cards = useShellStore((s) => s.cards);
  const heldBackCardIds = useShellStore((s) => s.heldBackCardIds);
  const records = useShellStore((s) => s.records);
  const cardIndex = useShellStore((s) => s.cardIndex);
  const unreadCardIds = useShellStore((s) => s.unreadCardIds);
  const newPass = useShellStore((s) => s.newPass);
  const lightListRow = useShellStore((s) => s.lightListRow);
  useSyncExternalStore(subscribeCardStage, cardStageUnreadSnapshot);
  const shown = stackOf({ cards, heldBackCardIds, records });
  if (shown.length < 2) return null;
  const index = Math.min(cardIndex, shown.length - 1);
  const visibleId = cardStage()?.visibleId;
  const visible = shown.findIndex((entry) => entry.id === visibleId);
  const origin = newCardOrigin(false, visible < 0 ? index : visible);
  const unread = unreadAround(shown, origin, unreadCardIds);
  const count = unread.before + unread.after;
  const fresh = count > 0 && newCardIndex(shown, origin, unreadCardIds, newPass) >= 0;
  return (
    <div className="phone-pager" data-phone-pager="">
      <button
        type="button"
        className="phone-icon"
        data-phone-page="previous"
        aria-label={m.uiCardStackPrevious()}
        onClick={() => cardStage()?.page(-1)}
      >
        <span className="phone-back-mark">{CHEVRON}</span>
      </button>
      <RowMenu
        label={m.phoneCardsPagerPosition({
          position: formatNumber(index + 1),
          total: formatNumber(shown.length),
        })}
        word={`${index + 1}/${shown.length}`}
        items={shown.map((entry, at) => ({
          id: entry.id,
          label: entry.title,
          ...(at === index ? { trailing: CHECK } : {}),
          onSelect: () => lightListRow(at),
        }))}
      />
      <button
        type="button"
        className="phone-icon"
        data-phone-page="next"
        aria-label={m.uiCardStackNext()}
        onClick={() => cardStage()?.page(1)}
      >
        <span className="phone-next-mark">{CHEVRON}</span>
        {unread.after > 0 && !fresh && <span className="phone-unread" />}
      </button>
      {fresh && (
        <button
          type="button"
          className="phone-new"
          data-phone-new=""
          onClick={() => cardStage()?.showNew()}
        >
          <span>{m.uiCardStackNew({ count })}</span>
        </button>
      )}
    </div>
  );
}

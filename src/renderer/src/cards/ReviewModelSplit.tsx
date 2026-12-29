import type { CardAction } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import type { Slot } from "@shared/modelSlots";
import type { ReviewModels } from "@shared/reviewModels";
import type React from "react";
import { useCallback, useRef, useState } from "react";
import { useCommandKeys } from "../app/keyHints";
import type { StoredReviewModelPick } from "../app/reviewModelPicks";
import { useShellStore } from "../app/store";
import { type CascadeItem, MenuCascade } from "../design/core/MenuCascade";
import { useRestLabelWith } from "../design/core/restLabel";
import { slotWords } from "../design/quota/SlotBadge";
import { modelMenuItems } from "./RecordModelMenu";

/** Where the model's or level's name sits in the button's words, whatever the language's order. */
const NAME_MARK = "\u0000";

/** The chevron segment's width, and how far short of the pill's top and bottom the hairline stops. */
const CHEVRON_WIDTH = 30;
const HAIRLINE_INSET = 8;

/** The attribute `cards.review-model` finds the shown card's chevron by. */
export const REVIEW_MODEL_CHEVRON = "data-review-model-menu";

/** What the model that did the work the review reads is tagged with. */
const TAG_WORDS = {
  planned: m.cardReviewModelPlanned,
  built: m.cardReviewModelBuilt,
  reviewed: m.cardReviewModelReviewed,
} as const;

/** The words of a picked button: "Critique with GPT-6.2 Sol", the name lit. */
function pickedWords(label: string, pick: StoredReviewModelPick): React.ReactNode {
  const name = "level" in pick.pick ? slotWords(pick.pick.level) : (pick.name ?? pick.pick.model);
  const text =
    "level" in pick.pick
      ? m.cardReviewModelAt({ button: label, level: NAME_MARK })
      : m.cardReviewModelWith({ button: label, model: NAME_MARK });
  const [before = "", after = ""] = text.split(NAME_MARK);
  return (
    <span data-review-model-words="">
      {before}
      <span data-review-model-name="" style={{ color: "var(--accent)" }}>
        {name}
      </span>
      {after}
    </span>
  );
}

/** The name a pick reads by in the chevron's label. */
function pickName(pick: StoredReviewModelPick): string {
  return "level" in pick.pick ? slotWords(pick.pick.level) : (pick.name ?? pick.pick.model);
}

/** What the menu read: the host's answer, or a read that failed with its raw error. */
type MenuRead = ReviewModels | { ok: false; error: string };

/** Why a card's button lists no models now, in the catalog's words. */
const UNREAD_WORDS: Record<Extract<ReviewModels, { ok: false }>["reason"], () => string> = {
  "no-menu": () => m.cardReviewModelNoMenu(),
  "no-routing": () => m.cardReviewModelNoRouting(),
};

/**
 * The menu's items: Auto first, checked while nothing is picked, then the
 * record menu's levels (`modelMenuItems`), the planner's or builder's model
 * tagged in place of its provider and a level's Auto naming a standing
 * direction's pick.
 */
export function reviewModelItems(
  read: MenuRead | null,
  actionId: string,
  pick: StoredReviewModelPick | undefined,
  choose: (next: StoredReviewModelPick | null) => void,
): CascadeItem[] {
  const auto: CascadeItem = {
    id: "auto",
    label: m.recordModelMenuAuto(),
    detail: m.cardReviewModelAutoDetail(),
    chosen: pick === undefined,
    ...(pick === undefined ? {} : { onSelect: () => choose(null) }),
  };
  if (read === null)
    return [
      auto,
      { separator: true },
      { id: "reading", label: m.recordModelMenuReading(), disabled: true },
    ];
  if (!read.ok)
    return [
      auto,
      { separator: true },
      {
        id: "unread",
        label: m.recordModelMenuUnread(),
        detail: "reason" in read ? UNREAD_WORDS[read.reason]() : read.error,
        disabled: true,
      },
    ];
  const level: Slot | undefined = pick
    ? "level" in pick.pick
      ? pick.pick.level
      : pick.level
    : undefined;
  return [
    auto,
    { separator: true },
    ...modelMenuItems(
      read.levels,
      { level, model: pick && "model" in pick.pick ? pick.pick.model : undefined },
      (to, at) =>
        choose(
          "model" in to
            ? { actionId, pick: to, ...(at.name ? { name: at.name } : {}), level: at.level }
            : { actionId, pick: to },
        ),
      {
        tag: (model) => model.tag && { kind: model.tag, words: TAG_WORDS[model.tag]() },
        autoDetail: (each) =>
          each.direction
            ? m.cardReviewModelAutoDirection({ model: each.name })
            : m.recordModelMenuAutoPick({ model: each.name }),
        autoNone: m.cardReviewModelNone(),
      },
    ),
  ];
}

/**
 * A review button with its model menu (design skill Button, "A split
 * button"; docs/delivery-rigor.md, "Choosing the model that reviews"):
 * Critique on a ready plan card, Advise on a Review finding card or Review carefully on a merge card, drawn
 * as one pill whose border wraps the words and a chevron segment, parted by
 * a hairline. The words half is the card's own footer button and presses as
 * it always has; the chevron is its own Tab stop that opens the menu, which
 * ↓ on it and `cards.review-model` open too, and Delete or Backspace on it
 * clears a pick. A pick only sets the model the press will use.
 */
export function ReviewModelSplit({
  cardId,
  action,
  label,
  variant,
  busy,
  children,
}: {
  cardId: string;
  action: CardAction;
  /** The button's own words, which the menu's labels name. */
  label: string;
  variant: NonNullable<CardAction["variant"]>;
  /** The card's press is in flight: the chevron waits with the button. */
  busy: boolean;
  /** The card's footer button, given the words and the style that make it the pill's first half. */
  children: (half: { words: React.ReactNode; style: React.CSSProperties }) => React.ReactNode;
}) {
  const stored = useShellStore((s) => s.reviewModelPicks[cardId]);
  const pick = stored?.actionId === action.id ? stored : undefined;
  const setPick = useShellStore((s) => s.setReviewModelPick);
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<MenuRead | null>(null);
  const [lit, setLit] = useState<"words" | "chevron" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const asked = useRef(0);
  const { keys, "aria-keyshortcuts": shortcuts } = useCommandKeys("cards.review-model");

  const show = useCallback(() => {
    setOpen(true);
    setRead(null);
    const ask = ++asked.current;
    const reviewModels = window.infinitary.cards.reviewModels;
    if (!reviewModels) return;
    reviewModels(cardId, action.id)
      .then((answer) => {
        if (asked.current === ask) setRead(answer);
      })
      .catch((caught: unknown) => {
        if (asked.current === ask)
          setRead({ ok: false, error: caught instanceof Error ? caught.message : String(caught) });
      });
  }, [cardId, action.id]);

  const close = useCallback(() => {
    setOpen(false);
    trigger.current?.focus();
  }, []);

  const choose = (next: StoredReviewModelPick | null) => setPick(cardId, next);

  const chevronLabel = pick
    ? m.cardReviewModelChevronPicked({ button: label, model: pickName(pick) })
    : m.cardReviewModelChevron({ button: label });
  const rest = useRestLabelWith<HTMLButtonElement>(
    chevronLabel,
    { keys },
    {
      ref: trigger,
      onPointerEnter: () => setLit("chevron"),
      onPointerLeave: () => setLit(null),
      onKeyDown: (event) => {
        if (event.key === "ArrowDown" && !open) {
          event.preventDefault();
          show();
        } else if ((event.key === "Delete" || event.key === "Backspace") && pick) {
          event.preventDefault();
          choose(null);
        }
      },
    },
  );

  const primary = variant === "primary";
  const border = variant === "danger" ? "var(--danger)" : primary ? "transparent" : "var(--line-2)";
  const litBackground = primary
    ? "var(--accent-hover)"
    : variant === "danger"
      ? "var(--danger-dim)"
      : "var(--bg-3)";
  const radius = "calc(var(--radius-m) - 1px)";
  return (
    <span
      data-review-model-split=""
      style={{
        display: "inline-flex",
        alignItems: "stretch",
        position: "relative",
        maxWidth: "100%",
        minWidth: 0,
        flexShrink: 0,
        border: `1px solid ${border}`,
        borderRadius: "var(--radius-m)",
        background: primary ? "var(--accent)" : "transparent",
      }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only tracks the pointer to light its half */}
      <span
        style={{ display: "inline-flex", minWidth: 0 }}
        onPointerEnter={() => setLit("words")}
        onPointerLeave={() => setLit(null)}
      >
        {children({
          words: pick ? pickedWords(label, pick) : label,
          style: {
            border: 0,
            borderStartStartRadius: radius,
            borderEndStartRadius: radius,
            borderStartEndRadius: 0,
            borderEndEndRadius: 0,
            // Whole words: a long model name moves the button down a row, never splits a word.
            whiteSpace: "normal",
            overflowWrap: "normal",
          },
        })}
      </span>
      <span
        aria-hidden="true"
        data-review-model-hairline=""
        style={{
          alignSelf: "stretch",
          width: 1,
          margin: `${HAIRLINE_INSET}px 0`,
          background: "var(--line-2)",
          visibility: lit ? "hidden" : "visible",
        }}
      />
      <button
        {...rest}
        type="button"
        {...{ [REVIEW_MODEL_CHEVRON]: "" }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={chevronLabel}
        aria-keyshortcuts={shortcuts}
        disabled={busy}
        onClick={() => (open ? close() : show())}
        style={{
          width: CHEVRON_WIDTH,
          flexShrink: 0,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          border: 0,
          padding: 0,
          cursor: busy ? "default" : "pointer",
          color: primary ? "var(--on-accent)" : "var(--fg-2)",
          background: lit === "chevron" && !busy ? litBackground : "transparent",
          borderStartEndRadius: radius,
          borderEndEndRadius: radius,
          opacity: busy ? 0.4 : 1,
          transition: "background var(--dur-fast) var(--ease-out)",
        }}
      >
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <MenuCascade
        open={open}
        label={m.cardReviewModelHead({ button: label })}
        items={reviewModelItems(read, action.id, pick, choose)}
        trigger={trigger}
        onClose={close}
      />
    </span>
  );
}

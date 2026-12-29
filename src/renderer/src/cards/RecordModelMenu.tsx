import * as m from "@shared/i18n/messages.generated";
import type { Slot } from "@shared/modelSlots";
import {
  type ModelSwitchView,
  SWITCH_MISS_MESSAGES,
  type SwitchLevel,
  type SwitchModel,
  type SwitchOptions,
} from "@shared/modelSwitch";
import { useCallback, useRef, useState } from "react";
import { type CascadeItem, MenuCascade } from "../design/core/MenuCascade";
import type { RowMenuItem } from "../design/core/MenuPanel";
import { SlotBadge, SlotBars, slotWords } from "../design/quota/SlotBadge";

export type ModelPick = { model: string } | { level: Slot };

/** What a menu shows beyond the record's: a model's tag in place of its provider, and each level's Auto words. */
export type ModelMenuMarks = {
  tag?: (model: SwitchModel) => { kind: string; words: string } | undefined;
  autoDetail?: (auto: NonNullable<SwitchLevel["auto"]>) => string;
  autoNone?: string;
};

/**
 * A model menu's items from what the host listed (`inf:task:switch-options`,
 * or a review button's `inf:cards:review-models`): one row per Difficulty
 * level, its badge's bars beside its word and a check on the level chosen,
 * each opening Auto, which names the app's pick there now, then each model
 * placed there with its provider or its tag, a check on the one chosen and
 * a dim one saying why it cannot take the run. `chosen.level` is the level
 * a choice that names no level means. A pick also hands over the level and
 * the model's name it was made at.
 */
export function modelMenuItems(
  levels: readonly SwitchLevel[],
  chosen: { level: Slot | null | undefined; model?: string | undefined },
  pick: (to: ModelPick, at: { level: Slot; name?: string }) => void,
  marks: ModelMenuMarks = {},
): CascadeItem[] {
  const named = chosen.model;
  return levels.map((each) => {
    const here = chosen.level === each.level;
    const models: RowMenuItem[] = each.models.map((model) => {
      const isChosen = here && named === model.key;
      const tag = marks.tag?.(model);
      return {
        id: `model:${each.level}:${model.key}`,
        label: model.name,
        chosen: isChosen,
        trailing: (
          <span
            data-menu-model-tag={tag?.kind ?? "provider"}
            style={{
              fontSize: "var(--text-xs)",
              color: tag ? "var(--accent)" : "var(--fg-3)",
            }}
          >
            {tag?.words ?? model.provider}
          </span>
        ),
        ...(model.miss ? { disabled: true, detail: m[SWITCH_MISS_MESSAGES[model.miss]]() } : {}),
        // The current choice changes nothing: its pick only closes the menu.
        ...(isChosen
          ? {}
          : {
              onSelect: () => pick({ model: model.key }, { level: each.level, name: model.name }),
            }),
      };
    });
    const levelChosen = here && named === undefined;
    return {
      id: `level:${each.level}`,
      label: slotWords(each.level),
      leading: <SlotBars slot={each.level} />,
      chosen: here,
      submenu: {
        label: m.recordModelMenuLevel({ level: slotWords(each.level) }),
        items: [
          {
            id: `auto:${each.level}`,
            label: m.recordModelMenuAuto(),
            chosen: levelChosen,
            ...(each.auto
              ? {
                  detail:
                    marks.autoDetail?.(each.auto) ??
                    m.recordModelMenuAutoPick({ model: each.auto.name }),
                }
              : { disabled: true, detail: marks.autoNone ?? m.recordModelMenuAutoNone() }),
            ...(levelChosen
              ? {}
              : { onSelect: () => pick({ level: each.level }, { level: each.level }) }),
          },
          ...(models.length > 0 ? [{ separator: true as const }, ...models] : []),
        ],
      },
    };
  });
}

/**
 * The record's Model value (docs/task-record.md, "The model menu"): the
 * model the task runs on, or while a switch waits the running model, dim,
 * an arrow and the pick. For started work that may switch it is a button
 * that opens the model menu, and `task.switch-model` presses it; a pick asks
 * the host's switch as the captain, which waits for a running turn to end.
 */
export function RecordModelValue({
  taskId,
  model,
  tier,
  modelSwitch,
  switchable,
}: {
  taskId: string;
  model: string;
  tier: Slot | null;
  modelSwitch: ModelSwitchView | undefined;
  switchable: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<SwitchOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const read = useRef(0);

  const show = useCallback(() => {
    setOpen(true);
    setError(null);
    setOptions(null);
    const ask = ++read.current;
    window.infinitary.task
      .switchOptions(taskId)
      .then((answer) => {
        if (read.current === ask) setOptions(answer);
      })
      .catch((caught: unknown) => {
        if (read.current === ask)
          setOptions({
            ok: false,
            text: caught instanceof Error ? caught.message : String(caught),
          });
      });
  }, [taskId]);

  const close = useCallback(() => {
    setOpen(false);
    trigger.current?.focus();
  }, []);

  const pick = (to: ModelPick) => {
    window.infinitary.task
      .switchModel(taskId, to)
      .then((answer) => {
        if (!answer.ok) setError(answer.text);
      })
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : String(caught));
      });
  };

  const waiting = modelSwitch?.state === "waiting";
  const to = modelSwitch?.to ?? m.crewmateModelSwitchAnother();
  const words = !modelSwitch ? (
    <span data-task-fact="model" title={model}>
      {model}
    </span>
  ) : waiting ? (
    <span
      data-task-fact="model"
      data-record-model-switch="waiting"
      title={`${modelSwitch.running} → ${to}`}
    >
      <span style={{ color: "var(--fg-3)" }}>{modelSwitch.running}</span>
      <span aria-hidden="true" style={{ color: "var(--fg-3)", margin: "0 var(--space-1)" }}>
        →
      </span>
      {to}
    </span>
  ) : (
    <span data-task-fact="model" data-record-model-switch="switching" title={to}>
      {to}
    </span>
  );
  const label = !modelSwitch
    ? m.recordModelMenuTrigger({ model })
    : waiting
      ? m.recordModelMenuTriggerWaiting({ running: modelSwitch.running, to })
      : m.recordModelMenuTriggerSwitching({ to });

  if (!switchable) return words;

  const items: CascadeItem[] =
    options === null
      ? [{ id: "reading", label: m.recordModelMenuReading(), disabled: true }]
      : options.ok
        ? modelMenuItems(
            options.levels,
            { level: options.chosen.level ?? tier, model: options.chosen.model },
            pick,
            {
              tag: (each) =>
                options.running === each.key
                  ? { kind: "running", words: m.recordModelMenuRunning() }
                  : undefined,
            },
          )
        : [
            {
              id: "unread",
              label: m.recordModelMenuUnread(),
              detail: options.text,
              disabled: true,
            },
          ];

  return (
    <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
      <button
        ref={trigger}
        type="button"
        className="model-menu"
        data-record-model-menu=""
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            show();
          }
        }}
      >
        {words}
        <svg
          aria-hidden="true"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ flexShrink: 0, color: "var(--fg-3)" }}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <MenuCascade
        open={open}
        label={m.recordModelMenuLabel()}
        items={items}
        trigger={trigger}
        onClose={close}
      />
      {error && (
        <span
          role="alert"
          data-record-model-menu-error=""
          style={{
            color: "var(--danger)",
            fontSize: "var(--text-xs)",
            whiteSpace: "normal",
            maxWidth: 320,
          }}
        >
          {error}
        </span>
      )}
    </span>
  );
}

/**
 * The record's Difficulty value while a switch waits for a level other than
 * the one the task runs at: the running level's badge, dim, an arrow and the
 * level it goes to; while the switch runs, the level it goes to.
 */
export function RecordTierValue({
  tier,
  modelSwitch,
}: {
  tier: Slot;
  modelSwitch: ModelSwitchView | undefined;
}) {
  const level = modelSwitch?.level;
  if (!modelSwitch || !level || level === tier) return <SlotBadge slot={tier} />;
  if (modelSwitch.state === "switching") return <SlotBadge slot={level} />;
  return (
    <span
      data-record-tier-switch=""
      role="img"
      aria-label={m.recordModelMenuTierWaiting({ running: slotWords(tier), to: slotWords(level) })}
      style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-1)" }}
    >
      <SlotBadge slot={tier} style={{ opacity: 0.5 }} />
      <span aria-hidden="true" style={{ color: "var(--fg-3)" }}>
        →
      </span>
      <SlotBadge slot={level} />
    </span>
  );
}

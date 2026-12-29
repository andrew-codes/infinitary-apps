import type { AddedItem } from "@shared/addedItems";
import * as m from "@shared/i18n/messages.generated";
import { type ComponentProps, Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../design/core/Button";
import { AddedLines, AddedPress, RemoveAsk, updateAdded } from "./AddedItemRow";
import { PolicyLockedValue } from "./policyLock";
import { ROW_GAP, type SettingRow } from "./settingRows";

export type AddedRow = {
  title: string;
  added: AddedItem;
  policyBlocked?: true | undefined;
  error?: string | undefined;
};

/**
 * The rows of what was added from elsewhere, in Settings, Panels' Added and
 * in Community's Added: each item's lines, then Update or Turn back on, and
 * Remove, which asks once in the row.
 */
export function AddedRows({
  rows,
  row,
  question,
  saving,
  save,
  remove,
  pageOf,
}: {
  rows: readonly AddedRow[];
  /** Draws the item's `SettingRow` under the id its page gives it, which tests/settings-place-coverage.test.ts reads there. */
  row: (id: string, drawn: Omit<ComponentProps<typeof SettingRow>, "id">) => ReactNode;
  question: (name: string) => string;
  saving: boolean;
  /** Runs one change, reading the rows again after it, and keeps its error. */
  save: (change: () => Promise<unknown>) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
  /** The page an item's address opens, for rows that draw it as a link. */
  pageOf?: (added: AddedItem) => string | undefined;
}) {
  const [asking, setAsking] = useState<string | null>(null);
  const focusRemove = useRef<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // The question takes focus as it opens and gives it back to the row's Remove when the item is kept.
  useEffect(() => {
    if (asking !== null) {
      box.current?.querySelector<HTMLButtonElement>("[data-runbook-remove-confirm]")?.focus();
      return;
    }
    const id = focusRemove.current;
    focusRemove.current = null;
    if (id !== null)
      box.current
        ?.querySelector<HTMLButtonElement>(`[data-added-remove="${CSS.escape(id)}"]`)
        ?.focus();
  }, [asking]);
  const busy = saving || asking !== null;
  return (
    <div ref={box} style={{ display: "flex", flexDirection: "column", gap: ROW_GAP }}>
      {rows.map(({ title, added, policyBlocked, error }) => (
        <Fragment key={added.id}>
          {row(added.id, {
            title,
            description: "",
            detail: <AddedLines added={added} page={pageOf?.(added)} />,
            error: error ?? null,
            control:
              asking === added.id ? (
                <RemoveAsk
                  name={title}
                  question={question(title)}
                  saving={saving}
                  remove={() => void save(() => remove(added.id)).finally(() => setAsking(null))}
                  keep={() => {
                    focusRemove.current = added.id;
                    setAsking(null);
                  }}
                />
              ) : (
                <div style={{ display: "flex", alignItems: "center", gap: ROW_GAP }}>
                  {policyBlocked ? (
                    <PolicyLockedValue>{m.settingsPolicyBlocked()}</PolicyLockedValue>
                  ) : null}
                  <AddedPress
                    name={title}
                    added={added}
                    disabled={busy}
                    update={() => void save(() => updateAdded(added.id))}
                    turnOn={() => void save(() => window.infinitary.settings.turnAddedOn(added.id))}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    data-added-remove={added.id}
                    aria-label={m.settingsRunbooksRemoveNamed({ name: title })}
                    disabled={busy}
                    onClick={() => setAsking(added.id)}
                  >
                    {m.settingsRunbooksRemoveConfirm()}
                  </Button>
                </div>
              ),
          })}
        </Fragment>
      ))}
    </div>
  );
}

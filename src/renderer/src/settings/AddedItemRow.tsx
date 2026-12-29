import type { AddedItem } from "@shared/addedItems";
import { addedFromLine, addedStateLine } from "@shared/addedItemWords";
import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useShellStore } from "../app/store";
import { Button } from "../design/core/Button";
import { AddressLink } from "./AddressLink";
import { ROW_GAP, SETTINGS_QUIET_TEXT } from "./settingRows";

/**
 * What a runbook or panel added from elsewhere adds to its row in Settings
 * (docs/personal-panels.md, "Updates and withdrawals"): who made it, from
 * where and which version, what Community last said of it, and Update,
 * Turn back on and Remove.
 */

const QUIET: React.CSSProperties = { fontSize: "var(--text-sm)", color: SETTINGS_QUIET_TEXT };

/** Where the address stands in the line, so it draws as a link of its own. */
const SOURCE_MARK = "\u0000";

export function AddedLines({
  added,
  page,
}: {
  added: AddedItem;
  /** The page the item's address opens; without one the address is plain text. */
  page?: string | undefined;
}) {
  const line = addedStateLine(added);
  const [before, after = ""] = addedFromLine({ ...added, source: SOURCE_MARK }).split(SOURCE_MARK);
  return (
    <>
      <div data-added-from="" style={{ ...QUIET, overflowWrap: "anywhere" }}>
        {page === undefined ? (
          addedFromLine(added)
        ) : (
          <>
            {before}
            <AddressLink address={added.source} url={page} />
            {after}
          </>
        )}
      </div>
      {line ? (
        <div
          data-added-state={
            added.stopped ? "stopped" : (added.withdrawn ?? (added.asking ? "asking" : "update"))
          }
          style={{
            fontSize: "var(--text-sm)",
            color: added.stopped
              ? "var(--warn)"
              : added.withdrawn
                ? SETTINGS_QUIET_TEXT
                : "var(--fg-1)",
          }}
        >
          {line}
        </div>
      ) : null}
    </>
  );
}

/** Turn back on for a stopped item, Update for one with a newer version, or neither. */
export function AddedPress({
  name,
  added,
  disabled,
  update,
  turnOn,
}: {
  name: string;
  added: AddedItem;
  disabled: boolean;
  update: () => void;
  turnOn: () => void;
}) {
  if (added.stopped)
    return (
      <Button
        size="sm"
        variant="secondary"
        data-added-turn-on={added.id}
        aria-label={m.settingsAddedTurnOnNamed({ name })}
        disabled={disabled}
        onClick={turnOn}
      >
        {m.settingsAddedTurnOn()}
      </Button>
    );
  if (added.update === undefined) return null;
  return (
    <Button
      size="sm"
      variant="primary"
      data-added-update={added.id}
      aria-label={m.settingsAddedUpdateNamed({ name, version: added.update })}
      disabled={disabled}
      onClick={update}
    >
      {m.settingsAddedUpdate()}
    </Button>
  );
}

/**
 * Asks for the newest version. Settings covers the stage, so the card a
 * press put up comes forward; a refusal is thrown in the window's words.
 */
export async function updateAdded(id: string): Promise<void> {
  const answer = await window.infinitary.settings.updateAdded(id);
  if (answer.went === "refused") throw new Error(m.settingsAddedUpdateFailed());
  if (answer.went !== "asking") return;
  const shell = useShellStore.getState();
  shell.setView("home");
  shell.focusCard(answer.card);
}

/** The one question before a Remove, in the row's place for its controls. */
export function RemoveAsk({
  name,
  question,
  saving,
  remove,
  keep,
}: {
  name: string;
  question: string;
  saving: boolean;
  remove: () => void;
  keep: () => void;
}) {
  return (
    <fieldset
      aria-label={m.settingsRunbooksRemoveNamed({ name })}
      data-runbook-remove-ask=""
      style={{
        display: "flex",
        alignItems: "center",
        gap: ROW_GAP,
        flexWrap: "wrap",
        margin: 0,
        padding: 0,
        border: "none",
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        keep();
      }}
    >
      <span style={{ fontSize: "var(--text-sm)" }}>{question}</span>
      <Button
        size="sm"
        variant="danger"
        data-runbook-remove-confirm=""
        pending={saving}
        disabled={saving}
        onClick={remove}
      >
        {m.settingsRunbooksRemoveConfirm()}
      </Button>
      <Button size="sm" variant="secondary" disabled={saving} onClick={keep}>
        {m.settingsRunbooksRemoveKeep()}
      </Button>
    </fieldset>
  );
}

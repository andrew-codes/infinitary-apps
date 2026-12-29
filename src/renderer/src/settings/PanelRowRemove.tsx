import * as m from "@shared/i18n/messages.generated";
import { useShellStore } from "../app/store";
import { Button, IconButton } from "../design";
import { TrashIcon } from "../plugins/RemoveQuestion";

/**
 * What removing a panel by hand adds to a row (design skill
 * `components/core/PanelsSettings.prompt.md`, "Removing a row"): the Remove
 * button in Settings → General's list, and the line an app or runbook row
 * in Settings → Panels shows for ⌫ in place of its state. The question the row turns into is the window's
 * own (`plugins/RemoveQuestion.tsx`).
 */

export function RowRemoveButton({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <IconButton
      label={m.panelRemoveNamed({ title })}
      size={24}
      data-panels-remove=""
      style={{ color: "var(--fg-3)", flexShrink: 0 }}
      onClick={onPress}
    >
      <TrashIcon />
    </IconButton>
  );
}

/** What ⌫ says on a row whose panel cannot be removed here. */
export function RowKeptLine({ kind }: { kind: "app" | "runbook" }) {
  return (
    <span
      data-panels-kept={kind}
      role="status"
      style={{
        marginInlineStart: "auto",
        display: "flex",
        alignItems: "center",
        gap: "var(--space-2)",
        minWidth: 0,
        fontSize: "var(--text-sm)",
        color: "var(--fg-3)",
      }}
    >
      <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {kind === "app" ? m.settingsPanelsAppOnlyHides() : m.settingsPanelsRunbookOnly()}
      </span>
      {kind === "runbook" && (
        <Button
          variant="ghost"
          size="sm"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => useShellStore.setState({ settingsSection: "runbooks" })}
        >
          {m.settingsPanelsRunbooks()}
        </Button>
      )}
    </span>
  );
}

import type { AutomationSpec, AutomationWatchPreview } from "@shared/automation";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { useState } from "react";
import { Button } from "../design";
import { messageOf, NOTE_STYLE } from "./automationParts";

/**
 * A watch's Preview (docs/automation.md, "Watches"): Read it once makes the
 * rule's read one time, on the captain's press only, so typing a path never
 * reads the host, and shows the answer's first lines as the watch would
 * compare them.
 */
export function WatchPreview({
  spec,
  projectId,
}: {
  spec: AutomationSpec;
  projectId: string | undefined;
}) {
  const key = JSON.stringify([spec, projectId ?? null]);
  const [read, setRead] = useState<{
    key: string;
    answer?: AutomationWatchPreview;
    refused?: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = read?.key === key ? read : null;
  const readOnce = async () => {
    setBusy(true);
    try {
      const answer = await window.infinitary.automation.watchPreview(
        spec,
        projectId ? { projectId } : undefined,
      );
      setRead({ key, answer });
    } catch (caught) {
      setRead({ key, refused: messageOf(caught) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      data-automation-watch-preview
      style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)", marginTop: 8 }}
    >
      <Button
        type="button"
        variant="secondary"
        disabled={busy}
        onClick={readOnce}
        style={{ alignSelf: "flex-start" }}
      >
        {m.settingsAutomationWatchReadOnce()}
      </Button>
      {shown?.refused ? <span style={NOTE_STYLE}>{shown.refused}</span> : null}
      {shown?.answer && shown.answer.total === 0 ? (
        <span style={NOTE_STYLE}>{m.settingsAutomationWatchPreviewEmpty()}</span>
      ) : null}
      {shown?.answer && shown.answer.total > 0 ? (
        <>
          <span style={NOTE_STYLE}>
            {m.settingsAutomationWatchPreviewLines({
              shown: formatNumber(shown.answer.lines.length),
              total: formatNumber(shown.answer.total),
            })}
          </span>
          <ol
            className="inf-mono"
            style={{
              margin: 0,
              paddingInlineStart: "var(--space-5)",
              fontFamily: "var(--font-mono)",
              fontSize: "var(--text-xs)",
              color: "var(--fg-2)",
              overflowWrap: "anywhere",
            }}
          >
            {shown.answer.lines.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: an answer's lines may repeat, and their order is the answer's
              <li key={index}>{line}</li>
            ))}
          </ol>
        </>
      ) : null}
    </div>
  );
}

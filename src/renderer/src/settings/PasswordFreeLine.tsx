import * as m from "@shared/i18n/messages.generated";
import type { ReactNode } from "react";
import { Button } from "../design";
import { useCopied } from "./DevicesLinks";
import { SettingError } from "./settingRows";

/**
 * Keep the manual command and Copy available even when the controlling
 * computer cannot run the Linux setup step over SSH.
 */
export function PasswordFreeLine({
  lead,
  line,
  control,
}: {
  lead: string;
  line: string;
  control?: ReactNode;
}) {
  const [copied, copy] = useCopied();
  return (
    <div
      data-password-free-line=""
      style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}
    >
      <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>{lead}</div>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
        <code
          style={{
            flex: 1,
            minWidth: 0,
            fontFamily: "var(--font-mono)",
            fontSize: "var(--text-sm)",
            color: "var(--fg-1)",
            background: "var(--bg-2)",
            border: "1px solid var(--line-1)",
            borderRadius: "var(--radius-s)",
            padding: "var(--space-2) var(--space-3)",
            userSelect: "all",
            overflowWrap: "anywhere",
          }}
        >
          {line}
        </code>
        <Button size="sm" variant="secondary" type="button" onClick={() => void copy(line)}>
          {copied === "copied" ? m.settingsDevicesCopied() : m.devicesPackageLineCopy()}
        </Button>
        {control}
      </div>
      {copied === "failed" && <SettingError error={m.settingsDevicesCopyCommandFailed()} />}
    </div>
  );
}

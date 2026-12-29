import type { ApprovalMode } from "@shared/approvalMode";
import * as m from "@shared/i18n/messages.generated";

/** Settings → General's Crew actions words (`CrewActionsRow.tsx`, docs/managed-policy.md, "Approval modes"). */

/** A mode's name as a person reads it. */
export function approvalModeWords(mode: ApprovalMode): string {
  switch (mode) {
    case "full":
      return m.settingsCrewActionsFull();
    case "auto":
      return m.settingsCrewActionsAuto();
    case "ask":
      return m.settingsCrewActionsAsk();
  }
}

/** What the picked mode does, in one line under Crew actions. */
export function approvalModeDoes(mode: ApprovalMode): string {
  switch (mode) {
    case "full":
      return m.settingsCrewActionsFullDoes();
    case "auto":
      return m.settingsCrewActionsAutoDoes();
    case "ask":
      return m.settingsCrewActionsAskDoes();
  }
}

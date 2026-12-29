/**
 * The feed's lines about the captain's panels:
 * one line per change, never a card (`pluginInstaller.ts`,
 * `personalizeTool.ts`, and the safe-mode boot in `bootRecovery.ts`). A plain
 * module, so an e2e spec reads them from their owner (docs/e2e-contracts.md,
 * "Words come from their owner").
 */

/** What a line about an added panel ends with while the captain's panels are off. */
const PANELS_OFF_TAIL = " - your panels are off, so it shows once they are back on";

/**
 * Where an added panel's title says it is from: the maker its manifest names,
 * the project whose own folder brings it, or null for one added from a folder
 * whose manifest names no maker, which reads as the captain's own.
 */
export type PanelOrigin = string | { project: string } | null;

/** The words after a panel's title in a line or a card's title; none for a panel that names no maker. */
export function originWords(origin: PanelOrigin): string {
  if (origin === null) return "";
  // i18n-exempt: part of an English feed line or card title, which its caller writes whole
  return typeof origin === "string" ? `by ${origin}` : `from ${origin.project}`;
}

/** A panel from elsewhere, added on the captain's yes. */
export function panelAddedLine(title: string, origin: PanelOrigin, panelsOn = true): string {
  return `added "${title}"${ofOrigin(origin)}${panelsOn ? "" : PANELS_OFF_TAIL}`;
}

/** A newer version of an added panel, put in on the captain's yes. */
export function panelUpdatedLine(
  title: string,
  origin: PanelOrigin,
  version: string | null,
  panelsOn = true,
): string {
  const of = ofOrigin(origin);
  const to = version === null ? "" : `${of ? "," : ""} to ${version}`;
  return `updated "${title}"${of}${to}${panelsOn ? "" : PANELS_OFF_TAIL}`;
}

export function panelRemovedLine(title: string, by: string | null): string {
  return `removed "${title}"${ofOrigin(by)}`;
}

function ofOrigin(origin: PanelOrigin): string {
  const words = originWords(origin);
  // i18n-exempt: part of the English feed lines above
  return words && `, a panel ${words}`;
}

export function personalPanelRemovedLine(title: string): string {
  return `${title} removed`;
}

/** An app panel, hidden rather than removed. */
export function appPanelHiddenLine(title: string): string {
  return `${title} hidden`;
}

/** The note a safe-mode boot leaves: what happened, and where the switch is. */
export const PANELS_SAFE_MODE_NOTE =
  "Your panels are off, the ones built for you and the ones you added: the app closed twice just after starting. Turn them back on in Settings when you are ready.";

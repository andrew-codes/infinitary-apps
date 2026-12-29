import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useCommandKeys } from "../../app/keyHints";
import type { ComputerOrbits } from "./computers";
import { CREW_FIT } from "./sceneFrame";

/** The pager under the crew when its computers, or its projects, fill more than one page. */
export function ComputerPages({
  computers,
  byProject,
  interactive,
  extent,
  viewportHeight,
}: {
  computers: ComputerOrbits;
  byProject: boolean;
  interactive: boolean;
  extent: number;
  viewportHeight: number;
}) {
  return (
    <nav
      className="fm-computer-pages"
      aria-label={byProject ? m.crewProjectGroups() : m.crewWorkComputers()}
      style={{ top: extent / 2 + Math.min(248, (viewportHeight - CREW_FIT.reservePx) / 2) }}
    >
      <ComputerPageButton
        command="computers.previous"
        disabled={computers.page === 0 || !interactive}
        onClick={() => computers.setPage(computers.page - 1)}
      >
        {byProject ? m.crewPreviousProjects() : m.crewPreviousComputers()}
      </ComputerPageButton>
      <span dir="ltr">
        {computers.page + 1} / {computers.pages}
      </span>
      <ComputerPageButton
        command="computers.next"
        disabled={computers.page + 1 === computers.pages || !interactive}
        onClick={() => computers.setPage(computers.page + 1)}
      >
        {byProject ? m.crewNextProjects() : m.crewNextComputers()}
      </ComputerPageButton>
    </nav>
  );
}

/**
 * A page arrow of the crew ring's computers: its words, then the key of the
 * command that does the same, drawn inside it as a text button's key is
 * (docs/keyboard.md, "Key hints").
 */
function ComputerPageButton({
  command,
  disabled,
  onClick,
  children,
}: {
  command: "computers.previous" | "computers.next";
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const {
    keys,
    "aria-keyshortcuts": ariaKeys,
    "data-key-command": keyCommand,
  } = useCommandKeys(command);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-keyshortcuts={ariaKeys}
      data-key-command={keyCommand}
    >
      {children}
      {keys && (
        <span className="fm-computer-pages-key" data-button-key="" aria-hidden="true">
          {keys}
        </span>
      )}
    </button>
  );
}

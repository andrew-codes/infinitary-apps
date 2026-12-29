import * as m from "@shared/i18n/messages.generated";
import { useCallback, useSyncExternalStore } from "react";
import { useAtRest } from "../app/stage/atRest";
import { useShellStore } from "../app/store";
import type { SidePanelContribution } from "../plugins/contributions";
import { placeSidePanels, pluginHost, useContributions } from "../plugins/host";
import { PANEL_LET_GO_MS } from "../plugins/panelLetGo";
import { useRailSaid } from "../plugins/panelRail";
import { PanelMount } from "../plugins/Rail";
import { useRailLayout } from "../plugins/railStore";

/** The panels with a tab of their own: the board, and the feed the phone draws itself. */
const TASKS = "now";
const ACTIVITY = "activity";

/** The Tasks panel, and the other panels with something to draw in the order the rails hold them. */
export function usePhonePanels(): {
  tasks: SidePanelContribution | undefined;
  others: readonly SidePanelContribution[];
} {
  const all = useContributions(pluginHost.sidePanels);
  const placed = placeSidePanels(all, useRailLayout());
  const others = [...placed.left, ...placed.right].filter(
    (panel) => panel.id !== TASKS && panel.id !== ACTIVITY,
  );
  const ids = others.map((panel) => panel.id).join(" ");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the ids name the panels listened to
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = others.map((panel) => panel.source.subscribe(listener));
      return () => {
        for (const stop of stops) stop();
      };
    },
    [ids],
  );
  const drawn = useSyncExternalStore(subscribe, () =>
    others
      .filter((panel) => panel.source.get() !== null)
      .map((panel) => panel.id)
      .join(" "),
  );
  const shown = new Set(drawn.split(" "));
  return {
    tasks: all.find((panel) => panel.id === TASKS),
    others: others.filter((panel) => shown.has(panel.id)),
  };
}

/** Panels in one column; out of sight their pages run on, and are let go as a rail lets them go. */
export function PhonePanels({
  panels,
  shown,
  whole = false,
}: {
  panels: readonly SidePanelContribution[];
  shown: boolean;
  whole?: boolean;
}) {
  const theme = useShellStore((s) => s.theme);
  const resting = useAtRest(PANEL_LET_GO_MS);
  return panels.map((panel) => (
    <PanelMount
      key={panel.id}
      panel={panel}
      theme={theme}
      resting={resting}
      folded={false}
      held={false}
      overflow={!shown}
      column
      whole={whole}
    />
  ));
}

/** Drawn once the board has said it holds nothing; before it answers, the page stays empty. */
export function PhoneTasksEmpty() {
  const said = useRailSaid(TASKS);
  return said.shown === false ? <p className="phone-empty">{m.phoneTasksEmpty()}</p> : null;
}

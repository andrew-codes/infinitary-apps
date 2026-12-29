import * as m from "@shared/i18n/messages.generated";
import { type OffPanel, sameOffPanel } from "@shared/personal/panelRemoval";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRemoveFlow, useRemoveFlow } from "../plugins/panelRemoveQuestion";
import { RemoveQuestion } from "../plugins/RemoveQuestion";
import { RowRemoveButton } from "./PanelRowRemove";
import { SettingError } from "./settingRows";

const rowId = ({ id, source }: OffPanel) => `${source}:${id}`;

export function OffPanelList({ focusSwitch }: { focusSwitch: () => void }) {
  const [panels, setPanels] = useState<OffPanel[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const reload = useRef<(() => void) | null>(null);
  const rows = useRef<HTMLUListElement>(null);
  const returnTo = useRef<string[] | null>(null);
  const target = useRef<OffPanel | null>(null);
  const [flow] = useState(() =>
    createRemoveFlow(async (key) => {
      const panel = target.current;
      if (!panel || key !== rowId(panel)) return { removed: false, why: "unknown" };
      const answer = await window.infinitary.plugins.personal.remove(panel.id, panel);
      if (answer.removed) {
        returnTo.current = (returnTo.current ?? []).filter((id) => id !== key);
        setPanels((current) => current.filter((p) => rowId(p) !== key));
      } else if (answer.why === "unknown") {
        reload.current?.();
      }
      return answer;
    }),
  );
  const question = useRemoveFlow(flow);

  useEffect(() => {
    let revision = 0;
    const refresh = () => {
      const requested = ++revision;
      void window.infinitary.plugins.personal.offPanels().then(
        (found) => {
          if (requested !== revision) return;
          setPanels(found);
          setLoadFailed(false);
        },
        () => {
          if (requested === revision) setLoadFailed(true);
        },
      );
    };
    reload.current = refresh;
    const unsubscribe = window.infinitary.plugins.personal.onSnapshot(refresh);
    refresh();
    return () => {
      ++revision;
      reload.current = null;
      unsubscribe();
    };
  }, []);

  useLayoutEffect(() => {
    if (question.kind === "removing") return;
    if (question.kind !== "idle") {
      const asked = target.current;
      if (loadFailed || !asked || !panels.some((panel) => sameOffPanel(panel, asked)))
        flow.dispatch({ kind: "close" });
      return;
    }
    target.current = null;
    if (returnTo.current === null) return;
    const candidates = returnTo.current;
    returnTo.current = null;
    for (const key of candidates) {
      const button = rows.current?.querySelector<HTMLButtonElement>(
        `[data-off-panel="${CSS.escape(key)}"] [data-panels-remove]`,
      );
      if (button) {
        button.focus();
        return;
      }
    }
    focusSwitch();
  }, [question, focusSwitch, flow, loadFailed, panels]);

  if (loadFailed) return <SettingError error={m.settingsSaveLoadFailed()} />;
  if (!panels.length) return null;
  return (
    <ul ref={rows} data-off-panel-list="">
      {panels.map((panel, index) => {
        const key = rowId(panel);
        const asking = question.kind !== "idle" && question.panel.id === key;
        return (
          <li
            key={key}
            data-off-panel={key}
            onKeyDown={(event) => {
              if (!asking || event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              flow.dispatch({ kind: "close" });
            }}
          >
            {asking ? (
              <RemoveQuestion state={question} flow={flow} wrap />
            ) : (
              <>
                <span title={panel.title}>{panel.title}</span>
                {panel.blocked ? (
                  <span data-off-panel-blocked="">{m.settingsPolicyBlocked()}</span>
                ) : panel.stopped ? (
                  <span data-off-panel-blocked="">{m.settingsAddedStoppedShort()}</span>
                ) : null}
                {panel.project !== undefined ? (
                  <span data-off-panel-project="">
                    {m.settingsOffPanelFromProject({ project: panel.project })}
                  </span>
                ) : (
                  <RowRemoveButton
                    title={panel.title}
                    onPress={() => {
                      if (question.kind === "removing") return;
                      target.current = panel;
                      returnTo.current = [
                        ...panels.slice(index),
                        ...panels.slice(0, index).reverse(),
                      ].map(rowId);
                      flow.dispatch({
                        kind: "ask",
                        panel: {
                          id: key,
                          title: panel.title,
                          maker: panel.by,
                          ...(panel.sharedData ? { sharedData: true } : {}),
                        },
                      });
                    }}
                  />
                )}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

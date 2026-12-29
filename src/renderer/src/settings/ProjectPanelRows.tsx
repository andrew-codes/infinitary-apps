import * as m from "@shared/i18n/messages.generated";
import { type ProjectPanelView, projectPanelCardId } from "@shared/projectPanels";
import { useEffect } from "react";
import { followPolicyChanges } from "../app/followPolicy";
import { useShellStore } from "../app/store";
import { Button } from "../design/core/Button";
import { Switch } from "../design/core/Switch";
import { shortCommit } from "./AutomationFileRule";
import { BOX, QUIET, Side } from "./ProjectRunbookRows";
import { PolicyLockedLine, useManagedPolicy } from "./policyLock";
import { ROW_GAP, SECTION_GAP, SectionLabel, SettingRow } from "./settingRows";
import { useSettingSave } from "./useSettingSave";

/**
 * Settings, Panels' From your projects (docs/project-files.md, "Panels"):
 * each panel a repository's own `.infinitary/panels/` folder brings,
 * grouped by its project, naming its repository and commit. Its switch
 * puts up the add card the first time; a change the captain did not merge
 * shows each changed file Before and After with Apply, and one asking to
 * read or do more shows Allow, which puts the add card up again.
 */
export function ProjectPanelGroup() {
  const saved = useSettingSave(() => window.infinitary.settings.getProjectPanels());
  const policy = useManagedPolicy();
  useEffect(() => {
    void saved.refresh();
  }, [saved.refresh]);
  // An add, an Apply or a move changes what draws, so the list is read again with each redraw;
  // a read that only offers a panel or records a waiting change pushes nothing and shows when the tab opens again.
  useEffect(
    () => window.infinitary.plugins.personal.onSnapshot(() => void saved.refresh()),
    [saved.refresh],
  );
  useEffect(() => followPolicyChanges(() => void saved.refresh()), [saved.refresh]);
  const panels = saved.value ?? [];
  if (panels.length === 0) return null;
  const projects = [...new Map(panels.map((one) => [one.project.id, one.project.name])).entries()];
  const policyOff = policy?.effective.disableRepositorySkills === true;
  const bringForward = (next: ProjectPanelView[], id: string) => {
    // Settings covers the stage, so the add card this press put up comes forward.
    if (next.find((each) => each.id === id)?.asking) {
      const shell = useShellStore.getState();
      shell.setView("home");
      shell.focusCard(projectPanelCardId(id));
    }
    return next;
  };
  return (
    <section
      data-panels-from-projects=""
      aria-label={m.settingsRunbooksFromProjects()}
      style={{ marginTop: SECTION_GAP }}
    >
      <SectionLabel>{m.settingsRunbooksFromProjects()}</SectionLabel>
      {policyOff ? (
        <div data-policy-line="" style={{ ...QUIET, marginBottom: ROW_GAP }}>
          {m.settingsPanelsProjectPolicy()}
          <PolicyLockedLine policy={policy} policyKey="disableRepositorySkills" />
        </div>
      ) : null}
      <div style={{ display: "flex", flexDirection: "column", gap: SECTION_GAP }}>
        {projects.map(([id, name]) => (
          <section
            key={id}
            data-panels-project={id}
            aria-label={name}
            style={{ display: "flex", flexDirection: "column", gap: ROW_GAP }}
          >
            <span style={{ fontSize: "var(--text-sm)", fontWeight: 500, color: "var(--fg-1)" }}>
              {name}
            </span>
            {panels
              .filter((panel) => panel.project.id === id)
              .map((panel) => (
                <SettingRow
                  key={panel.id}
                  id={`project-panel-${panel.id}`}
                  title={panel.title}
                  description=""
                  error={panel.error}
                  detail={
                    <>
                      <span data-project-panel-from="">
                        {panel.commit
                          ? m.settingsRunbooksProjectFrom({
                              repository: panel.repository.name,
                              commit: shortCommit(panel.commit),
                            })
                          : panel.repository.name}
                      </span>
                      {panel.asking ? (
                        <div style={QUIET}>{m.settingsRunbooksProjectAsking()}</div>
                      ) : null}
                      {panel.waiting ? (
                        <Waiting
                          panel={panel}
                          saving={saved.saving}
                          press={() =>
                            void saved.save(async () =>
                              bringForward(
                                await window.infinitary.settings.applyProjectPanel(
                                  panel.id,
                                  panel.waiting?.commit ?? "",
                                ),
                                panel.id,
                              ),
                            )
                          }
                        />
                      ) : null}
                    </>
                  }
                  control={
                    panel.error || policyOff ? null : (
                      <Switch
                        aria-label={panel.title}
                        checked={panel.enabled}
                        disabled={saved.saving}
                        onChange={(enabled) =>
                          void saved.save(async () =>
                            bringForward(
                              await window.infinitary.settings.setProjectPanel(panel.id, enabled),
                              panel.id,
                            ),
                          )
                        }
                      />
                    )
                  }
                />
              ))}
          </section>
        ))}
      </div>
    </section>
  );
}

/** A change to an added panel's folder that waits: Apply at its commit, or Allow when it asks for more. */
function Waiting({
  panel,
  saving,
  press,
}: {
  panel: ProjectPanelView;
  saving: boolean;
  press: () => void;
}) {
  const waiting = panel.waiting;
  if (!waiting) return null;
  const commit = shortCommit(waiting.commit);
  return (
    <section
      data-project-panel-waiting={waiting.more ? "more" : ""}
      aria-label={waiting.more ? m.panelAllow() : m.projectFilesApply()}
      style={{ ...BOX, background: "var(--warn-dim)", gap: "var(--space-2)" }}
    >
      <span style={{ color: "var(--fg-1)" }}>
        {waiting.removed
          ? m.settingsRunbooksProjectRemoved({ commit })
          : waiting.more
            ? m.settingsPanelsProjectMore({ commit })
            : m.settingsPanelsProjectWaiting({ commit })}
      </span>
      {waiting.files.map((file) => (
        <div
          key={file.path}
          data-project-panel-file={file.path}
          style={{ display: "grid", gap: 4 }}
        >
          <span style={{ color: "var(--fg-1)", fontFamily: "var(--font-mono)" }}>
            {file.change === "add"
              ? m.settingsRunbooksProjectFileAdded({ path: file.path })
              : file.change === "remove"
                ? m.settingsRunbooksProjectFileRemoved({ path: file.path })
                : m.settingsRunbooksProjectFileChanged({ path: file.path })}
          </span>
          {file.before !== undefined || file.after !== undefined ? (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
                gap: "var(--space-3)",
              }}
            >
              <Side title={m.projectFilesBefore()} text={file.before} data="before" />
              <Side title={m.projectFilesAfter()} text={file.after} data="after" />
            </div>
          ) : null}
        </div>
      ))}
      <div>
        <Button type="button" variant="primary" disabled={saving} onClick={press}>
          {waiting.more ? m.panelAllow() : m.projectFilesApply()}
        </Button>
      </div>
    </section>
  );
}

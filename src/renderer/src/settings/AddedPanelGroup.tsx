import * as m from "@shared/i18n/messages.generated";
import { AddedRows } from "./AddedRows";
import { SECTION_GAP, SectionLabel, SettingError, SettingRow } from "./settingRows";
import { useAddedPanels } from "./useAddedPanels";

/**
 * Settings, Panels' Added (docs/personal-panels.md, "Updates and
 * withdrawals"): each panel added from elsewhere with who made it, its
 * version and what Community last said of it. A panel that is stopped or
 * blocked draws on no rail, so among Settings' panels its row is only here.
 */
export function AddedPanelGroup() {
  const saved = useAddedPanels();
  const panels = saved.value ?? [];
  if (panels.length === 0) return null;
  return (
    <section
      data-panels-added=""
      aria-label={m.settingsAddedPanels()}
      style={{ marginTop: SECTION_GAP }}
    >
      <SectionLabel>{m.settingsAddedPanels()}</SectionLabel>
      <AddedRows
        rows={panels}
        row={(id, drawn) => <SettingRow id={`added-panel-${id}`} {...drawn} />}
        question={(name) => m.settingsAddedPanelRemoveAsk({ name })}
        saving={saved.saving}
        save={saved.change}
        remove={(id) => window.infinitary.settings.removeAddedPanel(id)}
      />
      <SettingError error={saved.error} surface="added-panels" />
    </section>
  );
}

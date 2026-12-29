import * as m from "@shared/i18n/messages.generated";
import { useShellStore } from "../app/store";
import { Button } from "../design/core/Button";
import { settingsPlaceState } from "../plugins/point/settingsPlace";
import { SECTION_GAP, SectionLabel, SettingRow } from "./settingRows";

/**
 * The one row Settings, Runbooks and Settings, Panels each hold for what
 * other people share: it opens Settings, Community at that list.
 */
export function CommunityDoor({ to }: { to: "community-runbooks" | "community-panels" }) {
  const control = (
    <Button
      size="sm"
      variant="secondary"
      onClick={() => useShellStore.setState(settingsPlaceState({ section: "community", item: to }))}
    >
      {m.commandSettingsCommunity()}
    </Button>
  );
  return (
    <section aria-label={m.panelSettingsCommunity()} style={{ marginTop: SECTION_GAP }}>
      <SectionLabel>{m.panelSettingsCommunity()}</SectionLabel>
      {to === "community-runbooks" ? (
        <SettingRow
          id="runbooks-community"
          title={m.communityDoorRunbooks()}
          description={m.communityDoorRunbooksLine()}
          control={control}
        />
      ) : (
        <SettingRow
          id="panels-community"
          title={m.communityDoorPanels()}
          description={m.communityDoorPanelsLine()}
          control={control}
        />
      )}
    </section>
  );
}

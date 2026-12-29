import * as m from "@shared/i18n/messages.generated";
import { APP_STORE_PAGE, PRIVACY_POLICY_PAGE } from "@shared/sitePages";
import { useEffect } from "react";
import { useCrewGroupingShown } from "../../app/crewGroupingShown";
import { windowDefaultLanguage } from "../../app/language";
import { useShellStore } from "../../app/store";
import { Button } from "../../design";
import { changesOff, type ViewMac } from "../../devices/viewWords";
import { LanguageRow } from "../../settings/AppearanceTab";
import { ControllingTab } from "../../settings/ControllingTab";
import { HomeUpdateRow } from "../../settings/HomeUpdateRow";
import { notifyWords, type useNotificationsHere } from "../../settings/notificationsHere";
import { ThemeTiles } from "../../settings/ThemeTiles";
import { Heading, Note, Segments } from "./parts";

/** Your computer: the one this browser reaches with its Leave, what a phone may do there, and its update. */
export function ComputerPage({ mac }: { mac: ViewMac }) {
  return (
    <>
      <div className="phone-window-part">
        <ControllingTab mac={mac} />
      </div>
      <div className="phone-group">
        {!changesOff(mac) && <Note>{m.phoneSettingsCapabilityFull({ computer: mac.name })}</Note>}
        <Note>{m.phoneSettingsConversationStays({ computer: mac.name })}</Note>
      </div>
      {mac.homeUpdates && (
        <div className="phone-window-part">
          <HomeUpdateRow mac={mac} checks={mac.homeUpdateChecks === true} />
        </div>
      )}
    </>
  );
}

/** Whether cards notify this browser, with the press or the words that turn them on. */
export function NotificationsPage({
  notifications: { here, busy, turnOn },
}: {
  notifications: ReturnType<typeof useNotificationsHere>;
}) {
  // The pressed button leaves with the page's last control, so the keys go on from Back.
  useEffect(() => {
    if (here === "on" && document.activeElement === document.body)
      document.querySelector<HTMLElement>("[data-phone-back]")?.focus();
  }, [here]);
  if (here === null) return null;
  if (here === "on") return <Note>{m.devicesBrowserNotifySay()}</Note>;
  // An iPhone or iPad takes them only for a page on its Home Screen.
  if (here === "unsupported") return <Note>{m.devicesBrowserNotifyHomeScreen()}</Note>;
  const { say, press } = notifyWords(here);
  return (
    <div className="phone-group" data-phone-notify={here}>
      <Note tone={here === "failed" ? "warn" : undefined}>{say}</Note>
      {press && (
        <div className="phone-window-part">
          <Button variant="secondary" disabled={busy} onClick={turnOn}>
            {press}
          </Button>
        </div>
      )}
    </div>
  );
}

/** This browser's own look, kept in it: the first mate's computer keeps its own. */
export function AppearancePage({ mac }: { mac: ViewMac }) {
  const crewGrouping = useShellStore((s) => s.crewGrouping);
  const setCrewGrouping = useShellStore((s) => s.setCrewGrouping);
  const error = useShellStore((s) => s.appearanceError);
  const grouping = useCrewGroupingShown();
  return (
    <>
      <Note>
        {m.settingsAppearanceOwnLook({
          place: m.phoneSettingsThisPhoneInline(),
          computer: mac.name,
        })}
      </Note>
      <section className="phone-group">
        <Heading title={m.phoneSettingsTheme()} />
        <ThemeTiles picksOnly />
      </section>
      <div className="phone-window-part">
        <LanguageRow computer={windowDefaultLanguage()} view />
      </div>
      {grouping && (
        <section className="phone-group">
          <Heading title={m.phoneSettingsCrewGrouping()} />
          <Segments
            name={m.phoneSettingsCrewGrouping()}
            id="crew-grouping"
            value={crewGrouping}
            choices={[
              { value: "computer", label: m.settingsAppearanceCrewGroupingComputer() },
              { value: "project", label: m.settingsAppearanceCrewGroupingProject() },
              { value: "none", label: m.settingsAppearanceCrewGroupingNone() },
            ]}
            onChoose={setCrewGrouping}
          />
        </section>
      )}
      {error && <Note tone="warn">{error.message}</Note>}
    </>
  );
}

export function AboutPage({ version }: { version: string | null }) {
  return (
    <>
      <div className="phone-heading">
        {/* i18n-exempt: the product's name */}
        <h3>Infinitary</h3>
        {version && <p className="phone-path">{m.phoneSettingsVersion({ version })}</p>}
      </div>
      <div className="phone-links">
        <a href={PRIVACY_POLICY_PAGE} target="_blank" rel="noopener noreferrer">
          {m.phoneSettingsPrivacy()}
        </a>
        <a href={APP_STORE_PAGE} target="_blank" rel="noopener noreferrer">
          {m.phoneSettingsAppStore()}
        </a>
      </div>
    </>
  );
}

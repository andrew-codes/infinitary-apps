import { BUILT_IN_THEMES, shownTheme } from "@shared/colorThemes";
import * as m from "@shared/i18n/messages.generated";
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { useShellStore } from "../../app/store";
import { useCatchUp } from "../../devices/RemoteControl";
import { isView, type ViewMac } from "../../devices/viewWords";
import { IntegrationsTab } from "../../settings/IntegrationsTab";
import { useNotificationsHere } from "../../settings/notificationsHere";
import { COMPUTER } from "../icons";
import { reachWords } from "../PhoneBar";
import { PhoneSaveNotice } from "../PhoneSaveNotice";
import { PhoneSheet } from "../PhoneSheet";
import { AutomationPage, ReviewPage, RulePage } from "./AutomationPage";
import { IntelligencePage } from "./IntelligencePage";
import { AboutPage, AppearancePage, ComputerPage, NotificationsPage } from "./OwnPages";
import { ProjectPage, ProjectsPage } from "./ProjectsPage";
import { OpenRow, Segments } from "./parts";
import {
  PHONE_SECTIONS,
  type PhoneSection,
  type PhoneSettingsPlace,
  phonePlaceOf,
  sectionTitle,
  usePhoneSettingsPlace,
} from "./place";
import { RunbooksPage } from "./RunbooksPage";
import { UsagePage } from "./UsagePage";
import "./settings.css";
import { usePhoneChanges, usePhonePages, useRulePage } from "./usePhonePages";
import { useReading } from "./useReading";

/**
 * Settings on the phone layout (design skill PhoneView): one sheet whose list
 * shows one of two sides, the first mate's computer's settings or this
 * phone's own, each row opening its page in the same sheet.
 */
export function PhoneSettings() {
  const thisMac = useShellStore((s) => s.thisMac);
  // The phone layout is a paired browser's alone, which always views another computer.
  return isView(thisMac) ? <Sheet mac={thisMac} /> : null;
}

function Sheet({ mac }: { mac: ViewMac }) {
  const setView = useShellStore((s) => s.setView);
  const asked = useShellStore((s) => s.settingsSection);
  const { place, go } = usePhoneSettingsPlace();
  const pages = usePhonePages(mac);
  const changes = usePhoneChanges();
  const rule = useRulePage(place.section === "automation" ? place.detail : null, pages);
  const project =
    place.section === "projects"
      ? pages.projects?.projects.find((each) => each.id === place.detail)
      : undefined;
  const version =
    useReading("version", () => window.infinitary.update.status()).value?.currentVersion ?? null;
  const theme = useShellStore(themeName);
  const notifications = useNotificationsHere();
  const catchUp = useCatchUp(mac);
  const google = useReading("google", googleLine);
  const { refresh: readGoogle } = google;
  useEffect(() => window.infinitary.integrations.onChange(() => void readGoogle()), [readGoogle]);

  // A card's, a panel's or the first mate's "open Settings at" names the wide layout's section.
  useEffect(() => {
    if (!asked) return;
    const s = useShellStore.getState();
    const item = s.settingsItem?.section === asked ? s.settingsItem.item : null;
    s.clearSettingsSection();
    // Integrations' own tab reads its item itself.
    if (asked !== "integrations") s.clearSettingsItem();
    usePhoneSettingsPlace.setState({ place: phonePlaceOf(asked, item) });
  }, [asked]);

  const lines: Record<PhoneSection, string | null> = {
    computer: reachWords(mac, catchUp) ?? m.phoneReachLive(),
    projects: pages.projects?.summary ?? null,
    intelligence: pages.intelligence?.summary ?? null,
    runbooks: pages.runbooks?.summary ?? null,
    usage: pages.usage?.summary ?? null,
    automation: pages.automation?.summary ?? null,
    integrations: google.value,
    notifications:
      notifications.here === null
        ? null
        : notifications.here === "on"
          ? m.phoneSettingsStateOn()
          : m.phoneSettingsStateOff(),
    appearance: m.phoneSettingsThemeSummary({ theme }),
    about: version ? m.phoneSettingsVersion({ version }) : "",
  };

  const { section } = place;
  const deep = Boolean(project ?? rule);
  const reviewing = Boolean(place.review && rule?.review);
  const back = !section
    ? undefined
    : reviewing
      ? { label: m.shellTopBarBack(), run: () => go({ review: false }) }
      : deep
        ? {
            label: m.phoneSettingsBackTo({ place: sectionTitle(section) }),
            run: () => go({ detail: null }),
          }
        : { label: m.phoneSettingsBack(), run: () => go({ section: null, detail: null }) };
  const { forget } = changes;
  const run = back && {
    label: back.label,
    run: () => {
      forget();
      back.run();
    },
  };

  const body = useRef<HTMLDivElement>(null);
  useLanding(body, place);

  return (
    <PhoneSheet
      full
      name="settings"
      title={section ? (deep ? "" : sectionTitle(section)) : m.phoneCommonSettings()}
      {...(run ? { back: run } : {})}
      onClose={() => setView("home")}
    >
      <div ref={body} className="phone-settings" data-phone-settings={section ?? "list"}>
        {section ? pageOf(section) : list()}
      </div>
      <PhoneSaveNotice />
    </PhoneSheet>
  );

  function list(): ReactNode {
    return (
      <>
        <Segments
          name={m.phoneSettingsSides()}
          id="sides"
          value={place.side}
          choices={[
            { value: "first-mate", label: m.phoneSettingsSideFirstMate() },
            { value: "this-phone", label: m.phoneSettingsThisPhone() },
          ]}
          onChoose={(side) => go({ side })}
        />
        <div className="phone-list">
          {PHONE_SECTIONS[place.side].map((each) =>
            lines[each] === null ? null : (
              <OpenRow
                key={each}
                id={each}
                title={each === "computer" ? mac.name : sectionTitle(each)}
                line={lines[each]}
                lead={
                  each === "computer" ? <span className="phone-row-mark">{COMPUTER}</span> : null
                }
                onOpen={() => go({ section: each, detail: null, review: false })}
              />
            ),
          )}
        </div>
      </>
    );
  }

  function pageOf(open: PhoneSection): ReactNode {
    switch (open) {
      case "computer":
        return <ComputerPage mac={mac} />;
      case "projects":
        if (project)
          return (
            <ProjectPage
              key={project.id}
              project={project}
              changes={changes}
              refresh={pages.refresh.projects}
            />
          );
        return (
          pages.projects && (
            <ProjectsPage page={pages.projects} onOpen={(detail) => go({ detail })} />
          )
        );
      case "intelligence":
        return pages.intelligence && <IntelligencePage page={pages.intelligence} />;
      case "runbooks":
        return (
          pages.runbooks && (
            <RunbooksPage
              page={pages.runbooks}
              changes={changes}
              refresh={pages.refresh.runbooks}
            />
          )
        );
      case "usage":
        return pages.usage && <UsagePage page={pages.usage} pick={pages.usagePick} />;
      case "automation":
        if (rule?.review && place.review)
          return (
            <ReviewPage
              page={rule}
              review={rule.review}
              changes={changes}
              onBack={() => go({ review: false })}
            />
          );
        if (rule)
          return <RulePage page={rule} changes={changes} onReview={() => go({ review: true })} />;
        return (
          pages.automation && (
            <AutomationPage
              page={pages.automation}
              changes={changes}
              onOpen={(detail, review = false) => go({ detail, review })}
            />
          )
        );
      case "integrations":
        return (
          <div className="phone-window-part">
            <IntegrationsTab googleOnly />
          </div>
        );
      case "notifications":
        return <NotificationsPage notifications={notifications} />;
      case "appearance":
        return <AppearancePage mac={mac} />;
      case "about":
        return <AboutPage version={version} />;
    }
  }
}

type Shell = ReturnType<typeof useShellStore.getState>;

/** The name of the theme this browser wears, as its tile has it. */
function themeName({ colorTheme, theme, ownColorThemes: own }: Shell): string {
  const id = shownTheme(colorTheme, theme, own);
  return (
    own.find((saved) => saved.id === id)?.name ??
    (id ? (BUILT_IN_THEMES as Record<string, { name: string }>)[id]?.name : undefined) ??
    (theme === "light" ? m.settingsAppearanceThemeLight() : m.settingsAppearanceThemeDark())
  );
}

/** Google's account, or that none is signed in, as the iPhone's row says it. */
async function googleLine(): Promise<string> {
  const { integrations } = await window.infinitary.integrations.list();
  const row = integrations.find((integration) => integration.kind === "google");
  return row
    ? m.phoneSettingsGoogleSummary({ account: row.account ?? row.name })
    : m.phoneSettingsGoogleSignedOut();
}

const FIRST = "button:not(:disabled), input:checked, select, a[href], summary, [tabindex='0']";

/**
 * Where the keys land as pages change: on a page's first control, and back on
 * the row that opened it. The sheet scrolls to a new page's top.
 */
function useLanding(body: React.RefObject<HTMLDivElement | null>, place: PhoneSettingsPlace) {
  const before = useRef(place);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = place;
    if (was.section === place.section && was.detail === place.detail && was.review === place.review)
      return;
    const root = body.current;
    if (!root) return;
    const opened = place.section === null ? was.section : place.detail === null ? was.detail : null;
    const row = opened
      ? root.querySelector<HTMLElement>(`[data-phone-open="${CSS.escape(opened)}"]`)
      : null;
    if (!row) root.closest("[data-phone-scroll]")?.scrollTo({ top: 0 });
    (
      row ??
      root.querySelector<HTMLElement>(FIRST) ??
      document.querySelector<HTMLElement>("[data-phone-back]")
    )?.focus({ preventScroll: row === null });
  }, [body, place]);
}

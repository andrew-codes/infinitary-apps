import * as m from "@shared/i18n/messages.generated";
import { create } from "zustand";
import { useShellStore } from "../../app/store";

export type PhoneSettingsSide = "first-mate" | "this-phone";
/** The phone's Settings pages by the side of the list they sit on, in the list's order. */
export const PHONE_SECTIONS = {
  "first-mate": [
    "computer",
    "projects",
    "intelligence",
    "runbooks",
    "usage",
    "automation",
    "integrations",
  ],
  "this-phone": ["notifications", "appearance", "about"],
} as const;
export type PhoneSection = (typeof PHONE_SECTIONS)[PhoneSettingsSide][number];

/** The open page: none is the list; `detail` is a page under a section, such as one project's, and `review` a draft's. */
export type PhoneSettingsPlace = {
  side: PhoneSettingsSide;
  section: PhoneSection | null;
  detail: string | null;
  review: boolean;
};

const LIST: PhoneSettingsPlace = {
  side: "first-mate",
  section: null,
  detail: null,
  review: false,
};

/** Each page under the name its wide-window section has; the computer's page has its own. */
export function sectionTitle(section: PhoneSection): string {
  switch (section) {
    case "computer":
      return m.phoneComputerTitle();
    case "projects":
      return m.panelSettingsProjects();
    case "intelligence":
      return m.panelSettingsIntelligence();
    case "runbooks":
      return m.panelSettingsRunbooks();
    case "usage":
      return m.panelSettingsUsage();
    case "automation":
      return m.panelSettingsAutomation();
    case "integrations":
      return m.phoneSettingsIntegrations();
    case "notifications":
      return m.phoneSettingsNotifications();
    case "appearance":
      return m.phoneSettingsAppearance();
    case "about":
      return m.phoneSettingsAbout();
  }
}

export const usePhoneSettingsPlace = create<{
  place: PhoneSettingsPlace;
  go: (place: Partial<PhoneSettingsPlace>) => void;
}>((set) => ({
  place: LIST,
  go: (place) => set((s) => ({ place: { ...s.place, ...place } })),
}));

/** The phone's page for a section of the wide window's Settings; one the phone leaves out is the list. */
export function phonePlaceOf(section: string, item: string | null): PhoneSettingsPlace {
  const name =
    section === "subscriptions" ? "intelligence" : section === "devices" ? "computer" : section;
  for (const side of ["first-mate", "this-phone"] as const) {
    const found = PHONE_SECTIONS[side].find((each) => each === name);
    if (found) return { side, section: found, detail: item, review: false };
  }
  return LIST;
}

/** Opens Settings at one of its pages, or at its list. */
export function openPhoneSettings(at: { section?: PhoneSection } = {}): void {
  usePhoneSettingsPlace.setState({ place: at.section ? phonePlaceOf(at.section, null) : LIST });
  useShellStore.getState().setView("settings");
}

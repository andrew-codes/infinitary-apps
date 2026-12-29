import type { ThisMac } from "@shared/devices";
import { currentLanguage, inLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import * as m from "@shared/i18n/messages.generated";
import { searchWords } from "@shared/keyboardCommands";
import { SETTINGS_PLACES, type SettingsPlace } from "@shared/settingsPlaces";
import { SETTINGS_SECTION_NAMES } from "@shared/showActions";
import { isView } from "../devices/viewWords";
import { WHOLE_PROJECT_ITEM } from "../settings/projectGroups";
import { commandMatches } from "./commandRows";

/** A Settings row in command search: its title, and its section on a second line. */
export type SettingSearchRow = {
  setting: { section: string; item: string };
  label: string;
  context: string;
  refusal: null;
};

/** What decides which rows this window draws and what their sections are called. */
export type SettingSearchFacts = {
  thisMac: ThisMac | null;
  /** This desktop has a Dock (`thisDesktop().dock`). */
  dock: boolean;
  /** This desktop's window can be the system's translucent material (`thisDesktop().material`). */
  material: boolean;
  /** The installed keys are the tmux preset's. */
  tmux: boolean;
  /** Settings draws Group crew animation (`useCrewGroupingShown`). */
  grouping: boolean;
  /** This computer watches whether you are away (`usePresence().watched`). */
  presence: boolean;
  /** This window can turn speech into text: every one but a paired web browser's (`thisDesktop().inBrowser`). */
  dictation: boolean;
  /**
   * A section's name in the window's language when this window shows it,
   * else undefined: its rows are then not listed.
   */
  sectionLabel: (section: string) => string | undefined;
  /** The projects of several repositories, whose pages hold a Whole project tab. */
  severalProjects: readonly { id: string; name: string }[];
};

/** Whether this kind of window draws the row (`SettingsPlace.drawnOn`). */
export function drawsPlace(place: SettingsPlace, facts: SettingSearchFacts): boolean {
  const { thisMac } = facts;
  const home = !isView(thisMac);
  switch (place.drawnOn) {
    case undefined:
      return true;
    case "dock":
      return home && facts.dock;
    case "command":
      return thisMac?.role === "home" && thisMac.byCommand === true && !thisMac.command;
    case "home-settings":
      return home || thisMac?.homeSettings === true;
    case "resets":
      return home || thisMac?.homeResets === true;
    case "material":
      return facts.material;
    case "tmux":
      return facts.tmux;
    case "grouping":
      return facts.grouping;
    case "presence":
      return facts.presence;
    case "dictation":
      return facts.dictation;
    case "state":
      return false;
  }
}

/**
 * The words a row is found by beyond its title: its section's name and its
 * own other words, and in another language the English ones too, so a
 * person who knows a setting's English name still finds it, as a command's
 * English name finds the command (docs/keyboard.md, "Command search").
 */
function placeWords(place: SettingsPlace, section: string): string[] {
  const own = [section, ...searchWords(place.words?.() ?? "")];
  if (currentLanguage() === SOURCE_LANGUAGE) return own;
  const english = inLanguage(SOURCE_LANGUAGE, () => [
    place.title(),
    SETTINGS_SECTION_NAMES[place.section],
    ...searchWords(place.words?.() ?? ""),
  ]);
  return [...own, ...english];
}

/**
 * The Settings rows command search lists for `query`, in Settings' own
 * order: every row the shared list names (`src/shared/settingsPlaces.ts`)
 * that this window draws, in a section it shows, whose words hold every
 * typed word. Choosing one lands on it as a card's Settings button does.
 * After them, each project of several repositories lists its Whole project
 * tab, since no other row leads to that project's name and tags.
 */
export function settingSearchRows(query: string, facts: SettingSearchFacts): SettingSearchRow[] {
  const listed = SETTINGS_PLACES.flatMap((place) => {
    const section = facts.sectionLabel(place.section);
    if (section === undefined || !drawsPlace(place, facts)) return [];
    const label = place.title();
    if (!commandMatches(label, query, placeWords(place, section))) return [];
    return [
      {
        setting: { section: place.section, item: place.item },
        label,
        context: section,
        refusal: null,
      },
    ];
  });
  return [...listed, ...wholeProjectRows(query, facts)];
}

function wholeProjectRows(query: string, facts: SettingSearchFacts): SettingSearchRow[] {
  const section = facts.sectionLabel("projects");
  if (section === undefined) return [];
  const words = [section, m.settingsProjectsName(), m.settingsProjectsTagsLabel()];
  const english = inLanguage(SOURCE_LANGUAGE, () => [
    m.settingsProjectsWholeProject(),
    m.settingsProjectsName(),
    m.settingsProjectsTagsLabel(),
  ]);
  return facts.severalProjects.flatMap((project) => {
    const label = m.settingsProjectsWholeProjectOf({ project: project.name });
    if (!commandMatches(label, query, [...words, ...english])) return [];
    return [
      {
        setting: { section: "projects", item: `${WHOLE_PROJECT_ITEM}${project.id}` },
        label,
        context: section,
        refusal: null,
      },
    ];
  });
}

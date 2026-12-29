import type { DeviceChip, DeviceSystem } from "./devices";
import * as m from "./i18n/messages.generated.ts";
import { type Said, saidPart } from "./i18n/said.ts";

/**
 * What a device is called (design skill `copy/Vocabulary.prompt.md`, "a
 * computer, a phone"): every computer - a Mac, a Linux computer, later a
 * Windows one - is a computer, a phone is a phone, and the computer
 * Firstmate is open on is "this computer". The captain chose it for the
 * Linux app (FI3-1432, question 6: "Computer" for every computer, Macs
 * included, and "phone" for a phone).
 *
 * The one owner of those words: a sentence that names this computer or
 * another device reads them here, never its own copy. The ids saved under
 * the older words (the `mac` device kind, the `this-mac` choice of where a
 * task runs) keep their names; only the words a person reads change.
 * macOS's own names for its own settings, such as Remote Login, are not
 * device names and stay where the sentence points at macOS.
 */

/** This computer, as it names itself: mid-sentence and leading one. */
export const HERE = {
  this: "this computer",
  This: "This computer",
} as const;

/**
 * This computer in the language the process speaks, for a catalog message's
 * blank: `this` mid-sentence in the form each language words its lines
 * around (`placeThisComputer`, German's dative included), `This` leading a
 * sentence as its subject. Read when said, so it follows a language change.
 */
export function hereWords(): { this: string; This: string } {
  return { this: m.placeThisComputer(), This: m.placeThisComputerLead() };
}

/**
 * How each catalog language writes this computer, so a sentence the
 * catalog worded in any of them names a computer by `hereAs` (docs/i18n.md,
 * "This computer by its name"). A bare form becomes the name; a pair gives
 * what its form becomes around the name, where the language joins the word
 * before it to this computer, such as Portuguese "neste" for "em este". Each
 * form also matches with its first letter capitalized, which capitalizes
 * what it becomes. A test reads the catalog to keep every language listed
 * and each one's own `placeThisComputer` among its forms.
 */
// i18n-exempt: phrases matched in words the catalog already gave, never shown on their own
export const HERE_IN: Readonly<Record<string, readonly (string | readonly [string, string])[]>> = {
  en: [HERE.this],
  de: ["diesem Computer", "dieser Computer", "diesen Computer", ["dieses Computers", "von {name}"]],
  es: ["esta computadora", "este ordenador", "este equipo"],
  fr: ["cet ordinateur"],
  ja: ["このコンピューター", "このコンピュータ"],
  ko: ["이 컴퓨터"],
  "pt-BR": [
    "este computador",
    "esse computador",
    ["neste computador", "em {name}"],
    ["nesse computador", "em {name}"],
    ["deste computador", "de {name}"],
    ["desse computador", "de {name}"],
  ],
  ru: [
    "этот компьютер",
    "этом компьютере",
    "этого компьютера",
    "этому компьютеру",
    "этим компьютером",
  ],
  vi: ["máy tính này"],
  "zh-Hans": ["这台电脑", "此电脑"],
  "zh-Hant": ["這台電腦", "此電腦"],
  ar: ["هذا الحاسوب", "هذا الكمبيوتر"],
  pl: [
    ["ten komputer", "komputer {name}"],
    ["tego komputera", "komputera {name}"],
    ["temu komputerowi", "komputerowi {name}"],
    ["tym komputerze", "komputerze {name}"],
    ["tym komputerem", "komputerem {name}"],
  ],
  cs: [
    ["tento počítač", "počítač {name}"],
    ["tohoto počítače", "počítače {name}"],
    ["tomuto počítači", "počítači {name}"],
    ["tomto počítači", "počítači {name}"],
    ["tímto počítačem", "počítačem {name}"],
  ],
};

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Every form in `HERE_IN`, capitalized too, with what it becomes; the longest first, so a form inside another never wins. */
const HERE_FORMS: ReadonlyMap<string, string> = new Map(
  Object.values(HERE_IN)
    .flat()
    .flatMap((form): [string, string][] => {
      const [said, around] = typeof form === "string" ? [form, "{name}"] : form;
      return [
        [said, around],
        [capitalized(said), capitalized(around)],
      ];
    })
    .sort(([a], [b]) => b.length - a.length),
);

const HERE_PATTERN = new RegExp(
  [...HERE_FORMS.keys()].map((form) => form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
  "g",
);

/**
 * A text with each this computer named, in any catalog language, and where
 * each offset of the text moved to, for spans and marks that point into it.
 */
export function hereAt(
  text: string,
  name: string,
): { text: string; at: (offset: number) => number } {
  const moves: { end: number; by: number }[] = [];
  const named = text.replace(HERE_PATTERN, (phrase, offset: number) => {
    const around = (HERE_FORMS.get(phrase) ?? "{name}").replace(/\{name\}/i, () => name);
    moves.push({ end: offset + phrase.length, by: around.length - phrase.length });
    return around;
  });
  return {
    text: named,
    at: (offset) => moves.reduce((at, move) => (move.end <= offset ? at + move.by : at), offset),
  };
}

/**
 * A sentence the first mate's computer says of itself as this computer,
 * shown on another computer that controls it: there it names that computer
 * by `name` instead, in whichever catalog language worded it (docs/view.md,
 * "Settings on a view"). With no name, the sentence is shown where it was
 * written, and stays as it is.
 */
export function hereAs(text: string, name: string | null): string {
  return name === null ? text : hereAt(text, name).text;
}

/**
 * This computer and here as a saved fact fills a blank with them (docs/i18n.md,
 * "Saved facts"): a line the first mate's computer says of itself, which a
 * computer that controls it names by `placesAs`.
 */
export const PLACE_SAID = {
  this: saidPart("placeThisComputer"),
  here: saidPart("placeHere"),
} as const;

/**
 * A fact the first mate's computer said of itself (`PLACE_SAID`), shown on
 * another computer that controls it: there each blank filled with this
 * computer names the first mate's computer by `name`, and each filled with
 * here says on it (docs/view.md, "The first mate's own words").
 */
export function placesAs(fact: Said, name: string): Said {
  if (!fact.a) return fact;
  let moved = false;
  const fills: NonNullable<Said["a"]> = {};
  for (const [blank, fill] of Object.entries(fact.a)) {
    const place = typeof fill === "object" && "m" in fill ? fill.m : undefined;
    fills[blank] =
      place === PLACE_SAID.this.m
        ? name
        : place === PLACE_SAID.here.m
          ? saidPart("placeOn", { computer: name })
          : fill;
    if (fills[blank] !== fill) moved = true;
  }
  return moved ? { ...fact, a: fills } : fact;
}

/** The computer where your first mate lives, named from another one that does not know its name. */
export const HOME = {
  the: "the computer where your first mate lives",
  The: "The computer where your first mate lives",
} as const;

/** Every other computer, by its noun. */
export const COMPUTER = {
  one: "computer",
  One: "Computer",
  many: "computers",
  Many: "Computers",
} as const;

/**
 * Whether a system is a phone's: `ios` or `android` (docs/devices.md, "What
 * a device is"). It lives here because `devices.ts` imports this module, so
 * this one cannot import a value back; `devices.ts` re-exports it.
 */
export function isPhoneSystem(system: string | undefined): system is "ios" | "android" {
  return system === "ios" || system === "android";
}

export type DeviceNoun = "computer" | "phone";

/**
 * A device's noun, by the system it said it runs: a phone is a phone, and
 * every computer is a computer, as is a device that never said its system.
 */
export function deviceNoun(device: { system?: DeviceSystem | undefined }): DeviceNoun {
  return isPhoneSystem(device.system) ? "phone" : "computer";
}

/**
 * What another user on this computer may read of the person's own files,
 * and where the person makes that user (design skill
 * `components/devices/AddAMac`, "Another user on this computer"): macOS
 * keeps private folders such as Desktop and Documents from every other
 * user, and makes users in System Settings; Linux leaves it to the home
 * folder's own permissions, and makes users in the desktop's settings.
 * Windows keeps each user's own folder from every other user who is not an
 * administrator, makes users in Settings, and installs Infinitary for each
 * user apart, so that user installs it too.
 */
export function anotherUserHere(platform: string): {
  /** The sentence the question in a terminal says. */
  reads: string;
  /** The same, as Firstmate's card says it of that user. */
  thatUserReads: string;
  /** The same, as Settings -> Devices says it above its list, in the reader's language. */
  readonly readsHere: string;
  makeUser: string;
} {
  if (platform === "win32")
    return {
      reads:
        "Windows keeps your user folder from it, unless it is an administrator, who can open it.",
      thatUserReads:
        "Windows keeps your user folder from that user, unless it is an administrator, who can open it.",
      get readsHere() {
        return m.settingsDevicesUserReadsWindows();
      },
      makeUser: "Make the user in Windows Settings first, and install Infinitary as that user.",
    };
  return platform === "darwin"
    ? {
        reads: `Like every user on ${HERE.this}, it can read files in your home folder, outside private folders such as Desktop and Documents.`,
        thatUserReads: `That user, like every user on ${HERE.this}, can read files in your home folder, outside private folders such as Desktop and Documents.`,
        get readsHere() {
          return m.settingsDevicesUserReadsMac();
        },
        makeUser: "Make the user in System Settings first.",
      }
    : {
        reads: `Like every user on ${HERE.this}, it can read the files your home folder lets other users read.`,
        thatUserReads: `That user, like every user on ${HERE.this}, can read the files your home folder lets other users read.`,
        get readsHere() {
          return m.settingsDevicesUserReadsLinux();
        },
        makeUser: "Make the user in your desktop's settings first.",
      };
}

export function aDevice(device: { system?: DeviceSystem | undefined }): string {
  return `a ${deviceNoun(device)}`;
}

/** A system by the name its maker gives it. */
export const SYSTEM_WORDS: Record<DeviceSystem, string> = {
  macos: "macOS",
  linux: "Linux",
  windows: "Windows",
  ios: "iOS",
  // i18n-exempt: a product name
  android: "Android",
};

/**
 * A chip in a person's words: Apple silicon or Intel on a Mac, and Arm or
 * Intel or AMD on another system. With no system said, a Mac's words.
 */
export function chipWords(chip: DeviceChip, system?: DeviceSystem): string {
  const mac = system === undefined || system === "macos";
  if (chip === "arm64") return mac ? "Apple silicon" : "Arm";
  return mac ? "Intel" : "Intel or AMD";
}

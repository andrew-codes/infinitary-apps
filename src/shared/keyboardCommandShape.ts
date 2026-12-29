/**
 * The shape of a keyboard command and its keys, apart from the catalog of
 * commands (`KEYBOARD_COMMANDS` in `keyboardCommands.ts`, docs/keyboard.md).
 */

/**
 * A key and the modifiers held with it. `key` is a lowercase Latin letter,
 * a character the layout types (`+`, `0`), or a key's name (`ArrowUp`).
 * Shift counts for a letter and a named key. For a typed character Shift is
 * part of the character already, so `+` is one chord whether or not the
 * layout needs Shift to type it - unless the chord holds Shift itself:
 * while ⌘ is down a Mac reports the key's own character with Shift held
 * (⇧⌘] is `]` with Shift), so `]` with Shift is that chord and `]` alone
 * is not.
 */
export type KeyChord = {
  key: string;
  meta?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
};

/**
 * What a command answers to: one chord, or two pressed one after the other
 * (`second`), a two-key shortcut whose first chord holds ⌘ or ⌃, or is a
 * plain key that works only when not typing. Only a window command takes
 * two keys (docs/keyboard.md, "Two-key shortcuts").
 */
export type KeyBinding = KeyChord & {
  second?: KeyChord;
  /** Omitted keeps the existing anywhere path; offered only by a non-typing document otherwise. */
  when?: "not-typing";
};

/**
 * Where a command works:
 * - `window`: anywhere in the focused Firstmate window, card and panel
 *   frames included; the main process hears the key before the page does.
 * - `message-field`: in a message field, the main message or a card's reply.
 * - `main-message`: in the main message field only.
 */
export type CommandScope = "window" | "message-field" | "main-message";

/**
 * Who runs a window command once the main process has heard its key: the
 * main process itself, or the shell page, which it tells only the command.
 */
export type WindowCommandRunner = "main" | "shell";

/**
 * What running a command may change: how the window looks, the focused
 * field's words, where focus is and what the window shows (nothing saved),
 * or a card it closes for good.
 */
export type CommandRisk = "view" | "edit" | "navigate" | "close";

/**
 * A part of the app a build may not offer, and whether this one does; one
 * unread is not offered. `secretsTab` is Settings -> Secrets, offered with
 * protected storage or for Signed-in sites alone; `secrets` is protected
 * storage itself.
 */
export type CommandSection = "devices" | "secrets" | "secretsTab" | "calls";
export type CommandSections = Partial<Record<CommandSection, boolean>> & {
  browserDisabled?: boolean;
};

export function isBrowserCommand(id: string): boolean {
  return id === "cards.show-browser" || id.startsWith("browser.");
}

export type KeyboardCommand = {
  /** What the command does, in the words a person reads in a list of commands. */
  label: string;
  /** A held key runs it again; otherwise only the first press does. */
  repeat: boolean;
  risk: CommandRisk;
  /**
   * Its keys before anyone changes them, as a Mac writes them (`catalogKeys`
   * gives another system's); the first is the one a menu and a hint show. A
   * window command may have none and is then chosen by name in command
   * search.
   */
  keys: readonly KeyBinding[];
  /**
   * Other words command search finds it by, beyond its label's own: the
   * words a person might type for it that the label does not hold.
   */
  searchWords?: readonly string[];
  /**
   * The part of the app it acts in, which this build may not offer, such as
   * Devices behind the multi-machine gate (docs/devices.md), Secrets in a
   * build without protected storage (docs/secrets.md) or calls where the
   * first mate's computer runs a stable build from before calls left alpha
   * (docs/live-voice.md): command search and Keyboard settings list it only
   * where that part shows, and it is refused anywhere else.
   */
  section?: CommandSection;
} & (
  | { scope: "window"; runs: WindowCommandRunner }
  | { scope: "message-field" | "main-message"; runs?: never }
);

/**
 * A command's other search words, from its catalog message: one string of
 * words separated by commas, so a translation keeps them as one message.
 */
export function searchWords(words: string): readonly string[] {
  return words
    .split(/[,、，]/)
    .map((word) => word.trim())
    .filter(Boolean);
}

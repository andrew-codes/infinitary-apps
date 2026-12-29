import * as m from "./i18n/messages.generated.ts";
import { type KeyboardCommand, searchWords } from "./keyboardCommandShape.ts";

/**
 * The commands of the message field and the card scrolled from it, last in
 * `KEYBOARD_COMMANDS` (./keyboardCommands.ts), whose rule on ids holds here.
 */
export const MESSAGE_FIELD_COMMANDS = {
  "message.delete-to-line-start": {
    get label() {
      return m.commandMessageDeleteToLineStart();
    },
    scope: "message-field",
    repeat: true,
    risk: "edit",
    keys: [{ key: "u", ctrl: true }],
  },
  "message.delete-to-line-end": {
    get label() {
      return m.commandMessageDeleteToLineEnd();
    },
    scope: "message-field",
    repeat: true,
    risk: "edit",
    keys: [{ key: "k", ctrl: true }],
  },
  "message.delete-word-before": {
    get label() {
      return m.commandMessageDeleteWordBefore();
    },
    scope: "message-field",
    repeat: true,
    risk: "edit",
    keys: [{ key: "w", ctrl: true }],
  },
  "message.put-back-deleted": {
    get label() {
      return m.commandMessagePutBackDeleted();
    },
    scope: "message-field",
    repeat: true,
    risk: "edit",
    keys: [{ key: "y", ctrl: true }],
  },
  "message.scroll-card-down": {
    get label() {
      return m.commandMessageScrollCardDown();
    },
    get searchWords() {
      return searchWords(m.commandMessageScrollCardDownWords());
    },
    scope: "message-field",
    repeat: true,
    risk: "view",
    keys: [{ key: "PageDown" }],
  },
  "message.scroll-card-up": {
    get label() {
      return m.commandMessageScrollCardUp();
    },
    get searchWords() {
      return searchWords(m.commandMessageScrollCardUpWords());
    },
    scope: "message-field",
    repeat: true,
    risk: "view",
    keys: [{ key: "PageUp" }],
  },
  "message.recall": {
    get label() {
      return m.commandMessageRecall();
    },
    scope: "main-message",
    repeat: false,
    risk: "edit",
    keys: [{ key: "ArrowUp" }, { key: "p", ctrl: true }],
  },
} as const satisfies Record<string, KeyboardCommand>;

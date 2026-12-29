import type { ShellCommandId } from "@shared/keyboard";
import { flushSync } from "react-dom";
import { stageShown, usePhoneStore } from "./phoneStore";
import { openPhoneSettings } from "./settings/place";

/** The commands for what a phone page holds, each run as in a wide window. */
const ON_HOME: ReadonlySet<string> = new Set<ShellCommandId>([
  "focus.main-message",
  "focus.card-reply",
  "focus.card-body",
  "focus.card-actions",
  "cards.previous",
  "cards.next",
  "cards.next-new",
  "cards.done",
  "cards.decline",
  "cards.link-input",
  "cards.cursor",
  "cards.select-words",
  "cards.next-revision",
  "cards.next-question",
  "cards.previous-question",
  "cards.unanswered-question",
  "cards.thread-new",
  "cards.sound",
  "cards.next-tab",
  "cards.previous-tab",
  "firstmate.reply",
  "message.take-back",
]);
const ANYWHERE: ReadonlySet<string> = new Set<ShellCommandId>([
  "regions.next",
  "regions.previous",
  "regions.left",
  "regions.right",
  "regions.up",
  "regions.down",
  "project-focus.clear",
  "call.toggle",
  "call.mute",
]);

/**
 * A window command on the phone layout (docs/browser-door.md, "On a phone's
 * screen"): "window" runs it as any window does, "done" ran it here, and
 * "none" is a command for a part no phone page has. A card's or the message
 * box's command shows Home first, which is inert behind another tab.
 */
export function phoneCommand(id: string): "window" | "done" | "none" {
  if (!usePhoneStore.getState().drawn) return "window";
  if (id === "settings.open") {
    openPhoneSettings();
    return "done";
  }
  if (id === "project-focus.open") {
    usePhoneStore.getState().setFilterOpen(true);
    return "done";
  }
  if (ON_HOME.has(id)) {
    const phone = usePhoneStore.getState();
    if (!stageShown(phone)) flushSync(() => phone.show("home"));
    return "window";
  }
  return ANYWHERE.has(id) ? "window" : "none";
}

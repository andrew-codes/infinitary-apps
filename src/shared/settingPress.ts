import { z } from "zod";

/**
 * The settings whose card changes them on the captain's press
 * (primitives/app-actions.md, "A card whose press changes the setting"):
 * the first mate asks for the card, the home writes it from its own facts,
 * and only the captain's press on it runs the change.
 */
export const SETTING_PRESS_ACTIONS = [
  "device-ability",
  "device-scheduler",
  "standby-keep",
  "kept-job-forget",
] as const;
export type SettingPressAction = (typeof SETTING_PRESS_ACTIONS)[number];

export function isSettingPress(action: string): action is SettingPressAction {
  return (SETTING_PRESS_ACTIONS as readonly string[]).includes(action);
}

export const CHANGE_SETTING_OP = "change-setting" as const;

/** What the press button carries, as JSON in its host effect's `arg`. */
export const settingPressArgSchema = z.strictObject({
  /** The card it sits on, so the button is good on no other. */
  card: z.string().min(1).max(200),
  action: z.enum(SETTING_PRESS_ACTIONS),
  value: z.record(z.string(), z.unknown()),
  /** The digest of the facts the card says; a press whose facts differ changes nothing. */
  stands: z.string().min(1).max(64),
});
export type SettingPressArg = z.infer<typeof settingPressArgSchema>;

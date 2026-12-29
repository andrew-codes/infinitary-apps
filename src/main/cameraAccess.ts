import { settingFrom } from "@shared/envSettings";
import { type MicAccess, micAccessSchema } from "@shared/voice";
import { app, systemPreferences } from "electron";
import { hostPlatform } from "../core/platform";

/** How often a stand-in question looks for its answer. */
const STAND_IN_ASKED_MS = 50;

/**
 * A development or test run's stand-in for the system's answer
 * (INFINITARY_CAMERA_ACCESS), read on every call so a test can answer the
 * question by changing it, the way a person answers macOS.
 */
function standIn(): MicAccess | undefined {
  if (app.isPackaged) return undefined;
  return micAccessSchema.safeParse(settingFrom(process.env, "CAMERA_ACCESS")?.trim()).data;
}

/**
 * Whether macOS or Windows lets this app use the camera, read without asking
 * a person (docs/live-prototype-security.md, "Camera and microphone").
 * Linux keeps no such answer.
 */
export function cameraAccess(): MicAccess {
  const said = standIn();
  if (said) return said;
  if (hostPlatform() !== "darwin" && hostPlatform() !== "win32") return "unknown";
  return systemPreferences.getMediaAccessStatus("camera");
}

/**
 * Has macOS ask a person whether Infinitary may use the camera, and answers
 * whether they allowed it. Only `Captures` calls it, once a person pressed
 * Allow on a card. Windows asks nobody for a desktop app. A run with a
 * stand-in never reaches macOS, whose question would stand on a real screen.
 */
export async function askForCamera(): Promise<boolean> {
  if (standIn()) {
    while (standIn() === "not-determined")
      await new Promise((later) => setTimeout(later, STAND_IN_ASKED_MS));
    return standIn() === "granted";
  }
  return hostPlatform() === "darwin" ? systemPreferences.askForMediaAccess("camera") : true;
}

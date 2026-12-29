import type { Session } from "electron";
import { isAppRendererSource, type RendererSourceOptions } from "./rendererSource";

/** Which devices the app's own page may open now. */
export type DevicesAllowed = { microphone: boolean; camera: boolean };

/** The devices one ask names, in Chromium's words. */
type DeviceAsked = "audio" | "video" | "unknown";

/**
 * The camera only while a card's capture has it (../capture.ts), and the
 * microphone only as `allowed` says. An ask that names no device, as screen
 * capture's does, opens nothing.
 */
function devicesOpen(asked: readonly DeviceAsked[], allowed: DevicesAllowed): boolean {
  return (
    asked.length > 0 &&
    asked.every((device) => (device === "video" ? allowed.camera : allowed.microphone))
  );
}

/**
 * Only our renderer may open the microphone or camera, write plain clipboard text
 * (Projects' sign-in code) or list the computer's installed fonts (the font
 * choice in Settings → Appearance, docs/fonts.md). Clipboard reads and
 * foreign documents stay denied. "media" covers getUserMedia; a card's own
 * document is never our renderer, so a card reaches a device only through the
 * window's page (docs/live-prototype-security.md, "Camera and microphone").
 */
export function isAllowedPermission(
  permission: string,
  requestingSource: string | undefined,
  options: RendererSourceOptions,
  microphone = true,
  camera = false,
  asked: readonly DeviceAsked[] = ["audio"],
): boolean {
  return (
    ((permission === "media" && devicesOpen(asked, { microphone, camera })) ||
      permission === "clipboard-sanitized-write" ||
      permission === "local-fonts") &&
    isAppRendererSource(requestingSource, options)
  );
}

export function configurePermissions(
  session: Session,
  options: RendererSourceOptions,
  allowed: () => DevicesAllowed,
): void {
  session.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    const { microphone, camera } = allowed();
    const asked = "mediaTypes" in details ? (details.mediaTypes ?? []) : [];
    callback(
      isAllowedPermission(permission, details.requestingUrl, options, microphone, camera, asked),
    );
  });
  session.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) => {
    const source = details.requestingUrl ?? requestingOrigin;
    const { microphone, camera } = allowed();
    return isAllowedPermission(permission, source, options, microphone, camera, [
      details.mediaType ?? "unknown",
    ]);
  });
}

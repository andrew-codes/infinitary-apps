import type { MessageName } from "./i18n/messages.generated";

/**
 * What a crewmate's program on a Mac is stopped for opening
 * (docs/macos-privacy.md, "A crewmate's program, the microphone and the camera"): the
 * permission a person gave Infinitary for its own use, which macOS passes to
 * every program the app starts. This is the one list the watch, the notice
 * and the wake read; an entry here is all another device needs, beside its
 * catalog lines. The key is what a computer sends its home, and `service` is
 * macOS's own name for the permission.
 *
 * `checkedAsItOpens`: macOS logs the opening itself as a state check
 * (`preflight=yes`) that a system service makes about the program. For the
 * camera it writes that line only as pictures start; for the microphone it
 * writes one as a browser starts, with nothing opened.
 */
export const CAPTURE_DEVICES = {
  microphone: {
    service: "kTCCServiceMicrophone",
    checkedAsItOpens: false,
    // i18n-exempt: served to the crewmate in a wake, never shown to a person
    words: "microphone",
    stopped: "feedMicrophoneStopped",
    stoppedAny: "feedMicrophoneStoppedAny",
  },
  camera: {
    service: "kTCCServiceCamera",
    checkedAsItOpens: true,
    // i18n-exempt: served to the crewmate in a wake, never shown to a person
    words: "camera",
    stopped: "feedCameraStopped",
    stoppedAny: "feedCameraStoppedAny",
  },
} as const satisfies Record<
  string,
  {
    service: string;
    checkedAsItOpens: boolean;
    words: string;
    stopped: MessageName;
    stoppedAny: MessageName;
  }
>;

export type CaptureDevice = keyof typeof CAPTURE_DEVICES;

/** A device this build knows; a newer computer may name one it does not. */
export function isCaptureDevice(device: string): device is CaptureDevice {
  return Object.hasOwn(CAPTURE_DEVICES, device);
}

/** The device behind one of macOS's permissions, or undefined for any other permission. */
export function captureDeviceOf(service: string): CaptureDevice | undefined {
  return (Object.keys(CAPTURE_DEVICES) as CaptureDevice[]).find(
    (device) => CAPTURE_DEVICES[device].service === service,
  );
}

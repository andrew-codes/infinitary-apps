import { useEffect, useState } from "react";

/**
 * What the phone's media rule answers when the page asks to start sound as it mounts, before any tap in it
 * (docs/live-prototype-security.md, "Sound"): "Sound refused" when the view holds sound for a tap, "Sound allowed"
 * when it lets the page start it. The ask is an unmuted media element's play: WebKit and Chromium both refuse it at
 * once with NotAllowedError when the rule holds it, before reading its clip, and the rule that governs it governs Web
 * Audio too. Its clip is one the frame's policy refuses to load, so a play the rule lets through fails to load and
 * never sounds, on a device with or without a speaker. It asks once, so a later tap in the page changes nothing it says.
 */
export function useSoundRule(): string {
  const [rule, setRule] = useState("Sound asking");
  useEffect(() => {
    let live = true;
    const media = document.createElement("audio");
    media.src = "data:,";
    media.play().then(
      () => {
        media.pause();
        if (live) setRule("Sound allowed");
      },
      (error: unknown) => {
        const held = error instanceof DOMException && error.name === "NotAllowedError";
        if (live) setRule(held ? "Sound refused" : "Sound allowed");
      },
    );
    return () => {
      live = false;
    };
  }, []);
  return rule;
}

import type { SharedCall } from "@shared/callShare";
import { CALL_CHIP_ATTRIBUTE } from "@shared/callShare";
import { currentLanguage, onLanguageChange } from "@shared/i18n/current";
import { useEffect, useState, useSyncExternalStore } from "react";
import { CallChip } from "../design/voice/CallControls";
import "./callChipPage.css";

/** Whether this page is the call's chip over other apps, as its preload marked it (src/preload/index.ts). */
export function isCallChipPage(): boolean {
  return (
    typeof document !== "undefined" && document.documentElement.hasAttribute(CALL_CHIP_ATTRIBUTE)
  );
}

const noop = () => {};

/**
 * The call's chip over other apps (docs/live-voice/chip-over-other-apps.md): the call Infinitary's
 * window holds, drawn for display alone - the window takes no keys or clicks. The main process
 * makes it for a call and destroys it at the call's end.
 */
export function CallChipPage() {
  const language = useSyncExternalStore(onLanguageChange, currentLanguage);
  const [call, setCall] = useState<SharedCall | null>(null);
  useEffect(() => {
    const api = window.infinitary.voice;
    const stop = api.onSharedCall(setCall);
    void api
      .sharedCall()
      .then(setCall)
      .catch(() => {});
    return stop;
  }, []);
  if (!call) return null;
  return (
    <div
      key={language}
      style={{ display: "flex", justifyContent: "center", paddingTop: "var(--space-2)" }}
    >
      <CallChip
        display
        call={{
          state: call.state,
          // The holder counts the time on its own clock; this page's starts elsewhere (`performance.timeOrigin`).
          liveAt: call.liveSince === null ? null : call.liveSince - performance.timeOrigin,
          muted: call.muted,
          heldOpen: call.heldOpen,
          working: call.working > 0,
          onEnd: noop,
          onMute: noop,
        }}
      />
    </div>
  );
}

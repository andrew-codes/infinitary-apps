import * as m from "@shared/i18n/messages.generated";
import { useEffect, useRef } from "react";
import { type CallProblem, dismissCallProblem, useCallStore } from "../call/callController";
import { Button } from "../design";
import { type LeavesFocusTo, useLeavesFocusTo } from "../design/focus";
import { isCardOverlayPage } from "../overlay/overlayPage";
import { callRefusal } from "./composer";
import { NoticeStrip } from "./NoticeStrip";
import { callFirstMate, openLiveVoiceModels } from "./shellCommands";
import { useShellStore } from "./store";

type Line = {
  words: () => string;
  /** The one thing to do about it, or none where only Infinitary's window can (`mic-first`). */
  button: (() => string) | null;
  press: () => void;
};

const OPEN_SETTINGS = { button: m.shellCallOpenSettings, press: () => openLiveVoiceModels() };

/** What the line says of each end, and the one thing to do about it. */
const LINES: Record<CallProblem, Line> = {
  dropped: { words: m.shellCallDropped, button: m.shellCallAgain, press: callFirstMate },
  "not-started": {
    words: m.shellCallNotStarted,
    button: m.shellCallTryAgain,
    press: callFirstMate,
  },
  unavailable: { words: m.shellCallUnavailable, ...OPEN_SETTINGS },
  busy: { words: m.shellCallBusy, button: m.shellCallTryAgain, press: callFirstMate },
  "no-model": { words: m.cardOverlayCallNoModel, ...OPEN_SETTINGS },
  "mic-first": { words: m.cardOverlayCallMicFirst, button: null, press: () => {} },
};

/**
 * The line under the message box after a call that ended without the
 * captain, or could not start (docs/live-voice.md, "A call that ends by
 * itself"). It stays until they dismiss it, call again or send a message. In
 * the card overlay, Open settings is refused, since it would open Infinitary's
 * window behind the game (docs/live-voice/in-the-card-overlay.md).
 */
export function CallNotice({
  width,
  leavesFocusTo,
}: {
  width: string;
  leavesFocusTo?: LeavesFocusTo;
}) {
  const problem = useCallStore((s) => s.problem);
  const sent = useShellStore((s) => s.lastTurnSeq);
  const sentBefore = useRef(sent);
  useEffect(() => {
    if (sentBefore.current === sent) return;
    sentBefore.current = sent;
    dismissCallProblem();
  }, [sent]);
  if (!problem) return null;
  return <CallNoticeLine width={width} problem={problem} leavesFocusTo={leavesFocusTo} />;
}

/** Mounted only while there is a line, so a press that takes it down hands the keyboard on. */
function CallNoticeLine({
  width,
  problem,
  leavesFocusTo,
}: {
  width: string;
  problem: CallProblem;
  leavesFocusTo?: LeavesFocusTo;
}) {
  const refused = useShellStore(callRefusal);
  const ref = useRef<HTMLDivElement>(null);
  useLeavesFocusTo(ref, leavesFocusTo);
  const line = LINES[problem];
  const off =
    line.press === callFirstMate
      ? refused
      : line.button === OPEN_SETTINGS.button && isCardOverlayPage()
        ? m.cardOverlayOpensWindow()
        : null;
  return (
    <NoticeStrip ref={ref} width={width} role="status" data-call-notice={problem}>
      <span style={{ flex: 1, fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
        {line.words()}
      </span>
      <div style={{ display: "flex", gap: "var(--space-2)", flexShrink: 0 }}>
        <Button variant="ghost" size="sm" onClick={dismissCallProblem}>
          {m.shellCallDismiss()}
        </Button>
        {line.button && (
          <Button
            variant="secondary"
            size="sm"
            onClick={line.press}
            off={off !== null}
            note={off ?? undefined}
          >
            {line.button()}
          </Button>
        )}
      </div>
    </NoticeStrip>
  );
}

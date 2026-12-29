import * as m from "@shared/i18n/messages.generated";
import type { LiveVoiceSample } from "@shared/liveVoiceSample";
import { useCallback, useEffect, useRef, useState } from "react";
import { CallPlayback } from "../call/callAudio";
import { Button } from "../design";

/** Why no sample played, in one line. */
function problemLine(
  sample: Exclude<LiveVoiceSample, { outcome: "heard" | "approve" }>,
  model: string,
): string {
  if (sample.outcome === "busy") return m.settingsLiveVoiceHearBusy();
  if (sample.outcome === "refused") return m.settingsLiveVoiceHearRefused({ model });
  switch (sample.reason) {
    case "timeout":
      return m.settingsLiveVoiceHearTimeout({ model });
    case "sign-in":
      return m.settingsLiveVoiceHearSignIn({ model });
    case "limited":
      return m.settingsLiveVoiceHearLimited({ model });
    case "no-account":
      return m.settingsLiveVoiceHearNoAccount({ model });
    default:
      return m.settingsLiveVoiceHearNetwork({ model });
  }
}

export type HearVoiceLine = { text: string; warn: boolean } | null;

/**
 * Hear it (docs/live-voice/hear-it.md): plays the chosen voice reading the
 * app's own line through this window's speakers. The button is Stop while it
 * plays and stays a Tab stop while the voice is asked. The caller draws what
 * it says (`onLine`), and gives it a new `key` for another voice or pace, so
 * neither a sample nor a line outlives the choice it was about.
 */
export function HearVoice({
  modelName,
  provider,
  onHear,
  onLine,
}: {
  modelName: string;
  provider: string;
  /** Asks for the sample; null when the person closed the approval screen. */
  onHear: () => Promise<LiveVoiceSample | null>;
  onLine: (line: HearVoiceLine) => void;
}) {
  const [state, setState] = useState<"idle" | "asking" | "playing">("idle");
  /** The speakers of the press under way; a press that lost its place holds others or none. */
  const speakers = useRef<CallPlayback | null>(null);
  const stop = useCallback(() => {
    speakers.current?.stop();
    speakers.current = null;
    setState("idle");
  }, []);
  const lines = useRef(onLine);
  lines.current = onLine;
  useEffect(
    () => () => {
      speakers.current?.stop();
      speakers.current = null;
      lines.current(null);
    },
    [],
  );

  const hear = async () => {
    const mine = new CallPlayback(stop);
    speakers.current = mine;
    setState("asking");
    onLine({ text: m.settingsLiveVoiceHearAsking({ provider }), warn: false });
    // Opened with the press, so the speakers are awake by the time the voice answers.
    const awake = mine.open();
    const sample = await onHear().catch(
      (): LiveVoiceSample => ({ outcome: "unreachable", reason: "network" }),
    );
    if (speakers.current !== mine) return;
    const fail = (text: string | null) => {
      stop();
      onLine(text === null ? null : { text, warn: true });
    };
    if (sample === null || sample.outcome === "approve") return fail(null);
    if (sample.outcome !== "heard") return fail(problemLine(sample, modelName));
    const played = await awake;
    if (speakers.current !== mine) return;
    if (!played) return fail(m.settingsLiveVoiceHearSpeakers());
    onLine(null);
    setState("playing");
    mine.play(sample.audio);
  };

  return (
    <Button
      size="sm"
      variant="secondary"
      data-live-voice-hear={state}
      off={state === "asking"}
      onClick={() => {
        if (state === "playing") stop();
        else if (state === "idle") void hear();
      }}
    >
      {state === "playing" ? m.settingsLiveVoiceHearStop() : m.settingsLiveVoiceHear()}
    </Button>
  );
}

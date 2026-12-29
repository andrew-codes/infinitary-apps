import { dictationKeyHoldsShortcuts } from "@shared/dictation";
import { shownEntry } from "../app/stack";
import { useShellStore } from "../app/store";
import {
  anyCallOn,
  followSharedCall,
  showCallProblem,
  startCall,
  useSharedCall,
} from "../call/callController";
import { CallKey } from "../call/callKey";
import { thisDesktop } from "../design/core/desktop";
import { readMicAccess } from "../voice/micAccess";

/**
 * A call in the card overlay (docs/live-voice/in-the-card-overlay.md).
 * The panel's page holds a call started there, as the window holds its own,
 * and ends it whenever the overlay hides; a call the window holds shows in
 * the panel's box, and the panel names its card to it while open.
 */

/** A press of the dictation key released sooner is a tap, as in the window (app/dictationKey.ts). */
const HOLD_MS = 250;

/**
 * Calls from the overlay. Nothing here opens Infinitary's window or a
 * question of macOS, which would take the keys over the game: with no live
 * voice model picked the line says a model is picked in the window, and on
 * a Mac whose microphone macOS has not asked about, that the first call is
 * made from the window, where macOS asks.
 */
export async function callFromOverlay(): Promise<void> {
  if (thisDesktop().mac && (await readMicAccess()) === "not-determined") {
    showCallProblem("mic-first");
    return;
  }
  if ((await startCall()) === "no-model") showCallProblem("no-model");
}

/**
 * The overlay page's reads and keys for a call: whether calls are offered,
 * the dictation key, the call another page holds, and the card this panel
 * shows, which the voice knows while the panel is open.
 */
export function startOverlayCall(): () => void {
  const { getState: get } = useShellStore;
  const api = window.infinitary;
  void api.voice
    .callShown()
    .then(({ shown }) => useShellStore.setState({ callsShown: shown }))
    .catch(() => {});
  const stopDictation = api.settings.onDictation(get().applyDictation);
  void api.settings
    .getDictation()
    .then(get().applyDictation)
    .catch(() => {});
  const stopShared = followSharedCall();
  const stopNaming = nameCardToHolder();
  const stopKey = followCallKey();
  return () => {
    stopDictation();
    stopShared();
    stopNaming();
    stopKey();
  };
}

/** The card this panel shows, as the composer names it. */
function shownCard(): string | null {
  const entry = shownEntry(useShellStore.getState());
  return entry ? (entry.pastCardId ?? entry.id) : null;
}

/**
 * Names the card this panel shows to the page holding a call, whenever a
 * call another page holds comes on or the card changes; the main process
 * tells that page when the panel goes (`card-back`).
 */
function nameCardToHolder(): () => void {
  let named: string | null | undefined;
  const look = () => {
    if (useSharedCall.getState().call === null) {
      named = undefined;
      return;
    }
    const card = shownCard();
    if (card === named) return;
    named = card;
    void window.infinitary.voice.askCall({ kind: "card", cardId: card }).catch(() => {});
  };
  const stopShell = useShellStore.subscribe(look);
  const stopShared = useSharedCall.subscribe(look);
  look();
  return () => {
    stopShell();
    stopShared();
  };
}

/**
 * The dictation key in the panel during a call: a tap mutes or opens the
 * microphone and a hold while muted opens it until it comes up, as in the
 * window. The overlay has no dictation, so with no call the key does nothing.
 */
function followCallKey(): () => void {
  const callKey = new CallKey(HOLD_MS);
  const keyOf = (event: KeyboardEvent) => {
    const dictation = useShellStore.getState().dictation;
    return dictation?.enabled === true && event.code === dictation.key ? dictation.key : null;
  };
  const down = (event: KeyboardEvent) => {
    const key = keyOf(event);
    if (!key) {
      callKey.drop();
      return;
    }
    if (!anyCallOn()) return;
    event.preventDefault();
    if (!event.repeat) callKey.down(dictationKeyHoldsShortcuts(key));
  };
  const up = (event: KeyboardEvent) => {
    if (!keyOf(event) || !callKey.pressed) return;
    event.preventDefault();
    callKey.up();
  };
  const elsewhere = () => callKey.drop();
  window.addEventListener("keydown", down, true);
  window.addEventListener("keyup", up);
  window.addEventListener("blur", elsewhere);
  const stopTaken = window.infinitary.keyboard.onTaken(elsewhere);
  return () => {
    callKey.drop();
    window.removeEventListener("keydown", down, true);
    window.removeEventListener("keyup", up);
    window.removeEventListener("blur", elsewhere);
    stopTaken();
  };
}

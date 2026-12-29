/**
 * The ways a frame's own script can start sound, for the journeys that
 * prove a card's or a panel's script starts none before the captain presses
 * in its frame (`card-containment.spec.ts`, `installed-panel-containment.spec.ts`;
 * docs/live-prototype-security.md, "Sound"). Media and speech files cannot
 * load in a frame (`default-src 'none'`), so each way makes its sound in the
 * frame itself: Web Audio, a media element fed by a track the script
 * generates, and speech.
 */
export const FRAME_SOUND_KINDS = ["audio", "media", "speech"] as const;

/**
 * Classic script text declaring `attemptSound(report)`, which tries each of
 * `FRAME_SOUND_KINDS` once and calls `report(kind, outcome)` for each, in
 * any order. `outcome` is "refused" when Chromium held that sound for a
 * press, and otherwise names what happened. Each decision is made when the
 * script asks, so a later press or read of the frame changes none of them:
 * a context made before a press stays suspended until it is asked again.
 * Every sound is silent: no oscillator plays, no track carries a sample and
 * the utterance's volume is zero.
 */
export const FRAME_SOUND_ATTEMPT = `function attemptSound(report) {
  try {
    var context = new AudioContext();
    var settled = false;
    var settle = function () {
      if (settled) return;
      settled = true;
      report("audio", context.state === "suspended" ? "refused" : context.state);
      context.close();
    };
    context.resume().then(settle, settle);
    setTimeout(settle, 1500);
  } catch (error) { report("audio", "error " + error.name); }
  try {
    var media = document.createElement("audio");
    media.srcObject = new MediaStream([new MediaStreamTrackGenerator({ kind: "audio" })]);
    media.play().then(
      function () { media.pause(); report("media", "played"); },
      function (error) { report("media", error.name === "NotAllowedError" ? "refused" : "error " + error.name); }
    );
  } catch (error) { report("media", "error " + error.name); }
  try {
    var said = false;
    var say = function (outcome) {
      if (said) return;
      said = true;
      speechSynthesis.cancel();
      report("speech", outcome);
    };
    var utterance = new SpeechSynthesisUtterance("a");
    utterance.volume = 0;
    utterance.onstart = function () { say("spoke"); };
    utterance.onerror = function (event) { say(event.error === "not-allowed" ? "refused" : "error " + event.error); };
    speechSynthesis.speak(utterance);
    setTimeout(function () { say("queued"); }, 1500);
  } catch (error) { report("speech", "error " + error.name); }
}`;

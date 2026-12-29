import { RecognizerClient, RecognizerError, type RecognizerPlace } from "@shared/voiceRecognizer";

/**
 * Where this window's recordings are transcribed (docs/architecture.md
 * section 8, "Where speech runs"). Where this computer's speech library can
 * use its graphics card the voice helper, a process of its own, holds the
 * model, and the window only hands it each recording; where it cannot, a Web
 * Worker in the window does; with no graphics card, nothing does. Asked once
 * per window.
 */
let place: Promise<RecognizerPlace> | null = null;

export function recognizerPlace(): Promise<RecognizerPlace> {
  place ??= window.infinitary.voice.recognizer().then(
    ({ where }) => where,
    () => "window" as const,
  );
  return place;
}

/** The in-window recognizer: a Web Worker started on first use and released after three idle minutes. */
const inWindow = new RecognizerClient((events) => {
  const worker = new Worker(new URL("./whisper.worker.ts", import.meta.url), { type: "module" });
  worker.addEventListener("message", (event) => events.message(event.data));
  worker.addEventListener("error", (event) => {
    events.failed(new Error(event.message || "The voice helper stopped working."));
  });
  return {
    // The prepared clip moves into the worker without a copy.
    post: (request) =>
      worker.postMessage(request, request.type === "transcribe" ? [request.audio.buffer] : []),
    stop: () => worker.terminate(),
  };
});

/**
 * Keeps a failure of the window's recognizer in the voice log, which the
 * main process writes, then fails as before. The helper's failures are
 * logged in the main process itself.
 */
const loggedInWindow =
  (request: "warm-up" | "transcription") =>
  (error: unknown): never => {
    // The channel takes 4,000 characters; a library's error is far shorter.
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 4000);
    void window.infinitary.voice.windowFailure({ request, message }).catch(() => {});
    throw error;
  };

/** Loads the model and primes WebGPU once per recognizer. Safe to call repeatedly. */
export async function warmUpWhisper(): Promise<void> {
  if ((await recognizerPlace()) === "helper") {
    await window.infinitary.voice.warmUp();
    return;
  }
  await inWindow.warmUp().catch(loggedInWindow("warm-up"));
}

/** Transcribes 16kHz mono PCM to text; a failure the window words itself is a `RecognizerError` with its reason. */
export async function transcribeAudio(audio: Float32Array): Promise<string> {
  if ((await recognizerPlace()) === "helper") {
    const answer = await window.infinitary.voice.transcribe(audio);
    if ("failure" in answer) throw new RecognizerError(answer.failure, answer.failure);
    return answer.text;
  }
  return inWindow.transcribe(audio).catch(loggedInWindow("transcription"));
}

/**
 * Ends the in-window recognizer now, as Dictation off does, so a pass still
 * running stops using the graphics card (#1686). The voice helper is the
 * main process's to end, which Dictation off also does.
 */
export function releaseWhisper(): void {
  inWindow.release();
}

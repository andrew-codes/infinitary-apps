import type { Voice } from "../voice.ts";

export default {
  pick: { source: "openai", model: "gpt-realtime-2.1" },
  key: "OPENROUTER_API_KEY",
  relay: "openai/gpt-realtime-2.1",
  // OpenRouter refuses any transcription of the person's speech.
  rewrite: (message) => message.replace(/,?"transcription":\{[^}]*\}/, ""),
} satisfies Voice;

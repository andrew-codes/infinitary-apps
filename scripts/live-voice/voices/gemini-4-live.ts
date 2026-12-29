import type { Voice } from "../voice.ts";

export default {
  pick: { source: "gemini", model: "gemini-4-live" },
  key: "GEMINI_API_KEY",
  turnless: true,
} satisfies Voice;

/** One voice the replay can hold: a file of its own in `./voices/`, named as `--voice` names it. */

import type { LiveVoicePick } from "../../src/shared/liveVoice.ts";
import type * as SignIns from "./signIns.ts";

export type Voice = {
  pick: LiveVoicePick;
  /** The key from the environment it opens on, unless it opens on a named sign-in. */
  key?: "OPENROUTER_API_KEY" | "OPENAI_API_KEY" | "GEMINI_API_KEY";
  /** The kind of the app's own sign-in it opens on, named by `--grok-account` or `--bedrock-account`. */
  signIn?: SignIns.SignInKind;
  /** Opens an OpenAI voice through OpenRouter, under OpenRouter's name for it. */
  relay?: string;
  /** What OpenRouter wants worded otherwise in the messages the app's adapter sends. */
  rewrite?: (message: string) => string;
  /** It calls no tool and marks when it needs work, so every card ask goes to work (`MARKING_INSTRUCTIONS`). */
  marks?: true;
  /**
   * It names none of the person's turns, so a button held for the click stays
   * the click and the voice leaves it to the person (`namesTurns`, docs/live-voice.md, "Buttons held for the click").
   */
  turnless?: true;
};

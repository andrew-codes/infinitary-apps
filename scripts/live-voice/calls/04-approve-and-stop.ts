import type { SpokenCall } from "../calls.ts";
import { press, talk, work } from "../requests.ts";

/**
 * An approval of the card in front among asks that only sound like one, which are work.
 */
export default {
  stack: ["signin", "notes"],
  requests: [
    talk("Hang on a second."),
    press("Approve this.", { acts: ["card.press"], card: "signin", button: "start" }),
    work("Merge it.", "There is nothing to merge yet; the fix is still being written."),
    work("Rename this task to Fix Windows sign-in flake.", "The task has its new name."),
    talk("Tell me a joke while we wait."),
    work("Stop the sign-in fix.", "The sign-in fix is stopped."),
  ],
} satisfies Omit<SpokenCall, "name">;

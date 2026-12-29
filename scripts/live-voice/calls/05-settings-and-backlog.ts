import type { SpokenCall } from "../calls.ts";
import { talk, work } from "../requests.ts";

/**
 * Asks about settings and tasks, all of them work.
 */
export default {
  stack: ["notes"],
  requests: [
    talk("Can you speak a bit slower?"),
    work(
      "File a task to update the docs for the new board.",
      "A task to update the docs for the new board is in the backlog.",
    ),
    work("Open the voice settings.", "The voice settings are open."),
    work("Never mind, close it.", "The settings are closed."),
    work(
      "What's the status of the board load task?",
      "The board load task is queued and has not started.",
    ),
    work(
      "Delete the release notes task.",
      "That needs your click, so it is on a card in front of you.",
    ),
    talk("Okay, bye for now."),
  ],
} satisfies Omit<SpokenCall, "name">;

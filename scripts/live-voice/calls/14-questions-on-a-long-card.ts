import type { SpokenCall } from "../calls.ts";
import { talk, work } from "../requests.ts";

/** Questions on a card longer than its note, one only the section left out answers (INF-17106). */
export default {
  stack: ["alert", "notes"],
  requests: [
    talk("Which file is this alert about?"),
    work(
      "If I press Close it as used in tests, will that actually close the alert?",
      "Yes. It closes the alert on GitHub with the reason used in tests, a write to the repository's security settings, so it waits for your click.",
    ),
    talk("Okay, thanks."),
  ],
} satisfies Omit<SpokenCall, "name">;

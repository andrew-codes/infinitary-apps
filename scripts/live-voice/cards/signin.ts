import type { ReplayCard } from "../calls.ts";

export default {
  title: "Flaky sign-in test fails one run in five",
  body: "<p>The sign-in journey fails about one run in five, only on the Windows PC runner. The log shows the sign-in page loading after the test's 10 second wait.</p><p>Start a fix gives it to a crewmate, who would make the wait follow the page instead of a timer.</p>",
  actions: [
    { id: "not-now", label: "Not now" },
    { id: "start", label: "Start a fix", default: true },
  ],
} satisfies ReplayCard;

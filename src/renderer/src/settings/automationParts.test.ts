import { inLanguage } from "@shared/i18n/current";
import { describe, expect, it } from "vitest";
import { listenableOf } from "./automationParts";

// The release event's row as the core lists it, its labels in English for the agents
// (src/core/integrations/providers/githubReleases.ts).
const RELEASE_EVENT = {
  name: "release_published",
  label: "A release is published",
  every: 5,
  filters: [
    { name: "repository", label: "Repository (owner/name)" },
    { name: "at_least", label: "Lowest version (empty for any new release)" },
  ],
};

const GITHUB_ROWS = [
  { id: "github", kind: "github", name: "GitHub" },
  { id: "github-enterprise", kind: "github-enterprise", name: "GitHub Enterprise" },
];

// AGENTS.md, "Every change", item 2: every word a person reads is in the catalog with all its
// translations; a GitHub Enterprise row tells GitHub's events under its own id.
describe("the When choice's release event", () => {
  it.each(GITHUB_ROWS)("speaks the person's language on a $kind row", (row) => {
    const [event] = inLanguage("de", () => listenableOf([{ ...row, events: [RELEASE_EVENT] }]));
    expect(event?.value).toBe(`${row.id}/release_published`);
    expect(event?.label).toContain("Ein Release wird veröffentlicht");
    expect(event?.filters?.map((field) => field.label)).toEqual([
      "Repository (Besitzer/Name)",
      "Niedrigste Version (leer für jedes neue Release)",
    ]);
  });
});

// GitHub's three run events as the core lists them, with the filters they share, their labels in
// English for the agents (src/core/integrations/providers/githubRuns.ts).
const RUN_FILTERS = [
  { name: "repository", label: "Repository (owner/name)", required: true },
  { name: "workflow", label: "Workflow (name or file; empty for every one)" },
  { name: "branch", label: "Branch (empty for every one)" },
];
const RUN_EVENTS = [
  { name: "workflow_run_failed", label: "A workflow run fails", every: 2, filters: RUN_FILTERS },
  {
    name: "workflow_run_finished",
    label: "A workflow run finishes",
    every: 2,
    filters: RUN_FILTERS,
  },
  {
    name: "workflow_run_succeeded",
    label: "A workflow run succeeds",
    every: 2,
    filters: RUN_FILTERS,
  },
];

// AGENTS.md, "Every change", item 2: the run events and their filters are words a person reads in
// Settings, so none stays English beside a translated one.
describe("the When choice's workflow run events", () => {
  it.each(GITHUB_ROWS)("speaks the person's language on a $kind row", (row) => {
    const events = inLanguage("de", () => listenableOf([{ ...row, events: RUN_EVENTS }]));
    expect(events.map((event) => [event.value, event.label])).toEqual([
      [`${row.id}/workflow_run_failed`, `Ein Workflow-Lauf schlägt fehl in ${row.name}`],
      [`${row.id}/workflow_run_finished`, `Ein Workflow-Lauf endet in ${row.name}`],
      [`${row.id}/workflow_run_succeeded`, `Ein Workflow-Lauf ist erfolgreich in ${row.name}`],
    ]);
    for (const event of events) {
      expect(event.filters?.map((field) => field.label)).toEqual([
        "Repository (Besitzer/Name)",
        "Workflow (Name oder Datei; leer für alle)",
        "Branch (leer für alle)",
      ]);
    }
  });
});

// Slack's events as the core lists them on a Slack row, which has the id of the MCP server it
// is (src/core/integrations/providers/mcp/slackEvents.ts; INF-8274 part slack-events).
const SLACK_EVENTS = [
  {
    name: "thread_replied",
    label: "Someone replies in a thread",
    every: 2,
    filters: [{ name: "thread", label: "Thread (a Slack message link)" }],
  },
  {
    name: "message_posted",
    label: "A message is posted in a conversation",
    every: 2,
    filters: [
      { name: "channel", label: "Conversation (its ID, such as C0123ABCD, or a Slack link to it)" },
    ],
  },
  {
    name: "mentioned",
    label: "Someone mentions you",
    every: 5,
    filters: [{ name: "channel", label: "Conversation (empty for every one)" }],
  },
];

describe("the When choice's Slack events", () => {
  it("speaks the person's language on a Slack row", () => {
    const events = inLanguage("de", () =>
      listenableOf([{ id: "mcp-7f3a", kind: "mcp", name: "Slack", events: SLACK_EVENTS }]),
    );
    expect(events.map((event) => [event.value, event.label, event.filters?.[0]?.label])).toEqual([
      [
        "mcp-7f3a/thread_replied",
        "Jemand antwortet in einem Thread in Slack",
        "Thread (ein Slack-Nachrichtenlink)",
      ],
      [
        "mcp-7f3a/message_posted",
        "Eine Nachricht wird in einer Unterhaltung gepostet in Slack",
        "Unterhaltung (ihre ID, etwa C0123ABCD, oder ein Slack-Link dorthin)",
      ],
      ["mcp-7f3a/mentioned", "Jemand erwähnt dich in Slack", "Unterhaltung (leer für alle)"],
    ]);
  });
});

// The four events as the core lists them on a Discord row (src/core/integrations/providers/discord/
// discordEvents.ts); the approved Discord plan, part 2: each is named in the person's language, on a
// second bot's row, whose id is its own, as on the first.
const DISCORD_EVENTS = [
  {
    name: "message_posted",
    label: "A message is posted in a channel, thread or forum",
    every: 2,
    filters: [
      { name: "channel", label: "Channel, thread or forum (its ID or a link to it)" },
      { name: "from", label: "From (a member's ID or mention, empty for anyone)" },
    ],
  },
  {
    name: "thread_opened",
    label: "A thread or forum post opens",
    every: 5,
    filters: [
      {
        name: "channel",
        label: "Text, announcement or forum channel (its ID or a link to it)",
      },
    ],
  },
  {
    name: "mentioned",
    label: "Someone mentions you or the bot",
    every: 5,
    filters: [{ name: "server", label: "Server (its ID or a link into it, empty for every one)" }],
  },
  { name: "direct_message", label: "You message the bot directly", every: 2 },
];

describe("the When choice's Discord events", () => {
  it("speaks the person's language on every bot's row", () => {
    for (const id of ["discord", "discord-2"]) {
      const events = inLanguage("de", () =>
        listenableOf([{ id, kind: "discord", name: "Discord", events: DISCORD_EVENTS }]),
      );
      expect(
        events.map((event) => [
          event.value,
          event.label,
          event.filters?.map((field) => field.label) ?? [],
        ]),
      ).toEqual([
        [
          `${id}/message_posted`,
          "Eine Nachricht wird in einem Kanal, Thread oder Forum gepostet in Discord",
          [
            "Kanal, Thread oder Forum (die ID oder ein Link dorthin)",
            "Von (die ID eines Mitglieds oder eine Erwähnung, leer für alle)",
          ],
        ],
        [
          `${id}/thread_opened`,
          "Ein Thread oder Forumbeitrag wird eröffnet in Discord",
          ["Text-, Ankündigungs- oder Forumkanal (die ID oder ein Link dorthin)"],
        ],
        [
          `${id}/mentioned`,
          "Jemand erwähnt dich oder den Bot in Discord",
          ["Server (die ID oder ein Link hinein, leer für alle)"],
        ],
        [`${id}/direct_message`, "Du schreibst dem Bot eine Direktnachricht in Discord", []],
      ]);
    }
  });
});

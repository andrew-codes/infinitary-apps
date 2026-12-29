import { describe, expect, it } from "vitest";
import {
  appTool,
  BRIDGED_APP_TOOL_NAMES,
  DISTINCTIVE_BRIDGED_APP_TOOLS,
  inSeatCommands,
  renderAppToolMentions,
  renderSavedAppToolMentions,
} from "./appToolWords";

/**
 * INF-9584 part 3 (`served-words`): every served mention of the 28 bridged
 * crewmate app tools goes through one helper. Direction d:d-ujycf8 then left
 * commands as the only way a seat reaches them, so it names `<command> <verb>`.
 */
describe("appToolWords (INF-9584 part 3)", () => {
  it("names every bridged tool by a command and verb of its own", () => {
    expect(BRIDGED_APP_TOOL_NAMES).toHaveLength(28);
    expect(DISTINCTIVE_BRIDGED_APP_TOOLS).toHaveLength(20);
    const named = BRIDGED_APP_TOOL_NAMES.map((tool) => appTool(tool));
    for (const words of named) expect(words).toMatch(/^infinitary-[a-z]+-axi [a-z-]+$/);
    expect(new Set(named).size).toBe(28);
    expect(appTool("emit_card")).toBe("infinitary-card-axi emit");
    expect(appTool("note_progress")).toBe("infinitary-task-axi progress");
  });

  it("expands {{tool:...}} placeholders and refuses unknown names", () => {
    expect(
      renderAppToolMentions(
        "Call {{tool:prepare_change}}, then {{tool:open_change}} and {{tool:report}}.",
      ),
    ).toBe(
      "Call infinitary-change-axi prepare, then infinitary-change-axi open and infinitary-task-axi report.",
    );
    expect(renderAppToolMentions("Plain text without placeholders")).toBe(
      "Plain text without placeholders",
    );
    expect(() => renderAppToolMentions("Bad {{tool:not_a_real_tool}}")).toThrow(
      /Unknown bridged app tool placeholder: not_a_real_tool/,
    );
  });
});

// The captain's answer on INF-9705's review (fix-here): a brief one task
// files for another is kept whole. A version that also served tools by name
// kept its mentions as placeholders, which a task it left open still holds.
describe("a brief an earlier version saved", () => {
  it("reads each kept placeholder as its command", () => {
    expect(
      renderSavedAppToolMentions("Show it with {{tool:emit_card}}; then {{tool:report}}."),
    ).toBe("Show it with infinitary-card-axi emit; then infinitary-task-axi report.");
  });

  it("leaves a placeholder the captain's own words hold that names no tool", () => {
    expect(renderSavedAppToolMentions("They typed {{tool:x}}.")).toBe("They typed {{tool:x}}.");
  });
});

// Intent: INF-10069's approved plan, part `firstmate-commands`: "Served words name commands".
describe("fixed text in the first mate's commands", () => {
  it("names a tool by its command where the wording can only mean the tool, once", () => {
    const REWORDED = {
      "Use crew_status, or the tasks query, which reads the backlog.":
        "Use infinitary-crew-axi status, or infinitary-task-axi tasks, which reads the backlog.",
      "Read saved plans with tasks by key.":
        "Read saved plans with infinitary-task-axi tasks by key.",
      "Search it with the knowledge tool.": "Search it with infinitary-knowledge-axi search.",
      "The integrations tool lists each one's events.":
        "infinitary-app-axi integrations lists each one's events.",
      "Linear is already connected; integrations lists it.":
        "Linear is already connected; infinitary-app-axi integrations lists it.",
      "on_event (integration/event; event_filter from integrations).":
        "on_event (integration/event; event_filter from infinitary-app-axi integrations).",
      "Read its key from the task board or tasks.":
        "Read its key from the task board or infinitary-task-axi tasks.",
      "Read the result through tasks/crew_status.":
        "Read the result through infinitary-task-axi tasks/infinitary-crew-axi status.",
      "Use personalize to remove a panel.": "Use infinitary-app-axi personalize to remove a panel.",
      "Keys come from app_state read models.offered, provider-qualified.":
        "Keys come from infinitary-app-axi state --read models.offered, provider-qualified.",
      'Read it with app_state read firstmate.guide, args {"name": "<guide>"}, and follow it.': `Read it with infinitary-app-axi state --read firstmate.guide --args '{"name": "<guide>"}', and follow it.`,
    };
    for (const [tools, commands] of Object.entries(REWORDED)) {
      expect(inSeatCommands(tools)).toBe(commands);
      expect(inSeatCommands(commands)).toBe(commands);
    }
  });

  // Intent: INF-16001's approved plan, part one-call-handover: the first mate's "fixed text shows
  // that whole command", so a call shown with its arguments is served as the line that makes it.
  it("writes a whole call shown with its arguments as the command line that makes it", () => {
    expect(
      inSeatCommands(
        'Start it with spawn_crewmate with args {"title": "<title>", "short_title": "<short_title>", "ask_id": "<id>"}. Then stop.',
      ),
    ).toBe(
      'Start it with infinitary-crew-axi spawn --title "<title>" --short-title "<short_title>" --ask-id "<id>". Then stop.',
    );
  });

  it("leaves the same words alone where they are prose", () => {
    const prose =
      "Name the tasks by their keys, move tasks with no project, search their saved knowledge, and open Settings, such as integrations and inbox.";
    expect(inSeatCommands(prose)).toBe(prose);
  });
});

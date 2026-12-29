import type { ScriptedCall } from "../../helpers/scriptedCalls";
import { MOCK_FOLLOWUP_TITLE, type Scenario, type ScenarioAnswer } from "../mockProvider";

/**
 * Marker prompt (task-system P2): the mock crewmate files a follow-up under
 * its own task and notes progress before it reports. The follow-up's title
 * stays in the shared stand-in, whose kind classifier sorts it as research.
 */
export const FILE_FOLLOWUP_PROMPT_MARKER = "file a follow-up for the meter test";
export const MOCK_FOLLOWUP_GOAL = "The meter test passes ten runs in a row.";
export const MOCK_FOLLOWUP_WHY = "It failed twice while I ran the suite.";
export const MOCK_PROGRESS_TEXT = "Filed the follow-up; finishing the note now.";

/**
 * Marker prompts for a crewmate whose own task needs nobody as it files, so
 * only what it filed can wake the first mate: a normal follow-up from work
 * that looks again later, or a high one beside a normal one from work that
 * asks on a card.
 */
export const FILE_NORMAL_MARKER = "keep reading the tide charts and note their names";
export const FILE_HIGH_MARKER = "ask which depth chart to keep and note its lost pages";
export const STILL_READING_REPORT =
  "Read half of the tide charts; the rest arrive within the hour.";
export const ASKED_CARD_TITLE = "Which depth chart stays?";
export const NORMAL_FILING_TITLE = "Tidy the chart names";
export const SECOND_NORMAL_FILING_TITLE = "Tidy the depth names";
export const HIGH_FILING_TITLE = "Exports lose the last page";

function normalFiling(title: string): ScriptedCall {
  return {
    name: "file_followup",
    args: { title, goal: "Each name holds its date once.", why: "The names repeat the date." },
  };
}

const ASKED_CARD: ScriptedCall = {
  name: "emit_card",
  args: {
    title: ASKED_CARD_TITLE,
    body: "<p>Two charts cover the same water, so one can go.</p><p>Keep the newer one, or the one with more soundings.</p>",
    actions: [
      { id: "newer", label: "Keep the newer", default: true },
      { id: "fuller", label: "Keep the fuller" },
    ],
  },
};

export const fileFollowup: Scenario =
  () =>
  ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }): ScenarioAnswer | undefined => {
    if (isFirstmate || !wantsStream || hasToolResults) return undefined;
    if (latestUserTail.includes(FILE_NORMAL_MARKER))
      return {
        calls: [
          normalFiling(NORMAL_FILING_TITLE),
          {
            name: "report",
            args: {
              text: STILL_READING_REPORT,
              check_back: { minutes: 60, waiting_for: "The rest of the tide charts." },
            },
          },
        ],
      };
    if (latestUserTail.includes(FILE_HIGH_MARKER))
      return {
        calls: [
          normalFiling(SECOND_NORMAL_FILING_TITLE),
          {
            name: "file_followup",
            args: {
              title: HIGH_FILING_TITLE,
              goal: "An export keeps every page.",
              why: "The person loses the last page of each export and has no way to get it back.",
              priority: "high",
            },
          },
          ASKED_CARD,
        ],
      };
    if (!latestUserTail.includes(FILE_FOLLOWUP_PROMPT_MARKER)) return undefined;
    // The follow-up's own brief names the task it was found on; the
    // crewmate that takes it up does not file it again.
    if (latestUserTail.includes("Filed as a follow-up by")) return undefined;
    return {
      calls: [
        {
          name: "file_followup",
          args: { title: MOCK_FOLLOWUP_TITLE, goal: MOCK_FOLLOWUP_GOAL, why: MOCK_FOLLOWUP_WHY },
        },
        { name: "note_progress", args: { text: MOCK_PROGRESS_TEXT } },
      ],
    };
  };

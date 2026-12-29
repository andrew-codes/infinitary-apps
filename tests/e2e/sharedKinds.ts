import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Listing } from "../../src/shared/listings";
import { authorRepository, listing } from "./listedItems";

/**
 * One shared item of each kind a page in Community has to say something else
 * about (docs/personal-panels.md, "In Community"): a runbook that holds
 * everything a runbook may, one that is a guide alone, a panel, and a listing
 * whose files are gone. All four are one person's, so each is more by the same
 * person for the others.
 */

export const COACH_ID = "study-coach";
export const COACH = "Study coach";
export const COACH_WHEN = "an ask to learn or practise a subject, such as a quiz.";
export const COACH_SKILLS = [
  { name: "plan-lessons", line: "Splits a subject into short lessons, easiest first." },
  { name: "quiz", line: "Asks ten questions and keeps the ones missed." },
  { name: "review-week", line: "Sums up a week of answers and picks what to repeat." },
] as const;
export const QUIZ_TEXT = "Ask one question at a time, and wait for the answer.";

/** Study coach's files at one version: the first has a guide and one skill, the second everything. */
function writeCoach(local: string, version: string) {
  const root = join(local, COACH_ID);
  rmSync(root, { recursive: true, force: true });
  const whole = version !== "0.3.0";
  const skills = whole ? COACH_SKILLS : COACH_SKILLS.slice(0, 1);
  const files: Record<string, string> = {
    "runbook.json": JSON.stringify(
      {
        id: COACH_ID,
        name: COACH,
        description: "Teaches a subject a little each day and checks what stuck.",
        author: "Ana",
        version,
        firstmate: "guide.md",
        firstmateWhen: COACH_WHEN,
        skills: "skills",
        ...(whole
          ? {
              crew: [
                { file: "crew.md", when: { kind: ["plan", "implement"] } },
                { file: "reviews.md", when: { kind: ["review"], changes: ["lessons/*.md"] } },
              ],
              parts: "parts",
              panels: ["streak"],
              replaces: "lessons",
            }
          : {}),
      },
      null,
      2,
    ),
    "guide.md": "Ask what the person wants to learn and how long they have each day.\n",
    ...Object.fromEntries(
      skills.map(({ name, line }) => [
        `skills/${name}/SKILL.md`,
        `---\nname: ${name}\ndescription: ${line}\n---\n\n${name === "quiz" ? QUIZ_TEXT : line}\n`,
      ]),
    ),
    ...(whole
      ? {
          "crew.md": "Write each lesson so it can be read in five minutes.\n",
          "reviews.md": "Check that every lesson ends with a question.\n",
          "parts/score-table.html": "<table><tr><td>Right</td><td>8 of 10</td></tr></table>\n",
          "streak/manifest.json": JSON.stringify({
            title: "Study streak",
            placement: { x: "right", y: "top" },
            size: "content",
            presence: { always: true },
          }),
        }
      : {}),
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  if (whole) cpSync(join(local, "tokyo-clock", "panel.tsx"), join(root, "streak", "panel.tsx"));
}

/** The author's repository with every kind in it, and the listings that name them. */
export function sharedKinds() {
  const repo = authorRepository();
  writeCoach(repo.local, "0.3.0");
  const first = repo.commit("Share the coach");
  writeCoach(repo.local, "0.4.1");
  const second = repo.commit("Add quizzes, a panel and a score table");
  const v = (commit: string) => ({ version: "1.0.0", commit, listedOn: "2026-12-24" });
  const listings: Listing[] = [
    listing({
      id: COACH_ID,
      kind: "runbook",
      name: COACH,
      description: "Teaches a subject a little each day and checks what stuck.",
      versions: [
        { version: "0.3.0", commit: first, listedOn: "2026-12-07" },
        { version: "0.4.1", commit: second, listedOn: "2026-12-26" },
      ],
    }),
    listing({
      id: "standup-notes",
      kind: "runbook",
      name: "Standup notes",
      description: "Gathers what each task did yesterday into one morning note.",
      versions: [v(repo.listed)],
    }),
    listing({ id: "tokyo-clock", kind: "panel", versions: [v(repo.listed)] }),
    listing({ id: "lost-clock", kind: "panel", name: "Lost clock", versions: [v("0".repeat(40))] }),
  ];
  return { repo, listings };
}

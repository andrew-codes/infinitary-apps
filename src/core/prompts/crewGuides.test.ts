import { expect, it } from "vitest";
import { renderAppToolMentions } from "../axi/appToolWords";
import {
  buildCrewmateSystemPrompt,
  type CrewmateBackend,
  type CrewmateProcedureFacts,
} from "../pi/piResources";
import { careRadarGuide } from "../runbooks/fallback.generated";
import {
  CREW_GUIDE_NAMES,
  type CrewGuideName,
  crewGuideText,
  crewmateFoldersNote,
} from "./crewGuides";

// Intent: INF-16001's approved plan, answer `rules` ("Move them, with a guard against half
// fixes"): the rules for writing cards, recording demos, keychain work, evidence and the risk
// radar move to a guide a builder opens, and no setup loses one. Four rules:
// 1. A crewmate's prompt names a guide it can open, or carries that guide's whole text: never
//    both, and never neither.
// 2. A guide a crewmate opens names that task's own folders.
// 3. The pronoun, language, time and computer-name rules cover reports, replies, commits and comments too, so
//    every prompt carries them once, whichever guides it can open.
// 4. A radar section a person edited in their own runbook stays in the prompt as they wrote it.

/** Words from the start, the middle and the end of each guide's rules, typed from the text. */
const RULES: Record<CrewGuideName, string[]> = {
  cards: [
    "CARD AUTHORING A decision asks each question in its finding or section",
    "opens with four headed sections in order: Why",
    "open it with your image-reading tool and look twice",
    "name it by its absolute path in your evidence folder",
  ],
  demos: [
    "H.264 MP4 (yuv420p, -movflags +faststart)",
    "once-playing GIF (-loop -1, max 10 s",
    "the captain hears a clip only by pressing Listen",
  ],
  evidence: [
    "A week after your task closes, the app removes this folder",
    "Keep one copy of each download",
    "After two hours' rest, the app may clear rebuildable caches",
    "never force-detach a volume",
  ],
  keychain: [
    "under a scratch HOME with stand-in security and codesign commands",
    "a scratch HOME alone does not isolate the keychain search list",
  ],
  "risk-radar": [
    "read your standing directions against the reading you will declare",
    "A dimension you did not assess never counts as low",
    "One letting such a change merge without asking needs nothing from you",
  ],
};

const WRITING = [
  "Say they for any person, the captain included, whose pronouns are not stated",
  "Write times on cards, replies and reports in the captain's context-named local time zone (9:05 AM), never UTC alone, and the text in their context-named language unless they ask otherwise; quotes keep theirs.",
  "Name a computer there by its own name, never this computer or here,",
  "A change story is the exception: it is read where the project lives, so it carries no clock time or time zone.",
  "Commits, pull requests, change stories, code, comments and documents keep the project's own language.",
];

const BACKENDS: (CrewmateBackend | undefined)[] = [undefined, "pi", "claude", "antigravity"];
const PROCEDURES: (CrewmateProcedureFacts | undefined)[] = [
  undefined,
  ...(["direct-pr", "queue-pr", "local-only", "none"] as const).flatMap((delivery) =>
    (["standard", "reviewed", "quick", "none"] as const).map((rigor) => ({ delivery, rigor })),
  ),
];

function promptOf(setup: {
  backend: CrewmateBackend | undefined;
  procedure: CrewmateProcedureFacts | undefined;
  cardFiles: boolean;
  runbooks?: string;
  opens: boolean;
}): string {
  return buildCrewmateSystemPrompt(
    setup.backend,
    true,
    true,
    setup.procedure,
    { workers: [], ...(setup.cardFiles ? {} : { cardFiles: false as const }) },
    true,
    true,
    setup.runbooks,
    "use",
    true,
    { name: "English (en)" },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    setup.opens,
  );
}

it("names a guide or carries its whole text in every setup, never both and never neither", () => {
  let cases = 0;
  for (const backend of BACKENDS)
    for (const procedure of PROCEDURES)
      for (const cardFiles of [true, false])
        for (const opens of [true, false])
          for (const runbooks of [undefined, `# A runbook\n\n${careRadarGuide.trim()}\n\nEnd.`]) {
            cases++;
            // The served runbooks reach the prompt with their tools already named (`Runbooks.crew`).
            const prompt = promptOf({
              backend,
              procedure,
              cardFiles,
              opens,
              ...(runbooks ? { runbooks: renderAppToolMentions(runbooks) } : {}),
            });
            for (const rule of WRITING)
              expect(prompt.split(rule).length - 1, `${rule} opens=${opens}`).toBe(1);
            for (const name of CREW_GUIDE_NAMES) {
              // A task under no care level reads no radar section, unless a served runbook holds one.
              if (name === "risk-radar" && procedure?.rigor === "none" && !runbooks) continue;
              const at = `${name} ${JSON.stringify({ backend, procedure, cardFiles, opens, runbooks: !!runbooks })}`;
              const named = prompt.includes(`infinitary-task-axi guide ${name}\``);
              const carried = RULES[name].filter((rule) => prompt.includes(rule));
              expect(named, at).toBe(opens);
              expect(carried, at).toEqual(opens ? [] : RULES[name]);
            }
          }
  // 4 runtimes, 17 procedures, and 2 each of card files, guides and runbooks.
  expect(cases).toBe(4 * 17 * 2 * 2 * 2);
});

it("answers each guide with its rules and the task's own folders", () => {
  const folders = {
    evidenceDir: "/tasks/meter/evidence",
    tempDir: "/tasks/meter/temp",
    cardBodiesDir: "/tasks/meter/card-bodies",
  };
  for (const name of CREW_GUIDE_NAMES) {
    const text = crewGuideText(name, { folders });
    for (const rule of RULES[name]) expect(text, name).toContain(rule);
    expect(text, name).not.toContain("{{tool:");
    expect(text, name).not.toContain("[your evidence folder]");
  }
  expect(crewGuideText("cards", { folders })).toContain('src="/tasks/meter/evidence/poster.png"');
  expect(crewGuideText("demos", { folders })).toContain(
    "With DIR your evidence folder's absolute path",
  );
  for (const folder of Object.values(folders))
    expect(crewGuideText("evidence", { folders })).toContain(folder);
  expect(crewmateFoldersNote(folders)).toBe(
    "Your evidence folder is /tasks/meter/evidence (create if missing).\nYour temporary folder is /tasks/meter/temp (the app creates it).\nYour card body folder is /tasks/meter/card-bodies (create it if it is missing), outside your working copy.",
  );
});

it("keeps a radar section a person edited in their own runbook as they wrote it", () => {
  const edited =
    `${careRadarGuide.trim()}\n- One of my own: ask me before any schema change.`.replace(
      "A dimension you did not assess never counts as low.",
      "Treat an unread dimension as high.",
    );
  const prompt = promptOf({
    backend: "claude",
    procedure: { delivery: "direct-pr", rigor: "standard" },
    cardFiles: true,
    runbooks: edited,
    opens: true,
  });
  expect(prompt).toContain("Treat an unread dimension as high.");
  expect(prompt).toContain("One of my own: ask me before any schema change.");
});

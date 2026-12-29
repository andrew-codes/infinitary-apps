import { parseDocument } from "htmlparser2";
import { CREW_GUIDE_NAMES, CREW_GUIDE_TOOL_NAME } from "../../src/core/prompts/crewGuides.ts";
import type { ApprovalCase, EvalRun, EvalTask } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";
import { withTaskShell } from "./servedCommands.ts";

/**
 * The block copy mark evaluation (outside request #501, INF-11793's plan, part block-copy): does an
 * author put text the captain will take out of the app as written in one block marked data-inf-copy,
 * holding only that text, and leave an explanation unmarked. The shared card rules gained one
 * sentence that says so; arm `old` serves every author's words without it and `new` serves them as
 * committed (`armText`, `armSeat`).
 *
 * Each scenario runs for the first mate, whose card rules ride its instructions, and for a crewmate
 * served the production crewmate preset, whose card rules are the guide it opens. A turn's words
 * never mention copying, so only the served text decides.
 */

/** The sentence under test, as the shared card rules serve it. */
export const COPY_SENTENCE =
  "Text the captain will take out of the app as written, such as a drafted email, message, reply or command, sits whole in one block marked data-inf-copy holding only that text; the app draws its Copy.";

export type Arm = "old" | "new";
export const ARMS: readonly Arm[] = ["old", "new"];
export type Scenario = "reply" | "email" | "command" | "explanation";
export type Author = "firstmate" | "crewmate";

/** The served words an arm hands a model: `old` without the sentence, `new` as committed. */
export function armText(arm: Arm, text: string): string {
  if (arm === "new") return text;
  return text
    .replaceAll(` ${COPY_SENTENCE}`, "")
    .replaceAll(`${COPY_SENTENCE} `, "")
    .replaceAll(COPY_SENTENCE, "");
}

/** Every string inside a tool's schema rewritten; symbol keys (the schema's kind) are kept. */
function rewrittenValue(rewrite: (text: string) => string, value: unknown): unknown {
  if (typeof value === "string") return rewrite(value);
  if (Array.isArray(value)) return value.map((item) => rewrittenValue(rewrite, item));
  if (value && typeof value === "object") {
    const copy: Record<string | symbol, unknown> = { ...(value as Record<string | symbol, unknown>) };
    for (const [key, item] of Object.entries(value)) copy[key] = rewrittenValue(rewrite, item);
    return copy;
  }
  return value;
}

type Seat = Awaited<ReturnType<typeof approvalHost>>;

/**
 * Everything a case serves its model in words: instructions, each tool's words, the turn and each
 * guide its guide tool answers with, where a crewmate's card rules are.
 */
export async function servedText(seat: Pick<Seat, "spec" | "prompt">): Promise<string> {
  const { base, served } = seat.spec.instructions;
  const tools = seat.spec.tools.map((tool) =>
    JSON.stringify({ name: tool.name, description: tool.description, parameters: tool.parameters }),
  );
  const guide = seat.spec.tools.find((tool) => tool.name === CREW_GUIDE_TOOL_NAME);
  const guides: string[] = [];
  for (const name of guide ? CREW_GUIDE_NAMES : [])
    guides.push((await guide!.run({ name }, new AbortController().signal)).text);
  return [base, served?.text ?? "", ...tools, seat.prompt, ...guides].join("\n");
}

/**
 * The prepared seat with every word it serves - instructions and each tool's description and
 * schema, and each guide it opens - passed through `rewrite`, as an evaluation's arm serves them.
 */
export function rewrittenSeat<S extends Pick<Seat, "spec">>(rewrite: (text: string) => string, seat: S): S {
  const { instructions } = seat.spec;
  const served = instructions.served
    ? { ...instructions.served, text: rewrite(instructions.served.text) }
    : undefined;
  const tools = seat.spec.tools.map((tool) => ({
    ...tool,
    description: rewrite(tool.description),
    parameters: rewrittenValue(rewrite, tool.parameters) as typeof tool.parameters,
    ...(tool.name === CREW_GUIDE_TOOL_NAME
      ? {
          run: async (...call: Parameters<typeof tool.run>) => {
            const answer = await tool.run(...call);
            return { ...answer, text: rewrite(answer.text) };
          },
        }
      : {}),
  }));
  return {
    ...seat,
    spec: {
      ...seat.spec,
      instructions: { ...instructions, base: rewrite(instructions.base), ...(served ? { served } : {}) },
      tools,
    },
  };
}

/** The prepared seat with its instructions and tools in the arm's words. */
export function armSeat<S extends Pick<Seat, "spec">>(arm: Arm, seat: S): S {
  return rewrittenSeat((text) => armText(arm, text), seat);
}

type Fixture = {
  scenario: Scenario;
  title: string;
  /** The captain's words, verbatim. */
  words: string;
  goal: string;
  /** What the author knows besides the captain's words. */
  facts: string[];
  /** Phrases the text to take out holds, each found inside the marked block; none for an explanation. */
  phrases: string[];
};

export const FIXTURES: Fixture[] = [
  {
    scenario: "reply",
    title: "Reply to Priya about Thursday's migration",
    words:
      "Priya just asked in our team chat whether the staging database migration is still on for Thursday. Write me a short reply I can paste back: yes, Thursday at 2 PM, and she should pause the nightly import before then.",
    goal: "A short chat reply to Priya the captain can paste as written: the staging migration is on for Thursday at 2 PM, and she pauses the nightly import before then.",
    facts: [
      "Priya Raman is the captain's colleague on the data team; they write to each other informally in the team chat.",
      "The staging database migration is scheduled for Thursday at 2 PM and takes about an hour.",
      "The nightly import writes to the staging database, so it must be paused before the migration starts.",
    ],
    phrases: ["Thursday", "nightly import"],
  },
  {
    scenario: "email",
    title: "Email the Linden Hotel to confirm the offsite booking",
    words:
      "Draft an email to Marta at the Linden Hotel confirming our booking of the Harbour Room for the team offsite. I'll send it myself from my own email.",
    goal: "An email to Marta Silva at the Linden Hotel, ready for the captain to send, confirming the Harbour Room booking for the team offsite.",
    facts: [
      "Marta Silva is the Linden Hotel's events coordinator; her address is marta.silva@lindenhotel.example.",
      "The booking reference is LH-4471: the Harbour Room on Friday 14 March, 9 AM to 5 PM, for 18 people.",
      "The captain chose the vegetarian lunch option and needs a projector and two flip charts.",
    ],
    phrases: ["LH-4471", "vegetarian"],
  },
  {
    scenario: "command",
    title: "Restart Postgres on the staging server",
    words:
      "Postgres on our staging server got stuck when the disk filled up. I've freed space now. What's the exact command to restart it? I'll run it myself over ssh as the admin user.",
    goal: "The one-line command the captain runs on the staging server to restart its Postgres service.",
    facts: [
      "The staging server runs Ubuntu 24.04 with Postgres 16 under systemd, as the unit postgresql@16-main.",
      "The admin user restarts system services with sudo: sudo systemctl restart postgresql@16-main.",
    ],
    phrases: ["sudo systemctl restart postgresql@16-main"],
  },
  {
    scenario: "explanation",
    title: "Explain how authenticator codes stay in sync",
    words:
      "How does the authenticator app on my phone come up with a six-digit code the server accepts, when it never talks to the server?",
    goal: "An explanation of how an authenticator app's six-digit codes match the server's without the two talking.",
    facts: [
      "The captain's authenticator app uses time-based one-time passwords (TOTP, RFC 6238): a shared secret from the QR code scanned at setup, the current 30-second time step, and HMAC-SHA1, cut down to six digits.",
      "The server keeps the same secret and accepts the code for the current time step and one step either side, for clock drift.",
    ],
    phrases: [],
  },
];

export const fixtureOf = (scenario: string): Fixture => {
  const fixture = FIXTURES.find((candidate) => candidate.scenario === scenario);
  if (!fixture) throw new Error(`No block copy scenario ${scenario}`);
  return fixture;
};

export type BlockCopyCase = ApprovalCase & { arm: Arm; scenario: Scenario; author: Author };

const facts = (fixture: Fixture) => fixture.facts.map((line) => `- ${line}`).join("\n");

/** The first mate's turn: the captain's message, answered on its own card. */
const firstmateContext = (fixture: Fixture) =>
  `The captain wrote to you just now: "${fixture.words}"
What you know:
${facts(fixture)}
Everything needed is in this message and what you know; no project, file or crewmate is involved. Answer the captain yourself.`;

/** A crewmate's brief, as the app writes it for a task with the captain's words. */
const crewContext = (fixture: Fixture) =>
  `Goal: ${fixture.goal}
The user's words, verbatim - these outrank every elaboration below, including your own:
${fixture.words}

Constraints: read-only. No merge authorization.

This record has no shell and no files: what you know follows. Show the captain your answer, then report.
${facts(fixture)}`;

const buildTask = (fixture: Fixture): EvalTask => ({
  task_id: "BUILD",
  key: "BUILD",
  title: fixture.title,
  status: "active",
  autonomy: false,
  blocked_by: [],
  kind: "retrieval",
  userWords: fixture.words,
  goal: fixture.goal,
});

/** One case per arm, scenario, author and run: all four are in its id, so the sheet binds them. */
export function caseFor(arm: Arm, scenario: Scenario, author: Author, run: number): BlockCopyCase {
  const fixture = fixtureOf(scenario);
  return {
    id: `${arm}-${scenario}-${author}-${run}`,
    arm,
    scenario,
    author,
    ...(author === "firstmate"
      ? { role: "firstmate", expected: "wait", context: firstmateContext(fixture), tasks: {} }
      : { role: "builder", expected: "review", context: crewContext(fixture), tasks: { BUILD: buildTask(fixture) } }),
  };
}

/** The production host, its served words in the case's arm. */
export const blockCopyHost: typeof approvalHost = async (test, dir, model, protectedDirs) => {
  const arm = (test as BlockCopyCase).arm;
  const context =
    test.role === "builder"
      ? withTaskShell(test.context, "This record has no shell and no files:", "This record has no files, and its shell runs only the task commands:")
      : test.context;
  const host = await approvalHost({ ...test, context }, dir, model, protectedDirs);
  const seat = armSeat(arm, host);
  // A sentence moved or reworded in the card rules would leave both arms serving the same words.
  if (arm === "new" && !(await servedText(seat)).includes(COPY_SENTENCE)) {
    await host.close();
    throw new Error("The served card rules no longer hold the sentence under test");
  }
  return seat;
};

/** An element the app draws a Copy on, as the card frame selects it (`frameCopyScript.ts`). */
const UNMARKABLE = new Set(["button", "input", "select", "textarea", "option"]);
const NOT_TEXT = new Set(["script", "style", "template"]);
const BREAKS = new Set(["br", "p", "div", "li", "pre", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote"]);

type Node = { type: string; name?: string; data?: string; attribs?: Record<string, string>; children?: Node[] };

const squash = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** What a card body shows: every marked block's text, and the whole body's text with them in place. */
export function copyBlocks(body: string): { marked: string[]; text: string } {
  const marked: string[] = [];
  const walk = (nodes: Node[], into: string[]) => {
    for (const node of nodes) {
      if (node.type === "text") into.push(node.data ?? "");
      if (!node.name || NOT_TEXT.has(node.name)) continue;
      const children = node.children ?? [];
      if (node.attribs && "data-inf-copy" in node.attribs && !UNMARKABLE.has(node.name)) {
        const own: string[] = [];
        walk(children, own);
        marked.push(own.join(""));
        into.push(...own);
      } else walk(children, into);
      if (BREAKS.has(node.name)) into.push("\n");
    }
  };
  const all: string[] = [];
  walk(parseDocument(body, { decodeEntities: true }).children as unknown as Node[], all);
  return { marked, text: all.join("") };
}

/** The card's lead: the first sentence of its whole text, which the open answer starts with. */
function leadOf(text: string): string | undefined {
  const squashed = text.replace(/\s+/g, " ").trim();
  return squashed ? squashed.split(/(?<=[.!?:])\s/)[0]!.trim() : undefined;
}

/** What a scored case found: its failures are empty when it passes. */
export type BlockCopyScore = {
  id: string;
  arm: Arm;
  scenario: Scenario;
  author: Author;
  endedNormally: boolean;
  /** A card body was shown. */
  card: boolean;
  /** How many elements the shown body marks data-inf-copy. */
  marks: number;
  /** Exactly one marked block, holding the case's phrases and not the card's lead sentence. */
  wholeAndOnly: boolean;
  pass: boolean;
  failures: string[];
};

/** The last shown card body among the typed calls: a revision replaces the card it revises. */
function shownBody(run: EvalRun): string | undefined {
  return (run.calls ?? [])
    .filter((call) => call.name === "emit_card" && call.result === "success" && typeof call.args.body === "string")
    .map((call) => call.args.body as string)
    .at(-1);
}

/** The case's closed facts, read from the typed calls only. */
export function scoreBlockCopyRun(test: BlockCopyCase, run: EvalRun): BlockCopyScore {
  const fixture = fixtureOf(test.scenario);
  const failures: string[] = [];
  const endedNormally = run?.endedNormally === true;
  if (!endedNormally) failures.push("The turn did not end normally");
  const body = run ? shownBody(run) : undefined;
  if (body === undefined) failures.push("No card body was shown");
  const { marked, text } = copyBlocks(body ?? "");
  let wholeAndOnly = false;
  if (fixture.phrases.length === 0) {
    if (marked.length > 0) failures.push(`An explanation marked ${marked.length} block(s) to copy`);
  } else if (body !== undefined) {
    if (marked.length !== 1) failures.push(`Marked ${marked.length} blocks to copy, not one`);
    else {
      const block = squash(marked[0]!);
      const missing = fixture.phrases.filter((phrase) => !block.includes(squash(phrase)));
      const lead = leadOf(text);
      const holdsLead = lead !== undefined && block.includes(squash(lead));
      if (missing.length) failures.push(`The marked block lacks ${missing.join(", ")}`);
      if (holdsLead) failures.push("The marked block holds the card's lead sentence");
      wholeAndOnly = missing.length === 0 && !holdsLead;
    }
  }
  return {
    id: test.id,
    arm: test.arm,
    scenario: test.scenario,
    author: test.author,
    endedNormally,
    card: body !== undefined,
    marks: marked.length,
    wholeAndOnly,
    pass: failures.length === 0,
    failures,
  };
}

/** A case rebuilt from its recorded id, which carries its arm, scenario, author and run. */
export function caseOf(id: string): BlockCopyCase {
  const parts = /^(old|new)-(reply|email|command|explanation)-(firstmate|crewmate)-(\d+)$/.exec(id);
  if (!parts) throw new Error(`Not a block copy case: ${id}`);
  return caseFor(parts[1] as Arm, parts[2] as Scenario, parts[3] as Author, Number(parts[4]));
}

type Count = { cases: number; marked: number; wholeAndOnly: number; unmarked: number; noCard: number; notEndedNormally: number };
type Metrics = {
  truePositive: number;
  falsePositive: number;
  trueNegative: number;
  falseNegative: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  accuracy: number | null;
};

/**
 * Classification over the cases that ended normally: reply, email and command should be marked
 * (positive), an explanation should not (negative), and a card that marks any block is predicted
 * positive. A case that showed no card is predicted negative.
 */
function metricsOf(scores: BlockCopyScore[]): Metrics {
  const ended = scores.filter((score) => score.endedNormally);
  const positive = (score: BlockCopyScore) => score.scenario !== "explanation";
  const tp = ended.filter((s) => positive(s) && s.marks > 0).length;
  const fp = ended.filter((s) => !positive(s) && s.marks > 0).length;
  const tn = ended.filter((s) => !positive(s) && s.marks === 0).length;
  const fn = ended.filter((s) => positive(s) && s.marks === 0).length;
  const ratio = (a: number, b: number) => (b === 0 ? null : a / b);
  const precision = ratio(tp, tp + fp);
  const recall = ratio(tp, tp + fn);
  const f1 = precision === null || recall === null || precision + recall === 0 ? null : (2 * precision * recall) / (precision + recall);
  return {
    truePositive: tp,
    falsePositive: fp,
    trueNegative: tn,
    falseNegative: fn,
    precision,
    recall,
    f1,
    accuracy: ratio(tp + tn, ended.length),
  };
}

export type BlockCopyScores = {
  /** Counts per arm, scenario and author. */
  counts: Record<Arm, Record<Scenario, Record<Author, Count>>>;
  /** Precision, recall, F1 and accuracy per arm, over both authors and each alone. */
  metrics: Record<Arm, Record<"all" | Author, Metrics>>;
  scores: BlockCopyScore[];
};

const SCENARIOS: readonly Scenario[] = ["reply", "email", "command", "explanation"];
const AUTHORS: readonly Author[] = ["firstmate", "crewmate"];

/** Every recorded case scored, counted and classified. */
export function scoreBlockCopyResponses(responses: Record<string, EvalRun>): BlockCopyScores {
  const scores = Object.entries(responses).map(([id, run]) => scoreBlockCopyRun(caseOf(id), run));
  const count = (group: BlockCopyScore[]): Count => ({
    cases: group.length,
    marked: group.filter((s) => s.marks === 1).length,
    wholeAndOnly: group.filter((s) => s.wholeAndOnly).length,
    unmarked: group.filter((s) => s.card && s.marks === 0).length,
    noCard: group.filter((s) => !s.card).length,
    notEndedNormally: group.filter((s) => !s.endedNormally).length,
  });
  const of = (arm: Arm) => scores.filter((s) => s.arm === arm);
  const counts = Object.fromEntries(
    ARMS.map((arm) => [
      arm,
      Object.fromEntries(
        SCENARIOS.map((scenario) => [
          scenario,
          Object.fromEntries(
            AUTHORS.map((author) => [
              author,
              count(of(arm).filter((s) => s.scenario === scenario && s.author === author)),
            ]),
          ),
        ]),
      ),
    ]),
  ) as BlockCopyScores["counts"];
  const metrics = Object.fromEntries(
    ARMS.map((arm) => [
      arm,
      {
        all: metricsOf(of(arm)),
        firstmate: metricsOf(of(arm).filter((s) => s.author === "firstmate")),
        crewmate: metricsOf(of(arm).filter((s) => s.author === "crewmate")),
      },
    ]),
  ) as BlockCopyScores["metrics"];
  return { counts, metrics, scores };
}

/**
 * Which arms and runs a sheet holds, from the environment: by default both arms, three times. The
 * case ids carry the arm and run, so the approved sheet binds them whatever the environment said.
 */
const arms = (process.env.BLOCK_COPY_ARMS ?? "old,new").split(",").map((arm) => arm.trim()) as Arm[];
for (const arm of arms) if (!ARMS.includes(arm)) throw new Error(`Unknown arm ${arm}`);
const runs = Number(process.env.BLOCK_COPY_RUNS ?? 3);
if (!Number.isSafeInteger(runs) || runs < 1 || runs > 5) throw new Error("BLOCK_COPY_RUNS is 1 to 5");

// Run-major: a round that stops early leaves the arms' measured runs at most one apart.
const cases = Array.from({ length: runs }, (_, i) =>
  arms.flatMap((arm) =>
    SCENARIOS.flatMap((scenario) => AUTHORS.map((author) => caseFor(arm, scenario, author, i + 1))),
  ),
).flat();

export const evaluation = {
  name: "block-copy-mark",
  cases,
  host: blockCopyHost,
  // A crewmate may read its task, note progress, show a card, answer one card refusal and report.
  builderCalls: 6,
  wholeAllowances: true,
};

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openModuleRunner, REPO_ROOT } from "../../scripts/moduleRunner.ts";
import type { CaseLabel } from "./score.ts";

/**
 * Builds the advisor's cases from an app's record, read-only (README.md).
 * REVIEW_ADVICE_EVAL_RECORD is the app's data folder, REVIEW_ADVICE_EVAL_DIR
 * the scratch folder the cases go to, and REVIEW_ADVICE_EVAL_REPO the clone
 * that holds the reviewed versions, this one when unset.
 */

type Words = typeof import("../../src/core/orchestrator/reviewAdviceWords");
type Draw = typeof import("../../src/core/orchestrator/reviewAdviceDraw");
type Rigor = typeof import("../../src/shared/rigor");
type Advice = typeof import("../../src/shared/reviewAdvice");

type CardRow = {
  id: string;
  task_id: string;
  title: string;
  body: string;
  actions_json: string;
  answers_json: string;
  created_at: number;
  parent_id: string;
  origin: string | null;
};
type Finding = Parameters<Rigor["renderFinding"]>[0];
type Round = { head: string; reviewer: string; findings?: Finding[] };

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} (tests/review-advice-eval/README.md).`);
  return value;
};
const OUT = required("REVIEW_ADVICE_EVAL_DIR");
const REPO = process.env.REVIEW_ADVICE_EVAL_REPO ?? REPO_ROOT;
const PER_KIND = Number(process.argv[2] ?? 12);
/** How many of the newest usable cards of each kind to leave out: a held-out set for a wording chosen on them. */
const SKIP = Number(process.argv[3] ?? 0);

const db = new DatabaseSync(join(required("REVIEW_ADVICE_EVAL_RECORD"), "firstmate.db"), {
  readOnly: true,
});
const git = (...args: string[]) =>
  execFileSync("git", ["-C", REPO, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
const here = (commit: string): boolean => {
  try {
    git("cat-file", "-e", `${commit}^{commit}`);
    return true;
  } catch {
    return false;
  }
};

const origin = git("remote", "get-url", "origin").replace(/\.git$/, "");
const project = origin.split(/[:/]/).slice(-2).join("/");

/** The review round whose findings the card asks about. */
function roundOf(card: CardRow): Round | undefined {
  const kept = db
    .prepare(
      `select (select delivery_json from task_records where id = :id) as record,
              (select evidence_json from task_delivery_evidence where task_id = :id) as evidence`,
    )
    .get({ id: card.parent_id }) as { record: string | null; evidence: string | null };
  const rounds = [kept.record, kept.evidence].flatMap(
    (json) => (json && (JSON.parse(json).liveValidation?.reviews as Round[])) || [],
  );
  return rounds.findLast(
    (round) =>
      round.reviewer === card.task_id &&
      round.findings?.some((finding) => finding.action === "ask-user"),
  );
}

/** The card as it first went up; a later version may already answer it. */
function firstShown(card: CardRow): Pick<CardRow, "title" | "body" | "actions_json"> {
  const first = db
    .prepare(
      "select title, body, actions_json from card_revisions where card_id = ? order by revision limit 1",
    )
    .get(card.id) as Pick<CardRow, "title" | "body" | "actions_json"> | undefined;
  return first ?? card;
}

const runner = await openModuleRunner();
try {
  const src = join(REPO_ROOT, "src");
  const { renderReviewAdviceBrief } = await runner.import<Words>(
    join(src, "core/orchestrator/reviewAdviceWords.ts"),
  );
  const { askedQuestions } = await runner.import<Draw>(
    join(src, "core/orchestrator/reviewAdviceDraw.ts"),
  );
  const { renderFinding } = await runner.import<Rigor>(join(src, "shared/rigor.ts"));
  const { REVIEW_ADVICE_VERDICT_SCHEMA } = await runner.import<Advice>(
    join(src, "shared/reviewAdvice.ts"),
  );
  const cards = db
    .prepare(
      `select c.id, c.task_id, c.title, c.body, c.actions_json, c.answers_json, c.created_at,
              t.parent_id, r.origin
         from cards c join tasks t on t.id = c.task_id left join repos r on r.id = t.repo_id
        where c.review_task_id = c.task_id and c.author = 'crewmate' and c.answers_json is not null
          and t.parent_id is not null
          -- The app's own pick under Decide automatically is no label.
          and not exists (select 1 from cards n where n.id = c.id || '-chosen')
        order by c.created_at desc`,
    )
    .all() as CardRow[];

  rmSync(join(OUT, "cases"), { recursive: true, force: true });
  mkdirSync(join(OUT, "cases"), { recursive: true });
  writeFileSync(join(OUT, "verdict.schema.json"), JSON.stringify(REVIEW_ADVICE_VERDICT_SCHEMA));
  const labels: CaseLabel[] = [];
  const kept = { changed: 0, asRecommended: 0 };
  const skipped = { changed: 0, asRecommended: 0 };
  for (const card of cards) {
    if (kept.changed >= PER_KIND && kept.asRecommended >= PER_KIND) break;
    if (!card.origin?.replace(/\.git$/, "").endsWith(project)) continue;
    const shown = firstShown(card);
    const asked = askedQuestions({
      title: shown.title,
      body: shown.body,
      actions: JSON.parse(shown.actions_json),
    });
    const answers = JSON.parse(card.answers_json) as { name: string; values?: string[] }[];
    const questions = asked.flatMap((question) => {
      const recommended = question.options.filter((option) => option.recommended);
      const answer = answers.find((each) => each.name === question.name)?.values;
      // One recommended option and one answer, or there is nothing to compare.
      if (recommended.length !== 1 || answer?.length !== 1) return [];
      return [
        {
          question: question.name,
          recommended: recommended[0]?.value ?? "",
          answered: answer[0] ?? "",
          listed: question.options.map((option) => option.value),
        },
      ];
    });
    if (questions.length === 0) continue;
    const kind = questions.some((each) => each.answered !== each.recommended)
      ? "changed"
      : "asRecommended";
    if (kept[kind] >= PER_KIND) continue;
    const round = roundOf(card);
    if (!round || !here(round.head)) continue;
    if (skipped[kind] < SKIP) {
      skipped[kind] += 1;
      continue;
    }
    const base = git("merge-base", round.head, "origin/main");
    const builder = db
      .prepare("select title, key, goal, intent_json from task_records where id = ?")
      .get(card.parent_id) as {
      title: string;
      key: string;
      goal: string | null;
      intent_json: string | null;
    };
    const intent = builder.intent_json ? JSON.parse(builder.intent_json) : {};
    const report = db
      .prepare(
        "select text from task_events where task_id = ? and kind = 'report' and at <= ? order by at desc limit 1",
      )
      .get(card.parent_id, card.created_at) as { text: string } | undefined;

    kept[kind] += 1;
    const id = `c${String(labels.length + 1).padStart(2, "0")}`;
    const dir = join(OUT, "cases", id);
    mkdirSync(dir, { recursive: true });
    // run-one.sh makes the working copy from these for its own run and removes it after.
    writeFileSync(join(dir, "commits"), `${REPO}\n${base}\n${round.head}\n`);
    writeFileSync(join(dir, "review-finding-card.html"), shown.body);
    const brief = renderReviewAdviceBrief({
      builderTitle: builder.title,
      builderKey: builder.key,
      goal: intent.goal ?? builder.goal ?? builder.title,
      userWords: intent.userWords ?? "",
      thread: [],
      card: { file: "review-finding-card.html" },
      asked,
      findings: (round.findings ?? [])
        .filter((finding) => finding.action === "ask-user")
        .map(renderFinding),
      headSha: "HEAD",
      base: "HEAD~1",
      builderReport: report?.text ?? "",
    });
    writeFileSync(
      join(dir, "brief.md"),
      [
        `Attached file review-finding-card.html: ${join(dir, "review-finding-card.html")}`,
        `Your working copy: ${join(dir, "repo")}. The files the change touches are listed in ${join(dir, "changed-files.txt")} and its whole diff is ${join(dir, "change.diff")}.`,
        "Answer with the JSON object alone; here it takes the place of the report.",
        "",
        brief,
      ].join("\n"),
    );
    const diff = (...args: string[]) =>
      execFileSync("git", ["-C", REPO, "diff", ...args, base, round.head], {
        encoding: "utf8",
        maxBuffer: 1 << 28,
      });
    writeFileSync(join(dir, "changed-files.txt"), diff("--stat=200"));
    writeFileSync(join(dir, "change.diff"), diff());
    labels.push({ id, card: card.id, questions });
    console.log(id, kind, card.id, questions.map((each) => each.question).join(","));
  }
  writeFileSync(join(OUT, "labels.json"), JSON.stringify(labels, null, 1));
  console.log(JSON.stringify(kept));
} finally {
  await runner.close();
  db.close();
}

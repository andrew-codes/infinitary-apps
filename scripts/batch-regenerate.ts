import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { errorLine } from "./github-errors.ts";
import { git } from "./review-records.ts";

/**
 * A merge batch regenerates the app parts list, the published contract, the
 * seats' call templates, the record of the phone card bundles' modules, the
 * migration order and the review fingerprints itself, before its checks run
 * (docs/testing.md, "The swept batch"; the captain's pick in the
 * daily velocity review, the app parts list since INF-6259's weekly audit
 * the seats' call templates since INF-16913's, the review
 * fingerprints since INF-17300's plan). Each approved change
 * regenerated them from its own base, so changes combined in one batch can
 * leave a generated file out of step with the sources they changed together,
 * which `pnpm check` then fails. batch-checks.yml's first job runs this on
 * the batch's version:
 *
 *   node scripts/batch-regenerate.ts --out <folder>
 *
 * It runs `BATCH_GENERATORS`, and when they change files it writes the
 * difference and the commit's words into <folder> for the job after it,
 * which commits and pushes them onto the batch branch and runs no code of
 * the project. The app takes that commit as the batch's version and pushes
 * it again, so every check runs on it (docs/forge.md, "A generated commit").
 * A version that already is such a commit is not regenerated again, so its
 * checks read whether the generators agree with it.
 *
 * It writes `changed=true|false` to $GITHUB_OUTPUT when that is set, and
 * fails, naming them, when a generator changed a file the project does not
 * mark generated in .gitattributes, since the app would never take that
 * commit.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The generators the batch runs, in order, each changing only files the
 * project marks generated. The message compiler goes first: it writes the
 * desktop's compiled messages, which the generators after it read, as `pnpm
 * check` builds them first. The app parts list goes next: the phone's card
 * bundle carries the app's parts, so its generator reads what that one writes.
 * The message compiler and the card generator write phone files too, which git
 * ignores (scripts/phone-files.ts), so none reaches the batch's commit; the
 * card generator runs for its committed record of the bundles' modules.
 */
export const BATCH_GENERATORS = [
  "scripts/generate-messages.ts",
  "scripts/generate-runbook-parts.ts",
  "scripts/generate-contract.ts",
  "scripts/generate-phone-cards.ts",
  "scripts/generate-seat-templates.ts",
  "scripts/migration-order.ts",
  "scripts/generate-review-fingerprints.ts",
] as const;

/**
 * What the batch runs a generator with, beside its path. The message
 * compiler's bare run would also lay out the catalogs and glossaries, which
 * are each change's own and not marked generated; the migration order's only
 * checks.
 */
export const BATCH_GENERATOR_ARGUMENTS: Partial<Record<(typeof BATCH_GENERATORS)[number], readonly string[]>> = {
  "scripts/generate-messages.ts": ["--phone"],
  "scripts/migration-order.ts": ["--write"],
};

/**
 * The trailer the regenerated commit carries, by which a version that is one
 * is known. It keeps the word it had when the batch regenerated only the
 * phone's files, so a batch version made then is still known as one.
 */
export const REGENERATED_TRAILER = "Batch-regenerated: phone";

/** The regenerated commit's subject. */
export const REGENERATED_SUBJECT = "chore(batch): regenerate the generated files in the batch";

/** The attribute the project marks its generated files with, as the app reads it. */
const GENERATED_ATTRIBUTE = "linguist-generated";

/** Whether a commit's words carry the regenerated commit's trailer on a line of its own. */
export function isRegenerated(message: string): boolean {
  return message.split("\n").some((line) => line.trim() === REGENERATED_TRAILER);
}

/** The files the working copy changed or added since its version, tracked and untracked. */
export function changedFiles(root: string): string[] {
  const entries = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).split("\0");
  const files: string[] = [];
  for (let at = 0; at < entries.length; at += 1) {
    const entry = entries[at] as string;
    if (entry.length < 4) continue;
    files.push(entry.slice(3));
    // A rename names its former path in the next entry.
    if (entry[0] === "R" || entry[0] === "C") at += 1;
  }
  return files;
}

/**
 * The files of `files` the project does not mark generated, by the
 * .gitattributes of the version checked out (its index), never one a
 * generator wrote: the same rule the app takes the commit by.
 */
export function notGenerated(root: string, files: readonly string[]): string[] {
  if (files.length === 0) return [];
  const answer = git(root, ["check-attr", "-z", "--cached", GENERATED_ATTRIBUTE, "--", ...files]).split("\0");
  const left: string[] = [];
  for (let at = 0; at + 2 < answer.length; at += 3) {
    const value = answer[at + 2];
    if (value !== "set" && value !== "true") left.push(answer[at] as string);
  }
  return left;
}

/** The regenerated commit's words: its subject, what it is, the files, and its trailer. */
export function commitMessage(files: readonly string[]): string {
  return [
    REGENERATED_SUBJECT,
    "",
    "The merge batch's own check ran the project's generators on the batch's combined changes before its checks, and they changed these files:",
    "",
    ...files.map((file) => `- ${file}`),
    "",
    REGENERATED_TRAILER,
    "",
  ].join("\n");
}

/**
 * Stages the regenerated files and writes what the job after this one commits
 * into `out`: their difference from the batch's version and the commit's words.
 * Git writes the difference to its file itself, since `git` here reads at most
 * 64 MB into memory and a layout change to the phone's card pages is larger.
 * The next job's `git apply` refuses a patch only from about 1 GB.
 */
export function handOver(root: string, files: readonly string[], out: string): void {
  mkdirSync(out, { recursive: true });
  git(root, ["add", "--", ...files]);
  git(root, ["diff", "--cached", "--binary", `--output=${resolve(out, "regenerated.patch")}`]);
  writeFileSync(join(out, "message.txt"), commitMessage(files));
}

/**
 * Runs the batch's generators in `root` and returns the files they changed.
 * Throws, naming them, when one is not marked generated.
 */
export function regenerate(root: string): string[] {
  // What the install or anything before it left in the checkout is not the generators'.
  const before = new Set(changedFiles(root));
  for (const script of BATCH_GENERATORS)
    execFileSync(process.execPath, [script, ...(BATCH_GENERATOR_ARGUMENTS[script] ?? [])], {
      cwd: root,
      stdio: "inherit",
    });
  const files = changedFiles(root).filter((file) => !before.has(file));
  const outside = notGenerated(root, files);
  if (outside.length > 0) {
    const problem = `${outside.join(", ")}. Mark it generated in .gitattributes or keep the generator to files that are.`;
    console.error(errorLine(problem, { title: "A generator changed a file not marked generated" }));
    throw new Error(`A generator changed a file not marked generated: ${problem}`);
  }
  return files;
}

function output(changed: boolean): void {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
}

function main(): void {
  const args = process.argv.slice(2);
  const at = args.indexOf("--out");
  const out = at >= 0 ? args[at + 1] : undefined;
  if (!out) throw new Error("usage: node scripts/batch-regenerate.ts --out <folder>");
  if (isRegenerated(git(ROOT, ["log", "-1", "--format=%B", "HEAD"]))) {
    console.log("This version is the batch's regenerated commit; its checks read whether the generators agree with it.");
    output(false);
    return;
  }
  const files = regenerate(ROOT);
  if (files.length === 0) {
    console.log("The generated files agree with the batch's sources; nothing to regenerate.");
    output(false);
    return;
  }
  handOver(ROOT, files, out);
  console.log(`The generators changed ${files.length} file(s) on the batch: ${files.join(", ")}`);
  output(true);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

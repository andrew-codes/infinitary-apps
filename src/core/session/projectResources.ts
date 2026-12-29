import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { SkippedProjectFile } from "@shared/skippedProjectFiles";
import { type InsideLimits, InsideReads } from "./insideReads";

/**
 * A working copy's own instructions and skills, which every crewmate's
 * coding session loads at its start (FI3-789): the project's AGENTS.md, or
 * its CLAUDE.md where it has none, and the skill folders under
 * `.claude/skills` and `.agents/skills`. Each backend serves them its own
 * way - Pi through the crewmate's resource loader, Claude through the
 * prompt it appends and a local plugin, Antigravity in the instructions at
 * the head of its conversation (docs/architecture.md section 5,
 * docs/claude-client.md, docs/antigravity-client.md) - but each reads them
 * here, from the working copy's root alone, and only files inside it: a link
 * that leads out is left out and named to the crewmate and on the task's
 * timeline (docs/delivery-rigor.md). An administrator's
 * `disableRepositorySkills` leaves the skills out and the instruction file
 * in. Opted-in personal resources are read separately by
 * `personalResources.ts`; configuration and the app's agentDir stay out.
 */

/** The instruction files a working copy may have, the first one present winning. */
export const PROJECT_INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md"] as const;

/** The folders a working copy keeps its skills in, the first one holding a name winning. */
export const PROJECT_SKILL_DIRS = [join(".claude", "skills"), join(".agents", "skills")] as const;

/**
 * `path` is the file's name in the working copy, never where the working copy
 * is: every runtime serves it ahead of a task's first message, and a task's
 * own folder there would keep the next task from reading the text from the
 * provider's cache.
 */
export type ProjectInstructions = { path: string; content: string };

async function instructionsOf(reads: InsideReads): Promise<ProjectInstructions | undefined> {
  for (const name of PROJECT_INSTRUCTION_FILES) {
    const file = await reads.file(name);
    if (file) return { path: name, content: file.text };
  }
  return undefined;
}

/**
 * Where a session finds the working copy's skills: its folder, and whether
 * an administrator's policy turned them off (`disableRepositorySkills`,
 * docs/managed-policy.md). Every reader asks through this shape, so none
 * can list a working copy's skills without being told of the policy.
 */
export type SkillPlace = { cwd: string; noRepositorySkills?: true };

/** The working copy's skill folders, in the order a name is decided; none under the policy. */
function skillDirs(place: SkillPlace): readonly string[] {
  return place.noRepositorySkills ? [] : PROJECT_SKILL_DIRS;
}

/** A skill of the working copy: `dir` as the working copy names it, `real` where it is, and its SKILL.md's text. */
export type ProjectSkill = { name: string; dir: string; real: string; text: string };

/**
 * Every skill folder of the working copy - a folder directly under one of
 * its skill folders that holds a SKILL.md - by its folder name, the first
 * skill folder holding a name winning.
 */
async function skillsOf(place: SkillPlace, reads: InsideReads): Promise<ProjectSkill[]> {
  const found = new Map<string, ProjectSkill>();
  for (const root of skillDirs(place)) {
    const listed = await reads.folder(root);
    for (const { name, kind, real } of listed?.entries ?? []) {
      if (name.startsWith(".") || found.has(name) || kind === "file") continue;
      if (kind === "outside") {
        reads.leaveOut(join(root, name));
        continue;
      }
      const file = await reads.file(join(root, name, "SKILL.md"));
      if (file) found.set(name, { name, dir: join(place.cwd, root, name), real, text: file.text });
    }
  }
  return [...found.values()];
}

/** What a conversation is served of its working copy, and what was left out. */
export type ProjectResources = {
  instructions?: ProjectInstructions;
  skills: ProjectSkill[];
  skipped: SkippedProjectFile[];
};

/**
 * The working copy's instruction file and skills, read now, off the main
 * thread and within the limits `InsideReads` keeps. A link is followed only while it
 * stays inside the working copy (`InsideReads`).
 */
export async function projectResources(
  place: SkillPlace,
  limits?: InsideLimits,
): Promise<ProjectResources> {
  const reads = new InsideReads(place.cwd, limits);
  const instructions = await instructionsOf(reads);
  const skills = await skillsOf(place, reads);
  return { ...(instructions ? { instructions } : {}), skills, skipped: reads.skipped };
}

/**
 * The names the working copy's skills take, which win over a person's own;
 * `partial` when a read was held, so names may be missing.
 */
export async function projectSkillNames(
  place: SkillPlace,
): Promise<{ names: Set<string>; partial: boolean }> {
  const reads = new InsideReads(place.cwd);
  const skills = await skillsOf(place, reads);
  return { names: new Set(skills.map((skill) => skill.name)), partial: reads.held };
}

/** A skill folder's Markdown and ignore files, by their paths under it. */
export type ProjectSkillTree = { root: string; files: { path: string; text: string }[] };

const IGNORE_FILES = new Set([".gitignore", ".ignore", ".fdignore"]);

/**
 * The instruction file, and under each skill folder every file Pi's own
 * skill loader reads: a SKILL.md at any depth, the Markdown files beside
 * the skills, and the ignore files that leave some out.
 */
export async function projectSkillTrees(
  place: SkillPlace,
  limits?: InsideLimits,
): Promise<Omit<ProjectResources, "skills"> & { trees: ProjectSkillTree[] }> {
  const reads = new InsideReads(place.cwd, limits);
  const instructions = await instructionsOf(reads);
  const trees: ProjectSkillTree[] = [];
  for (const root of skillDirs(place)) {
    const files: ProjectSkillTree["files"] = [];
    const take = async (path: string) => {
      const file = await reads.file(join(root, path));
      if (file) files.push({ path, text: file.text });
    };
    const walk = async (path: string, above: readonly string[]): Promise<void> => {
      const listed = await reads.folder(join(root, path));
      // A link to a folder above it would be walked without end.
      if (!listed || above.includes(listed.real)) return;
      for (const { name, kind } of listed.entries)
        if (IGNORE_FILES.has(name) && kind !== "folder") await take(join(path, name));
      const skill = listed.entries.find(({ name }) => name === "SKILL.md");
      if (skill && skill.kind !== "folder") return take(join(path, skill.name));
      for (const { name, kind } of listed.entries) {
        if (name.startsWith(".") || name === "node_modules") continue;
        const at = join(path, name);
        if (kind === "outside") reads.leaveOut(join(root, at));
        else if (kind === "folder") await walk(at, [...above, listed.real]);
        else if (path === "" && name.endsWith(".md")) await take(at);
      }
    };
    await walk("", []);
    if (files.length > 0) trees.push({ root: join(place.cwd, root), files });
  }
  return { ...(instructions ? { instructions } : {}), trees, skipped: reads.skipped };
}

/** What a crewmate is told of the files left out, so it never counts them as read. */
export function skippedProjectFilesText(
  skipped: readonly SkippedProjectFile[],
): string | undefined {
  const paths = (why: SkippedProjectFile["why"]) =>
    skipped.filter((file) => file.why === why).map((file) => file.path);
  const outside = paths("outside");
  const held = paths("held");
  const lines = [
    ...(outside.length > 0
      ? [
          // i18n-exempt: served to the crewmate's model, never shown
          `Not loaded from this working copy: ${outside.join(", ")}. Each leads outside the working copy through a link, and only files inside it are served as the project's own instructions and skills.`,
        ]
      : []),
    ...(held.length > 0
      ? [
          // i18n-exempt: served to the crewmate's model, never shown
          `Reading ${held.join(", ")} did not finish in time, so neither it nor the project instructions and skills after it were loaded. Read the working copy's AGENTS.md, or its CLAUDE.md, and its skills yourself before you start.`,
        ]
      : []),
  ];
  return lines.length > 0 ? lines.join("\n") : undefined;
}

/** Skills directly beneath explicit roots, the first folder holding a name winning. */
export function skillFolders(roots: string[]): { name: string; dir: string }[] {
  const found = new Map<string, string>();
  for (const root of roots) {
    let entries: string[];
    try {
      entries = readdirSync(root);
    } catch {
      continue;
    }
    for (const name of entries.sort()) {
      if (name.startsWith(".") || found.has(name)) continue;
      const dir = join(root, name);
      try {
        if (statSync(join(dir, "SKILL.md")).isFile()) found.set(name, dir);
      } catch {
        // Not a skill folder.
      }
    }
  }
  return [...found].map(([name, dir]) => ({ name, dir }));
}

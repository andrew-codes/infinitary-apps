import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import {
  createExtensionRuntime,
  type LoadExtensionsResult,
  loadSkillsFromDir,
  type ResourceDiagnostic,
  type ResourceLoader,
  type Skill,
} from "@earendil-works/pi-coding-agent";
import type { SkippedProjectFile } from "@shared/skippedProjectFiles";
import {
  PERSONAL_RESOURCE_RULES,
  type PersonalResources,
  personalInstructionsText,
  personalPluginsText,
} from "../session/personalResources";
import {
  type ProjectSkillTree,
  projectSkillTrees,
  type SkillPlace,
  skippedProjectFilesText,
} from "../session/projectResources";
import { buildCrewmateSystemPrompt } from "./piResources";

/**
 * Hand-built resource loader: our system prompt, no user
 * extensions, prompts or themes, and no context file or skill but a working
 * copy's own, plus explicitly opted-in personal resources; Pi never discovers other user configuration
 * (docs/architecture.md section 5).
 *
 * `appended` is the one section served after the prompt: the Firstmate's
 * captain-owned sequences (docs/sequences.md), read at each call so a
 * re-serve at an idle boundary only has to ask Pi to rebuild. Pi keeps it as
 * its own prompt section and patches the transcript only when it changed,
 * so the provider's prefix cache holds it across turns.
 *
 * `project` is the working copy a crewmate works in (FI3-789): at each
 * reload the loader hands Pi that copy's AGENTS.md (or CLAUDE.md) and the
 * skills in its `.claude/skills` and `.agents/skills`, read from its root
 * alone (`projectResources.ts`), and Pi writes its own project-instructions
 * section and skills list into the prompt.
 */
export function createCrewmateResourceLoader(
  systemPrompt: string = buildCrewmateSystemPrompt(),
  appended: () => string | undefined = () => undefined,
  project?: SkillPlace & {
    personal?: PersonalResources;
    runbookSkills?: { name: string; dir: string }[];
    projectFilesSkipped?: (files: readonly SkippedProjectFile[]) => void;
  },
): ResourceLoader {
  const extensionsResult: LoadExtensionsResult = {
    extensions: [],
    errors: [],
    runtime: createExtensionRuntime(),
  };
  let agentsFiles: { path: string; content: string }[] = [];
  let skippedText: string | undefined;
  let skills: { skills: Skill[]; diagnostics: ResourceDiagnostic[] } = {
    skills: [],
    diagnostics: [],
  };
  return {
    getExtensions: () => extensionsResult,
    getSkills: () => skills,
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles }),
    getSystemPrompt: () => systemPrompt,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => {
      const text = appended();
      const personal = project?.personal;
      const plugins = personal ? personalPluginsText(personal.plugins) : undefined;
      return [
        ...(text ? [text] : []),
        ...(skippedText ? [skippedText] : []),
        ...(personal
          ? [
              personal.instructions
                ? personalInstructionsText(personal.instructions)
                : PERSONAL_RESOURCE_RULES,
            ]
          : []),
        ...(plugins ? [plugins] : []),
      ];
    },
    getAppendSystemPromptSources: () => [],
    extendResources: () => {},
    reload: async () => {
      if (!project) return;
      const { instructions, trees, skipped } = await projectSkillTrees(project);
      agentsFiles = instructions ? [instructions] : [];
      skippedText = skippedProjectFilesText(skipped);
      if (skipped.length > 0) project.projectFilesSkipped?.(skipped);
      skills = await projectSkills(trees);
      const names = new Set(skills.skills.map((skill) => skill.name));
      // The project's, then the person's skill folders, then their plugins', then the runbooks'.
      for (const folder of [
        ...(project.personal?.skills ?? []),
        ...(project.personal?.plugins ?? []).flatMap((plugin) => plugin.skills),
        ...(project.runbookSkills ?? []),
      ]) {
        const loaded = loadSkillsFromDir({ dir: folder.dir, source: "user" });
        skills.diagnostics.push(...loaded.diagnostics);
        for (const skill of loaded.skills) {
          if (names.has(skill.name)) continue;
          skills.skills.push(skill);
          names.add(skill.name);
        }
      }
    },
  };
}

/**
 * One skill folder as Pi's own loader reads it. That loader follows every
 * link and reads on the main thread, so it is given a throwaway copy of the
 * files already read, and what it answers names the working copy's own paths.
 */
async function loadTree(tree: ProjectSkillTree): ReturnType<typeof loadCopy> {
  const copy = await mkdtemp(join(tmpdir(), "infinitary-project-skills-"));
  try {
    return await loadCopy(tree, join(copy, basename(tree.root)));
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
}

async function loadCopy(
  tree: ProjectSkillTree,
  copy: string,
): Promise<{ skills: Skill[]; diagnostics: ResourceDiagnostic[] }> {
  for (const file of tree.files) {
    const at = join(copy, file.path);
    await mkdir(dirname(at), { recursive: true });
    await writeFile(at, file.text);
  }
  const loaded = loadSkillsFromDir({ dir: copy, source: "project" });
  const own = (path: string) => join(tree.root, relative(copy, path));
  return {
    skills: loaded.skills.map((skill) => ({
      ...skill,
      filePath: own(skill.filePath),
      baseDir: own(skill.baseDir),
      sourceInfo: {
        ...skill.sourceInfo,
        path: own(skill.sourceInfo.path),
        ...(skill.sourceInfo.baseDir ? { baseDir: own(skill.sourceInfo.baseDir) } : {}),
      },
    })),
    diagnostics: loaded.diagnostics.map((each) =>
      each.path ? { ...each, path: own(each.path) } : each,
    ),
  };
}

/** The working copy's skills, Pi's way, the first folder holding a name winning. */
async function projectSkills(
  trees: readonly ProjectSkillTree[],
): Promise<{ skills: Skill[]; diagnostics: ResourceDiagnostic[] }> {
  const byName = new Map<string, Skill>();
  const diagnostics: ResourceDiagnostic[] = [];
  for (const tree of trees) {
    const loaded = await loadTree(tree);
    diagnostics.push(...loaded.diagnostics);
    for (const skill of loaded.skills) {
      const winner = byName.get(skill.name);
      if (!winner) {
        byName.set(skill.name, skill);
        continue;
      }
      diagnostics.push({
        type: "collision",
        message: `name "${skill.name}" collision`,
        path: skill.filePath,
        collision: {
          resourceType: "skill",
          name: skill.name,
          winnerPath: winner.filePath,
          loserPath: skill.filePath,
        },
      });
    }
  }
  return { skills: [...byName.values()], diagnostics };
}

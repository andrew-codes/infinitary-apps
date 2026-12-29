import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { ListedOutline } from "@shared/listings";
import { crewSectionsOf, guideMoment, type RunbookManifest } from "@shared/runbooks";
import { renderAppToolMentions } from "../axi/appToolWords";
import { skillLine } from "../pi/skillLine";
import { skillFolders } from "../session/projectResources";
import { panelTitle, runbookPath } from "./runbookFiles";

/**
 * What a checked runbook's files hold, for its page in Community
 * (docs/personal-panels.md, "What an item holds"): read as `Runbooks` serves
 * them, never from what its author or its listing says it holds. A card part is
 * an HTML file in its parts folder or in a skill's folder, and a skill is a
 * folder directly in its skills folder that holds a SKILL.md: the public list
 * counts by the same rule.
 */
export async function runbookOutline(
  dir: string,
  manifest: RunbookManifest,
): Promise<Omit<ListedOutline, "turnsOff">> {
  const named = (path: string) => relative(dir, path).split(sep).join("/");
  const skills = manifest.skills ? skillFolders([runbookPath(dir, manifest.skills)]) : [];
  const partFolders = [
    ...skills.map((skill) => skill.dir),
    ...(manifest.parts ? [runbookPath(dir, manifest.parts)] : []),
  ];
  const parts = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".html"))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => partFolders.some((folder) => path.startsWith(`${folder}${sep}`)));
  // Two spellings of one folder are one panel.
  const panels = new Set((manifest.panels ?? []).map((folder) => runbookPath(dir, folder)));
  const sections = crewSectionsOf(manifest);
  return {
    // A runbook kept to named projects is not in the first mate's guide index, whatever guide it holds.
    ...(manifest.firstmate && !manifest.projects ? { guide: guideMoment(manifest) } : {}),
    ...(sections.length > 0 || skills.length > 0
      ? {
          crew: {
            sections: sections.map(({ when = {} }) =>
              Object.entries(when).map(([by, values]) => ({ by, values: values.map(String) })),
            ),
            ...(manifest.projects ? { projects: manifest.projects } : {}),
            ...(manifest.files ? { files: manifest.files } : {}),
          },
        }
      : {}),
    skills: await Promise.all(
      skills.map(async (skill) => {
        const file = join(skill.dir, "SKILL.md");
        const line = skillLine(renderAppToolMentions(await readFile(file, "utf8")));
        return { name: skill.name, file: named(file), ...(line ? { line } : {}) };
      }),
    ),
    parts: parts.map(named).sort(),
    panels: [...panels].map((panel) => panelTitle(panel)),
  };
}

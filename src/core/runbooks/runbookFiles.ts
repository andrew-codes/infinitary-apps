import { type Dirent, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import {
  RUNBOOK_RULES_FOLDER,
  type RunbookRule,
  readRunbookRules,
} from "../../shared/runbookRules";
import { crewSectionsOf, type RunbookManifest, runbookManifestSchema } from "../../shared/runbooks";
import { findUnknownAppToolPlaceholders } from "../axi/appToolWords";
import { readCardSections } from "./cardSections";
import { readReaderOffers } from "./readerOffers";

/**
 * A runbook file the app refuses, with its path in the runbook's folder and
 * what to change, which the listing check prints (../plugins/listingCheck.ts);
 * the app shows the message alone.
 */
export class RunbookFileError extends Error {
  constructor(
    message: string,
    readonly file: string,
    readonly fix: string,
  ) {
    super(message);
    this.name = "RunbookFileError";
  }
}

/** Reads a JSON file whose parse error carries the file's name as `file`. */
function readJson(root: string, file: string): unknown {
  const text = readText(join(root, file));
  try {
    return JSON.parse(text);
  } catch (error) {
    throw Object.assign(error as SyntaxError, { file });
  }
}

/** A declared path names a real child, never an absolute path or an escape. */
export function runbookPath(root: string, file: string): string {
  const path = resolve(root, file);
  const rel = relative(resolve(root), path);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || resolve(file) === file)
    throw new RunbookFileError(
      "Runbook files must stay inside their folder.",
      "runbook.json",
      `Name a path inside the folder instead of "${file}".`,
    );
  return path;
}

/** A runbook panel's title as its folder's manifest names it, or the folder's name. */
export function panelTitle(folder: string): string {
  try {
    const { title } = JSON.parse(readText(join(folder, "manifest.json"))) as { title?: unknown };
    if (typeof title === "string" && title) return title;
  } catch {
    // An unreadable manifest is named by its folder; the panel says why it does not show.
  }
  return basename(folder);
}

export const GUIDANCE_FILES = new Set([
  ".md",
  ".txt",
  ".json",
  ".html",
  ".css",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".bmp",
]);

/**
 * Why an added or project runbook that holds rules cannot be read
 * (docs/runbooks.md, "Rules a runbook brings"): a rule runs on the
 * person's own plan with their authority, so only a runbook that ships with
 * the app or one they keep themselves brings one.
 */
// i18n-exempt: an unreadable runbook's reason, as an added one's is shown (docs/runbooks.md)
export const RUNBOOK_RULES_REFUSAL = `Only a built-in runbook or one of your own brings automations; remove its ${RUNBOOK_RULES_FOLDER} folder to add it.`;

/**
 * The rules a runbook's `rules` folder brings, none when it has no such
 * folder; a fault throws with the reason the runbook cannot be read.
 */
export function runbookRulesOf(root: string, zone: string): RunbookRule[] {
  const folder = join(root, RUNBOOK_RULES_FOLDER);
  let entries: Dirent[];
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const files = new Map<string, string>();
  for (const entry of entries) {
    // A Dirent reads the entry itself, as lstat does, so a symbolic link is not a file.
    if (!entry.isFile())
      // i18n-exempt: an unreadable runbook's reason, as an added one's is shown (docs/runbooks.md)
      throw new Error(`${RUNBOOK_RULES_FOLDER}/${entry.name} is not a rule's .json or .md file.`);
    files.set(entry.name, readText(join(folder, entry.name)));
  }
  const read = readRunbookRules(files, zone);
  if ("error" in read) throw new Error(read.error);
  return read.rules;
}

/** Every text a runbook's check reads, through one read. */
function readText(path: string): string {
  return readFileSync(path, "utf8");
}

/** Admission and every subsequent read share the guidance-only boundary. A panel folder holds
 * panel source, which the panel service checks and compiles as an added panel's while the runbook
 * is on (docs/runbooks.md, "Panels"). A project's runbook takes its author and version from its
 * repository and commit, `identity`, in place of what its manifest says. Only a personal runbook
 * may hold a `rules` folder: given `rulesZone`, the zone its rules' times read in, the folder is
 * read here and its rules returned, so one read serves both the check and the rules. */
export function checkRunbookFiles(
  root: string,
  identity?: { author: string; version: string },
  options: { rulesZone?: string } = {},
): RunbookManifest & { author: string; version: string; rules?: RunbookRule[] } {
  if (!lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink())
    throw new RunbookFileError(
      "A runbook must be a plain folder.",
      ".",
      "Put its files in a plain folder.",
    );
  if (
    !lstatSync(join(root, "runbook.json")).isFile() ||
    lstatSync(join(root, "runbook.json")).isSymbolicLink()
  )
    throw new RunbookFileError(
      "A runbook manifest must be a plain file.",
      "runbook.json",
      "Put a plain runbook.json there.",
    );
  const manifest = runbookManifestSchema.parse({
    ...(readJson(root, "runbook.json") as object),
    ...identity,
  });
  if (!manifest.author || !manifest.version)
    throw new RunbookFileError(
      "An added runbook must name its author and version.",
      "runbook.json",
      'Give it "author" and "version".',
    );
  const panels = (manifest.panels ?? []).map((file) => runbookPath(root, file));
  for (const panel of panels) {
    if (!lstatSync(panel).isDirectory())
      throw new RunbookFileError(
        "A runbook's panel must be a folder.",
        relative(root, panel),
        "Name the folder that holds the panel's panel.tsx.",
      );
  }
  const inPanel = (path: string) =>
    panels.some((panel) => path === panel || path.startsWith(`${panel}${sep}`));
  let holdsRules = false;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink())
        throw new RunbookFileError(
          "A runbook cannot hold symbolic links.",
          relative(root, path),
          "Put the file itself there instead of a link.",
        );
      if (dir === root && name === RUNBOOK_RULES_FOLDER) holdsRules = true;
      if (stat.isDirectory()) walk(path);
      else if (
        !stat.isFile() ||
        (!inPanel(path) && !GUIDANCE_FILES.has(extname(name).toLowerCase()))
      )
        throw new RunbookFileError(
          `A runbook holds guidance, HTML parts and pictures only; ${relative(root, path)} is not one of those files.`,
          relative(root, path),
          `Take it out, or give it one of these endings: ${[...GUIDANCE_FILES].join(", ")}.`,
        );
    }
  };
  walk(root);
  const reference = (file: string): string => {
    const path = runbookPath(root, file);
    if (inPanel(path) || panels.some((panel) => panel.startsWith(`${path}${sep}`)))
      throw new RunbookFileError(
        "Runbook guidance and skills cannot include a panel's source folder.",
        "runbook.json",
        `Keep "${file}" out of the panel's folder.`,
      );
    return path;
  };
  for (const file of [manifest.skills, manifest.parts]) {
    if (file && !lstatSync(reference(file)).isDirectory())
      throw new RunbookFileError(
        "Runbook skills and parts must be folders.",
        file,
        "Name a folder there in runbook.json.",
      );
  }
  const checkPlaceholders = (text: string, path: string) => {
    const unknown = findUnknownAppToolPlaceholders(text);
    if (unknown.length > 0)
      throw new RunbookFileError(
        `Unknown tool placeholder {{tool:${unknown[0]}}} in ${relative(root, path)}.`,
        relative(root, path),
        "Name a tool the app has, or write the words without the placeholder.",
      );
  };
  if (manifest.skills) {
    const walkSkills = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        const stat = lstatSync(path);
        if (stat.isDirectory()) walkSkills(path);
        else if (stat.isFile() && extname(name).toLowerCase() === ".md")
          checkPlaceholders(readText(path), path);
      }
    };
    walkSkills(reference(manifest.skills));
  }
  const crewFiles = new Set(crewSectionsOf(manifest).map((section) => section.file));
  for (const file of [
    manifest.firstmate,
    ...crewSectionsOf(manifest).map((section) => section.file),
  ]) {
    if (!file) continue;
    const path = reference(file);
    if (!lstatSync(path).isFile())
      throw new RunbookFileError(
        "A runbook section must be a text file.",
        file,
        "Name a text file there in runbook.json.",
      );
    if (![".md", ".txt", ".json"].includes(extname(path)))
      throw new RunbookFileError(
        "A runbook section must be plain text.",
        file,
        "Use a .md, .txt or .json file.",
      );
    const body = path.endsWith(".json") ? readJson(root, file) : readText(path);
    if (path.endsWith(".json") && typeof body !== "string")
      throw new RunbookFileError(
        "A runbook section must be text.",
        file,
        "Make the JSON file hold one string.",
      );
    if (crewFiles.has(file) && typeof body === "string") checkPlaceholders(body, path);
  }
  readCardSections(root, manifest);
  readReaderOffers(root, manifest);
  if (options.rulesZone !== undefined)
    return {
      ...manifest,
      author: manifest.author,
      version: manifest.version,
      rules: runbookRulesOf(root, options.rulesZone),
    };
  if (holdsRules)
    throw new RunbookFileError(
      RUNBOOK_RULES_REFUSAL,
      RUNBOOK_RULES_FOLDER,
      `Take the ${RUNBOOK_RULES_FOLDER} folder out.`,
    );
  return { ...manifest, author: manifest.author, version: manifest.version };
}

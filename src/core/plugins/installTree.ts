import { randomUUID } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import type { PersonalManifest } from "@shared/personal/contracts";
import {
  manifestCapabilities,
  PERSONAL_ID_MAX_LENGTH,
  PERSONAL_ID_PATTERN,
  PLUGIN_HOST_SUPPORT,
  personalManifestSchema,
} from "@shared/personal/manifest";
import { type PluginCapabilities, unservableGrants } from "@shared/plugins/manifest";
import { panelCardsProblem } from "@shared/plugins/panelCards";
import { type RunbookManifest, runbookPanelId } from "@shared/runbooks";
import { zodRefusal } from "@shared/zodRefusal";
import { ZodError } from "zod";
import {
  compilePersonalModule,
  PERSONAL_ENTRY_FILES,
  PersonalCompileError,
} from "../personal/compiler";
import { errorText } from "../personal/errorText";
import { extensionSources } from "../personal/liveWorkspace";
import { checkRunbookFiles, RunbookFileError } from "../runbooks/runbookFiles";
import type { ConsentPanel } from "./consentWords";
import { lintPanelSources } from "./pluginLint";

/**
 * What the app judges in a fetched folder before it adds the panel or
 * runbook there, apart from the record of what is already added: the
 * installer (./pluginInstaller.ts) and the listing check outside the app
 * (./listingCheck.ts) both read their verdict here, so they cannot disagree.
 */

export type CheckedPlugin = {
  manifest: PersonalManifest;
  /** Who its manifest says made it; null only where the caller allows none (`PanelTreeOptions`). */
  maker: string | null;
  version: string | null;
  capabilities: PluginCapabilities;
  /** The compiled panel graph's version (its hash). */
  panelVersion: string;
  /** Its card views, compiled and pinned with its panel (docs/ui-plugins.md, "A panel's cards"). */
  views: string[];
};

const MANIFEST = "manifest.json";

/** Why a folder is refused, the file at fault inside it, and what to change. */
export type TreeRefusal = {
  /** The sentence the installer shows after "Not added:". */
  refusal: string;
  file: string;
  fix: string;
  /** The same refusal in plain words, where the installer's sentence is a parser's or the system's. */
  plain?: string;
};

/** A panel or runbook whose id has passed, before the rest of its files are judged. */
export type InstallItem = { kind: "panel" | "runbook"; id: string };

export type InstallablePanel<Checked = CheckedPlugin> = {
  kind: "panel";
  id: string;
  checked: Checked;
};

/** A panel from anywhere but a person's folder, which always names both. */
type NamedPanel = CheckedPlugin & { maker: string; version: string };

export type InstallableRunbook = {
  kind: "runbook";
  id: string;
  manifest: RunbookManifest & { author: string; version: string };
  panels: (ConsentPanel & { folder: string })[];
};

export type InstallTreeOptions = {
  /** Where panels compile; each check uses a folder of its own there and removes it. */
  cacheRoot: string;
  /** Ids the app or the person already uses. */
  reservedIds: () => Promise<readonly string[]>;
  builtins: () => readonly RunbookManifest[];
  /**
   * What the record already settles about the item, returned as the answer:
   * asked once its id passes and before a panel compiles.
   */
  settled?: (item: InstallItem) => string | undefined;
  /**
   * The person adds it from a folder of their computer, so a panel may name no
   * maker or version. The caller says so: the listing check reads a folder too,
   * and what it lists must name both.
   */
  fromFolder?: boolean;
};

/** Judges the folder at `dir`; a panel's id is `suggestedId`, a runbook's is in its manifest. */
export async function checkInstallTree(
  dir: string,
  suggestedId: string,
  options: InstallTreeOptions & { fromFolder?: undefined },
): Promise<InstallablePanel<NamedPanel> | InstallableRunbook | TreeRefusal | { answer: string }>;
export async function checkInstallTree(
  dir: string,
  suggestedId: string,
  options: InstallTreeOptions,
): Promise<InstallablePanel | InstallableRunbook | TreeRefusal | { answer: string }>;
export async function checkInstallTree(
  dir: string,
  suggestedId: string,
  options: InstallTreeOptions,
): Promise<InstallablePanel | InstallableRunbook | TreeRefusal | { answer: string }> {
  if (await isFile(join(dir, "runbook.json"))) return checkRunbookTree(dir, options);
  const id = suggestedId.toLowerCase();
  if (!isInstallableId(id)) {
    return {
      refusal: `its name "${suggestedId}" cannot name a panel (lowercase letters, digits and single dashes, at most ${PERSONAL_ID_MAX_LENGTH} characters).`,
      file: ".",
      fix: "Rename the panel's folder, or the repository when the panel is at its top.",
    };
  }
  if ((await options.reservedIds()).includes(id)) {
    return {
      refusal: `"${id}" is already one of the app's panels or one of the captain's own.`,
      file: ".",
      fix: "Give the panel's folder another name, or the repository when the panel is at its top.",
    };
  }
  const answer = options.settled?.({ kind: "panel", id });
  if (answer !== undefined) return { answer };
  const checked = await checkInFreshCache(dir, id, options.cacheRoot, {
    fromFolder: options.fromFolder === true,
  });
  return "refusal" in checked ? checked : { kind: "panel", id, checked };
}

async function checkRunbookTree(
  dir: string,
  options: InstallTreeOptions,
): Promise<InstallableRunbook | TreeRefusal | { answer: string }> {
  try {
    const manifest = checkRunbookFiles(dir);
    const id = manifest.id;
    const isBuiltin = (name: string) => options.builtins().some((book) => book.id === name);
    if (!isInstallableId(id) || isBuiltin(id) || (await options.reservedIds()).includes(id))
      return {
        refusal: "that name is already taken or cannot name an added runbook.",
        file: "runbook.json",
        fix: `Give "id" a name no built-in runbook or panel has, in lowercase letters, digits and single dashes, at most ${PERSONAL_ID_MAX_LENGTH} characters.`,
      };
    if (manifest.replaces && !isBuiltin(manifest.replaces))
      return {
        refusal: "the built-in runbook it replaces is not available.",
        file: "runbook.json",
        fix: 'Name a built-in runbook in "replaces", or leave it out.',
      };
    const answer = options.settled?.({ kind: "runbook", id });
    if (answer !== undefined) return { answer };
    const panels: InstallableRunbook["panels"] = [];
    for (const folder of manifest.panels ?? []) {
      const panelId = runbookPanelId(manifest, folder);
      if (!isInstallableId(panelId))
        return {
          refusal: `its panel folder "${folder}" cannot name a panel (lowercase letters, digits and single dashes, at most ${PERSONAL_ID_MAX_LENGTH} characters with the runbook's id).`,
          file: folder,
          fix: 'Rename that folder, and its name under "panels" in runbook.json.',
        };
      const checked = await checkInFreshCache(join(dir, folder), panelId, options.cacheRoot, {
        inRunbook: true,
      });
      if ("refusal" in checked)
        return {
          ...checked,
          refusal: `a panel inside the runbook was refused: ${checked.refusal}`,
          file: `${folder}/${checked.file}`,
        };
      panels.push({
        folder,
        title: checked.manifest.title ?? panelId,
        capabilities: checked.capabilities,
      });
    }
    return { kind: "runbook", id, manifest, panels };
  } catch (error) {
    return runbookRefusal(dir, error);
  }
}

/** A runbook check's thrown error with the file it is about; the sentence stays the error's own. */
function runbookRefusal(dir: string, error: unknown): TreeRefusal {
  const refusal = errorText(error);
  if (error instanceof RunbookFileError) return { refusal, file: error.file, fix: error.fix };
  if (error instanceof ZodError)
    return {
      refusal,
      file: "runbook.json",
      fix: "Correct those fields.",
      plain: zodRefusal(error, { root: "runbook.json" }),
    };
  if (error instanceof SyntaxError) {
    const file = (error as { file?: string }).file ?? "runbook.json";
    return { refusal, file, fix: "Correct it so it reads as JSON.", plain: `${file} is not JSON.` };
  }
  const { code, path } = error as { code?: unknown; path?: unknown };
  if (code === "ENOENT" && typeof path === "string") {
    const missing = relative(dir, path);
    return {
      refusal,
      file: "runbook.json",
      fix: "Add it at that path, or take its name out of runbook.json.",
      plain: `runbook.json names ${missing}, which is not in the folder.`,
    };
  }
  return { refusal, file: "runbook.json", fix: "Correct what runbook.json names there." };
}

function isInstallableId(id: string): boolean {
  return PERSONAL_ID_PATTERN.test(id) && id.length <= PERSONAL_ID_MAX_LENGTH;
}

async function checkInFreshCache(
  dir: string,
  id: string,
  cacheRoot: string,
  options: PanelTreeOptions,
): Promise<CheckedPlugin | TreeRefusal> {
  const cache = join(cacheRoot, randomUUID());
  return checkPluginTree(dir, id, cache, options).finally(() =>
    rm(cache, { recursive: true, force: true }),
  );
}

/** A character that draws something: U+2800, the blank Braille cell, is a symbol to Unicode yet draws nothing. */
const DRAWN = /[^\p{Cc}\p{Cf}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/u;

/** The maker a manifest names. A name that draws nothing names nobody: its header would show an empty place. */
function visibleMaker(name: string | undefined): string | null {
  return name !== undefined && DRAWN.test(name) ? name.trim() : null;
}

/** Where a panel's tree is from, when it may leave out its maker and version. */
export type PanelTreeOptions = {
  /** A panel inside a runbook, whose runbook names its author and version. */
  inRunbook?: boolean;
  /**
   * A panel from a repository's own `.infinitary` folder, whose repository
   * and commit name its maker and version (docs/project-files.md, "Panels").
   */
  inProject?: boolean;
  /** A panel the person added from a folder of their computer, which reads as their own when it names no maker. */
  fromFolder?: boolean;
};

/**
 * Whether a plugin tree is one this version can hold, and what it asks
 * for. The same check runs at install and every time the plugin host loads
 * an installed plugin, so a tree changed on disk after the captain agreed
 * cannot slip past it.
 */
export async function checkPluginTree(
  dir: string,
  id: string,
  cacheRoot: string,
  options: PanelTreeOptions = {},
): Promise<CheckedPlugin | TreeRefusal> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
  } catch {
    return {
      refusal: "it has no readable manifest.json, so there is no way to know what it is.",
      file: MANIFEST,
      fix: "Add a manifest.json that reads as JSON at the top of the folder.",
    };
  }
  const parsed = personalManifestSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      refusal: `its manifest.json is not one this app reads: ${zodRefusal(parsed.error, { input: raw, root: MANIFEST })}`,
      file: MANIFEST,
      fix: "Correct those fields.",
    };
  }
  const manifest = parsed.data;
  const maker = visibleMaker(manifest.name);
  const version = manifest.version ?? null;
  const mayNameNone = options.inRunbook || options.inProject || options.fromFolder;
  if (!mayNameNone && (maker === null || version === null)) {
    return {
      refusal: "its manifest.json names no author name and version, which adding one needs.",
      file: MANIFEST,
      fix: 'Give it "name", the author, and "version", such as "1.0.0".',
    };
  }
  if (await isFile(join(dir, PERSONAL_ENTRY_FILES.server))) {
    return {
      // i18n-exempt: a refusal served to the agent and shown in the developer-only Observe view, which stays English
      refusal: options.inProject
        ? "it ships server code (server.ts), and a panel from a project's folder may not run code of its own in the app."
        : options.inRunbook
          ? "it ships server code (server.ts), and a panel inside a runbook may not run code of its own in the app."
          : "it ships server code (server.ts), and a panel added from elsewhere may not run code of its own in the app.",
      file: PERSONAL_ENTRY_FILES.server,
      fix: "Take server.ts out and read through the manifest's reads, sql or integrations instead.",
    };
  }
  if (manifest.offers?.length) {
    return {
      // i18n-exempt: a refusal served to the agent and shown in the developer-only Observe view, which stays English
      refusal: `its manifest.json offers actions to the crew ("offers"), and only one of your own panels may, since ${
        options.inProject
          ? "a panel from a project's folder"
          : options.inRunbook
            ? "a panel inside a runbook"
            : "a panel added from elsewhere"
      } may not run code of its own in the app.`,
      file: MANIFEST,
      // i18n-exempt: a fix served to the agent and shown in the developer-only Observe view, which stays English
      fix: 'Take "offers" out of manifest.json.',
    };
  }
  if (!(await isFile(join(dir, PERSONAL_ENTRY_FILES.panel)))) {
    return {
      refusal: "it has no panel.tsx, and a panel is all the app can add today.",
      file: PERSONAL_ENTRY_FILES.panel,
      fix: "Add panel.tsx at the top of the folder.",
    };
  }
  let capabilities: PluginCapabilities;
  try {
    capabilities = manifestCapabilities(manifest);
  } catch (error) {
    return {
      refusal: `its manifest.json asks for something malformed (${errorText(error)}).`,
      file: MANIFEST,
      fix: "Correct what it asks for.",
    };
  }
  const refused = unservableGrants(capabilities, PLUGIN_HOST_SUPPORT);
  if (refused.length > 0)
    return {
      refusal: `${unservedLine(refused)}.`,
      file: MANIFEST,
      fix: "Take those out of what it asks for.",
    };
  const sources = await extensionSources(join(dir, ".."), basenameOf(dir));
  const first = lintPanelSources(sources).find((finding) => finding.severity === "refuse");
  if (first) {
    return {
      refusal: `the lint refused it: ${first.file}:${first.line} ${first.message}`,
      file: first.file,
      fix: `Change line ${first.line} as that says.`,
    };
  }
  try {
    // An added panel runs in the frame realm, never the app's window (A1a):
    // its host imports point at the frame lib.
    const compiled = await compilePersonalModule({
      extensionId: id,
      extensionDir: dir,
      kind: "panel",
      cacheRoot,
    });
    // Every card, button and command it names is one it has.
    const unnamed = panelCardsProblem(manifest, compiled.views, id);
    if (unnamed)
      return {
        refusal: `its manifest.json does not add up: ${unnamed}.`,
        file: MANIFEST,
        fix: "Name only cards, buttons and commands the panel has.",
      };
    return {
      manifest,
      maker,
      version,
      capabilities,
      panelVersion: compiled.hash,
      views: compiled.views,
    };
  } catch (error) {
    return {
      refusal: `its panel does not build here: ${errorText(error)}`,
      // The compiler names its file as `<id>/<path>`.
      file:
        error instanceof PersonalCompileError && error.file.startsWith(`${id}/`)
          ? error.file.slice(id.length + 1)
          : PERSONAL_ENTRY_FILES.panel,
      fix: "Correct that file so the panel builds.",
    };
  }
}

function basenameOf(dir: string): string {
  return (
    dir
      .replace(/[/\\]+$/, "")
      .split(/[/\\]/)
      .pop() ?? dir
  );
}

function unservedLine(refused: readonly string[]): string {
  const words = refused.map((grant) => {
    if (grant === "integrations") return "to use your integrations";
    if (grant.startsWith("sql:"))
      return `to read ${grant.slice(4)}, which this app does not publish`;
    if (grant.startsWith("reads:")) return `to read "${grant.slice(6)}", which a panel cannot have`;
    return `for ${grant}`;
  });
  return `it asks ${words.join(" and ")}, and this version of the app does not allow that`;
}

async function isFile(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isFile() ?? false;
}

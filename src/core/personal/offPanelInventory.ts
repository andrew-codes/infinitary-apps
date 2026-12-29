import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { personalIdSchema, personalTitleSchema } from "@shared/personal/manifest";
import type { OffPanel, RemovablePanelSource } from "@shared/personal/panelRemoval";
import type { InstalledRoot } from "./framedPanels";
import { isPanelFolder } from "./liveWorkspace";

export async function hasOwnPanelFolder(root: string, id: string): Promise<boolean> {
  if (!personalIdSchema.safeParse(id).success) return false;
  const dir = join(root, id);
  return (
    (await lstat(dir).catch(() => null))?.isDirectory() === true && (await isPanelFolder(id, dir))
  );
}

async function metadata(
  root: string,
  id: string,
  source: RemovablePanelSource,
  by: string | null,
): Promise<OffPanel | null> {
  const folder = await lstat(join(root, id)).catch(() => null);
  if (!folder?.isDirectory()) return null;
  const title = await readFile(join(root, id, "manifest.json"), "utf8")
    .then((text) => personalTitleSchema.safeParse(JSON.parse(text)?.title))
    .catch(() => null);
  return {
    id,
    source,
    by,
    identity: `${folder.dev}:${folder.ino}:${folder.birthtimeMs}`,
    title: title?.success ? title.data : id,
  };
}

function addedPanelMetadata(installed: InstalledRoot, record: { id: string; name: string | null }) {
  return personalIdSchema.safeParse(record.id).success
    ? metadata(installed.dir, record.id, "installed", record.name)
    : null;
}

export async function findOffPanel(
  workspace: string,
  installed: InstalledRoot | undefined,
  id: string,
  source: RemovablePanelSource,
): Promise<OffPanel | null> {
  if (source === "yours") {
    if (!(await hasOwnPanelFolder(workspace, id))) return null;
    const panel = await metadata(workspace, id, source, null);
    return panel && installed?.list().some((entry) => entry.id === id)
      ? { ...panel, sharedData: true }
      : panel;
  }
  const record = installed?.list().find((panel) => panel.id === id);
  if (!installed || !record) return findBlockedPanel(workspace, installed, id);
  const panel = await addedPanelMetadata(installed, record);
  return panel && (await hasOwnPanelFolder(workspace, id)) ? { ...panel, sharedData: true } : panel;
}

/** An added panel a policy or a harmful withdrawal keeps from serving, as its row lists it. */
async function findBlockedPanel(
  workspace: string,
  installed: InstalledRoot | undefined,
  id: string,
): Promise<OffPanel | null> {
  const record = installed?.blocked?.().find((panel) => panel.id === id);
  if (!installed || !record) return null;
  const panel = await addedPanelMetadata(installed, record);
  if (!panel) return null;
  const kept = record.stopped ? { stopped: true as const } : { blocked: true as const };
  return (await hasOwnPanelFolder(workspace, id))
    ? { ...panel, sharedData: true, ...kept }
    : { ...panel, ...kept };
}

/**
 * The added panels a policy or a withdrawal keeps from serving, each listed with Remove
 * whether or not your panels are on (`InstalledRoot.blocked`).
 */
export async function listBlockedPanels(
  workspace: string,
  installed: InstalledRoot | undefined,
): Promise<OffPanel[]> {
  const ids = installed?.blocked?.().map((panel) => panel.id) ?? [];
  const found = await Promise.all(ids.map((id) => findBlockedPanel(workspace, installed, id)));
  return found.filter((panel) => panel !== null);
}

/**
 * The panels a project's own folder brings that would draw with your
 * panels on, each named with its project and listed without Remove.
 */
export async function listProjectOffPanels(installed?: InstalledRoot): Promise<OffPanel[]> {
  const found = await Promise.all(
    (installed?.runbooks?.() ?? []).flatMap((panel) => {
      const project = panel.project;
      if (!project || !personalIdSchema.safeParse(panel.id).success) return [];
      return [
        metadata(join(panel.dir, ".."), basename(panel.dir), "installed", project.name).then(
          (one): OffPanel | null =>
            one && { ...one, id: panel.id, project: project.name.slice(0, 100) },
        ),
      ];
    }),
  );
  return found.filter((panel) => panel !== null);
}

/** The person's own panels with their folders, for a share to name (docs/listing-share.md). */
export async function personalPanelFolders(
  workspace: string,
): Promise<{ id: string; title: string; folder: string }[]> {
  const panels = await listOffPanels(workspace);
  return panels.map(({ id, title }) => ({ id, title, folder: join(workspace, id) }));
}

export async function listOffPanels(
  workspace: string,
  installed?: InstalledRoot,
): Promise<OffPanel[]> {
  const entries = await readdir(workspace, { withFileTypes: true }).catch(() => []);
  const own = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const added = installed?.list() ?? [];
  const panels = await Promise.all([
    ...own.map((id) => findOffPanel(workspace, undefined, id, "yours")),
    ...(installed ? added.map((record) => addedPanelMetadata(installed, record)) : []),
  ]);
  const found = panels.filter((panel) => panel !== null);
  const ownIds = new Set(
    found.filter((panel) => panel.source === "yours").map((panel) => panel.id),
  );
  const addedIds = new Set(added.map((record) => record.id));
  const listed = found.map(
    (panel): OffPanel =>
      (panel.source === "yours" ? addedIds : ownIds).has(panel.id)
        ? { ...panel, sharedData: true }
        : panel,
  );
  return [...listed, ...(await listBlockedPanels(workspace, installed))];
}

import { sep } from "node:path";
import { forgeOf, type KnownForgeHost } from "@shared/forge";
import { changeRequestHost } from "@shared/forgeKinds";

export function cleanName(base: string): string {
  return base.replace(/[^\w.-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "") || "repo";
}

/** Why a folder inside a git checkout, below its top, is refused as a project's folder. */
export function insideCheckoutRefusal(): Error {
  return new Error("Choose the git project's main folder, not a folder inside it.");
}

/**
 * Two addresses of one project: the same words, or the same project path on
 * the same host however it is reached - https or ssh, with or without .git -
 * folding case where the host does (`contributionOriginMatches`).
 */
export function sameProject(a: string, b: string, known: readonly KnownForgeHost[]): boolean {
  if (a.trim() === b.trim()) return true;
  const one = forgeOf(a, known);
  const other = forgeOf(b, known);
  if (!one.host || one.host !== other.host || !one.owner || !one.name) return false;
  const path = `${one.owner}/${one.name}`;
  const otherPath = `${other.owner}/${other.name}`;
  return changeRequestHost(one.kind)?.foldsNames
    ? path.toLowerCase() === otherPath.toLowerCase()
    : path === otherPath;
}

export function sameOrInside(path: string, parent: string): boolean {
  return path === parent || path.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

/** "https://host/owner/repo.git" or "/local/path/repo" -> "repo". */
export function nameFromOrigin(origin: string): string {
  const tail = origin.replace(/\/+$/, "").split(/[/:]/).at(-1) ?? "repo";
  return tail.replace(/\.git$/, "");
}

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { HostSpec } from "./driverHost";

/** Debian with git, a compiler, Python and Node, for each processor these runtimes have. */
export const DEFAULT_IMAGE = "docker.io/library/node:24-bookworm";

const FILES = [".devcontainer/devcontainer.json", ".devcontainer.json"];

/**
 * What a project's own `devcontainer.json` says its container starts from: its
 * `image` and `hostRequirements`, and nothing else of it. A file in the
 * repository describes the container. It never chooses to have one, opens a
 * port, mounts a folder or names a secret, so a pull request cannot.
 */
export async function projectBase(cwd: string): Promise<Pick<HostSpec, "base" | "resources">> {
  for (const name of FILES) {
    const text = await readFile(join(cwd, name), "utf8").catch(() => undefined);
    if (text === undefined) continue;
    let file: unknown;
    try {
      file = JSON.parse(withoutComments(text));
    } catch (error) {
      // i18n-exempt: a file's own syntax error, said to the first mate and an agent
      throw new Error(`${name} cannot be read: ${(error as Error).message}`);
    }
    const { image, hostRequirements } = (file ?? {}) as {
      image?: unknown;
      hostRequirements?: { cpus?: unknown; memory?: unknown };
    };
    const cpus = Number(hostRequirements?.cpus);
    const memoryMiB = mebibytes(hostRequirements?.memory);
    const resources = {
      ...(cpus > 0 && { cpus }),
      ...(memoryMiB && { memoryMiB }),
    };
    return {
      base: { image: typeof image === "string" ? image : DEFAULT_IMAGE },
      ...(Object.keys(resources).length > 0 && { resources }),
    };
  }
  return { base: { image: DEFAULT_IMAGE } };
}

/** The file format's sizes: a number of bytes, or one with tb, gb, mb or kb. */
function mebibytes(size: unknown): number | undefined {
  const match = /^(\d+)(tb|gb|mb|kb)?$/i.exec(String(size ?? "").trim());
  if (!match) return undefined;
  const power = { tb: 4, gb: 3, mb: 2, kb: 1 }[(match[2] ?? "").toLowerCase()] ?? 0;
  return Math.ceil((Number(match[1]) * 1024 ** power) / 2 ** 20) || undefined;
}

/** The format is JSON with comments and trailing commas; text inside strings is left alone. */
function withoutComments(text: string): string {
  return text
    .replace(/^\uFEFF/, "")
    .replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match) =>
      match[0] === '"' ? match : "",
    )
    .replace(
      /"(?:\\.|[^"\\])*"|,(\s*[}\]])/g,
      (match, tail?: string) => tail ?? (match[0] === '"' ? match : ""),
    );
}

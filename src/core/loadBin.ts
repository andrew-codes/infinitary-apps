import { join } from "node:path";

/**
 * One of this build's own native programs (scripts/build-load-supervisor.ts):
 * beside the archive in an installed app, in the checkout's vendor/ otherwise.
 */
export function loadBinProgram(
  app: { packaged: boolean; resourcesDir: string; appDir: string },
  name: string,
): string {
  return join(app.packaged ? app.resourcesDir : join(app.appDir, "vendor"), "load-bin", name);
}

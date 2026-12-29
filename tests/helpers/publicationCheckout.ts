import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "./releaseWorkflows";

/**
 * A scratch source checkout as the publication job lays it out: the
 * workflow's own fetch-back script and fetcher under .release-tooling, the
 * source's real Linux recipe renderer, and recorded stand-ins for the Mac gates, which
 * need the signed app a Mac opens. Each gate writes one line to the log: its
 * name, whether it was handed a token, and its arguments. Its ditto unpacks
 * an app folder for the gates.
 */
export function publicationCheckout(folder: string) {
  const checkout = join(folder, "checkout");
  const bin = join(folder, "bin");
  const log = join(folder, "gates.log");
  mkdirSync(join(checkout, "scripts"), { recursive: true });
  mkdirSync(join(checkout, ".release-tooling", "scripts"), { recursive: true });
  mkdirSync(bin, { recursive: true });
  for (const script of ["fetch-back-copies.sh", "fetch-without-credential.sh"])
    cpSync(join(root, "scripts", script), join(checkout, ".release-tooling", "scripts", script));
  // The renderer and what it reads, from where the source checkout keeps them.
  for (const file of [
    "scripts/linux-recipes.ts",
    "packaging/release-source.json",
    "packaging/linux/aur/PKGBUILD.in",
    "packaging/linux/nix/package.nix.in",
  ])
    cpSync(join(root, file), join(checkout, file));
  for (const gate of ["verify-app.sh", "check-app-launch.sh", "verify-mac-dmg.sh"])
    writeFileSync(
      join(checkout, "scripts", gate),
      `#!/bin/bash\necho "${gate} token=\${GH_TOKEN:+set} $*" >> "${log}"\n`,
      { mode: 0o755 },
    );
  writeFileSync(join(bin, "ditto"), '#!/bin/bash\nmkdir -p "$4/Infinitary.app"\n', { mode: 0o755 });
  const gated = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
  return { checkout, bin, log, gated };
}

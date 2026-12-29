import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type ContractDependency, moduleImports } from "./module-imports.ts";
import { HOST_MODULES } from "./phone-card-modules.ts";

const PHONE_PAGES = "src/renderer/src/settings/phonePages.ts";

/** The catalogs and their compiler, which word every script the phone's bundles are built into. */
function wordsOwner(path: string): boolean {
  return path === "scripts/generate-messages.ts" || path.startsWith("src/shared/i18n/");
}

/**
 * The phone's generated files are built, never committed, so these tests read what the sources below write and no
 * change to a committed file selects them.
 */
export const PHONE_BUILD_LINKS: readonly ContractDependency[] = [
  {
    owns: (path, root) =>
      wordsOwner(path) ||
      path === "scripts/generate-phone-cards.ts" ||
      // The committed record of the modules each host bundles.
      path === HOST_MODULES ||
      Object.values<string[]>(JSON.parse(readFileSync(join(root, HOST_MODULES), "utf8"))).some((modules) => modules.includes(path)),
    readers: ["tests/phone-card-bundles.test.ts"],
  },
  {
    owns: (path, root) =>
      wordsOwner(path) ||
      path === "scripts/generate-phone-settings.ts" ||
      path === "ios/Infinitary/SettingsRuntime/settingsWords.ts" ||
      path === PHONE_PAGES ||
      moduleImports(root, PHONE_PAGES).has(path),
    readers: ["tests/phone-settings-pages.test.ts"],
  },
  // The project focus fixture, which the scene generator writes from these owners' answers.
  {
    owns: (path) =>
      /^(scripts\/generate-phone-scene|src\/shared\/(projectFocus|nowPanel|panelArrangement|panelProjects)|src\/panels\/activity\/feedRows)\.ts$/.test(path),
    readers: ["src/core/phoneGlance.test.ts"],
  },
];

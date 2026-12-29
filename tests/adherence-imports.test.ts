import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { lintAdherence, repoRoot } from "./helpers/adherenceRule";

const internalsImport =
  'import { Button } from "components/core/Button.jsx";\nexport { Button };\n';
const internalsWarning =
  "'components/core/Button.jsx' import is restricted from being used by a pattern. Import design-system components from 'index.js', not component internals.";

async function importWarnings(filePath: string): Promise<string[]> {
  const [result] = await lintAdherence({
    filePath: resolve(repoRoot, filePath),
    code: internalsImport,
  });
  return (result?.messages ?? [])
    .filter((message) => message.ruleId === "no-restricted-imports")
    .map((message) => message.message);
}

describe("adherence import rule", () => {
  it("warns when a renderer file imports a design-system component's internals", async () => {
    for (const filePath of [
      "src/renderer/src/accounts/adherence-probe.tsx",
      "src/renderer/src/adherence-probe.ts",
      "src/renderer/src/design/index.ts",
    ]) {
      expect(await importWarnings(filePath)).toEqual([internalsWarning]);
    }
  });

  it("leaves that import to an index.js file, which re-exports the internals", async () => {
    expect(await importWarnings("src/renderer/src/design/index.js")).toEqual([]);
  });
});

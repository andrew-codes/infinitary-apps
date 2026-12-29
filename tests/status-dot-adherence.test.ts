import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  allowlist,
  componentRules,
  componentWarnings,
  declaredLiterals,
  declaredProps,
  lintAdherence,
  repoRoot,
} from "./helpers/adherenceRule";

const componentPath = resolve(repoRoot, "src/renderer/src/design/core/StatusDot.tsx");
const props = declaredProps(componentPath, "StatusDotProps");
const tones = declaredLiterals(componentPath, "StatusDotTone");

// Callers that pass focusable, nativeTitle or both.
const callSites = [
  "src/renderer/src/accounts/CustomApiFormModels.tsx",
  "src/renderer/src/settings/AccountRow.tsx",
  "src/renderer/src/settings/DeviceForgeRows.tsx",
];

describe("StatusDot adherence rule", () => {
  it("names every prop and tone the component declares", () => {
    const [propRule, toneRule] = componentRules("StatusDot");
    expect(propRule?.message).toBe(
      `<StatusDot> doesn't accept that prop. Declared props: ${props.join(", ")}.`,
    );
    expect(allowlist(propRule?.selector ?? "").sort()).toEqual(
      [...new Set([...props, "key", "ref", "className", "style", "children"])].sort(),
    );
    expect(toneRule?.message).toBe(
      `<StatusDot> tone must be one of ${tones.map((tone) => `'${tone}'`).join(" | ")}.`,
    );
    expect(allowlist(toneRule?.selector ?? "")).toEqual(tones);
  });

  it("accepts every declared prop, and still warns on a prop or tone the component does not declare", async () => {
    const filePath = resolve(repoRoot, "src/renderer/src/design/core/adherence-probe.tsx");
    const opening = props.map((name) => (name === "tone" ? 'tone="ok"' : `${name}={null}`));
    const accepted = await lintAdherence({
      filePath,
      code: `export const probe = <StatusDot ${opening.join(" ")} />;`,
    });
    const refused = await lintAdherence({
      filePath,
      code: 'export const probe = <StatusDot notAProp label="signed in" tone="green" />;',
    });
    expect(props).toEqual(expect.arrayContaining(["focusable", "nativeTitle"]));
    expect(componentWarnings(accepted, "StatusDot")).toEqual([]);
    expect(
      componentWarnings(refused, "StatusDot").map((line) => line.replace(/^.*?:\d+ /, "")),
    ).toEqual([
      `<StatusDot> doesn't accept that prop. Declared props: ${props.join(", ")}.`,
      `<StatusDot> tone must be one of ${tones.map((tone) => `'${tone}'`).join(" | ")}.`,
    ]);
  });

  it("does not warn on the callers that pass focusable or nativeTitle", async () => {
    const results = await lintAdherence(callSites);
    expect(results).toHaveLength(callSites.length);
    expect(componentWarnings(results, "StatusDot")).toEqual([]);
  });
});

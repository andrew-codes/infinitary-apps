import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  allowlist,
  componentRules,
  componentWarnings,
  declaredProps,
  lintAdherence,
  repoRoot,
} from "./helpers/adherenceRule";

const componentPath = resolve(repoRoot, "src/renderer/src/design/voice/VoiceInput.tsx");
const props = declaredProps(componentPath, "VoiceInputProps");
const propMessage = `<VoiceInput> doesn't accept that prop. Declared props: ${props.join(", ")}.`;

// Callers that pass typingMark, attachedFiles, onRemoveAttachedFile, files or onScrollCard.
const callSites = [
  "src/renderer/src/app/HomePrompt.tsx",
  "src/renderer/src/overlay/OverlayMessage.tsx",
];

describe("VoiceInput adherence rule", () => {
  it("names every prop the component declares", () => {
    const [propRule] = componentRules("VoiceInput");
    expect(propRule?.message).toBe(propMessage);
    expect(allowlist(propRule?.selector ?? "").sort()).toEqual(
      [...new Set([...props, "key", "ref", "className", "style", "children"])].sort(),
    );
  });

  it("accepts every declared prop, and still warns on one the component no longer declares", async () => {
    const filePath = resolve(repoRoot, "src/renderer/src/design/voice/adherence-probe.tsx");
    const opening = props.map((name) => (name === "mode" ? 'mode="idle"' : `${name}={null}`));
    const accepted = await lintAdherence({
      filePath,
      code: `export const probe = <VoiceInput ${opening.join(" ")} />;`,
    });
    const refused = await lintAdherence({
      filePath,
      code: "export const probe = <VoiceInput onActivate={null} />;",
    });
    expect(props).toEqual(
      expect.arrayContaining([
        "typingMark",
        "attachedFiles",
        "onRemoveAttachedFile",
        "files",
        "onScrollCard",
      ]),
    );
    expect(componentWarnings(accepted, "VoiceInput")).toEqual([]);
    expect(
      componentWarnings(refused, "VoiceInput").map((line) => line.replace(/^.*?:\d+ /, "")),
    ).toEqual([propMessage]);
  });

  it("does not warn on the callers that pass the props the rule used to miss", async () => {
    const results = await lintAdherence(callSites);
    expect(results).toHaveLength(callSites.length);
    expect(componentWarnings(results, "VoiceInput")).toEqual([]);
  });
});

import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  allowlist,
  componentRules,
  componentWarnings,
  declaredProps,
  lintAdherence,
  repoRoot,
  typeCheckedProps,
} from "./helpers/adherenceRule";

const componentPath = resolve(repoRoot, "src/renderer/src/design/core/Input.tsx");
const ownProps = declaredProps(componentPath, "InputProps");
const props = typeCheckedProps(componentPath, "InputProps");
const propMessage = `<Input> doesn't accept that prop. Declared props: ${ownProps.join(", ")} and every other input element attribute.`;

describe("Input adherence rule", () => {
  it("admits every prop the component's type declares, its input element attributes included", () => {
    const [propRule] = componentRules("Input");
    expect(propRule?.message).toBe(propMessage);
    // TypeScript lets any component take a hyphenated attribute it does not
    // declare, and Input hands the props it does not use to its <input>, so a
    // data-* attribute reaches the element.
    expect(allowlist(propRule?.selector ?? "").sort()).toEqual(
      [...new Set([...props, "data-.*", "key", "ref", "className", "style", "children"])].sort(),
    );
  });

  it("accepts every declared prop and a data attribute, and still warns on a prop an input does not take", async () => {
    const filePath = resolve(repoRoot, "src/renderer/src/design/core/adherence-probe.tsx");
    const opening = props.map((name) => `${name}={null}`).join(" ");
    const accepted = await lintAdherence({
      filePath,
      code: `export const probe = <Input ${opening} data-probe-field="name" />;`,
    });
    const refused = await lintAdherence({
      filePath,
      code: 'export const probe = <Input notAProp="x" href="/" />;',
    });
    expect(props).toEqual(
      expect.arrayContaining(["onSend", "id", "aria-label", "autoComplete", "onKeyDown"]),
    );
    expect(componentWarnings(accepted, "Input")).toEqual([]);
    expect(
      componentWarnings(refused, "Input").map((line) => line.replace(/^.*?:\d+ /, "")),
    ).toEqual([propMessage, propMessage]);
  });
});

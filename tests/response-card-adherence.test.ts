import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  allowlist,
  componentRules,
  componentWarnings,
  declaredLiterals,
  declaredProps as declaredPropsIn,
  lintAdherence as lint,
  repoRoot as root,
} from "./helpers/adherenceRule";

const componentPath = resolve(root, "src/renderer/src/design/cards/ResponseCard.tsx");

const declaredProps = () => declaredPropsIn(componentPath, "ResponseCardProps");
const declaredKinds = () => declaredLiterals(componentPath, "ResponseCardKind");
const responseCardRules = () => componentRules("ResponseCard");
const responseCardWarnings = (results: Awaited<ReturnType<typeof lint>>) =>
  componentWarnings(results, "ResponseCard");

const callSites = [
  "src/renderer/src/app/stage/StackedCard.tsx",
  "src/renderer/src/cards/PastCard.tsx",
  "src/renderer/src/cards/RecordCard.tsx",
];

describe("ResponseCard adherence rule", () => {
  it("names every prop and kind the component declares", () => {
    const [props, kind] = responseCardRules();
    expect(props?.message).toBe(
      `<ResponseCard> doesn't accept that prop. Declared props: ${declaredProps().join(", ")}.`,
    );
    expect(allowlist(props?.selector ?? "").sort()).toEqual(
      [...declaredProps(), "key", "ref", "className"].sort(),
    );
    const kinds = declaredKinds();
    expect(kind?.message).toBe(
      `<ResponseCard> kind must be one of ${kinds.map((value) => `'${value}'`).join(" | ")}.`,
    );
    expect(allowlist(kind?.selector ?? "")).toEqual(kinds);
  });

  it("accepts a real prop and kind, and still warns on one the component does not declare", async () => {
    const props = declaredProps();
    const opening = props
      .map((name) =>
        name === "kind" ? 'kind="note"' : name === "children" ? "" : `${name}={null}`,
      )
      .filter(Boolean)
      .join(" ");
    const filePath = resolve(root, "src/renderer/src/design/cards/adherence-probe.tsx");
    const accepted = await lint({
      filePath,
      code: `export const probe = <ResponseCard ${opening}>body</ResponseCard>;`,
    });
    const refused = await lint({
      filePath,
      code: `export const probe = <ResponseCard notAProp={null} kind="result" />;`,
    });
    expect(responseCardWarnings(accepted)).toEqual([]);
    expect(responseCardWarnings(refused).map((line) => line.replace(/^.*?:\d+ /, ""))).toEqual([
      `<ResponseCard> doesn't accept that prop. Declared props: ${props.join(", ")}.`,
      `<ResponseCard> kind must be one of ${declaredKinds()
        .map((value) => `'${value}'`)
        .join(" | ")}.`,
    ]);
  });

  it("no longer warns on HomeScreen, PastCard and RecordCard for a real ResponseCard prop", async () => {
    const results = await lint(callSites);
    expect(responseCardWarnings(results)).toEqual([]);
  });
});

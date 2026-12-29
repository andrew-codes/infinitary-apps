import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ChipLead } from "./BrandMark";

/**
 * INF-17677, candidate 20: a service's logo takes the plus sign's place, except
 * where its owner's rules do not allow it (docs/integrations.md, "Logos on the
 * connect chips").
 */
const lead = (name: string) => renderToStaticMarkup(<ChipLead name={name} plus={<i>plus</i>} />);

it("draws the logo of the services whose owners allow it, in the plus sign's place", () => {
  for (const [name, mark] of [
    ["GitHub", "github"],
    ["GitHub Enterprise", "github"],
    ["Bitbucket", "bitbucket"],
    ["Atlassian", "atlassian"],
  ] as const) {
    expect(lead(name)).toContain(`data-brand-mark="${mark}"`);
    expect(lead(name)).not.toContain("plus");
  }
});

it("keeps the plus sign for a service whose owner does not allow its logo there", () => {
  for (const name of [
    "GitLab",
    "Google",
    "Notion",
    "Slack",
    "X",
    "MCP server",
    "Linear",
    "Discord",
  ])
    expect(lead(name)).toBe("<i>plus</i>");
});

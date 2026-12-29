import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GroupedPills } from "./GroupedPills";

// Intent: docs/keyboard.md, "Facts shown on rest" (INF-27): a control that
// cannot be pressed for a reason stays in the keyboard's reach and its reason is read.
describe("grouped pills marked off", () => {
  it("disable no choice, marking each aria-disabled with the reason as its description", () => {
    const html = renderToStaticMarkup(
      <GroupedPills
        name="Crew use"
        htmlName="crew-use"
        value="ask"
        options={[
          { value: "ask", label: "Asks you" },
          { value: "allow", label: "Always allowed" },
        ]}
        off
        note="Only in Settings on MacBook Pro."
      />,
    );
    const radios = html.match(/<input[^>]*>/g) ?? [];
    expect(radios).toHaveLength(2);
    for (const radio of radios) {
      expect(radio).not.toMatch(/\sdisabled=""/);
      expect(radio).toContain('aria-disabled="true"');
      expect(radio).toContain('aria-description="Only in Settings on MacBook Pro."');
    }
  });
});

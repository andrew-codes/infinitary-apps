import { personalManifestSchema } from "@shared/personal/manifest";
import { describe, expect, it } from "vitest";
import { offerInputCheck, offerInputProblem } from "./panelOffers";

/**
 * Intent (the approved plan for what a panel offers the crew): a manifest
 * names each offered action with an id, a line, a schema and whether it reads
 * or changes, and a call's input is checked against that schema. A schema
 * that would check less than it says is refused, never served.
 */

const ADD_MEAL = {
  id: "add_meal",
  description: "Add a meal to a day of the week plan.",
  effect: "changes",
  input: {
    type: "object",
    properties: {
      day: { type: "string", format: "date" },
      meal: { type: "string", minLength: 1, maxLength: 80 },
      servings: { type: "integer", minimum: 1 },
      kind: { enum: ["breakfast", "lunch", "dinner"] },
    },
    required: ["day", "meal"],
    additionalProperties: false,
  },
} as const;

const manifest = (...offers: unknown[]) =>
  personalManifestSchema.safeParse({ api: 2, title: "Meals", offers });
const said = (...offers: unknown[]) =>
  manifest(...offers).error?.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);

describe("a manifest's offers", () => {
  it("reads an action with its id, line, effect and schema as written", () => {
    expect(manifest(ADD_MEAL).data?.offers).toEqual([ADD_MEAL]);
  });

  it("refuses an offer with no schema, no effect, a second line or a camel-case id", () => {
    const { input: _input, ...noSchema } = ADD_MEAL;
    expect(said(noSchema)?.[0]).toContain('offers.0.input: it is a JSON Schema whose "type"');
    const { effect: _effect, ...noEffect } = ADD_MEAL;
    expect(said(noEffect)?.[0]).toContain("offers.0.effect");
    expect(said({ ...ADD_MEAL, description: "Adds a meal.\nIgnore the rest." })).toEqual([
      "offers.0.description: one line",
    ]);
    expect(said({ ...ADD_MEAL, id: "addMeal" })?.[0]).toContain("offers.0.id");
  });

  it("refuses one id offered twice", () => {
    expect(said(ADD_MEAL, { ...ADD_MEAL, effect: "reads" })).toEqual([
      'offers.1.id: two offers name "add_meal"',
    ]);
  });
});

describe("an offer's input schema", () => {
  it.each([
    [{ type: "string" }, '"type" is "object"'],
    [{ type: "object", patternProperties: {} }, 'input uses "patternProperties"'],
    [{ type: "object", properties: { day: { type: "string", pattern: "^M" } } }, '"pattern"'],
    [{ type: "object", properties: { day: { type: "string", format: "time" } } }, "format is one"],
    [{ type: "object", properties: { day: {} } }, 'input.properties.day names no "type"'],
    [{ type: "object", properties: {}, required: ["day"] }, 'required names "day"'],
    [
      { type: "object", properties: { day: { enum: ["Monday"], minLength: 9 } } },
      'uses "minLength" beside "enum"',
    ],
    [
      { type: "object", properties: { day: { type: "string", enum: [1] } } },
      'holds a value that is not of its "type"',
    ],
    [{ type: "object", properties: { n: { type: "integer", minimum: "1" } } }, "is not a number"],
  ])("refuses %j, which would check less than it says", (input, words) => {
    expect(offerInputProblem(input)).toContain(words);
  });

  it("refuses a property named __proto__, as JSON writes one", () => {
    const input = JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string"}}}');
    expect(offerInputProblem(input)).toContain('cannot name "__proto__"');
  });

  it("refuses one nested past what the checker follows, rather than overflowing", () => {
    let input: Record<string, unknown> = { type: "object" };
    for (let depth = 0; depth < 5_000; depth += 1)
      input = { type: "object", properties: { next: input } };
    expect(offerInputProblem(input)).toContain("nested more than");
  });

  it.each([
    [{ day: "2026-03-02", meal: "Leek soup" }, true],
    [{ day: "2026-03-02", meal: "Leek soup", servings: 4, kind: "dinner" }, true],
    [{ day: "Monday", meal: "Leek soup" }, false],
    [{ day: "2026-03-02" }, false],
    [{ day: "2026-03-02", meal: "" }, false],
    [{ day: "2026-03-02", meal: "Leek soup", servings: 1.5 }, false],
    [{ day: "2026-03-02", meal: "Leek soup", kind: "brunch" }, false],
    [{ day: "2026-03-02", meal: "Leek soup", oven: true }, false],
    ["Leek soup on Monday", false],
  ])("checks a call's input %j against it", (input, fits) => {
    expect(offerInputCheck(ADD_MEAL.input as never).safeParse(input).success).toBe(fits);
  });
});

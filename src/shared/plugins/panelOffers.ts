import { z } from "zod";
import { integrationActionNameSchema } from "../integrationActionName";
import type { PanelOffer, StoreValue } from "../personal/contracts";

/**
 * What a panel offers the crew (`manifest.json` `offers`; docs/personal-panels.md,
 * "What a panel offers"): actions its `server.ts` exports, each named with a
 * line of what it does, whether it reads or changes, and the shape of its
 * input. The integrations list serves them as one connection
 * (docs/integrations.md, "A panel's own actions").
 *
 * The input is a JSON Schema in a closed set of keywords. `z.fromJSONSchema`
 * skips a keyword it does not know, so a wider schema would pass the lint and
 * then check less than it says; one outside the set is refused instead.
 */

/** Deeper than any input a call fills, and far short of what would overflow the checker's stack. */
const SCHEMA_DEPTH_MAX = 32;

const TYPES = ["object", "array", "string", "number", "integer", "boolean", "null"] as const;
type SchemaType = (typeof TYPES)[number];

const FORMATS = ["date", "date-time", "email", "uri"] as const;

/** The keywords each type takes beside the ones every schema takes. */
const TYPE_KEYWORDS: Record<SchemaType, readonly string[]> = {
  object: ["properties", "required", "additionalProperties"],
  array: ["items", "minItems", "maxItems"],
  string: ["minLength", "maxLength", "format"],
  number: ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"],
  integer: ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"],
  boolean: [],
  null: [],
};
const WORD_KEYWORDS = ["title", "description"] as const;
const COUNT_KEYWORDS = new Set(["minLength", "maxLength", "minItems", "maxItems"]);
const BOUND_KEYWORDS = new Set(["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"]);

type Schema = Record<string, unknown>;

function isObject(value: unknown): value is Schema {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isType(value: unknown): value is SchemaType {
  return typeof value === "string" && (TYPES as readonly string[]).includes(value);
}

function typeHolds(type: SchemaType, value: unknown): boolean {
  if (type === "null") return value === null;
  if (type === "integer") return Number.isInteger(value);
  return typeof value === type;
}

/** Throws with why a schema is not one an offer may name; `at` is where it stands. */
function checkSchema(schema: unknown, at: string, depth: number): void {
  if (!isObject(schema)) throw new Error(`${at} is not a JSON Schema object`);
  if (depth > SCHEMA_DEPTH_MAX)
    throw new Error(`${at} is nested more than ${SCHEMA_DEPTH_MAX} deep`);
  for (const word of WORD_KEYWORDS)
    if (schema[word] !== undefined && typeof schema[word] !== "string")
      throw new Error(`${at}.${word} is not text`);
  const fixed = "enum" in schema ? "enum" : "const" in schema ? "const" : null;
  if (fixed) {
    checkFixed(schema, fixed, at);
    return;
  }
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.length === 0 || !types.every(isType) || new Set(types).size !== types.length)
    throw new Error(`${at} names no "type"; it is one of ${TYPES.join(", ")}, or a list of them`);
  const taken = new Set<string>(["type", ...WORD_KEYWORDS]);
  for (const one of types) for (const keyword of TYPE_KEYWORDS[one]) taken.add(keyword);
  for (const keyword of Object.keys(schema)) {
    if (!taken.has(keyword))
      throw new Error(
        `${at} uses "${keyword}", which an offer's input does not take here; it takes ${[...taken].join(", ")}`,
      );
    checkKeyword(keyword, schema, at, depth);
  }
}

/** `enum` or `const`, which take only their type and words beside them. */
function checkFixed(schema: Schema, fixed: "enum" | "const", at: string): void {
  const extra = Object.keys(schema).find(
    (keyword) => ![fixed, "type", ...WORD_KEYWORDS].includes(keyword),
  );
  if (extra) throw new Error(`${at} uses "${extra}" beside "${fixed}", which would not be checked`);
  const values = fixed === "enum" ? schema.enum : [schema.const];
  if (!Array.isArray(values) || values.length === 0)
    throw new Error(`${at}.enum is not a list of values`);
  if (values.some((value) => value !== null && typeof value === "object"))
    throw new Error(`${at}.${fixed} takes text, numbers, true, false and null`);
  const { type } = schema;
  if (type === undefined) return;
  if (!isType(type) || !values.every((value) => typeHolds(type, value)))
    throw new Error(`${at}.${fixed} holds a value that is not of its "type"`);
}

function checkKeyword(keyword: string, schema: Schema, at: string, depth: number): void {
  const value = schema[keyword];
  if (COUNT_KEYWORDS.has(keyword) && !(Number.isInteger(value) && (value as number) >= 0))
    throw new Error(`${at}.${keyword} is not a whole number from 0`);
  if (BOUND_KEYWORDS.has(keyword) && !Number.isFinite(value))
    throw new Error(`${at}.${keyword} is not a number`);
  if (keyword === "format" && !(FORMATS as readonly unknown[]).includes(value))
    throw new Error(`${at}.format is one of ${FORMATS.join(", ")}`);
  if (keyword === "items") checkSchema(value, `${at}.items`, depth + 1);
  if (keyword === "additionalProperties" && typeof value !== "boolean")
    checkSchema(value, `${at}.additionalProperties`, depth + 1);
  if (keyword === "properties") {
    if (!isObject(value)) throw new Error(`${at}.properties is not an object of schemas`);
    for (const [name, property] of Object.entries(value)) {
      // As a key it would set an object's prototype, and its schema would check nothing.
      if (name === "__proto__") throw new Error(`${at}.properties cannot name "__proto__"`);
      checkSchema(property, `${at}.properties.${name}`, depth + 1);
    }
  }
  if (keyword === "required") {
    if (!Array.isArray(value) || value.some((name) => typeof name !== "string"))
      throw new Error(`${at}.required is not a list of names`);
    // The converter lets a required name with no property of its own go missing.
    const named = isObject(schema.properties) ? schema.properties : {};
    const unnamed = value.find((name: string) => !Object.hasOwn(named, name));
    if (unnamed !== undefined)
      throw new Error(`${at}.required names "${unnamed}", which properties does not have`);
  }
}

/** Why an offer's input is not one this app checks, or null. */
export function offerInputProblem(input: unknown): string | null {
  try {
    if (!isObject(input) || input.type !== "object")
      throw new Error(
        `it is a JSON Schema whose "type" is "object"; an action that takes nothing has { "type": "object", "properties": {}, "additionalProperties": false }`,
      );
    checkSchema(input, "input", 1);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

/** The check a call's input passes, from a schema `offerInputProblem` finds nothing wrong with. */
export function offerInputCheck(input: PanelOffer["input"]): z.ZodType {
  return z.fromJSONSchema(input as Parameters<typeof z.fromJSONSchema>[0]);
}

const offerInputSchema: z.ZodType<Record<string, StoreValue>> = z.custom<
  Record<string, StoreValue>
>((value) => offerInputProblem(value) === null, {
  // i18n-exempt: a refusal the panel's author reads, which stays English
  error: (issue) => offerInputProblem(issue.input) ?? "it is not an input this app checks",
});

export const panelOfferSchema: z.ZodType<PanelOffer> = z.strictObject({
  id: integrationActionNameSchema,
  description: z
    .string()
    .trim()
    .min(1)
    // i18n-exempt: a refusal the panel's author reads, which stays English
    .regex(/^[^\r\n]*$/, "one line"),
  effect: z.enum(["reads", "changes"]),
  input: offerInputSchema,
});

export const panelOffersSchema: z.ZodType<PanelOffer[]> = z
  .array(panelOfferSchema)
  .superRefine((offers, ctx) => {
    const seen = new Set<string>();
    for (const [index, { id }] of offers.entries()) {
      if (seen.has(id))
        // i18n-exempt: a refusal the panel's author reads, which stays English
        ctx.addIssue({ code: "custom", path: [index, "id"], message: `two offers name "${id}"` });
      seen.add(id);
    }
  });

/**
 * Why an offered action cannot be served, its module being `actions` (null
 * without a `server.ts`): one wording for the host, the lint and the crew.
 */
export function offerProblem(id: string, actions: readonly string[] | null): string | null {
  if (actions === null)
    // i18n-exempt: a refusal the panel's author reads, which stays English
    return `offers names "${id}", but there is no server.ts; an offered action is one it exports in actions`;
  if (actions.includes(id)) return null;
  // i18n-exempt: a refusal the panel's author reads, which stays English
  return `offers names "${id}", which server.ts does not export in actions${
    actions.length > 0 ? ` (it has ${actions.join(", ")})` : ""
  }`;
}

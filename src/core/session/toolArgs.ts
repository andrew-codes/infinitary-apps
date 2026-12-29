import { parseWithZodRefusal, zodRefusal } from "@shared/zodRefusal";
import { z } from "zod";
import type { BoundTool } from "./tools";

/** The JSON Schema subset the app's bound tools use, as typebox writes it. */
export type JsonSchema = {
  type?: string | string[];
  description?: string;
  const?: string | number | boolean;
  enum?: string[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  additionalProperties?: boolean;
  patternProperties?: Record<string, JsonSchema>;
};

/**
 * One parameter schema as zod, shared by every runtime's argument check
 * (Claude's MCP server, Pi's `prepareArguments`, and Antigravity's
 * `AcpToolServer`). Anything outside the subset throws rather than serving a
 * looser schema than the declared JSON Schema.
 */
function zodOf(schema: JsonSchema, at: string): z.ZodType {
  if (Array.isArray(schema.type)) {
    const [value, ...more] = schema.type.filter((type) => type !== "null");
    if (value === undefined || more.length > 0 || schema.type.length !== 2)
      throw new Error(`${at}: a union the tool validator cannot carry`);
    return zodOf({ ...schema, type: value }, at).nullable();
  }
  if (schema.enum) {
    if (schema.type !== "string" || schema.enum.length === 0) {
      throw new Error(`${at}: an enum the tool validator cannot carry`);
    }
    return z.enum(schema.enum as [string, ...string[]]);
  }
  const members = schema.anyOf ?? schema.oneOf;
  if (members) {
    if (members.length === 2 && members.some((member) => member.type === "null")) {
      const value = members.find((member) => member.type !== "null");
      if (value) return zodOf(value, at).nullable();
    }
    if (members.every((member) => member.type === "object" && member.properties?.kind?.const)) {
      return z.discriminatedUnion(
        "kind",
        members.map((member) => zodObjectOf(member, at)) as unknown as [
          z.ZodObject,
          ...z.ZodObject[],
        ],
      );
    }
    const shapes = members.map((member) => member.type);
    if (
      members.length > 1 &&
      shapes.every((type) => typeof type === "string" && type !== "object" && type !== "null") &&
      new Set(shapes).size === shapes.length
    ) {
      const [first, second, ...rest] = members.map((member, index) =>
        zodOf(member, `${at}|${index}`),
      );
      if (first && second) return z.union([first, second, ...rest]);
    }
    throw new Error(`${at}: a union the tool validator cannot carry`);
  }
  if (schema.const !== undefined) return z.literal(schema.const);
  switch (schema.type) {
    case "string": {
      let string = z.string();
      if (schema.minLength !== undefined) string = string.min(schema.minLength);
      if (schema.maxLength !== undefined) string = string.max(schema.maxLength);
      if (schema.pattern !== undefined) string = string.regex(new RegExp(schema.pattern));
      return string;
    }
    case "boolean":
      return z.boolean();
    case "number":
    case "integer": {
      let number = schema.type === "integer" ? z.number().int() : z.number();
      if (schema.minimum !== undefined) number = number.min(schema.minimum);
      if (schema.maximum !== undefined) number = number.max(schema.maximum);
      return number;
    }
    case "array": {
      if (!schema.items) throw new Error(`${at}: an array without items`);
      let array = z.array(zodOf(schema.items, `${at}[]`));
      if (schema.minItems !== undefined) array = array.min(schema.minItems);
      if (schema.maxItems !== undefined) array = array.max(schema.maxItems);
      return array;
    }
    case "object":
      return zodObjectOf(schema, at);
    default:
      throw new Error(`${at}: a parameter type the tool validator cannot carry`);
  }
}

export function zodShapeOf(schema: JsonSchema, at = "parameters"): Record<string, z.ZodType> {
  const required = new Set(schema.required ?? []);
  return Object.fromEntries(
    Object.entries(schema.properties ?? {}).map(([name, property]) => {
      const base = zodOf(property, `${at}.${name}`);
      const optional = required.has(name) ? base : base.optional();
      return [
        name,
        property.description !== undefined ? optional.describe(property.description) : optional,
      ];
    }),
  );
}

function zodObjectOf(schema: JsonSchema, at: string): z.ZodObject {
  if (!schema.properties && !schema.patternProperties && schema.additionalProperties !== false)
    return z.object({}).passthrough();
  if (!schema.properties) throw new Error(`${at}: an object without declared fields`);
  const shape = zodShapeOf(schema, at);
  if (schema.additionalProperties === false) return z.strictObject(shape);
  const object = z.object(shape);
  return schema.additionalProperties === true ? object.passthrough() : object;
}

const schemaCache = new WeakMap<object, z.ZodObject>();

type ValidationTool = Pick<BoundTool, "parameters" | "validationFields">;

export function toolValidationSchema({
  parameters,
  validationFields,
}: ValidationTool): JsonSchema & { properties: Record<string, JsonSchema> } {
  const schema = validationFields
    ? { ...parameters, properties: { ...parameters.properties, ...validationFields } }
    : parameters;
  return schema as unknown as JsonSchema & { properties: Record<string, JsonSchema> };
}

function compiledSchemaOf(tool: ValidationTool): z.ZodObject {
  const key = tool.validationFields ? tool : tool.parameters;
  const cached = schemaCache.get(key);
  if (cached) return cached;
  const compiled = z.object(zodShapeOf(toolValidationSchema(tool)));
  schemaCache.set(key, compiled);
  return compiled;
}

/** The tool's own words for each refused top-level parameter that has some, once each. */
function hintsFor(hints: Readonly<Record<string, string>> | undefined, error: z.ZodError): string {
  if (!hints) return "";
  const refused = new Set(error.issues.map((issue) => issue.path[0]));
  return [...refused]
    .flatMap((name) =>
      typeof name === "string" && Object.hasOwn(hints, name) ? [` ${hints[name]}`] : [],
    )
    .join("");
}

function allowsNull(schema: JsonSchema): boolean {
  if (schema.type === "null") return true;
  if (Array.isArray(schema.type) && schema.type.includes("null")) return true;
  const members = schema.anyOf ?? schema.oneOf;
  return Boolean(members?.some((member) => member.type === "null"));
}

/**
 * Pi's coercion rules for loosely typed arguments, on every seat: `null` on an optional field is
 * left out, `"42"` becomes a number, `42` text, `"true"` a boolean, and a single item a list. Pi
 * applies them only to fields its served schema lists. `piToolOf` runs this on a failed call
 * before `validateToolArgs`, so a value Pi itself accepts is never reported as a fault alongside
 * real ones, and `openedField` runs it on a field no served schema lists. Pi also reads `null` as
 * the word "null" or 0 in a required field, 1 as `true` and 1.5 as 1; those stay refused by name,
 * since each is a guess at what the call left out.
 */
export function coerceLikePi(schema: JsonSchema, value: unknown): unknown {
  if (value === null || value === undefined) return value;
  const type = Array.isArray(schema.type)
    ? schema.type.find((entry) => entry !== "null")
    : schema.type;
  if (type === "object" && typeof value === "object" && !Array.isArray(value)) {
    const props = schema.properties;
    if (!props) return value;
    const required = new Set(schema.required ?? []);
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const prop = props[key];
      if (entry === null && prop && !required.has(key) && !allowsNull(prop)) continue;
      out[key] = prop ? coerceLikePi(prop, entry) : entry;
    }
    return out;
  }
  if (type === "array") {
    const list = Array.isArray(value) ? value : [value];
    return schema.items ? list.map((item) => coerceLikePi(schema.items as JsonSchema, item)) : list;
  }
  if (
    (type === "number" || type === "integer") &&
    typeof value === "string" &&
    value.trim() !== ""
  ) {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  if (type === "string" && typeof value === "number" && Number.isFinite(value))
    return String(value);
  if (type === "boolean" && typeof value === "string") {
    if (value === "true") return true;
    if (value === "false") return false;
  }
  return value;
}

/**
 * A tool field served as an open object because a guide spells its shape, checked against the
 * schema that owns the shape. It takes the loose values Pi would have converted had the field
 * been listed, and refuses the rest by name.
 */
export function openedField<T>(schema: z.ZodType<T>, raw: unknown, name: string): T {
  const shape = z.toJSONSchema(schema) as JsonSchema;
  return parseWithZodRefusal(schema, coerceLikePi(shape, raw), { prefix: name });
}

/**
 * Validate raw tool arguments against a bound tool's parameter schema using
 * `zodRefusal` so Claude, Pi and Antigravity seats all return the same
 * plain-English refusal with parameter paths, what came, and what passes,
 * followed by the tool's own words for each refused parameter that has them.
 */
export function validateToolArgs(
  tool: ValidationTool & Pick<BoundTool, "name" | "refusalHints">,
  rawArgs: unknown,
): { ok: true; data: Record<string, unknown> } | { ok: false; message: string } {
  const schema = compiledSchemaOf(tool);
  const parsed = schema.safeParse(rawArgs);
  if (parsed.success) return { ok: true, data: parsed.data };
  // i18n-exempt: tool schema refusal served only to the agent
  return {
    ok: false,
    message: `${tool.name} refused: ${zodRefusal(parsed.error, { input: rawArgs })}${hintsFor(tool.refusalHints, parsed.error)}`,
  };
}

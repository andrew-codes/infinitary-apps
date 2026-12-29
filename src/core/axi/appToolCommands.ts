import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { encode } from "@toon-format/toon";
import { AxiError } from "axi-sdk-js";
import { shapeAppToolAnswer } from "./appToolAnswers";
import {
  type AppToolTable,
  appCommandDescription,
  appToolCommandSpec,
  CREW_COMMAND_TABLE,
} from "./appToolRegistry";
import {
  type AxiArguments,
  type AxiCommand,
  type AxiFlagKind,
  quoteArgument,
  type TaskAxiCli,
} from "./cli";
import type { ChannelReply } from "./protocol";

/**
 * Schema-driven AXI bridge for the crew's app tools (INF-9584 part 1,
 * `command-bridge`). Runs in the isolated command process (`axiProcess.ts`)
 * with zero imports from the core tool implementations: AxiChannel passes the
 * serializable `{ name, description, parameters }` specs of the task's bound
 * tools, and every call forwards over IPC to the tool's own `run` on the host.
 */

export type JsonSchema = Record<string, unknown>;

export type BridgeToolSpec = {
  readonly name: string;
  readonly description: string;
  readonly parameters: JsonSchema;
};

export type AppToolOp = "app.call" | "app.home";

export type AppToolOpInput = {
  "app.call": { tool: string; params: Record<string, unknown> };
  "app.home": { command: string };
};

export type AppToolAnswer = {
  text?: string;
  data?: Record<string, unknown>;
  refused?: "refused" | "invalid";
};

export type AppToolReply = ChannelReply<AppToolAnswer>;

export type AppToolConnection = {
  call: <Op extends AppToolOp>(
    command: string,
    op: Op,
    input: AppToolOpInput[Op],
  ) => Promise<AppToolReply>;
};

/** The flag that takes a call's every field as one JSON object. */
const WHOLE_CALL_FLAG = "--input";

type FieldKind = "string" | "integer" | "number" | "boolean" | "scalar-array" | "json";

type FieldDescriptor = {
  readonly name: string;
  readonly kebab: string;
  readonly flag: string;
  readonly noFlag?: string;
  readonly fileFlag?: string;
  readonly jsonFlag?: string;
  readonly kind: FieldKind;
  readonly itemKind?: "string" | "integer" | "number" | "boolean";
  /** A list field that also takes one item by itself, such as `string | string[]`. */
  readonly oneOrMany?: boolean;
  readonly required: boolean;
  readonly schema: JsonSchema;
  readonly description?: string;
  /** The schema's own short label, which a template shows when the description is too long for it. */
  readonly title?: string;
  readonly values?: readonly string[];
  /** A small object's fields, each also taken as a flag of its own (`flatFields`). */
  readonly flat?: readonly FlatField[];
};

/** One field of a small object given as a flag of its own, such as `--check-back-minutes`. */
type FlatField = {
  readonly name: string;
  readonly flag: string;
  readonly kind: "string" | "integer" | "number" | "boolean";
  readonly required: boolean;
  readonly description?: string;
  readonly title?: string;
  readonly values?: readonly string[];
};

/**
 * The most fields an object may have and still take one flag per field. A session wrote
 * report's check_back as `--check-back-minutes` or sent JSON that did not parse (INF-9709's
 * alpha day); a bigger object, such as a story, is written as JSON.
 */
export const FLAT_OBJECT_MAX_FIELDS = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Converts `snake_case` and `camelCase` field names to `--kebab-case` flags. */
export function fieldToKebab(fieldName: string): string {
  return fieldName
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();
}

/** A field's flag. `--input` is the whole call's, so a field of that name is `--input-json`. */
export function fieldToFlag(fieldName: string): string {
  const flag = `--${fieldToKebab(fieldName)}`;
  return flag === WHOLE_CALL_FLAG ? `${flag}-json` : flag;
}

function scalarItemKind(
  schema: JsonSchema,
): "string" | "integer" | "number" | "boolean" | undefined {
  const type = schema.type;
  if (type === "string" || type === "integer" || type === "number" || type === "boolean")
    return type;
  return undefined;
}

function classifyField(schema: JsonSchema): {
  kind: FieldKind;
  itemKind?: "string" | "integer" | "number" | "boolean";
  oneOrMany?: boolean;
} {
  const type = schema.type;
  if (type === "boolean") return { kind: "boolean" };
  if (type === "integer") return { kind: "integer" };
  if (type === "number") return { kind: "number" };
  if (type === "string") return { kind: "string" };
  if (type === "array") {
    const items = isRecord(schema.items) ? schema.items : undefined;
    const item = items ? scalarItemKind(items) : undefined;
    if (item) return { kind: "scalar-array", itemKind: item };
    return { kind: "json" };
  }
  const members = unionMembers(schema);
  if (members?.length === 2) {
    const [one, many] = members.map(classifyField);
    if (many?.kind === "scalar-array" && many.itemKind === one?.kind)
      return { ...many, oneOrMany: true };
  }
  return { kind: "json" };
}

/** Whether a JSON field may also be plain text, such as `'low' | 'high' | null`. */
function takesPlainText(schema: JsonSchema): boolean {
  return (unionMembers(schema) ?? []).some((member) => member.type === "string");
}

function literalText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

function unionMembers(schema: JsonSchema): JsonSchema[] | undefined {
  const members = Array.isArray(schema.anyOf)
    ? schema.anyOf
    : Array.isArray(schema.oneOf)
      ? schema.oneOf
      : undefined;
  return members?.filter(isRecord);
}

/**
 * Every value a schema allows when it allows only listed ones: an enum, a
 * constant, or a union of those. A list's own values are its items'.
 */
export function allowedValues(schema: JsonSchema): string[] | undefined {
  if (Object.hasOwn(schema, "const")) return [literalText(schema.const)];
  if (Array.isArray(schema.enum)) return schema.enum.map(literalText);
  const members = unionMembers(schema);
  if (members && members.length > 0) {
    const each = members.map(allowedValues);
    if (each.every((values) => values !== undefined)) return each.flat() as string[];
    return undefined;
  }
  if (schema.type === "array" && isRecord(schema.items)) return allowedValues(schema.items);
  return undefined;
}

/** A schema's limits in words: a number's range, a length, an item count, a pattern. */
function limitWords(schema: JsonSchema): string[] {
  const words: string[] = [];
  const range = (low: unknown, high: unknown, unit: string): void => {
    const lo = typeof low === "number" ? low : undefined;
    const hi = typeof high === "number" ? high : undefined;
    // i18n-exempt: served to the crew in English
    if (lo !== undefined && hi !== undefined) words.push(`${unit}${lo} to ${hi}`);
    // i18n-exempt: served to the crew in English
    else if (lo !== undefined) words.push(`${unit}at least ${lo}`);
    // i18n-exempt: served to the crew in English
    else if (hi !== undefined) words.push(`${unit}at most ${hi}`);
  };
  range(schema.minimum, schema.maximum, "");
  // i18n-exempt: served to the crew in English
  if (typeof schema.exclusiveMinimum === "number") words.push(`above ${schema.exclusiveMinimum}`);
  // i18n-exempt: served to the crew in English
  if (typeof schema.exclusiveMaximum === "number") words.push(`below ${schema.exclusiveMaximum}`);
  // i18n-exempt: served to the crew in English
  range(schema.minLength, schema.maxLength, "length ");
  // i18n-exempt: served to the crew in English
  range(schema.minItems, schema.maxItems, "items ");
  // i18n-exempt: served to the crew in English
  if (typeof schema.pattern === "string") words.push(`matching ${schema.pattern}`);
  return words;
}

function shapeName(schema: JsonSchema): string {
  const members = unionMembers(schema);
  if (members && members.length > 0) return [...new Set(members.map(shapeName))].join(" or ");
  const type = schema.type;
  if (Array.isArray(type)) return type.map(String).join(" or ");
  if (type === "array") {
    const items = isRecord(schema.items) ? schema.items : undefined;
    if (!items) return "array";
    const item = shapeName(items);
    return item.includes(" ") ? `(${item})[]` : `${item}[]`;
  }
  if (typeof type === "string") return type;
  if (Object.hasOwn(schema, "const")) return typeof schema.const;
  return "any";
}

/** A flag's type as help writes it: `string`, `string[]`, `integer, 1 to 500`. */
function typeWords(schema: JsonSchema): string {
  const limits = limitWords(schema);
  const items =
    schema.type === "array" && isRecord(schema.items) ? limitWords(schema.items) : ([] as string[]);
  // i18n-exempt: served to the crew in English
  const itemWords = items.map((word) => `each ${word}`);
  return [shapeName(schema), ...limits, ...itemWords].join(", ");
}

function requiredNames(schema: JsonSchema): Set<string> {
  return new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((item): item is string => typeof item === "string")
      : [],
  );
}

function literalShape(value: unknown): string {
  return typeof value === "string" ? `'${value}'` : JSON.stringify(value);
}

function keyShape(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : `'${name}'`;
}

function listShape(item: string): string {
  const whole = item.startsWith("{") && item.endsWith("}");
  return whole || !/[| ]/.test(item) ? `${item}[]` : `(${item})[]`;
}

/**
 * A schema as one TypeScript-style type, every depth included: `a?: T` is
 * optional, `'x'|'y'` lists the allowed values, `T[]` is a list, and a limit
 * follows its type in brackets, such as `integer (1 to 500)`.
 */
export function shapeText(schema: JsonSchema): string {
  let base: string;
  const members = unionMembers(schema);
  if (Object.hasOwn(schema, "const")) base = literalShape(schema.const);
  else if (Array.isArray(schema.enum)) base = schema.enum.map(literalShape).join("|");
  else if (members && members.length > 0)
    base = members.map(shapeText).join(allowedValues(schema) ? "|" : " | ");
  else if (Array.isArray(schema.type)) base = schema.type.map(String).join(" | ");
  else if (schema.type === "array" && Array.isArray(schema.prefixItems))
    base = `[${schema.prefixItems.filter(isRecord).map(shapeText).join(", ")}]`;
  else if (schema.type === "array")
    base = listShape(isRecord(schema.items) ? shapeText(schema.items) : "any");
  else if (schema.type === "object" || isRecord(schema.properties)) {
    const required = requiredNames(schema);
    const parts = Object.entries(isRecord(schema.properties) ? schema.properties : {})
      .filter((entry): entry is [string, JsonSchema] => isRecord(entry[1]))
      .map(
        ([name, child]) => `${keyShape(name)}${required.has(name) ? "" : "?"}: ${shapeText(child)}`,
      );
    const values = [
      isRecord(schema.additionalProperties) ? schema.additionalProperties : undefined,
      ...(isRecord(schema.patternProperties)
        ? Object.values(schema.patternProperties).filter(isRecord)
        : []),
    ];
    for (const value of values) {
      // i18n-exempt: TypeScript notation served to the crew
      if (value && Object.keys(value).length > 0) parts.push(`[key: string]: ${shapeText(value)}`);
    }
    // Other keys pass through to the tool, which reads them by its description.
    // i18n-exempt: TypeScript notation served to the crew
    if (parts.length > 0 && schema.additionalProperties === true) parts.push("[key: string]: any");
    base = parts.length > 0 ? `{${parts.join("; ")}}` : "object";
  } else base = typeof schema.type === "string" ? schema.type : "any";
  const limits = limitWords(schema);
  return limits.length > 0 ? `${base} (${limits.join(", ")})` : base;
}

/**
 * Walks a JSON Schema recursively and collects every field's `description`
 * verbatim, matching `agyFieldGuide`'s path notation (`a.b`, `a[]`, `a|1`).
 */
export function collectFieldDescriptions(
  schema: JsonSchema,
  path = "",
  out: Array<{ path: string; description: string }> = [],
): Array<{ path: string; description: string }> {
  if (typeof schema.description === "string" && schema.description.length > 0 && path) {
    out.push({ path, description: schema.description });
  }
  for (const [key, value] of Object.entries(schema)) {
    if (key === "description") continue;
    if (
      (key === "properties" || key === "patternProperties" || key === "$defs") &&
      isRecord(value)
    ) {
      for (const [name, child] of Object.entries(value)) {
        if (!isRecord(child)) continue;
        const next =
          key === "properties"
            ? path
              ? `${path}.${name}`
              : name
            : key === "$defs"
              ? `#${name}`
              : `${path}.*`;
        collectFieldDescriptions(child, next, out);
      }
    } else if ((key === "anyOf" || key === "oneOf" || key === "allOf") && Array.isArray(value)) {
      value.forEach((member, index) => {
        if (isRecord(member)) collectFieldDescriptions(member, `${path}|${index + 1}`, out);
      });
    } else if (key === "prefixItems" && Array.isArray(value)) {
      value.forEach((member, index) => {
        if (isRecord(member)) collectFieldDescriptions(member, `${path}[${index}]`, out);
      });
    } else if (key === "items" && isRecord(value)) {
      collectFieldDescriptions(value, `${path}[]`, out);
    } else if (key === "additionalProperties" && isRecord(value)) {
      collectFieldDescriptions(value, `${path}.*`, out);
    }
  }
  return out;
}

/**
 * A small object field's fields as flags of their own, `--<field>-<key>`: an object of at most
 * `FLAT_OBJECT_MAX_FIELDS` named fields, each a plain value, whose flags are all free. Any other
 * field, or one whose flags would take another's name, takes JSON alone.
 */
function flatFields(
  kebab: string,
  schema: JsonSchema,
  takenFlags: ReadonlySet<string>,
): FlatField[] | undefined {
  if (schema.type !== "object" || !isRecord(schema.properties)) return undefined;
  if (isRecord(schema.additionalProperties) || isRecord(schema.patternProperties)) return undefined;
  const entries = Object.entries(schema.properties);
  if (entries.length === 0 || entries.length > FLAT_OBJECT_MAX_FIELDS) return undefined;
  const required = requiredNames(schema);
  const flat: FlatField[] = [];
  for (const [name, child] of entries) {
    if (!isRecord(child)) return undefined;
    const kind = scalarItemKind(child);
    if (!kind) return undefined;
    const flag = `--${kebab}-${fieldToKebab(name)}`;
    if (takenFlags.has(flag)) return undefined;
    const values = allowedValues(child);
    flat.push({
      name,
      flag,
      kind,
      required: required.has(name),
      ...(typeof child.description === "string" ? { description: child.description } : {}),
      ...(typeof child.title === "string" ? { title: child.title } : {}),
      ...(values ? { values } : {}),
    });
  }
  return flat;
}

function buildFieldDescriptors(parameters: JsonSchema, files = true): FieldDescriptor[] {
  const properties = isRecord(parameters.properties) ? parameters.properties : {};
  const requiredSet = new Set(
    Array.isArray(parameters.required)
      ? (parameters.required.filter((item) => typeof item === "string") as string[])
      : [],
  );
  const takenFlags = new Set<string>([WHOLE_CALL_FLAG]);
  const entries = Object.entries(properties).filter((entry): entry is [string, JsonSchema] =>
    isRecord(entry[1]),
  );
  for (const [name] of entries) {
    takenFlags.add(fieldToFlag(name));
  }
  const fields: FieldDescriptor[] = [];
  for (const [name, schema] of entries) {
    const kebab = fieldToKebab(name);
    const flag = fieldToFlag(name);
    const { kind, itemKind, oneOrMany } = classifyField(schema);
    const description = typeof schema.description === "string" ? schema.description : undefined;
    const title = typeof schema.title === "string" ? schema.title : undefined;
    const values = allowedValues(schema);
    let noFlag: string | undefined;
    let fileFlag: string | undefined;
    let jsonFlag: string | undefined;
    let flat: FlatField[] | undefined;
    if (kind === "json") {
      flat = flatFields(kebab, schema, takenFlags);
      for (const entry of flat ?? []) takenFlags.add(entry.flag);
    }
    if (kind === "boolean") {
      const candidate = `--no-${kebab}`;
      if (!takenFlags.has(candidate)) {
        takenFlags.add(candidate);
        noFlag = candidate;
      }
    } else if (kind === "string" || kind === "json" || kind === "scalar-array") {
      const candidateFile = `--${kebab}-file`;
      if (files && !takenFlags.has(candidateFile)) {
        takenFlags.add(candidateFile);
        fileFlag = candidateFile;
      }
      // Every list takes --<flag>-json, a list of objects too: help's forms
      // note names that form for any list (T[]), and crewmates reach for it.
      // The first mate, the seat without files, writes it for an object too.
      if (kind === "scalar-array" || (kind === "json" && (schema.type === "array" || !files))) {
        const candidateJson = `--${kebab}-json`;
        if (!takenFlags.has(candidateJson)) {
          takenFlags.add(candidateJson);
          jsonFlag = candidateJson;
        }
      }
    }
    fields.push({
      name,
      kebab,
      flag,
      ...(noFlag ? { noFlag } : {}),
      ...(fileFlag ? { fileFlag } : {}),
      ...(jsonFlag ? { jsonFlag } : {}),
      kind,
      ...(itemKind ? { itemKind } : {}),
      ...(oneOrMany ? { oneOrMany } : {}),
      required: requiredSet.has(name),
      schema,
      ...(description ? { description } : {}),
      ...(title ? { title } : {}),
      ...(values ? { values } : {}),
      ...(flat ? { flat } : {}),
    });
  }
  return fields;
}

/** The flag help and examples write a JSON field with: a list's is --<flag>-json. */
function shownJsonFlag(field: FieldDescriptor): string {
  return (field.schema.type === "array" ? field.jsonFlag : undefined) ?? field.flag;
}

function isJsonArrayText(raw: string): boolean {
  if (!raw.trimStart().startsWith("[")) return false;
  try {
    return Array.isArray(JSON.parse(raw));
  } catch {
    return false;
  }
}

/** The fields an object schema names, its union members' included. */
function namedFields(schema: JsonSchema): [string, JsonSchema][] {
  const own = isRecord(schema.properties)
    ? Object.entries(schema.properties).filter((entry): entry is [string, JsonSchema] =>
        isRecord(entry[1]),
      )
    : [];
  return [...own, ...(unionMembers(schema) ?? []).flatMap(namedFields)];
}

/**
 * The rule of a group's field `name`: its own description, or else its `name: rule` line in the
 * group's description, where a group often keeps its fields' rules.
 */
export function childRule(
  group: { description?: unknown; properties?: unknown } | undefined,
  name: string,
): string | undefined {
  const child = isRecord(group?.properties) ? group.properties[name] : undefined;
  if (isRecord(child) && typeof child.description === "string") return child.description;
  const label = `${name}: `;
  return typeof group?.description === "string"
    ? group.description
        .split("\n")
        .find((line) => line.startsWith(label))
        ?.slice(label.length)
    : undefined;
}

/**
 * The verb's field that holds a field named `key`, and the path to it inside that field, for a key
 * written at the top of a call that belongs a level or two down, as spawn's `runs_on_ask` belongs
 * in `shape`, or written as a small object's own flag, as report's `check-back-minutes`. A key two
 * fields hold is left unplaced, since naming one would guess.
 */
function nestedHome(
  fields: readonly FieldDescriptor[],
  key: string,
): { field: FieldDescriptor; path: string[]; rule?: string } | undefined {
  const found: { field: FieldDescriptor; path: string[]; rule?: string }[] = [];
  const spelled = (name: string) => name === key || fieldToKebab(name) === key;
  const place = (field: FieldDescriptor, group: JsonSchema, path: string[]) => {
    const rule = childRule(group, path.at(-1) ?? "");
    found.push({ field, path, ...(rule ? { rule } : {}) });
  };
  const search = (field: FieldDescriptor, schema: JsonSchema, path: string[], depth: number) => {
    for (const [name, child] of namedFields(schema)) {
      if (spelled(name)) place(field, schema, [...path, name]);
      else if (depth > 1) search(field, child, [...path, name], depth - 1);
    }
  };
  for (const field of fields) {
    search(field, field.schema, [], 2);
    for (const entry of field.flat ?? []) {
      const written = entry.flag.slice(2);
      if (key === written || key === written.replaceAll("-", "_"))
        place(field, field.schema, [entry.name]);
    }
  }
  const places = new Set(found.map(({ field, path }) => `${field.name}.${path.join(".")}`));
  return places.size === 1 ? found[0] : undefined;
}

/** `{"a":{"b":…}}` for the path `a.b`: where a value goes inside its field's object. */
function nestedExample(path: readonly string[]): string {
  return path.reduceRight((inner, name) => `{${JSON.stringify(name)}:${inner}}`, "…");
}

function invalid(message: string, help: string[]): never {
  throw new AxiError(message, "VALIDATION_ERROR", help);
}

/**
 * The one field a bare argument fills: a verb whose only required field is
 * a string takes that value without its flag, as `progress "Tests pass"`.
 */
function positionalField(fields: readonly FieldDescriptor[]): FieldDescriptor | undefined {
  const required = fields.filter((field) => field.required);
  return required.length === 1 && required[0]?.kind === "string" ? required[0] : undefined;
}

function flagLine(field: FieldDescriptor): string {
  const values = field.kind !== "json" ? field.values?.join("|") : undefined;
  const type = values
    ? field.kind === "scalar-array"
      ? `(${values})[]`
      : values
    : field.kind === "json"
      ? // i18n-exempt: served to the crew in English
        `JSON ${shapeName(field.schema)}`
      : typeWords(field.schema);
  // i18n-exempt: served to the crew in English
  const flat = field.flat ? ` (or ${field.flat.map((entry) => entry.flag).join(", ")})` : "";
  // i18n-exempt: served to the crew in English
  return `${field.flag} ${type}${flat}${field.required ? " (required)" : ""}`;
}

/**
 * Every flag of a verb with its type, required first, for a refused call:
 * the retry is written from the refusal, with no help read between.
 */
function verbFlagLines(fields: readonly FieldDescriptor[], files = true): string[] {
  const ordered = [...fields.filter((f) => f.required), ...fields.filter((f) => !f.required)];
  const lead = positionalField(fields);
  return [
    ...ordered.map(flagLine),
    // i18n-exempt: served to the crew in English
    ...(lead ? [`${lead.flag} may also be given as the one argument after the verb`] : []),
    // i18n-exempt: served to the crew in English
    files
      ? "--input <json|@file> takes the whole call as one JSON object; a list flag repeats, a JSON flag also takes @file"
      : "--input <json> takes the whole call as one JSON object; a list flag repeats",
  ];
}

function fieldHelpLines(
  field: Pick<FieldDescriptor, "name" | "flag" | "description">,
  flagLines: readonly string[],
): string[] {
  return [
    ...(field.description ? [`${field.flag} (${field.name}): ${field.description}`] : []),
    ...flagLines,
  ];
}

/**
 * A `--<flag>-json` value, read from its file when it is `@path` where the seat has files: help's
 * forms say a JSON flag takes @file, and sessions sent `--parts-json @parts.json` (INF-9709).
 * No JSON text starts with `@`, so the two readings never meet.
 */
function jsonFlagText(
  raw: string,
  files: boolean,
  cwd: string,
  flag: string,
  help: string[],
): string {
  return files && raw.startsWith("@") ? readUtf8File(raw.slice(1), cwd, flag, help) : raw;
}

function readUtf8File(rawPath: string, cwd: string, label: string, help: string[]): string {
  const target = isAbsolute(rawPath) ? rawPath : resolve(cwd || ".", rawPath);
  try {
    return readFileSync(target, "utf8");
  } catch {
    // i18n-exempt: served to the crew in English
    invalid(`Cannot read ${label} file: ${quoteArgument(rawPath)}`, help);
  }
}

function parseScalar(
  raw: string,
  kind: "string" | "integer" | "number" | "boolean",
  field: FieldDescriptor,
  help: string[],
): string | number | boolean {
  if (kind === "string") return raw;
  if (kind === "boolean") {
    if (raw === "true") return true;
    if (raw === "false") return false;
    invalid(
      // i18n-exempt: served to the crew in English
      `Invalid boolean for ${field.flag}: ${quoteArgument(raw)} (expected true or false)`,
      help,
    );
  }
  const trimmed = raw.trim();
  // i18n-exempt: served to the crew in English
  if (!trimmed) invalid(`Invalid ${kind} for ${field.flag}: empty value`, help);
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    // i18n-exempt: served to the crew in English
    invalid(`Invalid ${kind} for ${field.flag}: ${quoteArgument(raw)}`, help);
  }
  if (kind === "integer" && !Number.isInteger(parsed)) {
    // i18n-exempt: served to the crew in English
    invalid(`Invalid integer for ${field.flag}: ${quoteArgument(raw)}`, help);
  }
  return parsed;
}

/**
 * Parses CLI `AxiArguments` into the parameter object handed to the host,
 * where `validateToolArgs` runs the same schema check every runtime runs.
 *
 * That check drops a key it does not know, so a key of `--input` must be one
 * of the verb's fields, by its name or as its flag spells it (`user-words`
 * for `user_words`), and any other key refuses the call, naming where the key
 * belongs when it is a field inside one of the verb's fields. A model that
 * has read a verb's flags writes a whole call in their spelling, and without
 * this the call runs with those fields missing. On a verb with a JSON field
 * named input, an object naming none of the verb's fields is that field.
 */
export function parseAppToolParams(
  _commandName: string,
  verb: string,
  tool: BridgeToolSpec,
  args: AxiArguments,
  cwd: string,
  files = true,
): Record<string, unknown> {
  const fields = buildFieldDescriptors(tool.parameters, files);
  const flagLines = verbFlagLines(fields, files);
  const lead = positionalField(fields);
  const positional = lead && args.positional.length === 1 ? args.positional[0] : undefined;
  if (args.positional.length > 0 && positional === undefined) {
    const extra = args.positional[lead ? 1 : 0] ?? "";
    invalid(
      lead
        ? // i18n-exempt: served to the crew in English
          `${verb} takes at most one argument, its ${lead.flag}: unexpected ${quoteArgument(extra)}`
        : // i18n-exempt: served to the crew in English
          `${verb} takes flags rather than positional arguments: unexpected ${quoteArgument(extra)}`,
      flagLines,
    );
  }

  const params: Record<string, unknown> = Object.create(null);

  const input = args.flags[WHOLE_CALL_FLAG];
  if (typeof input === "string") {
    // A value starting with `{` or `[` is read as the call itself, never as a path:
    // a file whose name starts so is given as `@<file>` or `./<file>`.
    const inline = !files || /^\s*[{[]/.test(input);
    const path = input.startsWith("@") ? input.slice(1) : input;
    // i18n-exempt: served to the crew in English
    const source = inline ? "--input" : `--input file ${path}`;
    // i18n-exempt: served to the crew in English
    const shapeHelp = [
      files
        ? "Give --input one JSON object of the call's fields: inline, @file or a file path"
        : "Give --input one JSON object of the call's fields, inline",
      ...flagLines,
    ];
    const raw = inline ? input : readUtf8File(path, cwd, "--input", shapeHelp);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // i18n-exempt: served to the crew in English
      invalid(`${source} is not valid JSON`, shapeHelp);
    }
    if (!isRecord(parsed)) {
      // i18n-exempt: served to the crew in English
      invalid(`${source} must be one JSON object`, shapeHelp);
    }
    const inputField = fields.find((entry) => entry.name === "input" && entry.kind === "json");
    const knownKey = (k: string) =>
      fields.some((entry) => entry.name === k || entry.kebab === k || entry.flag === `--${k}`);
    const keys = Object.keys(parsed);
    // A model reads `--input` as the action's input on a verb with a field named
    // input, such as use-integration, far more often than as the whole call. An
    // object that names none of the verb's fields cannot be the whole call, so it
    // is that field's value; one naming any field stays the whole call.
    const asInputField =
      inputField !== undefined &&
      keys.length > 0 &&
      !keys.some(knownKey) &&
      !Object.hasOwn(args.flags, inputField.flag);
    if (asInputField) params[inputField.name] = parsed;
    const writtenAs = new Map<string, string>();
    for (const [k, v] of asInputField ? [] : Object.entries(parsed)) {
      if (v === undefined) continue;
      const field =
        fields.find((entry) => entry.name === k) ??
        fields.find((entry) => entry.kebab === k || entry.flag === `--${k}`);
      if (!field) {
        const home = nestedHome(fields, k);
        if (home) {
          const [first = "", ...rest] = home.path;
          const flat = home.field.flat?.find((entry) => entry.name === first);
          invalid(
            // i18n-exempt: served to the crew in English
            `${source} names ${quoteArgument(k)} at its top, but ${verb} takes it inside ${home.field.name}, as ${[home.field.name, ...home.path].join(".")}`,
            [
              // i18n-exempt: served to the crew in English
              `Give ${home.field.flag} '${nestedExample(home.path)}', or that object as --input's ${quoteArgument(home.field.name)}`,
              // i18n-exempt: served to the crew in English
              ...(flat && rest.length === 0 ? [`It also takes its own flag, ${flat.flag}`] : []),
              ...(home.rule ? [`${[home.field.name, ...home.path].join(".")}: ${home.rule}`] : []),
              ...flagLines,
            ],
          );
        }
        const inner = isRecord(v) ? Object.keys(v) : [];
        const atTop = inner.flatMap((name) =>
          fields.filter((entry) => entry.name === name || entry.kebab === name),
        );
        if (inner.length > 0 && atTop.length === inner.length)
          invalid(
            // i18n-exempt: served to the crew in English
            `${source} names ${quoteArgument(k)}, which is no field of ${verb}: ${verb} takes its fields at the top of the call, as ${atTop.map((entry) => entry.name).join(", ")}`,
            [
              // i18n-exempt: served to the crew in English
              `Give each beside the call's other fields, or as its flag: ${atTop.map((entry) => entry.flag).join(", ")}`,
              ...flagLines,
            ],
          );
        // i18n-exempt: served to the crew in English
        invalid(`${source} names ${quoteArgument(k)}, which is no field of ${verb}`, [
          "Name each field of --input as its flag below, without the leading dashes",
          ...flagLines,
        ]);
      }
      const first = writtenAs.get(field.name);
      if (first !== undefined) {
        invalid(
          // i18n-exempt: served to the first mate in English
          `${source} gives ${field.name} twice, as ${quoteArgument(first)} and ${quoteArgument(k)}`,
          shapeHelp,
        );
      }
      writtenAs.set(field.name, k);
      params[field.name] = v;
    }
  }

  for (const field of fields) {
    const help = fieldHelpLines(field, flagLines);
    const hasMain = Object.hasOwn(args.flags, field.flag);
    const hasNo = field.noFlag !== undefined && Object.hasOwn(args.flags, field.noFlag);
    const hasFile = field.fileFlag !== undefined && Object.hasOwn(args.flags, field.fileFlag);
    const hasJson = field.jsonFlag !== undefined && Object.hasOwn(args.flags, field.jsonFlag);

    if (field.kind === "boolean") {
      if (hasMain && hasNo) {
        // i18n-exempt: served to the crew in English
        invalid(`Cannot pass both ${field.flag} and ${field.noFlag}`, help);
      }
      if (hasMain) params[field.name] = args.flags[field.flag] !== false;
      else if (hasNo) params[field.name] = false;
      continue;
    }

    if (field.kind === "string") {
      if (hasMain && hasFile) {
        // i18n-exempt: served to the crew in English
        invalid(`Cannot pass both ${field.flag} and ${field.fileFlag}`, help);
      }
      if (field === lead && positional !== undefined && (hasMain || hasFile)) {
        // i18n-exempt: served to the crew in English
        invalid(`Give ${field.flag} once: as a flag or as the one argument, not both`, help);
      }
      if (field === lead && positional !== undefined) {
        params[field.name] = positional;
      } else if (hasMain) {
        params[field.name] = String(args.flags[field.flag]);
      } else if (hasFile && field.fileFlag) {
        const path = String(args.flags[field.fileFlag]);
        params[field.name] = readUtf8File(path, cwd, field.fileFlag, help);
      }
      continue;
    }

    if (field.kind === "integer" || field.kind === "number") {
      if (hasMain) {
        params[field.name] = parseScalar(String(args.flags[field.flag]), field.kind, field, help);
      }
      continue;
    }

    if (field.kind === "scalar-array") {
      const sources = Number(hasMain) + Number(hasJson) + Number(hasFile);
      if (sources > 1) {
        // i18n-exempt: served to the crew in English
        invalid(
          `Pass only one of ${field.flag}, ${field.jsonFlag ?? ""} or ${field.fileFlag ?? ""}`.replace(
            /\s+,/g,
            ",",
          ),
          help,
        );
      }
      if (hasMain) {
        const rawItems = args.flags[field.flag];
        const list = Array.isArray(rawItems) ? rawItems : [String(rawItems)];
        // One JSON array of strings given alone runs as the -json form: on the
        // second alpha day it was still 12 of Claude's 94 refusals (INF-14533).
        // Other arrays are refused, since reading them would guess the meaning:
        // non-string items, an array beside other items, a flag with no -json form.
        if (list.some(isJsonArrayText)) {
          const only = list.length === 1 ? (JSON.parse(String(list[0])) as unknown[]) : undefined;
          if (field.jsonFlag && only?.every((item) => typeof item === "string")) {
            params[field.name] = only;
            continue;
          }
          // i18n-exempt: served to the crew in English
          invalid(
            field.jsonFlag
              ? `${field.flag} takes one item each time it is given, or one JSON array of strings given alone: repeat ${field.flag} for each item, or give the array to ${field.jsonFlag}`
              : `${field.flag} takes one item each time it is given, not a JSON array: repeat ${field.flag} for each item`,
            help,
          );
        }
        const items = list.map((item) =>
          parseScalar(item, field.itemKind ?? "string", field, help),
        );
        params[field.name] = field.oneOrMany && items.length === 1 ? items[0] : items;
      } else if (hasJson && field.jsonFlag) {
        const raw = jsonFlagText(
          String(args.flags[field.jsonFlag]),
          files,
          cwd,
          field.jsonFlag,
          help,
        );
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          // i18n-exempt: served to the crew in English
          invalid(`Invalid JSON for ${field.jsonFlag}`, help);
        }
        params[field.name] = parsed;
      } else if (hasFile && field.fileFlag) {
        const path = String(args.flags[field.fileFlag]);
        const raw = readUtf8File(path, cwd, field.fileFlag, help);
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          // i18n-exempt: served to the crew in English
          invalid(`Invalid JSON in ${field.fileFlag} file: ${path}`, help);
        }
        params[field.name] = parsed;
      }
      continue;
    }

    // Object or array-of-objects: accepts inline JSON, @file and --<flag>-file
    // where the seat has files, and --<flag>-json where it takes one; a small object also takes
    // one flag per field, all of which together are one form.
    const flatGiven = (field.flat ?? []).filter((entry) => Object.hasOwn(args.flags, entry.flag));
    const hasFlat = flatGiven.length > 0;
    if (Number(hasMain) + Number(hasJson) + Number(hasFile) + Number(hasFlat) > 1) {
      const flatFlags = field.flat?.map((entry) => entry.flag).join(" with ");
      // i18n-exempt: served to the crew in English
      invalid(
        `Pass only one of ${[field.flag, field.jsonFlag, field.fileFlag, flatFlags].filter(Boolean).join(", ")}`,
        help,
      );
    }
    if (hasFlat) {
      const value: Record<string, unknown> = {};
      for (const entry of flatGiven) {
        const raw = args.flags[entry.flag];
        value[entry.name] =
          entry.kind === "boolean"
            ? raw !== false && raw !== "false"
            : parseScalar(String(raw), entry.kind, { ...field, flag: entry.flag }, help);
      }
      params[field.name] = value;
    } else if (hasJson && field.jsonFlag) {
      const raw = jsonFlagText(
        String(args.flags[field.jsonFlag]),
        files,
        cwd,
        field.jsonFlag,
        help,
      );
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        // i18n-exempt: served to the crew in English
        invalid(`Invalid JSON for ${field.jsonFlag}`, help);
      }
      params[field.name] = parsed;
    } else if (hasMain) {
      const raw = String(args.flags[field.flag]);
      const jsonText =
        files && raw.startsWith("@") ? readUtf8File(raw.slice(1), cwd, field.flag, help) : raw;
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        // i18n-exempt: served to the crew in English
        if (!takesPlainText(field.schema)) invalid(`Invalid JSON for ${field.flag}`, help);
        parsed = jsonText;
      }
      params[field.name] = parsed;
    } else if (hasFile && field.fileFlag) {
      const path = String(args.flags[field.fileFlag]);
      const jsonText = readUtf8File(path, cwd, field.fileFlag, help);
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        // i18n-exempt: served to the crew in English
        invalid(`Invalid JSON in ${field.fileFlag} file: ${path}`, help);
      }
      params[field.name] = parsed;
    }
  }

  // Fail fast with field help when a required top-level flag is absent; the
  // host runs `validateToolArgs` for full schema validation (pattern, length,
  // item-count, enum, and nested shapes).
  for (const field of fields) {
    if (field.required && params[field.name] === undefined) {
      // i18n-exempt: served to the crew in English
      invalid(
        `Missing required field "${field.name}" (${field.flag})`,
        fieldHelpLines(field, flagLines),
      );
    }
  }

  return { ...params };
}

export type AnswerShapeContext = {
  readonly toolName: string;
  readonly params: Record<string, unknown>;
  /** The verb's flag lines a call the tool's schema refused carries. */
  readonly refusalHelp?: readonly string[];
};

function encodeWithHelp(data: Record<string, unknown>, help: string[]): string {
  if (Object.hasOwn(data, "help") || help.length === 0) {
    return help.length > 0 ? `${encode(data)}\n${encode({ help })}\n` : `${encode(data)}\n`;
  }
  return `${encode({ ...data, help })}\n`;
}

function answerOutput(
  commandName: string,
  verb: string,
  answer: AppToolAnswer,
  help: string[],
  context?: AnswerShapeContext,
): string {
  if (answer.data) {
    return encodeWithHelp(answer.data, help);
  }
  const text = answer.text ?? "";
  if (appToolCommandSpec(commandName)?.verbs.find((entry) => entry.verb === verb)?.answersProse)
    return `${text}\n`;
  if (context) {
    const shaped = shapeAppToolAnswer(commandName, verb, context.toolName, context.params, text);
    return encodeWithHelp(shaped.data, shaped.help);
  }
  if (text.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (isRecord(parsed)) {
        return encodeWithHelp(parsed, help);
      }
      return `${encode({ result: parsed, ...(help.length > 0 ? { help } : {}) })}\n`;
    } catch {
      // Plain prose answer: wrap in TOON `result` beside help lines.
    }
  }
  return `${encode({ result: text || "ok", ...(help.length > 0 ? { help } : {}) })}\n`;
}

function refusal(answer: AppToolAnswer, lead = "", refusalHelp: readonly string[] = []): never {
  const malformed = answer.refused === "invalid";
  // i18n-exempt: served to the crew in English
  throw new AxiError(
    `${lead}${answer.text ?? "Refused."}`,
    malformed ? "VALIDATION_ERROR" : "REFUSED",
    malformed ? [...refusalHelp] : [],
  );
}

/** Formats an `AppToolReply` as TOON with help lines, or throws an AxiError on refusal/busy. */
export function renderAppToolReply(
  commandName: string,
  verb: string,
  reply: AppToolReply,
  help: string[],
  context?: AnswerShapeContext,
): string {
  switch (reply.kind) {
    case "answer":
      if (reply.answer.refused) refusal(reply.answer, "", context?.refusalHelp);
      return answerOutput(commandName, verb, reply.answer, help, context);
    case "running":
      // i18n-exempt: served to the crew in English
      return `${encode({
        running: verb,
        note: `The command is still answering past this shell's time limit; its answer is kept for your next \`${commandName}\` command.`,
        help: [
          `Run \`${commandName}\` to read its answer once it finishes`,
          `Never run ${verb} again for it: that would do it twice`,
        ],
      })}\n`;
    case "earlier": {
      // i18n-exempt: served to the crew in English
      const lead = `Your earlier ${reply.command} finished, so this ${verb} was not run; run it again if you still need it`;
      if (reply.answer.refused) refusal(reply.answer, `${lead}: `);
      const earlierTool = appToolCommandSpec(commandName)?.verbs.find(
        (v) => v.verb === reply.command,
      )?.tool;
      const earlierContext = earlierTool ? { toolName: earlierTool, params: {} } : undefined;
      return `${encode({ earlier: lead })}\n${answerOutput(commandName, reply.command, reply.answer, help, earlierContext)}`;
    }
    case "busy":
      // i18n-exempt: served to the crew in English
      throw new AxiError(
        `Your earlier ${reply.command} is still running, so this command was not run`,
        "BUSY",
        [`Run \`${commandName}\` to read the earlier answer once it finishes, then run this again`],
      );
  }
}

function usageForVerb(verb: string, fields: readonly FieldDescriptor[], files: boolean): string {
  const json = files ? "<json|@file>" : "<json>";
  const parts = [verb];
  for (const field of fields) {
    if (!field.required) continue;
    const token =
      field.kind === "boolean"
        ? field.flag
        : field.kind === "json"
          ? `${field.flag} ${json}`
          : `${field.flag} <${field.name}>`;
    parts.push(token);
  }
  if (fields.some((f) => !f.required)) parts.push("[options]");
  // i18n-exempt: served to the crew in English
  parts.push(`[--input ${json}]`);
  return parts.join(" ");
}

/**
 * A verb's call template for the prompt: the command, the verb and each
 * required flag with a placeholder, then each optional field the verb's entry
 * `shows`, the form a first call is written in without a help read, and after
 * them, in brackets, each it `showsWhenNeeded`. A text placeholder sits in double quotes,
 * as the shell needs for words with spaces (`templatePlaceholder`);
 * a field with allowed values names them. A shown JSON field gives its JSON
 * flag and its shape as help writes it, up to `TEMPLATE_SHAPE_MAX`; a shown
 * small object its flag per field; a shown switch its bare flag; and a shown
 * list its flag twice, since a session that copies the template has no help
 * read to learn any of these forms from. A seat without `files` is offered no
 * file form in its template, as in its help. A name `field.key` shows a JSON object's own field: an
 * object whose whole shape is past the cap shows those of its fields, then `...` for the rest, since
 * a first mate shown only `--shape <json>` gave shape's review_of and runs_on_ask at the call's top.
 */
export function verbCallTemplate(
  commandName: string,
  verb: string,
  parameters: JsonSchema,
  shows: readonly string[] = [],
  showsWhenNeeded: readonly string[] = [],
  files = true,
  dropped?: TemplateDrop[],
): string {
  const parts = [commandName, verb];
  const collect =
    dropped &&
    ((drop: Omit<TemplateDrop, "command" | "verb">) =>
      dropped.push({ command: commandName, verb, ...drop }));
  const bracketed: string[] = [];
  // A shown field the schema lacks is left out: the next-call fork reads a recorded session's own
  // version of each tool, which may predate the field.
  for (const field of buildFieldDescriptors(parameters, files)) {
    const inside = (names: readonly string[]) =>
      names
        .filter((name) => name.startsWith(`${field.name}.`))
        .map((name) => name.slice(field.name.length + 1));
    const keys = [...inside(shows), ...inside(showsWhenNeeded)];
    const always = shows.includes(field.name) || inside(shows).length > 0;
    const needed =
      !field.required &&
      !always &&
      (showsWhenNeeded.includes(field.name) || inside(showsWhenNeeded).length > 0);
    const shown = !field.required && (needed || always);
    if (!field.required && !shown) continue;
    const flags: string[] = [];
    if (shown && field.flat) {
      // A small object shows its flag per field, which needs no JSON quoting in the shell.
      for (const entry of field.flat)
        flags.push(`${entry.flag} ${templatePlaceholder(entry, true, collect)}`);
    } else if (shown && field.kind === "json") {
      const shape = shapeText(field.schema);
      // A shape past the cap, such as a story's or a card action's, is help's to give whole.
      // Past the cap the field's own flag with the JSON placeholder, as usage writes a JSON field,
      // unless the entry names some of the object's fields: then its JSON flag with those and `...`.
      const some =
        shape.length > TEMPLATE_SHAPE_MAX ? someFieldsShape(field.schema, keys) : undefined;
      flags.push(
        shape.length <= TEMPLATE_SHAPE_MAX
          ? `${field.jsonFlag ?? field.flag} <${shape}>`
          : some
            ? `${field.jsonFlag ?? field.flag} <${some}>`
            : `${field.flag} ${templatePlaceholder(field, files, collect)}`,
      );
    } else if (shown && field.kind === "boolean") {
      flags.push(field.flag);
    } else {
      const placeholder = templatePlaceholder(field, files, collect);
      flags.push(`${field.flag} ${placeholder}`);
      // A shown list gives its flag twice, as help's flag forms say to repeat it once per item, so a
      // session copying the template sends two items as two flags, not as one joined value.
      if (shown && field.kind === "scalar-array") flags.push(`${field.flag} ${placeholder}`);
    }
    // Brackets mark a flag passed only when it applies: shown bare, a session sent report's
    // needs_firstmate as a switch with no value and sent the whole report again (INF-13677).
    if (needed) bracketed.push(`[${flags.join(" ")}]`);
    else parts.push(flags.join(" "));
  }
  // Flags passed only when they apply follow the ones every call sends.
  return [...parts, ...bracketed].join(" ");
}

/**
 * An object's shape with only its fields named in `keys`, in the schema's order, and `...` for the
 * fields it leaves out; nothing when it names none of the object's fields.
 */
function someFieldsShape(schema: JsonSchema, keys: readonly string[]): string | undefined {
  if (!isRecord(schema.properties)) return undefined;
  const properties = Object.fromEntries(
    Object.entries(schema.properties).filter(([name]) => keys.includes(name)),
  );
  if (Object.keys(properties).length === 0) return undefined;
  const required = requiredNames(schema);
  const some = shapeText({
    type: "object",
    properties,
    required: Object.keys(properties).filter((name) => required.has(name)),
  });
  // i18n-exempt: TypeScript-style notation served to the crew
  return `${some.slice(0, -1)}; ...}`;
}

/**
 * The flag a rule about a whole field is written beside, or nothing for a field the schema lacks:
 * the one `verbCallTemplate` writes the field with, except a list of single values, which takes the
 * whole list only as JSON. Under "--blocked-by: Required for when-ready; [] declares none." a first
 * mate wrote `--blocked-by '[]'`, which the list flag refuses.
 */
export function ruleFlag(parameters: JsonSchema, name: string, files = true): string | undefined {
  const field = buildFieldDescriptors(parameters, files).find((entry) => entry.name === name);
  if (!field) return undefined;
  if (field.kind === "scalar-array") return field.jsonFlag ?? field.flag;
  if (field.kind === "json" && !field.flat && shapeText(field.schema).length <= TEMPLATE_SHAPE_MAX)
    return field.jsonFlag ?? field.flag;
  return field.flag;
}

/**
 * The longest field description, or list of allowed values, a template shows as its placeholder; a
 * longer one is the field's name, so a template stays one short line (INF-13677). The first mate's
 * settings change takes more than a hundred actions, some 2,000 characters every request would
 * carry.
 */
export const TEMPLATE_PLACEHOLDER_MAX = 64;

/** A shown field whose description a template left out for its bare name, and that description's length. */
export type TemplateDrop = { command: string; verb: string; field: string; length: number };

/**
 * The longest JSON shape a template shows; a longer one is `<json|@file>`, so one rarely passed
 * field, such as merge-card's story, does not lengthen every turn's prompt by its whole schema.
 */
export const TEMPLATE_SHAPE_MAX = 200;

/**
 * A flag's placeholder in a call template. A field with allowed values names them when they fit in
 * `TEMPLATE_PLACEHOLDER_MAX` characters. A text or number placeholder is the field's own
 * description, word for word, when it fits in `TEMPLATE_PLACEHOLDER_MAX` characters and has no
 * character the double-quoted shell word or the angle brackets around it would change; otherwise
 * the field's schema title when that fits, or else the field's name. A tools session reads that
 * description in the schema, and a commands session shown only `<text>` wrote progress's first note
 * at three times the tools length (INF-13677); shown `<origin>`, a Pi first mate named a card the
 * captain had replied under, which origin refuses (INF-16711).
 */
function templatePlaceholder(
  field: Pick<FieldDescriptor, "kind" | "name" | "description" | "title" | "values">,
  files = true,
  dropped?: (drop: Omit<TemplateDrop, "command" | "verb">) => void,
): string {
  if (field.kind === "boolean") return "<true|false>";
  const values = field.kind !== "json" ? field.values?.join("|") : undefined;
  if (values && values.length <= TEMPLATE_PLACEHOLDER_MAX) return `<${values}>`;
  if (field.kind === "json") return files ? "<json|@file>" : "<json>";
  const fits = (text: string | undefined): text is string =>
    !!text && text.length <= TEMPLATE_PLACEHOLDER_MAX && !/["<>$`\\\n\r]/.test(text);
  const description = field.description?.trim();
  const title = field.title?.trim();
  const words = fits(description) ? description : fits(title) ? title : field.name;
  if (description && words === field.name)
    dropped?.({ field: field.name, length: description.length });
  return field.kind === "string" || field.kind === "scalar-array" ? `"<${words}>"` : `<${words}>`;
}

/** How each kind of flag is written, said once in a verb's help answer. */
// i18n-exempt: served to the crew in English
export const APP_TOOL_FLAG_FORMS = {
  boolean: "--flag, --flag true, --flag=false, or --no-flag for false",
  list: "repeat the flag once per item, or give --flag-json a JSON array",
  json: "inline JSON, @file, or --flag-file with a path",
  input:
    "--input takes the whole call as one JSON object of its fields: inline, @file or a file path; a flag beside it replaces that field",
  shape:
    "a JSON flag's whole type, TypeScript style: a?: optional, 'x'|'y' the allowed values, T[] a list",
  fields:
    "what a field inside a JSON flag means: a[] is each item of list a, a|1 the first shape a may take",
} as const;

type FlagForm = keyof typeof APP_TOOL_FLAG_FORMS;

/** The forms whose words name a file, as a seat with no file access reads them. */
// i18n-exempt: served to the first mate in English
const FLAG_FORMS_WITHOUT_FILES: Partial<Record<FlagForm, string>> = {
  json: "inline JSON",
  input:
    "--input takes the whole call as one inline JSON object of its fields; a flag beside it replaces that field",
};

/**
 * A description's first sentence, cut from its own text and never reworded:
 * up to the first `.`, `!` or `?` followed by a space, or up to a line break,
 * as the served-sentence check splits them. A sentence here may open with a
 * field's name in lower case (`mark is the newest...`). An ellipsis ends
 * none, nor does a mark before an opening bracket, as in `repo? (project`.
 * Nor does the stop of `e.g.` or `i.e.`, which the served-sentence check
 * does split at: a description that opens with an example keeps it.
 */
export function firstSentence(text: string): string {
  const end = /(?<=[^.][.!?])(?<!\b(?:e\.g|i\.e)\.)\s+(?=[^\s(])|\n/i.exec(text);
  return (end ? text.slice(0, end.index) : text).trim();
}

/** A flag's type in a help row: its allowed values, its JSON shape, or its type with limits. */
function helpType(field: FieldDescriptor): string {
  if (field.kind === "json") return shapeText(field.schema);
  const values = field.values?.join("|");
  if (values) return field.kind === "scalar-array" ? `(${values})[]` : values;
  return typeWords(field.schema);
}

/**
 * The flag forms a verb's own flags use, said once in its help. Whole help
 * adds how `--input` reads, which concise help's usage line names, and how
 * to read a shape and a nested field's path.
 */
function verbForms(
  fields: readonly FieldDescriptor[],
  nested: boolean,
  full: boolean,
  files: boolean,
): Record<string, string> {
  const used = new Set<FlagForm>(full ? ["input"] : []);
  for (const field of fields) {
    if (field.kind === "boolean") used.add("boolean");
    if (field.kind === "scalar-array" || field.schema.type === "array") used.add("list");
    if (field.kind === "json") used.add("json");
    if (field.kind === "json" && full) used.add("shape");
  }
  if (nested && full) used.add("fields");
  const forms: Record<string, string> = {};
  for (const [form, words] of Object.entries(APP_TOOL_FLAG_FORMS))
    if (used.has(form as FlagForm))
      forms[form] = (files ? undefined : FLAG_FORMS_WITHOUT_FILES[form as FlagForm]) ?? words;
  const small = fields.find((field) => field.flat?.[0]);
  const example = small?.flat?.[0];
  if (small && example)
    // i18n-exempt: served to the crew in English
    forms.flat = `a small object's fields also take a flag each, ${small.flag}-<field>, such as ${example.flag}, in place of its JSON`;
  return forms;
}

/**
 * How deep a value nests: 0 for a scalar, one more than its deepest member
 * for an object or a list. An example writes a value inline up to a list of
 * flat objects (2) and reads a deeper one, such as a story, from a file.
 */
function depth(value: unknown): number {
  if (value === null || typeof value !== "object") return 0;
  return 1 + Math.max(0, ...Object.values(value).map(depth));
}

/** A schema's least value as an example writes it: required keys only, one item a list. */
function exampleValue(schema: JsonSchema, name: string): unknown {
  if (Object.hasOwn(schema, "const")) return schema.const;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return schema.examples[0];
  const members = unionMembers(schema);
  if (members?.[0]) return exampleValue(members[0], name);
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (type === "array") return [exampleValue(isRecord(schema.items) ? schema.items : {}, name)];
  if (type === "object" || isRecord(schema.properties)) {
    const required = requiredNames(schema);
    const entries = Object.entries(isRecord(schema.properties) ? schema.properties : {}).filter(
      (entry): entry is [string, JsonSchema] => isRecord(entry[1]) && required.has(entry[0]),
    );
    return Object.fromEntries(entries.map(([key, child]) => [key, exampleValue(child, key)]));
  }
  if (type === "integer" || type === "number")
    return typeof schema.minimum === "number" ? schema.minimum : 1;
  if (type === "boolean") return true;
  return `<${name}>`;
}

/** A value as a shell argument: a placeholder or JSON in single quotes, a number bare. */
function exampleArgument(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return /^[\w.@/-]+$/.test(text) ? text : `'${text}'`;
}

/** One flag as an example writes it, in the form its kind takes. */
function exampleFlag(field: FieldDescriptor, files: boolean): string {
  if (field.kind === "boolean") return field.flag;
  const value = exampleValue(field.schema, field.name);
  if (field.kind === "json") {
    if (files && depth(value) > 2) return `${field.flag} @${field.kebab}.json`;
    return `${shownJsonFlag(field)} ${exampleArgument(value)}`;
  }
  return `${field.flag} ${exampleArgument(Array.isArray(value) ? value[0] : value)}`;
}

/** An example's value shows a shape: neither `{}` nor `[{}]`, as a free-form object gives. */
function telling(field: FieldDescriptor): boolean {
  return !/^\[?\{\}\]?$/.test(JSON.stringify(exampleValue(field.schema, field.name)));
}

/**
 * Two or three calls built from the verb's schema: its one required text as
 * the bare argument where it takes one, its required flags with one optional
 * flag (a list or JSON one first, whose form differs; none for the seat
 * without files when a flag is required), and, where those
 * make one call, the call as one `--input` object, from a file when long.
 */
function verbExamples(
  commandName: string,
  verb: string,
  fields: readonly FieldDescriptor[],
  files: boolean,
): string[] {
  const flagOf = (field: FieldDescriptor) => exampleFlag(field, files);
  const head = `${commandName} ${verb}`;
  const required = fields.filter((field) => field.required);
  const optional = fields.filter((field) => !field.required);
  const lead = positionalField(fields);
  const flagged = [head, ...required.map(flagOf)].join(" ");
  // The seat without files gets no optional flag in an example where required ones make a call:
  // its optional fields are routing facts, such as the card and message a steer answers, which a
  // copied example would assert without holding.
  const extra =
    !files && required.length > 0
      ? undefined
      : (optional.find(
          (field) => (field.kind === "json" || field.kind === "scalar-array") && telling(field),
        ) ??
        optional.find((field) => field.kind === "boolean") ??
        optional[0]);
  const examples = [
    lead ? `${head} ${exampleArgument(exampleValue(lead.schema, lead.name))}` : flagged,
    ...(extra ? [`${flagged} ${flagOf(extra)}`] : lead ? [flagged] : []),
  ];
  const inputFields = required.length > 0 ? required : extra ? [extra] : [];
  const call = Object.fromEntries(
    inputFields.map((field) => [field.name, exampleValue(field.schema, field.name)]),
  );
  if (examples.length < 2)
    examples.push(
      `${head} --input ${files && depth(call) > 2 ? "@call.json" : `'${JSON.stringify(call)}'`}`,
    );
  return examples;
}

/**
 * A verb's help, concise or whole. Concise: every flag with its type or JSON
 * shape, whether it is required and its allowed values, required first; the
 * first sentence of the tool's description and of each field's; the forms
 * its flags use and a few examples; and `--full` named at its end when a
 * description was cut, with the way to one option's help where the seat has it. Whole (`--full`): the same rows with every
 * description word for word.
 */
function verbHelpAnswer(
  commandName: string,
  verb: string,
  tool: BridgeToolSpec,
  fields: readonly FieldDescriptor[],
  files: boolean,
  optionHelp = false,
): (full: boolean) => Record<string, unknown> {
  const nested = collectFieldDescriptions(tool.parameters).filter(
    (entry) => entry.path.includes(".") || entry.path.includes("[") || entry.path.includes("|"),
  );
  const examples = verbExamples(commandName, verb, fields, files);
  const required = fields.filter((field) => field.required);
  const optional = fields.filter((field) => !field.required);
  return (full) => {
    let cut = false;
    const words = (text: string): string => {
      if (full) return text;
      const first = firstSentence(text);
      if (first !== text) cut = true;
      return first;
    };
    const rows = (list: readonly FieldDescriptor[]) =>
      list.map((field) => ({
        flag: field.flag,
        type: helpType(field),
        description: field.description ? words(field.description) : "",
      }));
    const answer: Record<string, unknown> = {
      description: words(tool.description),
      ...(required.length > 0 ? { required: rows(required) } : {}),
      ...(optional.length > 0 ? { optional: rows(optional) } : {}),
      ...(nested.length > 0
        ? {
            fields: nested.map(({ path, description }) => ({
              path,
              description: words(description),
            })),
          }
        : {}),
      forms: verbForms(fields, nested.length > 0, full, files),
      examples,
    };
    // i18n-exempt: served to the crew in English
    if (cut)
      answer.help = [
        `Run \`${commandName} ${verb} --help --full\` for every word`,
        ...(optionHelp ? [`Run \`${commandName} ${verb} --help <option>\` for one option's`] : []),
      ];
    return answer;
  };
}

/**
 * The words of a help call that may name options: those after `--help`, and those before it when
 * none of them is a flag, as in `update hold --help`. A flag before `--help` belongs to a call its
 * writer had begun, which asks for the whole help.
 */
function askedWords(words: readonly string[]): string[] {
  const at = words.indexOf("--help");
  const before = words.slice(0, at < 0 ? words.length : at);
  const after = at < 0 ? [] : words.slice(at + 1);
  return [...(before.some((word) => word.startsWith("-")) ? [] : before), ...after].filter(
    (word) => word !== "--help" && word !== "--full",
  );
}

/** How a model points at an option in a help call: `--field hold`, `--option hold`. */
const OPTION_POINTERS = new Set(["field", "flag", "option"]);

/**
 * A verb's help for the options a help call names, by flag or by field name, a key inside a JSON
 * flag naming that flag: each one's type and every word of its description and of its own fields'. It names
 * the verb's other options and the whole help, and answers nothing when no word names an option, so
 * the call gets the whole help.
 */
function verbOptionHelp(
  commandName: string,
  verb: string,
  tool: BridgeToolSpec,
  fields: readonly FieldDescriptor[],
  files: boolean,
): (words: readonly string[]) => Record<string, unknown> | undefined {
  return (words) => {
    const asked = new Set<FieldDescriptor>();
    const unknown: string[] = [];
    const spoken = askedWords(words).map((word) => {
      const names = word
        .split("=")
        .map((part) => part.replace(/^-+/, "").replaceAll("_", "-"))
        .filter((part) => /^[a-z][a-z0-9-]*$/i.test(part));
      const found = names.flatMap(
        (name) =>
          fields.find((entry) => ownsFlag(entry, `--${name}`)) ??
          nestedHome(fields, name)?.field ??
          [],
      );
      return { word, name: names[0], found };
    });
    for (const [at, { word, name, found }] of spoken.entries()) {
      const pointer = name !== undefined && OPTION_POINTERS.has(name);
      // `tasks` has a --field of its own, and `--field project` still asks for --project.
      if (pointer && (spoken[at + 1]?.found.length ?? 0) > 0) continue;
      for (const field of found) asked.add(field);
      const before = spoken[at - 1];
      const value =
        before?.word.startsWith("--") && before.found.length > 0 && !word.startsWith("-");
      if (found.length === 0 && name && !pointer && !value) unknown.push(word);
    }
    if (asked.size === 0) return undefined;
    const nested = collectFieldDescriptions(tool.parameters).filter(({ path }) =>
      [...asked].some(({ name }) =>
        [".", "[", "|"].some((mark) => path.startsWith(`${name}${mark}`)),
      ),
    );
    const { input: _input, ...forms } = verbForms([...asked], nested.length > 0, true, files);
    const others = fields.filter((field) => !asked.has(field)).map((field) => field.flag);
    // i18n-exempt: served to the first mate in English
    return {
      options: [...asked].map((field) => ({
        flag: field.flag,
        required: field.required,
        type: helpType(field),
        description: field.description ?? "",
      })),
      ...(nested.length > 0 ? { fields: nested } : {}),
      ...(Object.keys(forms).length > 0 ? { forms } : {}),
      ...(unknown.length > 0 ? { not_options: unknown.join(" ") } : {}),
      ...(others.length > 0 ? { other_options: others.join(" ") } : {}),
      help: [`Run \`${commandName} ${verb} --help --full\` for ${verb}'s whole help`],
    };
  };
}

/** Whether `flag` is one the field is given with, in any of its forms. */
function ownsFlag(field: FieldDescriptor, flag: string): boolean {
  return [
    field.flag,
    `--${field.kebab}`,
    field.noFlag,
    field.fileFlag,
    field.jsonFlag,
    ...(field.flat ?? []).map((entry) => entry.flag),
  ].includes(flag);
}

function buildVerbCommand(
  commandName: string,
  verb: string,
  tool: BridgeToolSpec,
  cwd: string,
  { files, optionHelp }: AppToolTable,
): AxiCommand<AppToolConnection> {
  const fields = buildFieldDescriptors(tool.parameters, files);
  const flags: Record<string, AxiFlagKind> = { [WHOLE_CALL_FLAG]: "value" };
  const flagHelp: Record<string, string> = {
    // i18n-exempt: served to the crew in English
    [WHOLE_CALL_FLAG]: files
      ? "The whole call's parameters as one JSON object: inline, @file or a file path."
      : "The whole call's parameters as one inline JSON object.",
  };

  for (const field of fields) {
    flags[field.flag] =
      field.kind === "boolean" ? "boolean" : field.kind === "scalar-array" ? "values" : "value";
    if (field.description) flagHelp[field.flag] = field.description;
    if (field.noFlag) {
      flags[field.noFlag] = "switch";
      if (field.description)
        // i18n-exempt: served to the crew in English
        flagHelp[field.noFlag] = `Set ${field.name} to false. ${field.description}`;
    }
    if (field.fileFlag) {
      flags[field.fileFlag] = "value";
      // i18n-exempt: served to the crew in English
      flagHelp[field.fileFlag] =
        field.kind === "string"
          ? `Read ${field.name} from a UTF-8 file.`
          : `Read ${field.name} JSON from a file.`;
    }
    if (field.jsonFlag) {
      flags[field.jsonFlag] = "value";
      // i18n-exempt: served to the crew in English
      flagHelp[field.jsonFlag] =
        field.kind === "json" && field.schema.type !== "array"
          ? `Supply ${field.name} as JSON.`
          : `Supply ${field.name} as a JSON array.`;
    }
    for (const entry of field.flat ?? []) {
      flags[entry.flag] = entry.kind === "boolean" ? "boolean" : "value";
      // i18n-exempt: served to the crew in English
      flagHelp[entry.flag] =
        `${field.name}.${entry.name}${entry.description ? `: ${entry.description}` : ""}`;
    }
  }

  const flagLines = verbFlagLines(fields, files);

  return {
    usage: usageForVerb(verb, fields, files),
    description: tool.description,
    flags,
    flagHelp,
    helpAnswer: verbHelpAnswer(commandName, verb, tool, fields, files, optionHelp),
    ...(optionHelp ? { optionHelp: verbOptionHelp(commandName, verb, tool, fields, files) } : {}),
    parse: { underscores: true, refusalHelp: flagLines },
    run: async (args, connection) => {
      const params = parseAppToolParams(commandName, verb, tool, args, cwd, files);
      const reply = await connection.call(verb, "app.call", { tool: tool.name, params });
      return renderAppToolReply(commandName, verb, reply, [], {
        toolName: tool.name,
        params,
        refusalHelp: flagLines,
      });
    },
  };
}

/**
 * Builds the `TaskAxiCli` for one command of `table`, the crew's six unless
 * given, from the seat's bound `BridgeToolSpec` entries. Only verbs whose tools are present in `specs`
 * are registered.
 */
export function appToolAxi(
  commandName: string,
  specs: readonly BridgeToolSpec[],
  version: string,
  connect: () => Promise<AppToolConnection>,
  cwd = "",
  table: AppToolTable = CREW_COMMAND_TABLE,
): TaskAxiCli<AppToolConnection> {
  const def = appToolCommandSpec(commandName, table);
  if (!def) throw new Error(`Unknown bridged app-tool command: ${commandName}`);
  const byName = new Map(specs.map((spec) => [spec.name, spec]));
  const commands: Record<string, AxiCommand<AppToolConnection>> = Object.create(null);
  const availableVerbs: string[] = [];

  for (const { verb, tool } of def.verbs) {
    const spec = byName.get(tool);
    if (!spec) continue;
    commands[verb] = buildVerbCommand(def.command, verb, spec, cwd, table);
    availableVerbs.push(verb);
  }

  // i18n-exempt: served to the crew in English
  const homeHelp = availableVerbs.map(
    (verb) => `Run \`${def.command} ${verb} --help\` for ${verb}'s flags and examples`,
  );

  return {
    name: def.command,
    description: appCommandDescription(def, availableVerbs),
    version,
    connect,
    commands,
    index: true,
    // i18n-exempt: served to the crew in English
    bare: "its commands for this task and, where the app keeps one, this task's state for it",
    home: async (connection) => {
      const reply = await connection.call(def.command, "app.home", { command: def.command });
      return renderAppToolReply(def.command, def.command, reply, homeHelp);
    },
  };
}

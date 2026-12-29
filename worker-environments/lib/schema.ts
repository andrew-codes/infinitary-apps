import conformance from "../schemas/conformance.schema.json" with { type: "json" };
import driver from "../schemas/driver.schema.json" with { type: "json" };
import environmentSpec from "../schemas/environment-spec.schema.json" with { type: "json" };
import grant from "../schemas/grant.schema.json" with { type: "json" };
import journal from "../schemas/journal.schema.json" with { type: "json" };
import result from "../schemas/result.schema.json" with { type: "json" };
import serviceFrame from "../schemas/service-frame.schema.json" with { type: "json" };
import task from "../schemas/task.schema.json" with { type: "json" };

/**
 * Reads a value against the standard's own schema files, so a driver, a host
 * and the kit refuse the same things without a package. It knows only the
 * keywords those files use and throws on any other, so a schema cannot gain a
 * rule that is silently never checked.
 */

type Schema = { readonly [keyword: string]: unknown };
export type Mismatch = { field: string; message: string };

const FILES: Readonly<Record<string, Schema>> = Object.fromEntries(
  [conformance, driver, environmentSpec, grant, journal, result, serviceFrame, task].map((file) => [
    file.$id,
    file as Schema,
  ]),
);

const NOTES = new Set(["$schema", "$id", "$defs", "title", "description"]);

function resolve(ref: string, file: string): { schema: Schema; file: string } {
  const [name, pointer = ""] = ref.split("#");
  const target = name || file;
  let at: unknown = FILES[target];
  for (const part of pointer.split("/").slice(1)) {
    at = (at as Schema | undefined)?.[part.replaceAll("~1", "/").replaceAll("~0", "~")];
  }
  if (typeof at !== "object" || at === null) throw new Error(`no schema at ${ref}`);
  return { schema: at as Schema, file: target };
}

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeOf(value) === "object";
const join = (path: string, name: string) => (path ? `${path}.${name}` : name);

function check(value: unknown, schema: Schema, file: string, path: string): Mismatch | undefined {
  const wrong = (message: string, field = path): Mismatch => ({ field, message });
  for (const [keyword, rule] of Object.entries(schema)) {
    if (NOTES.has(keyword)) continue;
    let found: Mismatch | undefined;
    switch (keyword) {
      case "$ref": {
        const target = resolve(rule as string, file);
        found = check(value, target.schema, target.file, path);
        break;
      }
      case "type": {
        const actual = typeOf(value);
        const allowed = [rule].flat() as string[];
        if (!allowed.includes(actual) && !(actual === "integer" && allowed.includes("number"))) {
          found = wrong(`must be ${allowed.join(" or ")}`);
        }
        break;
      }
      case "const":
        if (value !== rule) found = wrong(`must be ${JSON.stringify(rule)}`);
        break;
      case "enum":
        if (!(rule as unknown[]).includes(value)) {
          found = wrong(`must be one of ${(rule as unknown[]).join(", ")}`);
        }
        break;
      case "required":
        if (isRecord(value)) {
          const missing = (rule as string[]).find((name) => !Object.hasOwn(value, name));
          if (missing !== undefined) found = wrong("is required", join(path, missing));
        }
        break;
      case "properties":
        if (isRecord(value)) {
          for (const [name, inner] of Object.entries(rule as Record<string, Schema>)) {
            if (Object.hasOwn(value, name)) {
              found ??= check(value[name], inner, file, join(path, name));
            }
          }
        }
        break;
      case "additionalProperties":
        if (isRecord(value)) {
          for (const name of Object.keys(value)) {
            if (Object.hasOwn((schema.properties ?? {}) as object, name)) continue;
            found ??=
              rule === false
                ? wrong("is not a field this version knows", join(path, name))
                : check(value[name], rule as Schema, file, join(path, name));
          }
        }
        break;
      case "minProperties":
      case "maxProperties":
        if (isRecord(value)) {
          const count = Object.keys(value).length;
          const limit = rule as number;
          if (keyword === "minProperties" ? count < limit : count > limit) {
            found = wrong(
              `must have ${keyword === "minProperties" ? "at least" : "at most"} ${limit} fields`,
            );
          }
        }
        break;
      case "items":
        if (Array.isArray(value)) {
          value.forEach((item, index) => {
            found ??= check(item, rule as Schema, file, join(path, String(index)));
          });
        }
        break;
      case "minItems":
        if (Array.isArray(value) && value.length < (rule as number)) found = wrong("is empty");
        break;
      case "minLength":
      case "maxLength":
        if (typeof value === "string") {
          const length = [...value].length;
          if (keyword === "minLength" ? length < (rule as number) : length > (rule as number)) {
            found = wrong(keyword === "minLength" ? "is empty" : `is longer than ${rule}`);
          }
        }
        break;
      case "pattern":
        if (typeof value === "string" && !new RegExp(rule as string, "u").test(value)) {
          found = wrong(`must match ${rule}`);
        }
        break;
      case "minimum":
        if (typeof value === "number" && value < (rule as number))
          found = wrong(`is below ${rule}`);
        break;
      case "exclusiveMinimum":
        if (typeof value === "number" && value <= (rule as number)) {
          found = wrong(`must be above ${rule}`);
        }
        break;
      case "oneOf": {
        const misses = (rule as Schema[]).map((inner) => check(value, inner, file, path));
        if (misses.filter((miss) => miss === undefined).length !== 1) {
          // The deepest miss is the branch the value was written for.
          found =
            misses.reduce((deepest, miss) =>
              (miss?.field.length ?? 0) > (deepest?.field.length ?? 0) ? miss : deepest,
            ) ?? wrong("matches more than one shape");
        }
        break;
      }
      default:
        throw new Error(`the schema reader does not know "${keyword}"`);
    }
    if (found) return found;
  }
  return undefined;
}

/** The first way `value` misses a schema, such as `driver.schema.json#/$defs/environment`. */
export function mismatch(value: unknown, ref: string): Mismatch | undefined {
  const { schema, file } = resolve(ref, "");
  return check(value, schema, file, "");
}

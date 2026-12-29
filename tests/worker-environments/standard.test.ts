import { readdirSync, readFileSync } from "node:fs";
import Ajv from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { canonicalJson } from "../../worker-environments/lib/protocol.ts";
import { mismatch } from "../../worker-environments/lib/schema.ts";

/**
 * The approved plan's "each with a JSON schema": every example the standard
 * shows meets its own schema, and the reader the drivers, the host and the
 * kit share refuses what a full JSON Schema reader refuses.
 */

const FOLDER = new URL("../../worker-environments/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, FOLDER), "utf8");
const files = readdirSync(new URL("schemas/", FOLDER));

const ajv = new Ajv({ allErrors: false, strict: false });
for (const file of files) ajv.addSchema(JSON.parse(read(`schemas/${file}`)));

/** Each JSON block of the text says which schema it is of: a file, or one of the driver file's definitions. */
const examples = [...read("README.md").matchAll(/```json (\S+)\n([\s\S]*?)```/g)].map(
  ([, name = "", text = ""]) => {
    const [file, ...definition] = name.split(".");
    const pointer = definition.length ? `#/$defs/${definition.join(".")}` : "";
    return { name, ref: `${file}.schema.json${pointer}`, value: JSON.parse(text) };
  },
);

/** The value with one field at any depth taken out, set to another type or joined by an unknown one. */
function* damaged(value: unknown): Generator<unknown> {
  if (typeof value !== "object" || value === null) {
    yield { not: "this" };
    yield "";
    yield -1;
    return;
  }
  if (Array.isArray(value)) {
    yield {};
    for (const [index, inner] of value.entries()) {
      for (const other of damaged(inner)) yield value.with(index, other);
    }
    return;
  }
  yield [];
  yield { ...value, "unknown-field": 1 };
  for (const [name, inner] of Object.entries(value)) {
    const { [name]: _, ...rest } = value as Record<string, unknown>;
    yield rest;
    for (const other of damaged(inner)) yield { ...value, [name]: other };
  }
}

describe("the worker environments standard", () => {
  it("shows an example for every schema a person writes or reads", () => {
    const shown = new Set(examples.map(({ ref }) => ref.split("#")[0]));
    // The report's example is the kit's own output, which it checks itself. A grant is inside the task's.
    const elsewhere = ["conformance.schema.json", "grant.schema.json"];
    expect([...shown, ...elsewhere].sort()).toEqual(files.sort());
  });

  it.each(examples)("shows a $name that meets its schema", ({ ref, value }) => {
    expect(mismatch(value, ref)).toBeUndefined();
    expect(ajv.validate({ $ref: ref }, value)).toBe(true);
  });

  it("reads each damaged example as a full schema reader does", () => {
    let refusals = 0;
    for (const { ref, value } of examples) {
      const full = ajv.compile({ $ref: ref });
      for (const other of damaged(value)) {
        const refusal = mismatch(other, ref);
        const said = `${ref} for ${JSON.stringify(other)}`;
        expect(refusal === undefined, said).toBe(full(other));
        if (refusal) refusals++;
      }
    }
    expect(refusals).toBeGreaterThan(100);
  });

  it("writes canonical JSON as RFC 8785's own example has it", () => {
    // RFC 8785, section 3.2.3: names sort by UTF-16 code units.
    const value = {
      "\u20ac": "Euro Sign",
      "\r": "Carriage Return",
      "\ufb33": "Hebrew Letter Dalet With Dagesh",
      "1": "One",
      "\u{1f600}": "Emoji: Grinning Face",
      "\u0080": "Control",
      "\u00f6": "Latin Small Letter O With Diaeresis",
    };
    expect(canonicalJson(value)).toBe(
      '{"\\r":"Carriage Return","1":"One","\u0080":"Control",' +
        '"\u00f6":"Latin Small Letter O With Diaeresis","\u20ac":"Euro Sign",' +
        '"\u{1f600}":"Emoji: Grinning Face","\ufb33":"Hebrew Letter Dalet With Dagesh"}',
    );
    expect(canonicalJson({ b: [1e30, 0.002], a: null })).toBe('{"a":null,"b":[1e+30,0.002]}');
  });
});

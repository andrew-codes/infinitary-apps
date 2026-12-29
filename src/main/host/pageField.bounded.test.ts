import { TASK_BROWSER_FIELD_KINDS } from "@shared/taskBrowser";
import { expect, it } from "vitest";
import { type FieldFacts, fieldKind } from "./pageField";

/**
 * The focused field's kind (docs/task-browser.md, "Pictures for a small
 * view"; outside request #1382's approved plan, part 1: "Never its value,
 * name or label"). The rule: whatever a page answers of its field, only one
 * of the closed kinds leaves the reading.
 */

/** Words a page could answer in place of a real one, as a script that changes its own elements can. */
const TYPED = ["hunter2", "constructor", "__proto__", 42, null, undefined, { value: "hunter2" }];
const TYPES = [
  ...["text", "url", "email", "password", "number", "tel", "search"],
  ...["button", "checkbox", "color", "date", "datetime-local", "file", "hidden", "image"],
  ...["month", "radio", "range", "reset", "submit", "time", "week"],
];
const MODES = ["", "none", "text", "decimal", "numeric", "tel", "search", "email", "url"];
const AUTOCOMPLETE = [
  ...["", "off", "username", "email", "one-time-code", "current-password", "new-password"],
  ...["section-a shipping tel", "username webauthn", "section-hunter2 new-password"],
];

it("answers one of the closed kinds or nothing, for every type, mode and autocomplete", () => {
  let cases = 0;
  for (const tag of ["input", "textarea", "editable", "hunter2"] as FieldFacts["tag"][])
    for (const type of [...TYPES, ...TYPED])
      for (const mode of [...MODES, ...TYPED])
        for (const autocomplete of [...AUTOCOMPLETE, ...TYPED]) {
          cases += 1;
          const kind = fieldKind({ tag, type, mode, autocomplete });
          expect([undefined, ...TASK_BROWSER_FIELD_KINDS]).toContain(kind);
        }
  expect(cases).toBe(4 * 29 * 16 * 17);
});

it("names what each field takes, so a phone opens its keyboard", () => {
  const input = (type: string, mode = "", autocomplete = "") =>
    fieldKind({ tag: "input", type, mode, autocomplete });
  expect(input("password")).toBe("password");
  // A site's "show password" turns the same field to text.
  expect(input("text", "", "current-password")).toBe("password");
  expect(input("text", "numeric", "one-time-code")).toBe("code");
  expect(input("tel", "", "one-time-code")).toBe("code");
  expect(input("email")).toBe("email");
  expect(input("text", "email")).toBe("email");
  expect(input("tel")).toBe("phone");
  expect(input("number")).toBe("number");
  expect(input("text", "decimal")).toBe("number");
  expect(input("search")).toBe("search");
  expect(input("url")).toBe("text");
  expect(input("text", "none")).toBe("text");
  expect(input("checkbox")).toBeUndefined();
  expect(input("date")).toBeUndefined();
  expect(fieldKind({ tag: "textarea" })).toBe("multiline");
  expect(fieldKind({ tag: "editable" })).toBe("multiline");
});

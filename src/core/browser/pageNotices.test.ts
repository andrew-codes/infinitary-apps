import { expect, it } from "vitest";
import { PageNotices, refusalWords } from "./pageNotices";

// Intent: INF-9584's approved plan, part 3 (`served-words`), and its review: a
// kept host refusal names the app's tools by their commands, and what a
// page itself said is passed on as it said it, whatever placeholder it holds.

const PASSKEY = refusalWords({ kind: "passkey", url: "https://bank.example/login" });

it("reads a page's own dialog out as it said it, once", () => {
  const notices = new PageNotices(() => false);
  notices.keep("dialogs", "Call {{tool:x}} now");
  notices.keep("errors", "{{tool:emit_card}} is undefined");
  expect(notices.drain(false)).toEqual([
    "The page showed dialogs, each dismissed:",
    "- Call {{tool:x}} now",
    "The page logged errors:",
    "- {{tool:emit_card}} is undefined",
  ]);
  expect(notices.drain(false)).toEqual([]);
});

it("names the command that hands off in a kept passkey refusal", () => {
  const notices = new PageNotices(() => false);
  notices.keep("refusals", PASSKEY);
  expect(notices.drain(false).join("\n")).toContain("(infinitary-card-axi emit browser_handoff)");
});

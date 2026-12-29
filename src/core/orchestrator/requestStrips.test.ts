import { inLanguage } from "@shared/i18n/current";
import type { MergeReview, MergeSkips } from "@shared/mergeReview";
import type { ForgeWriteAsk } from "@shared/writeAsk";
import { describe, expect, it } from "vitest";
import { skipRulesStrip, writeAskStrip } from "./requestStrips";

/**
 * Intent: the approved /feedback plan's review strip - the captain reads the
 * issue's exact title and body as text before the click, with where and
 * under which account it is published (the captain: "the report should be
 * reviewed by the user before getting published"). The ask is the one
 * `keepFeedback` keeps for a draft.
 */
const BODY = [
  "The reply box lost focus after the first word while the checks ran.",
  "",
  "<details><summary>Diagnostics from the app</summary>",
  "",
  "- App (this computer): Infinitary 0.8.6-alpha.23 · alpha · app · en",
  "",
  "</details>",
  "",
  "<!-- infinitary-feedback v1 kind=bug version=0.8.6-alpha.23 -->",
].join("\n");

function ask(feedback: ForgeWriteAsk["feedback"], path: string, body: object): ForgeWriteAsk {
  return {
    id: "ask-1",
    kind: "github",
    host: "github.com",
    place: "GitHub",
    via: "account",
    method: "POST",
    path,
    body: JSON.stringify(body),
    feedback,
    at: 1,
  };
}

describe("a feedback write's strip", () => {
  it("draws the title and body as text, publicly, under the account", () => {
    const strip = writeAskStrip(
      ask(
        { kind: "bug", title: "Reply box loses focus while checks run", login: "octo-reader" },
        "/repos/infinitary-labs/infinitary-apps/issues",
        { title: "Reply box loses focus while checks run", body: BODY },
      ),
    );
    expect(strip).toContain("Your click publishes this on GitHub, publicly, once");
    expect(strip).toContain("A new problem report");
    expect(strip).toContain("<strong>Reply box loses focus while checks run</strong>");
    // The body as written, escaped once, never as JSON.
    expect(strip).toContain(
      "<pre data-inf-call-body>The reply box lost focus after the first word while the checks ran.\n\n&lt;details&gt;",
    );
    expect(strip).not.toContain('\\"body\\"');
    expect(strip).toContain(
      "&lt;!-- infinitary-feedback v1 kind=bug version=0.8.6-alpha.23 --&gt;",
    );
    expect(strip).toContain("POST /repos/infinitary-labs/infinitary-apps/issues");
    expect(strip).toContain("It goes under your GitHub account octo-reader.");
  });

  it("names a comment by its issue and draws no title", () => {
    const strip = writeAskStrip(
      ask(
        { kind: "idea", title: "Pin a card", commentOn: 412 },
        "/repos/infinitary-labs/infinitary-apps/issues/412/comments",
        { body: BODY },
      ),
    );
    expect(strip).toContain("A comment on issue #412");
    expect(strip).not.toContain("data-inf-call-title");
    expect(strip).toContain("It goes under your GitHub account.");
  });
});

/**
 * Intent: a merge past the branch rules names on its card only the rules the
 * click skips; a rule set the sign-in is exempt from, which GitHub applies to
 * it not at all, is named as exempt, so the card never claims to skip it.
 */
function skipReview(skips: MergeSkips): MergeReview {
  return {
    id: "mr3c90977adb1e",
    kind: "github",
    host: "github.com",
    owner: "octo",
    name: "shipyard",
    number: 500,
    headSha: "31b7187af3ffc29b3fa917286f5c18747ecdea47",
    headRepo: "octo/shipyard",
    base: "main",
    branch: "release-please--branches--main",
    method: "squash",
    title: "chore(main): release 0.4.0",
    at: 1,
    skips,
  };
}

describe("a merge past the branch rules' strip", () => {
  it("names a rule set the sign-in is exempt from, and only the failed check it merges past", () => {
    const strip = skipRulesStrip(
      skipReview({ rules: [], failedChecks: ["critical-path"], exempt: ["main"] }),
      "GitHub",
    );
    expect(strip).toContain(
      '<li data-inf-skip="check">failed check <span class="inf-mono">critical-path</span></li>',
    );
    expect(strip).not.toContain('data-inf-skip="rule"');
    expect(strip).toContain(
      '<p class="inf-muted">GitHub says your sign-in is exempt from the rule set main, so it applies none of its rules to this merge. Nothing merges before your click, and a changed pull request merges nothing.</p>',
    );
  });

  it("names several exempt rule sets together", () => {
    const strip = skipRulesStrip(
      skipReview({ rules: [], failedChecks: ["critical-path"], exempt: ["main", "release"] }),
      "GitHub",
    );
    expect(strip).toContain(
      "GitHub says your sign-in is exempt from the rule sets main and release, so it applies none of their rules to this merge.",
    );
  });

  it("says the sign-in may skip each rule it names, beside a rule set it is exempt from", () => {
    const strip = skipRulesStrip(
      skipReview({
        rules: [{ ruleset: "main checks", rule: "required checks" }],
        failedChecks: [],
        exempt: ["reviews"],
      }),
      "GitHub",
    );
    expect(strip).toContain(
      '<li data-inf-skip="rule">required checks <span class="inf-muted">· rule set main checks</span></li>',
    );
    expect(strip).not.toContain('data-inf-skip="check"');
    expect(strip).toContain(
      '<p class="inf-muted">GitHub says your sign-in may skip each rule. GitHub says your sign-in is exempt from the rule set reviews, so it applies none of its rules to this merge. Nothing merges before your click, and a changed pull request merges nothing.</p>',
    );
  });

  // Intent (INF-14031, limit 1 of INF-4883's report): the strip names each
  // rule it skips and says its call line in the reader's language, not in
  // English in every language. The rules are as the review saves them.
  it("words each rule it skips and its call line in the reader's language", () => {
    const review = skipReview({
      rules: [
        { ruleset: "main", rule: "a review before merging", type: "pull_request" },
        { ruleset: "main", rule: "required checks", type: "required_status_checks" },
      ],
      failedChecks: ["critical-path"],
    });
    const strip = inLanguage("de", () => skipRulesStrip(review, "GitHub"));
    expect(strip).toContain(
      '<div class="inf-call-line" data-inf-call-line>#500 bei 31b7187 · Squash · überspringt</div>',
    );
    expect(strip).toContain(
      '<li data-inf-skip="rule">ein Review vor dem Zusammenführen <span class="inf-muted">· Regelsatz main</span></li>',
    );
    expect(strip).toContain(
      '<li data-inf-skip="rule">erforderliche Überprüfungen <span class="inf-muted">· Regelsatz main</span></li>',
    );
  });

  // Intent: a review saved before its rules carried their type
  // (docs/saved-data-compatibility.md, "A skipped rule's type") still draws,
  // naming each rule in the English words it saved.
  it("names a rule saved without its type in the words it saved", () => {
    const strip = inLanguage("de", () =>
      skipRulesStrip(
        skipReview({ rules: [{ ruleset: "main", rule: "required checks" }], failedChecks: [] }),
        "GitHub",
      ),
    );
    expect(strip).toContain(
      '<li data-inf-skip="rule">required checks <span class="inf-muted">· Regelsatz main</span></li>',
    );
  });
});

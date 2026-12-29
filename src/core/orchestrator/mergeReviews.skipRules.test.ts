import { fixedHoldWords } from "@shared/holds";
import { inLanguage, setCurrentLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { wordSaid } from "@shared/i18n/said";
import { mergeRuleWords } from "@shared/mergeReview";
import { describe, expect, it } from "vitest";
import {
  HEAD,
  MERGED,
  onGitHub,
  openPull,
  SKIPPABLE,
} from "../../../tests/helpers/mergeReviewsHarness";
import { FakeForge, insertDirectPrTask, setup } from "../../../tests/helpers/prCiHarness";
import { ForgeError, type ForgeRuleset } from "../forge";
import type { MergeGuard } from "./changeMerge";

describe("preparing a merge past the branch rules (FI3-1571 piece 2)", () => {
  it("refuses, storing nothing, what it may not skip, word for word", async () => {
    const { service, task, host, reviews, skipInput, forge } = await onGitHub();
    const ask = (input = skipInput()) => service.checkTool.checkForCrew(task.id, input);
    host.pull = openPull({ readiness: "blocked" });
    expect(
      await service.checkTool.checkForCrew(task.id, { pull: 0, skipRules: skipInput().skipRules }),
    ).toBe("Merge review refused: pull must be the pull request's number.");
    expect(
      await ask({
        pull: 23,
        skipRules: { headSha: HEAD, method: "merge" as unknown as "squash" },
      }),
    ).toBe("Merge review refused: a merge that skips the branch rules uses squash only.");
    expect(await ask(skipInput({ headSha: MERGED }))).toBe(
      `Merge review refused: pull request 23 is at ${HEAD}, not the version you named (${MERGED}). Read it again and prepare the review at the version you mean.`,
    );
    host.pull = openPull({ readiness: "blocked", headRepo: "someone/y" });
    expect(await ask()).toBe(
      "Merge review refused: pull request 23 is not a branch in x/y. Forks are out of scope for a merge past the branch rules.",
    );
    host.pull = openPull({ readiness: "blocked", base: "release" });
    expect(await ask()).toBe(
      "Merge review refused: pull request 23 merges into release, not this project's default branch.",
    );
    for (const [readiness, plain] of [
      ["conflict", "it conflicts with newer work in the project"],
      ["draft", "its pull request is a draft"],
      ["computing", "GitHub has not worked out whether it can merge yet"],
    ] as const) {
      host.pull = openPull({ readiness });
      expect(await ask()).toBe(
        `Merge review refused: ${plain}. Skipping rules does not change that.`,
      );
    }
    host.pull = openPull({ readiness: "blocked" });
    for (const bypass of ["never", null] as const) {
      host.rules = [SKIPPABLE, { id: 8, name: "release gate", bypass, rules: ["pull_request"] }];
      expect(await ask()).toBe(
        "Merge review refused: GitHub says your sign-in may not skip the rule set release gate.",
      );
    }
    host.rules = [{ ...SKIPPABLE, rules: ["pull_request"], mergeMethods: ["merge", "rebase"] }];
    expect(await ask()).toBe(
      "Merge review refused: the rule set main checks allows no squash merge, the one method the app sends.",
    );
    for (const readiness of ["blocked", "behind"] as const) {
      host.rules = [];
      host.pull = openPull({ readiness });
      expect(await ask()).toBe(
        "Merge review refused: GitHub holds it by a rule outside its rule sets, such as classic branch protection, which the app cannot skip.",
      );
    }
    host.rules = [SKIPPABLE];
    host.pull = openPull({ readiness: "clean" });
    expect(await ask()).toBe(
      "Merge review refused: nothing holds pull request 23: GitHub reports no rule or terminal failure to skip. Prepare an ordinary review with pull alone.",
    );
    host.pull = openPull({ readiness: "blocked" });
    forge.fail.checks = new ForgeError("transient", "could not reach GitHub: socket hang up");
    expect(await ask()).toBe(
      "Merge review refused: the checks or the branch rules could not be read. could not reach GitHub: socket hang up",
    );
    forge.fail.checks = undefined;
    const read = forge.checks.bind(forge);
    forge.checks = async (change, movedPast) => ({
      ...(await read(change, movedPast)),
      problem: "GitHub answered 403 to GET /repos/x/y/commits/checks",
    });
    expect(await ask()).toBe(
      "Merge review refused: The checks cannot be read. GitHub answered 403 to GET /repos/x/y/commits/checks",
    );
    expect(reviews().some((review) => review.skips)).toBe(false);
  });

  it("does not refuse a merge past the rules over a rule set that only guards deleting the repository", async () => {
    const { service, task, host, reviews, skipInput } = await onGitHub();
    host.pull = openPull({ readiness: "blocked" });
    host.rules = [
      SKIPPABLE,
      {
        id: 10,
        name: "protect repo",
        bypass: "never",
        rules: ["repository_delete", "repository_transfer", "repository_visibility"],
      },
    ];
    const answer = await service.checkTool.checkForCrew(task.id, skipInput());
    expect(answer).not.toContain("Merge review refused");
    expect(reviews().some((review) => review.skips)).toBe(true);
  });

  it("refuses, storing nothing, a pull request it cannot read or that is not open", async () => {
    const { service, task, host, reviews, skipInput } = await onGitHub();
    const ask = () => service.checkTool.checkForCrew(task.id, skipInput());
    host.readFails = new ForgeError("refused", "GitHub answered 404 to GET /repos/x/y/pulls/23");
    expect(await ask()).toBe(
      "Merge review refused: could not read pull request 23. GitHub answered 404 to GET /repos/x/y/pulls/23",
    );
    host.readFails = new ForgeError("sign-in", "GitHub answered 401");
    expect(await ask()).toBe(
      "Not signed in to GitHub (github.com). Report this as a blocker: the captain signs in to GitHub in the app's Settings. Do not sign in yourself, and do not look for another way in.",
    );
    host.readFails = undefined;
    host.pull = openPull({ readiness: "blocked", state: "closed" });
    expect(await ask()).toBe("Merge review refused: pull request 23 is not open.");
    host.pull = openPull({ readiness: "blocked", base: "" });
    expect(await ask()).toBe(
      "Merge review refused: pull request 23 did not name its branch, version and destination.",
    );
    expect(reviews()).toEqual([]);
  });

  it("refuses on a host that cannot merge past its rules", async () => {
    const gitlab = new FakeForge({ kind: "gitlab", place: "git.example.com" });
    const harness = setup({ forge: gitlab });
    await insertDirectPrTask(harness.tasks, harness.repos);
    const repoId = harness.tasks.get("ab12cd34")?.repoId ?? "";
    harness.repos.configure(repoId, { origin: "https://git.example.com/x/y.git" });
    Object.assign(gitlab, { pull: async () => openPull({ readiness: "blocked" }) });
    expect(
      await harness.service.checkTool.checkForCrew("ab12cd34", {
        pull: 23,
        skipRules: { headSha: HEAD, method: "squash" },
      }),
    ).toBe(
      "Merge review refused: a merge that skips the branch rules is available on GitHub, including GitHub Enterprise, only.",
    );
  });

  it("names each rule it skips and each failed check, granting nothing", async () => {
    const { service, task, host, forge, skipInput } = await onGitHub();
    host.pull = openPull({ readiness: "blocked" });
    host.rules = [
      SKIPPABLE,
      { id: 9, name: "reviews", bypass: "pull_requests_only", rules: ["pull_request"] },
    ];
    forge.names = ["typecheck-lint-build", "critical-path"];
    forge.states = ["success", "failure"];
    const answer = await service.checkTool.checkForCrew(task.id, skipInput());
    const lines = answer.split("\n");
    expect(lines.find((line) => line.startsWith("Merge review mr"))).toMatch(
      new RegExp(
        `^Merge review mr[0-9a-f]{12} for #23 at ${HEAD} into main on GitHub, skipping the branch rules\\.$`,
      ),
    );
    expect(lines).toContain("Your merge card merges it, its review naming this review.");
    expect(lines).toContain(
      "It may skip these rules, each of which GitHub says your sign-in may skip: required checks (main checks); a review before merging (reviews).",
    );
    expect(lines).toContain("It merges with these checks failed: critical-path.");
  });

  // Intent: a rule set whose skip right is exempt applies none of its rules to
  // the app's sign-in (GitHub reads the pull request `unstable` with a required
  // check failed, which is `clean` here, and logs the merge as passing the
  // rules), so the review says the sign-in is exempt and names the failed
  // checks as all that holds the merge, never rules it would skip.
  const EXEMPT: ForgeRuleset = {
    id: 9,
    name: "main",
    bypass: "exempt",
    rules: ["pull_request", "required_status_checks"],
  };

  it("names a rule set the sign-in is exempt from, and its failed checks as all that holds the merge", async () => {
    const { service, task, host, forge, skipInput, reviews } = await onGitHub();
    host.pull = openPull({ readiness: "clean" });
    host.rules = [EXEMPT];
    forge.names = ["typecheck-lint-build", "critical-path"];
    forge.states = ["success", "failure"];
    const lines = (await service.checkTool.checkForCrew(task.id, skipInput())).split("\n");
    expect(lines.find((line) => line.startsWith("Merge review mr"))).toMatch(
      new RegExp(
        `^Merge review mr[0-9a-f]{12} for #23 at ${HEAD} into main on GitHub, past its failed checks\\.$`,
      ),
    );
    expect(lines).toContain(
      "GitHub says your sign-in is exempt from the rule set main: GitHub applies none of its rules to it, so this merge skips none of them and GitHub records no bypass of that rule set. Your card says so, not that it skips them.",
    );
    expect(lines).toContain("No branch rule holds it.");
    expect(lines).toContain(
      "Only these failed checks hold it, which an ordinary merge waits on: critical-path.",
    );
    expect(lines.some((line) => line.startsWith("It may skip these rules"))).toBe(false);
    expect(reviews().find((review) => review.skips)?.skips).toEqual({
      rules: [],
      failedChecks: ["critical-path"],
      exempt: ["main"],
    });
  });

  it("refuses under rule sets the sign-in is exempt from when no failed check holds the merge", async () => {
    const { service, task, host, skipInput, reviews } = await onGitHub();
    const ask = () => service.checkTool.checkForCrew(task.id, skipInput());
    host.rules = [EXEMPT];
    host.pull = openPull({ readiness: "clean" });
    expect(await ask()).toBe(
      "Merge review refused: nothing holds pull request 23: GitHub reports no rule or terminal failure to skip. Prepare an ordinary review with pull alone.",
    );
    for (const readiness of ["blocked", "behind"] as const) {
      host.pull = openPull({ readiness });
      expect(await ask()).toBe(
        "Merge review refused: GitHub holds it by a rule outside its rule sets, such as classic branch protection, which the app cannot skip. Your sign-in is exempt from the rule set main, so GitHub applies none of its rules to it.",
      );
    }
    expect(reviews().some((review) => review.skips)).toBe(false);
  });

  it("skips only the rules of a rule set GitHub applies to the sign-in, naming the one it is exempt from apart", async () => {
    const { service, task, host, forge, skipInput, reviews } = await onGitHub();
    host.pull = openPull({ readiness: "blocked" });
    host.rules = [SKIPPABLE, { ...EXEMPT, name: "reviews", rules: ["pull_request"] }];
    forge.names = ["critical-path"];
    forge.states = ["failure"];
    const lines = (await service.checkTool.checkForCrew(task.id, skipInput())).split("\n");
    expect(lines.find((line) => line.startsWith("Merge review mr"))).toMatch(
      /, skipping the branch rules\.$/,
    );
    expect(lines).toContain(
      "GitHub says your sign-in is exempt from the rule set reviews: GitHub applies none of its rules to it, so this merge skips none of them and GitHub records no bypass of that rule set. Your card says so, not that it skips them.",
    );
    expect(lines).toContain(
      "It may skip these rules, each of which GitHub says your sign-in may skip: required checks (main checks).",
    );
    expect(lines).toContain("It merges with these checks failed: critical-path.");
    expect(reviews().find((review) => review.skips)?.skips).toEqual({
      rules: [{ ruleset: "main checks", rule: "required checks", type: "required_status_checks" }],
      failedChecks: ["critical-path"],
      exempt: ["reviews"],
    });
  });

  // Intent: text served to a model stays English whatever the captain's
  // language (docs/i18n.md, "What stays English"), while the review saves
  // each rule's GitHub type for its card to word in the reader's language
  // (INF-14031).
  it("names the rules it skips in English while the app speaks German, saving each rule's type", async () => {
    const { service, task, host, forge, skipInput, reviews } = await onGitHub();
    host.pull = openPull({ readiness: "blocked" });
    host.rules = [
      SKIPPABLE,
      { id: 9, name: "reviews", bypass: "pull_requests_only", rules: ["pull_request"] },
    ];
    forge.names = ["critical-path"];
    forge.states = ["failure"];
    setCurrentLanguage("de");
    let answer: string;
    try {
      answer = await service.checkTool.checkForCrew(task.id, skipInput());
    } finally {
      setCurrentLanguage(SOURCE_LANGUAGE);
    }
    expect(answer.split("\n")).toContain(
      "It may skip these rules, each of which GitHub says your sign-in may skip: required checks (main checks); a review before merging (reviews).",
    );
    expect(reviews().find((review) => review.skips)?.skips?.rules).toEqual([
      { ruleset: "main checks", rule: "required checks", type: "required_status_checks" },
      { ruleset: "reviews", rule: "a review before merging", type: "pull_request" },
    ]);
  });

  // Intent: the captain's click covers only the rules the card named; a rule
  // set that stops being exempt after the review would make the merge skip
  // its rules, so the click sends nothing.
  it("sends nothing when a rule set the review read as exempt can be skipped by the click", async () => {
    const { service, task, host, forge, skipInput, reviews, putInSkippingRules } = await onGitHub();
    host.pull = openPull({ readiness: "clean" });
    host.rules = [EXEMPT];
    forge.names = ["critical-path"];
    forge.states = ["failure"];
    await service.checkTool.checkForCrew(task.id, skipInput());
    const review = reviews().find((item) => item.skips);
    if (!review) throw new Error("no review stored");
    host.rules = [{ ...EXEMPT, bypass: "always" }];
    host.pull = openPull({ readiness: "blocked" });
    expect(await service.reviews.mergeReview(task.id, review.id)).toMatchObject({
      ok: false,
      text: "Cannot merge: it would now also skip a review before merging (main), which the review did not name. Nothing merged. Prepare a new review.",
    });
    expect(putInSkippingRules).not.toHaveBeenCalled();
  });
});

describe("the captain's click on a merge past the rules: sent once, never again", () => {
  it("merges once and keeps its receipt; a second click sends nothing", async () => {
    const { service, task, host, prepareSkip, putInSkippingRules, reviews } = await onGitHub();
    host.pull = openPull({ readiness: "blocked" });
    const review = await prepareSkip();
    host.send = { status: "merged", sha: MERGED };
    expect(await service.reviews.mergeReview(task.id, review.id)).toEqual({
      ok: true,
      text: "Merged #23 on GitHub, skipping the branch rules.",
      line: "Merged #23 on GitHub, skipping the branch rules",
      lineSaid: { m: "mergedChangeSkippingRules", a: { change: "#23", place: "GitHub" } },
      receipt: { head: HEAD, sha: MERGED },
    });
    expect(putInSkippingRules).toHaveBeenCalledTimes(1);
    expect(putInSkippingRules.mock.calls[0]?.[1]).toBe(HEAD);
    expect(host.markedAtSend).toBe(true);
    const stored = reviews().find((item) => item.id === review.id);
    expect(stored?.sent?.outcome).toBeUndefined();
    expect(stored?.receipt).toMatchObject({ head: HEAD, sha: MERGED });
    expect(await service.reviews.mergeReview(task.id, review.id)).toEqual({
      ok: true,
      text: `Pull request #23 was already merged at ${HEAD}.`,
      receipt: { head: HEAD, sha: MERGED, already: true },
    });
    expect(await service.reviews.reviewGate(task.id, review.id)).toBe(
      `Card refused: that merge was already sent once and is never sent again. Prepare a new review to ask again. ${fixedHoldWords("sent-once")}`,
    );
    expect(putInSkippingRules).toHaveBeenCalledTimes(1);
  });

  // Intent: the captain chose that the line after the merge say what it
  // went past (INF-4883 review, f1): a review that skipped no rule merged
  // past its failed checks alone, so its line says that, worded in the
  // reader's language where Activity shows it.
  it("says a merge that skipped no rule went in with failed checks, in the reader's language", async () => {
    const { service, task, host, forge, skipInput, reviews, putInSkippingRules } = await onGitHub();
    host.pull = openPull({ readiness: "clean" });
    host.rules = [
      { id: 9, name: "main", bypass: "exempt", rules: ["pull_request", "required_status_checks"] },
    ];
    forge.names = ["critical-path"];
    forge.states = ["failure"];
    await service.checkTool.checkForCrew(task.id, skipInput());
    const review = reviews().find((item) => item.skips);
    if (!review) throw new Error("no review stored");
    host.send = { status: "merged", sha: MERGED };
    const merged = await service.reviews.mergeReview(task.id, review.id);
    expect(merged).toMatchObject({
      ok: true,
      text: "Merged #23 on GitHub with failed checks.",
      line: "Merged #23 on GitHub with failed checks",
      receipt: { head: HEAD, sha: MERGED },
    });
    const lineSaid = merged.lineSaid;
    if (!lineSaid) throw new Error("the merge saved no line");
    expect(inLanguage("de", () => wordSaid(lineSaid))).toBe(
      "#23 auf GitHub mit fehlgeschlagenen Überprüfungen zusammengeführt",
    );
    expect(putInSkippingRules).toHaveBeenCalledTimes(1);
  });

  it("keeps a refusal GitHub gave as failed, and never sends it again", async () => {
    const { service, task, host, prepareSkip, putInSkippingRules, reviews } = await onGitHub();
    host.pull = openPull({ readiness: "blocked" });
    const review = await prepareSkip();
    host.send = { status: "failed", message: 'Required status check "critical-path" is failing' };
    expect(await service.reviews.mergeReview(task.id, review.id)).toEqual({
      ok: false,
      text: 'Cannot merge: GitHub did not merge #23: Required status check "critical-path" is failing. Nothing merged, and it is not sent again.',
      problem: 'Required status check "critical-path" is failing',
    });
    expect(reviews().find((item) => item.id === review.id)?.sent).toMatchObject({
      outcome: "failed",
      text: 'Required status check "critical-path" is failing',
    });
    expect(await service.reviews.mergeReview(task.id, review.id)).toEqual({
      ok: false,
      text: `Cannot merge: that merge was sent once and GitHub did not merge it (Required status check "critical-path" is failing). Nothing was sent again; prepare a new review to ask again. ${fixedHoldWords("sent-once")}`,
      stop: "outcome",
    });
    expect(putInSkippingRules).toHaveBeenCalledTimes(1);
  });

  it("keeps an answer it cannot read as unknown, read back first, and never sends it again", async () => {
    const { service, task, host, prepareSkip, putInSkippingRules, reviews } = await onGitHub();
    host.pull = openPull({ readiness: "blocked" });
    const review = await prepareSkip();
    host.send = { status: "unknown", message: "GitHub answered 502" };
    expect(await service.reviews.mergeReview(task.id, review.id)).toEqual({
      ok: false,
      text: "The merge of #23 was sent once, and its outcome is unknown: GitHub answered 502. It is not sent again; read pull request #23 to see whether it merged.",
      problem: "GitHub answered 502",
      stop: "outcome",
    });
    expect(reviews().find((item) => item.id === review.id)?.sent).toMatchObject({
      outcome: "unknown",
      text: "GitHub answered 502",
    });
    expect(await service.reviews.mergeReview(task.id, review.id)).toEqual({
      ok: false,
      text: `Cannot merge: that merge was already sent once and its outcome is unknown (GitHub answered 502). Nothing was sent again; read pull request #23 to see whether it merged. ${fixedHoldWords("sent-once")}`,
      stop: "outcome",
    });
    expect(putInSkippingRules).toHaveBeenCalledTimes(1);
  });

  it("reads a lost answer back: merged at the reviewed version is the merge", async () => {
    const { service, task, host, prepareSkip, putInSkippingRules, reviews } = await onGitHub();
    host.pull = openPull({ readiness: "blocked" });
    const review = await prepareSkip();
    host.send = new ForgeError("transient", "could not reach GitHub: socket hang up");
    host.afterSend = openPull({ state: "closed", merged: true, mergedSha: MERGED });
    expect(await service.reviews.mergeReview(task.id, review.id)).toEqual({
      ok: true,
      text: "Merged #23 on GitHub, skipping the branch rules.",
      line: "Merged #23 on GitHub, skipping the branch rules",
      lineSaid: { m: "mergedChangeSkippingRules", a: { change: "#23", place: "GitHub" } },
      receipt: { head: HEAD, sha: MERGED },
    });
    expect(reviews().find((item) => item.id === review.id)?.receipt?.head).toBe(HEAD);
    expect(putInSkippingRules).toHaveBeenCalledTimes(1);
  });

  it("keeps a transport failure unknown and a sign-in refusal failed, each sent once", async () => {
    const unknown = await onGitHub();
    unknown.host.pull = openPull({ readiness: "blocked" });
    const first = await unknown.prepareSkip();
    unknown.host.send = new ForgeError("transient", "could not reach GitHub: socket hang up");
    expect(await unknown.service.reviews.mergeReview(unknown.task.id, first.id)).toMatchObject({
      ok: false,
      stop: "outcome",
      problem: "could not reach GitHub: socket hang up",
    });
    expect(unknown.reviews()[0]?.sent?.outcome).toBe("unknown");

    const signIn = await onGitHub();
    signIn.host.pull = openPull({ readiness: "blocked" });
    const second = await signIn.prepareSkip();
    signIn.host.send = new ForgeError("sign-in", "GitHub answered 401");
    expect(await signIn.service.reviews.mergeReview(signIn.task.id, second.id)).toEqual({
      ok: false,
      text: "Cannot merge: GitHub answered 401. Nothing merged, and it is not sent again.",
      problem: "GitHub answered 401",
      stop: "sign-in",
    });
    expect(signIn.reviews()[0]?.sent?.outcome).toBe("failed");
    expect(signIn.putInSkippingRules).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when the pull request changed after the review, and stores the merge made outside it", async () => {
    const { service, task, host, prepareSkip, putInSkippingRules, forge } = await onGitHub();
    host.pull = openPull({ readiness: "blocked" });
    const review = await prepareSkip();
    const click = () => service.reviews.mergeReview(task.id, review.id);
    host.pull = openPull({ readiness: "blocked", base: "release" });
    expect(await click()).toEqual({
      ok: false,
      text: "Cannot merge: the pull request is not the one that was reviewed.",
      stop: "identity",
    });
    host.pull = openPull({ readiness: "blocked", state: "closed" });
    expect(await click()).toEqual({
      ok: false,
      text: "Cannot merge: the pull request was closed without merging.",
      stop: "closed",
    });
    host.pull = openPull({ readiness: "blocked", headSha: MERGED });
    expect(await click()).toEqual({
      ok: false,
      text: `Cannot merge: the pull request is at ${MERGED}, and the review covers ${HEAD}. Nothing merged. A new version needs a new review and a new click.`,
      stop: "moved",
    });
    host.pull = openPull({ readiness: "blocked" });
    host.rules = [SKIPPABLE, { id: 9, name: "reviews", bypass: "always", rules: ["pull_request"] }];
    expect(await click()).toEqual({
      ok: false,
      text: "Cannot merge: it would now also skip a review before merging (reviews), which the review did not name. Nothing merged. Prepare a new review.",
      stop: "protected",
    });
    host.rules = [SKIPPABLE];
    forge.names = ["typecheck-lint-build"];
    forge.states = ["failure"];
    expect(await click()).toEqual({
      ok: false,
      text: "Cannot merge: the check typecheck-lint-build failed after the review, which did not name it. Nothing merged. Prepare a new review.",
      stop: "checks",
    });
    expect(await service.reviews.reviewGate(task.id, review.id)).toBe(
      "Card refused: the check typecheck-lint-build failed after the review, which did not name it. Nothing merged. Prepare a new review.",
    );
    forge.states = ["success"];
    host.readFails = new ForgeError("transient", "could not reach GitHub: socket hang up");
    expect(await click()).toEqual({
      ok: false,
      text: "Cannot merge: the pull request could not be read. could not reach GitHub: socket hang up",
      stop: "transient",
    });
    host.readFails = undefined;
    Object.assign(forge, { putInSkippingRules: undefined });
    expect(await click()).toEqual({
      ok: false,
      text: "Cannot merge: this host cannot merge past its branch rules.",
    });
    Object.assign(forge, { putInSkippingRules });
    host.pull = openPull({ state: "closed", merged: true, mergedSha: MERGED });
    expect(await click()).toEqual({
      ok: true,
      text: "#23 is already merged on GitHub.",
      receipt: { head: HEAD, sha: MERGED, already: true },
    });
    expect(putInSkippingRules).not.toHaveBeenCalled();
  });
});

// INF-4360, direction A: "the app reads the sign-in's right to skip branch
// rules, and when GitHub refuses a merge for a skippable rule the crewmate
// puts up the skip card". The refusal and the rule set are the ones GitHub
// gave a project whose main branch asks for an approval from someone other
// than the last pusher, with an Admin role on the skip list.
describe("a kept merge GitHub refuses for its branch rules (INF-4360)", () => {
  const REFUSAL =
    "GitHub did not merge #23: Repository rule violations found\n\nNew changes require approval from someone other than the last pusher.\n\n";
  const MAIN_RULES = (bypass: ForgeRuleset["bypass"]): ForgeRuleset => ({
    id: 4,
    name: "main",
    bypass,
    mergeMethods: ["squash"],
    rules: ["deletion", "non_fast_forward", "pull_request", "required_linear_history"],
  });

  async function refused(bypass: ForgeRuleset["bypass"], headRepo = "x/y") {
    const world = await onGitHub();
    const review = await world.prepare();
    world.host.rules = [MAIN_RULES(bypass)];
    // GitHub read the pull request as mergeable until the merge went out,
    // then refused it and reads it as blocked.
    world.forge.putIn = async () => {
      world.host.pull = openPull({ readiness: "blocked", headRepo });
      throw new ForgeError("refused", REFUSAL);
    };
    const guard: MergeGuard = {
      head: HEAD,
      prNumber: 23,
      unattended: false,
      beforeDispatch: () => undefined,
    };
    return world.service.reviews.mergeReview(world.task.id, review.id, guard);
  }

  it("records that the sign-in may skip every rule set holding it, naming each rule", async () => {
    const answer = await refused("always");
    expect(answer).toMatchObject({
      ok: false,
      stop: "protected",
      skip: {
        may: true,
        rules: ["pull_request", "required_linear_history"].map((rule) => ({
          ruleset: "main",
          rule: mergeRuleWords(rule),
        })),
      },
    });
    expect(answer.text).toContain(REFUSAL.trim());
  });

  it("records that it may not, in the host's words, beside GitHub's own refusal", async () => {
    const answer = await refused("never");
    expect(answer).toMatchObject({
      ok: false,
      stop: "protected",
      skip: { may: false, why: "GitHub says your sign-in may not skip the rule set main." },
    });
    expect(answer.text).toContain(REFUSAL.trim());
  });

  // INF-4373's review: check_change skipRules refuses a fork's branch, so
  // the refusal must not steer to a card that cannot go up.
  it("records nothing for a branch outside the project, which skipRules refuses", async () => {
    const answer = await refused("always", "someone/y");
    expect(answer).toMatchObject({ ok: false, stop: "protected" });
    expect(answer).not.toHaveProperty("skip");
  });
});

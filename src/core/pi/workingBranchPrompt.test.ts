import { describe, expect, it } from "vitest";
import { buildCrewmateSystemPrompt } from "./piResources";

// The crew updates a branch the way the project says, and where nothing says
// rebases onto the working branch when one is set, else onto the default
// branch (INF-19594's approved plan).
describe("buildCrewmateSystemPrompt working branch", () => {
  it("names staging when set and the default branch when unset", () => {
    const unset = buildCrewmateSystemPrompt();
    expect(unset).toContain("git rebase onto the default branch");
    expect(unset).not.toContain("working branch");
    const set = buildCrewmateSystemPrompt(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      "staging",
    );
    expect(set).toContain("git rebase onto `staging`, this project's working branch");
    expect(set).toContain("push to `staging`, this project's working branch");
    expect(set).not.toContain("git rebase onto the default branch");
  });

  it("puts the project's way of updating a branch before the rebase, and an answer task's branch out of reach", () => {
    const prompt = buildCrewmateSystemPrompt();
    expect(prompt).toContain(
      "Bring a branch you ship up to date the way the project's instructions, a standing direction or your brief says; where none says, with git rebase onto the default branch, replaying only your changes; never git reset --soft onto it, which undoes newer work.",
    );
    expect(prompt).toContain("An answer task ships nothing: no commit, branch update, push,");
  });
});

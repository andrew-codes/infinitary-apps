import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { projectResources, projectSkillTrees } from "./projectResources";

/**
 * A project's own instructions and skills are read from inside its working
 * copy alone (docs/delivery-rigor.md, "Why instruction first"). Runs on real
 * Windows only (.github/windows-tests/project-instructions.yml): a folder
 * link there is a junction, which no other system has;
 * projectResources.bounded.test.ts covers links everywhere else.
 */

describe.runIf(process.platform === "win32")("a project's skill folders on Windows", () => {
  it("load through a junction that stays inside, and are left out through one that leads out", async () => {
    const root = scratchDir("infinitary-junctions-");
    const cwd = join(root, "repo");
    const skills = join(cwd, ".claude", "skills");
    const inside = join(cwd, "tools", "rivets");
    const outside = join(root, "elsewhere", "polish");
    for (const folder of [skills, inside, outside]) mkdirSync(folder, { recursive: true });
    writeFileSync(join(cwd, "AGENTS.md"), "Rivets are counted in pairs.");
    writeFileSync(join(inside, "SKILL.md"), "Kept in the project.");
    writeFileSync(join(outside, "SKILL.md"), "Kept somewhere else.");
    symlinkSync(inside, join(skills, "rivets"), "junction");
    symlinkSync(outside, join(skills, "polish"), "junction");

    const listed = await projectResources({ cwd });
    const trees = await projectSkillTrees({ cwd });

    const skipped = [{ path: ".claude/skills/polish", why: "outside" }];
    expect(listed.instructions?.content).toBe("Rivets are counted in pairs.");
    expect(listed.skills.map(({ name, text }) => ({ name, text }))).toEqual([
      { name: "rivets", text: "Kept in the project." },
    ]);
    expect(listed.skipped).toEqual(skipped);
    expect(trees.trees.flatMap((tree) => tree.files.map((file) => file.text))).toEqual([
      "Kept in the project.",
    ]);
    expect(trees.skipped).toEqual(skipped);
  });
});

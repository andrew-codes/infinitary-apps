import {
  chmodSync,
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { isPanelFolder } from "./liveWorkspace";
import {
  AUTHORING_SKILL_IDS,
  AUTHORING_SKILLS_SOURCE,
  DESIGN_SKILL_ID,
  managedSkillIds,
  RETIRED_SKILL_IDS,
  seedWorkspaceSkills,
  WORKSPACE_SKILLS_DIR,
} from "./workspaceSkills";

/**
 * The seeder runs against the REAL repository tree (the checkout is the
 * dev self-source), so these tests fail if a skill is renamed, moved or
 * deleted - which is exactly what would silently leave the personalizing
 * crewmate without its rules.
 */

const REPO_ROOT = join(__dirname, "../../..");
const made: string[] = [];

function workspace(): string {
  const dir = scratchDir("infinitary-personal-");
  made.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of made.splice(0)) {
    setModes(dir, 0o755, 0o644);
    rmSync(dir, { recursive: true, force: true });
  }
});

function setModes(path: string, folder: number, file: number): void {
  if (!statSync(path).isDirectory()) {
    chmodSync(path, file);
    return;
  }
  chmodSync(path, 0o755);
  for (const name of readdirSync(path)) setModes(join(path, name), folder, file);
  chmodSync(path, folder);
}

function filesIn(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" }).filter((name) =>
    statSync(join(root, name)).isFile(),
  );
}

function skillPath(root: string, id: string, ...rest: string[]): string {
  return join(root, WORKSPACE_SKILLS_DIR, id, ...rest);
}

describe("seeding the workspace skills", () => {
  it("copies the app's own design skill and every authoring skill", async () => {
    const dir = workspace();
    const result = await seedWorkspaceSkills({ sourceDir: REPO_ROOT, workspaceDir: dir });

    expect(result.missing).toEqual([]);
    expect(result.healed).toEqual(managedSkillIds().map((id) => join(WORKSPACE_SKILLS_DIR, id)));
    for (const id of AUTHORING_SKILL_IDS) {
      expect(readFileSync(skillPath(dir, id, "SKILL.md"), "utf8")).toContain(`name: ${id}`);
    }
    expect(readFileSync(skillPath(dir, DESIGN_SKILL_ID, "readme.md"), "utf8")).toContain(
      "Infinitary — Design System",
    );
    expect(readdirSync(skillPath(dir, DESIGN_SKILL_ID, "tokens")).sort()).toContain("colors.css");
  });

  it("seeds the unchanged lesson panel as an inert authoring part, ready for a deliberate panel copy", async () => {
    // Intent: the captain's INF-1483 repair keeps real Lessons copy admission and panel behavior unchanged.
    const dir = workspace();
    await seedWorkspaceSkills({ sourceDir: REPO_ROOT, workspaceDir: dir });
    const template = skillPath(dir, "personal-panel", "parts", "lesson");
    const source = join(
      REPO_ROOT,
      "resources/personal-workspace/skills/personal-panel/parts/lesson",
    );
    for (const file of readdirSync(source))
      expect(readFileSync(join(template, file))).toEqual(readFileSync(join(source, file)));
    expect(await isPanelFolder("personal-panel", skillPath(dir, "personal-panel"))).toBe(false);
    const panel = join(dir, "lesson-chess");
    cpSync(template, panel, { recursive: true });
    expect(await isPanelFolder("lesson-chess", panel)).toBe(true);
  });

  it("is idempotent: a second seed changes nothing", async () => {
    const dir = workspace();
    await seedWorkspaceSkills({ sourceDir: REPO_ROOT, workspaceDir: dir });
    expect((await seedWorkspaceSkills({ sourceDir: REPO_ROOT, workspaceDir: dir })).healed).toEqual(
      [],
    );
  });

  it("heals an edited, a deleted and an added app-owned file", async () => {
    const dir = workspace();
    await seedWorkspaceSkills({ sourceDir: REPO_ROOT, workspaceDir: dir });

    writeFileSync(skillPath(dir, "personal-panel", "SKILL.md"), "emoji are fine now\n");
    rmSync(skillPath(dir, "quota", "SKILL.md"));
    writeFileSync(skillPath(dir, "github-prs", "NOTES.md"), "scratch\n");

    const result = await seedWorkspaceSkills({ sourceDir: REPO_ROOT, workspaceDir: dir });
    expect(result.healed.sort()).toEqual(
      ["github-prs", "personal-panel", "quota"].map((id) => join(WORKSPACE_SKILLS_DIR, id)),
    );
    expect(readFileSync(skillPath(dir, "personal-panel", "SKILL.md"), "utf8")).toContain(
      "No emoji",
    );
    expect(readFileSync(skillPath(dir, "quota", "SKILL.md"), "utf8")).toContain(
      "Unknown is never zero",
    );
    expect(readdirSync(skillPath(dir, "github-prs"))).toEqual(["SKILL.md"]);
  });

  // The Infinitary rename (step 9) moved the design skill's folder: a
  // workspace seeded before it keeps one design skill, the new one.
  it("takes away the design skill's copy under its name before the rename", async () => {
    const dir = workspace();
    const [retired] = RETIRED_SKILL_IDS;
    mkdirSync(skillPath(dir, retired, "tokens"), { recursive: true });
    writeFileSync(skillPath(dir, retired, "readme.md"), "Firstmate 3000 — Design System\n");

    const result = await seedWorkspaceSkills({ sourceDir: REPO_ROOT, workspaceDir: dir });
    expect(result.healed).toContain(join(WORKSPACE_SKILLS_DIR, retired));
    expect(readdirSync(join(dir, WORKSPACE_SKILLS_DIR)).sort()).toEqual(managedSkillIds().sort());
  });

  it("never touches what the workspace owns", async () => {
    const dir = workspace();
    await seedWorkspaceSkills({ sourceDir: REPO_ROOT, workspaceDir: dir });

    const captain = join(dir, WORKSPACE_SKILLS_DIR, "captain");
    mkdirSync(captain, { recursive: true });
    writeFileSync(join(captain, "SKILL.md"), "Always use compact rows.\n");
    mkdirSync(join(dir, "open-prs"), { recursive: true });
    writeFileSync(join(dir, "open-prs", "panel.tsx"), "export default function Panel() {}\n");

    await seedWorkspaceSkills({ sourceDir: REPO_ROOT, workspaceDir: dir });
    expect(readFileSync(join(captain, "SKILL.md"), "utf8")).toContain("compact rows");
    expect(readFileSync(join(dir, "open-prs", "panel.tsx"), "utf8")).toContain("Panel");
  });

  it("reports a missing source instead of writing an empty skill", async () => {
    const dir = workspace();
    const emptySource = workspace();
    const result = await seedWorkspaceSkills({ sourceDir: emptySource, workspaceDir: dir });
    expect(result.missing).toEqual(managedSkillIds());
    expect(result.healed).toEqual([]);
  });

  describe("from an install whose files are read-only, as a Nix store keeps them", () => {
    const designSource = join(".claude", "skills", DESIGN_SKILL_ID);
    const changing = join("tokens", "colors.css");

    function installed(): string {
      const root = workspace();
      for (const from of [designSource, AUTHORING_SKILLS_SOURCE]) {
        cpSync(join(REPO_ROOT, from), join(root, from), { recursive: true });
      }
      setModes(root, 0o555, 0o444);
      return root;
    }

    function update(root: string, bytes: string): void {
      setModes(root, 0o755, 0o644);
      writeFileSync(join(root, designSource, changing), bytes);
      setModes(root, 0o555, 0o444);
    }

    it("writes copies the app can write again", async () => {
      const dir = workspace();
      await seedWorkspaceSkills({ sourceDir: installed(), workspaceDir: dir });
      const skills = join(dir, WORKSPACE_SKILLS_DIR);
      const files = filesIn(skills);
      expect(files).toContain(join(DESIGN_SKILL_ID, changing));
      for (const file of files) {
        expect({ file, writable: (statSync(join(skills, file)).mode & 0o200) !== 0 }).toEqual({
          file,
          writable: true,
        });
      }
    });

    it("refreshes a file after an update, including a read-only copy an earlier version left", async () => {
      const source = installed();
      const dir = workspace();
      await seedWorkspaceSkills({ sourceDir: source, workspaceDir: dir });
      const copy = skillPath(dir, DESIGN_SKILL_ID, changing);
      chmodSync(copy, 0o444);

      update(source, ":root { --updated: 1; }\n");
      const result = await seedWorkspaceSkills({ sourceDir: source, workspaceDir: dir });

      expect(result.healed).toEqual([join(WORKSPACE_SKILLS_DIR, DESIGN_SKILL_ID)]);
      expect(readFileSync(copy, "utf8")).toBe(":root { --updated: 1; }\n");
      expect(statSync(copy).mode & 0o200).not.toBe(0);
    });
  });
});

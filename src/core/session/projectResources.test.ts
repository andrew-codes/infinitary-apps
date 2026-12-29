import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type * as FsPromises from "node:fs/promises";
import { lstat, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { projectResources, projectSkillTrees, skippedProjectFilesText } from "./projectResources";

/**
 * A project's own instructions and skills are read from inside its working
 * copy alone, off the app's main thread and within a time limit
 * (docs/delivery-rigor.md, "Why instruction first"). Which links are
 * followed is `projectResources.bounded.test.ts`'s.
 *
 * The stand-ins act at one path: they hold the read a disk that does not
 * answer would hold, or change a file just after it was checked, as another
 * program could. Every read itself is real.
 */

vi.mock("node:fs/promises", { spy: true });

const real = await vi.importActual<typeof FsPromises>("node:fs/promises");

let checked: (path: string) => void = () => {};
const held = new Map<string, Promise<void>>();
const asked: string[] = [];

beforeEach(() => {
  vi.mocked(lstat).mockImplementation((async (path: string) => {
    const found = await real.lstat(path);
    checked(String(path));
    return found;
  }) as typeof lstat);
  vi.mocked(realpath).mockImplementation((async (path: string) => {
    asked.push(String(path));
    await held.get(String(path));
    return real.realpath(path);
  }) as typeof realpath);
});

afterEach(() => {
  vi.mocked(lstat).mockRestore();
  vi.mocked(realpath).mockRestore();
  checked = () => {};
  held.clear();
  asked.length = 0;
});

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

async function project() {
  const root = await real.realpath(scratchDir("infinitary-project-reads-"));
  const cwd = join(root, "repo");
  put(join(cwd, "AGENTS.md"), "Rivets are counted in pairs.\n");
  put(join(cwd, ".claude", "skills", "polish", "SKILL.md"), "Polish by hand.\n");
  put(join(root, "elsewhere", "AGENTS.md"), "Kept somewhere else.\n");
  put(join(root, "elsewhere", "polish", "SKILL.md"), "Kept somewhere else.\n");
  return { root, cwd };
}

describe("a project file changed between its check and its read", () => {
  it("is left out when a link outside takes the file's place", async () => {
    const { root, cwd } = await project();
    const file = join(cwd, "AGENTS.md");
    checked = (path) => {
      if (path !== file) return;
      rmSync(file);
      symlinkSync(join(root, "elsewhere", "AGENTS.md"), file);
    };
    const read = await projectResources({ cwd });
    expect(read.instructions).toBeUndefined();
    expect(read.skipped).toEqual([{ path: "AGENTS.md", why: "outside" }]);
  });

  it("is left out when a link outside takes its folder's place", async () => {
    const { root, cwd } = await project();
    const folder = join(cwd, ".claude", "skills", "polish");
    checked = (path) => {
      if (path !== join(folder, "SKILL.md")) return;
      renameSync(folder, join(root, "moved"));
      symlinkSync(join(root, "elsewhere", "polish"), folder, "junction");
    };
    const read = await projectResources({ cwd });
    expect(read.skills).toEqual([]);
    expect(read.skipped).toEqual([{ path: ".claude/skills/polish/SKILL.md", why: "outside" }]);
  });
});

describe("a project file whose read does not finish", () => {
  it("is given up at the limit with the main thread free, and nothing after it is read", async () => {
    const { cwd } = await project();
    const file = join(cwd, "AGENTS.md");
    let answer: () => void = () => {};
    held.set(file, new Promise((settle) => (answer = settle)));
    let beats = 0;
    const beat = setInterval(() => (beats += 1), 10);
    try {
      const read = await projectResources({ cwd }, { eachMs: 500 });
      expect(read).toEqual({ skills: [], skipped: [{ path: "AGENTS.md", why: "held" }] });
      expect(beats).toBeGreaterThan(5);
      expect(asked.filter((path) => path !== cwd)).toEqual([file]);
      expect(skippedProjectFilesText(read.skipped)).toContain("Reading AGENTS.md did not finish");
    } finally {
      clearInterval(beat);
      answer();
    }
  });

  it("is given up when all the reads together reach their limit, in folders whose links inside lead on in layers", async () => {
    const { cwd } = await project();
    const layers = 24;
    for (let layer = 0; layer < layers; layer += 1) {
      const at =
        layer === 0 ? join(cwd, ".claude", "skills", "layers") : join(cwd, `layer-${layer}`);
      mkdirSync(at, { recursive: true });
      for (const name of ["left", "right"])
        symlinkSync(join(cwd, `layer-${layer + 1}`), join(at, name), "junction");
    }
    put(join(cwd, `layer-${layers}`, "SKILL.md"), "Rivet in layers.\n");
    const read = await projectSkillTrees({ cwd }, { allMs: 500 });
    expect(read.instructions?.content).toBe("Rivets are counted in pairs.\n");
    expect(read.skipped).toEqual([
      { path: expect.stringMatching(/^\.claude\/skills\/layers\/left\//), why: "held" },
    ]);
  });
});

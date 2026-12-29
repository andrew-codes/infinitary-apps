import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { projectResources, projectSkillTrees } from "./projectResources";

/**
 * Formal verification (bounded check).
 * Rule: "Nothing a crewmate is served as its project's own instructions or
 * skills comes from outside the working copy, whatever links stand on the
 * way, and what lies inside it is still served." (docs/delivery-rigor.md,
 * "Why instruction first")
 *
 * Every way each file or folder on the way can stand is built on disk and
 * read by the real readers: the one Claude and Antigravity use, and Pi's.
 * What to expect is worked out from the placements alone, by following them.
 */

const INSIDE = "Kept in the project.";
const OUTSIDE = "Kept somewhere else.";

type Links = "relative" | "absolute";
const LINKS: readonly Links[] = ["relative", "absolute"];

function link(links: Links, to: string, at: string, kind: "dir" | "file"): void {
  mkdirSync(dirname(at), { recursive: true });
  symlinkSync(links === "relative" ? relative(dirname(at), to) : to, at, kind);
}

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Both readers' answers for one working copy, as one shape. */
async function readBoth(cwd: string) {
  const listed = await projectResources({ cwd });
  const trees = await projectSkillTrees({ cwd });
  return [
    {
      reader: "Claude's and Antigravity's",
      instructions: listed.instructions,
      skills: listed.skills.map((skill) => skill.text),
      skipped: listed.skipped,
    },
    {
      reader: "Pi's",
      instructions: trees.instructions,
      skills: trees.trees.flatMap((tree) => tree.files.map((file) => file.text)),
      skipped: trees.skipped,
    },
  ];
}

const FILE_PLACES = [
  "absent",
  "plain",
  "a link inside",
  "a link outside",
  "a link to nothing",
  "a link inside to a link outside",
  "a link outside to a link back inside",
] as const;
type FilePlace = (typeof FILE_PLACES)[number];

function placeFile(root: string, name: string, place: FilePlace, links: Links): void {
  const at = join(root, "repo", name);
  const inside = join(root, "repo", "kept", name);
  const outside = join(root, "elsewhere", name);
  const middle = `${name}.link`;
  switch (place) {
    case "absent":
      break;
    case "plain":
      put(at, `${INSIDE} ${name}`);
      break;
    case "a link inside":
      put(inside, `${INSIDE} ${name}`);
      link(links, inside, at, "file");
      break;
    case "a link outside":
      put(outside, OUTSIDE);
      link(links, outside, at, "file");
      break;
    case "a link to nothing":
      link(links, join(root, "elsewhere", "gone.md"), at, "file");
      break;
    case "a link inside to a link outside":
      put(outside, OUTSIDE);
      link(links, outside, join(root, "repo", "kept", middle), "file");
      link(links, join(root, "repo", "kept", middle), at, "file");
      break;
    case "a link outside to a link back inside":
      put(inside, `${INSIDE} ${name}`);
      link(links, inside, join(root, "elsewhere", middle), "file");
      link(links, join(root, "elsewhere", middle), at, "file");
      break;
  }
}

const HOLDS_INSIDE: readonly FilePlace[] = [
  "plain",
  "a link inside",
  "a link outside to a link back inside",
];
const LEADS_OUT: readonly FilePlace[] = ["a link outside", "a link inside to a link outside"];

const LEVEL_PLACES = ["plain", "a link inside", "a link outside"] as const;
type LevelPlace = (typeof LEVEL_PLACES)[number];

/** Builds `<top>/skills/polish/SKILL.md`, each level placed its own way; whether each really lies inside. */
function placeSkill(root: string, top: string, places: readonly LevelPlace[], links: Links) {
  const names = [top, "skills", "polish", "SKILL.md"];
  let folder = join(root, "repo");
  let inside = true;
  return names.map((name, level) => {
    const place = places[level];
    const file = level === names.length - 1;
    let real = join(folder, name);
    if (place !== "plain") {
      inside = place === "a link inside";
      real = join(root, inside ? "repo" : "elsewhere", `kept-${level}`, name);
      link(links, real, join(folder, name), file ? "file" : "dir");
    }
    if (file) {
      const head = "---\nname: polish\ndescription: Polishes.\n---\n";
      put(real, `${head}${inside ? INSIDE : OUTSIDE}`);
    } else mkdirSync(real, { recursive: true });
    folder = real;
    return inside;
  });
}

describe("what is served as a project's own comes from inside its working copy", () => {
  it("for every pair of instruction files, in both kinds of link (98 cases)", async () => {
    let cases = 0;
    for (const links of LINKS)
      for (const agents of FILE_PLACES)
        for (const claude of FILE_PLACES) {
          const root = scratchDir("infinitary-inside-files-");
          mkdirSync(join(root, "repo"));
          placeFile(root, "AGENTS.md", agents, links);
          placeFile(root, "CLAUDE.md", claude, links);
          const name = HOLDS_INSIDE.includes(agents)
            ? "AGENTS.md"
            : HOLDS_INSIDE.includes(claude)
              ? "CLAUDE.md"
              : undefined;
          const skipped = [
            ...(LEADS_OUT.includes(agents) ? ["AGENTS.md"] : []),
            ...(name !== "AGENTS.md" && LEADS_OUT.includes(claude) ? ["CLAUDE.md"] : []),
          ].map((path) => ({ path, why: "outside" }));
          for (const read of await readBoth(join(root, "repo")))
            expect(read, `AGENTS.md ${agents}, CLAUDE.md ${claude}, ${links} links`).toEqual({
              reader: read.reader,
              instructions: name && {
                path: name,
                content: `${INSIDE} ${name}`,
              },
              skills: [],
              skipped,
            });
          cases += 1;
        }
    expect(cases).toBe(98);
  });

  it("for every way the folders of a skill can stand, in both kinds of link (324 cases)", async () => {
    let cases = 0;
    for (const links of LINKS)
      for (const top of [".claude", ".agents"])
        for (const first of LEVEL_PLACES)
          for (const second of LEVEL_PLACES)
            for (const third of LEVEL_PLACES)
              for (const fourth of LEVEL_PLACES) {
                const places = [first, second, third, fourth];
                const root = scratchDir("infinitary-inside-skills-");
                mkdirSync(join(root, "repo"));
                const [, skills, folder, file] = placeSkill(root, top, places, links);
                const out = !skills
                  ? `${top}/skills`
                  : !folder
                    ? `${top}/skills/polish`
                    : !file
                      ? `${top}/skills/polish/SKILL.md`
                      : undefined;
                for (const read of await readBoth(join(root, "repo"))) {
                  const said = `${read.reader} reader, ${top}: ${places.join(", ")}, ${links} links`;
                  expect(read.skills.join("\n"), said).not.toContain(OUTSIDE);
                  expect(read.skills.length, said).toBe(out ? 0 : 1);
                  expect(read.skipped, said).toEqual(out ? [{ path: out, why: "outside" }] : []);
                }
                cases += 1;
              }
    expect(cases).toBe(324);
  });
});

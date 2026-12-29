import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ListedOutline } from "@shared/listings";
import type { RunbookFacts } from "@shared/runbooks";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { runbookOutline } from "./outline";
import { checkRunbookFiles } from "./runbookFiles";
import { Runbooks, runbookIndexEntry } from "./runbooks";

/**
 * The approved plan for an item's page in Community: "Check by machine across generated runbooks
 * that what the page says is inside is exactly what adding the same commit would serve", and the
 * public list's counting rule: a skill is a folder directly in the skills folder holding a SKILL.md,
 * a card part is an HTML file in the parts folder or a skill's folder, a panel is a folder once.
 * Each case writes one runbook's files and reads them twice: for its page, and as an added runbook.
 */

const SEED = 19_766;
const CASES = 300;
const TASKS_PER_CASE = 8;
/** One test over every case comes too near its time limit on a busy computer. */
const CASES_PER_TEST = 100;

type Next = () => number;
type Skill = { name: string; line?: string; text: string };

const some = <T>(next: Next, items: readonly T[], share = 0.5) =>
  items.filter(() => next() < share);

/** Front matter as authors write it, each beside the line a reader should see. */
const FRONT: { front: string; line?: string }[] = [
  {
    front: "---\nname: quiz\ndescription: Ask three questions.\n---\n",
    line: "Ask three questions.",
  },
  { front: '---\ndescription: "Score: one to five"\n---\n', line: "Score: one to five" },
  {
    front: "---\ndescription: >\n  Read the week\n  in one page.\n---\n",
    line: "Read the week in one page.",
  },
  { front: "---\ndescription: 作成したメモを読む\n---\n", line: "作成したメモを読む" },
  {
    front: "---\ndescription: <img src=x onerror=alert(1)>\n---\n",
    line: "<img src=x onerror=alert(1)>",
  },
  { front: "---\nname: bare\n---\n" },
  { front: "---\ndescription: [broken\n---\n" },
  { front: "" },
];

const SELECTORS = {
  kind: ["implement", "review", "answer"],
  place: ["project", "personal"],
  delivery: ["direct-pr", "local-only"],
  care: ["quick", "careful"],
  backend: ["pi", "claude"],
  project: ["shop", "desk"],
  sideEffect: [true, false],
  reader: [true, false],
  changes: ["*.css", "*.tsx"],
} as const;

/** More files than a new project holds, none in a folder the reach by file names sets aside. */
const SERVICE = Array.from({ length: 12 }, (_, at) => `api/orders${at}.go`);
const PROJECT_FILES = [
  SERVICE,
  [...SERVICE, "web/site.css"],
  [...SERVICE, "web/App.tsx", "web/site.css"],
];

function generated(next: Next) {
  const files: Record<string, string> = {};
  const skills: Skill[] = [];
  const parts = new Set<string>();
  const page = (path: string) => {
    files[path] = "<p>Receipt</p>";
    parts.add(path);
  };
  const manifest: Record<string, unknown> = {
    id: "study-coach",
    name: "Study coach",
    description: pickFrom(next, ["Plans a week of study.", "計画を立てる"]),
    author: "Ana",
    version: "1.0.0",
  };
  if (next() < 0.7) {
    manifest.firstmate = "guide.md";
    files["guide.md"] = "Ask what the exam covers.\n";
    if (next() < 0.7) manifest.firstmateWhen = "When someone names an exam";
  }
  if (next() < 0.8) {
    const count = Math.floor(next() * 4);
    const crew = Array.from({ length: count }, (_, at) => {
      files[`crew/${at}.md`] = `SECTION-${at}\n`;
      const when = Object.fromEntries(
        some(next, Object.keys(SELECTORS) as (keyof typeof SELECTORS)[], 0.2).map((by) => [
          by,
          some<string | boolean>(next, SELECTORS[by], 0.7),
        ]),
      );
      return {
        file: `crew/${at}.md`,
        ...(Object.keys(when).length > 0 || next() < 0.3 ? { when } : {}),
      };
    });
    manifest.crew = count === 1 && next() < 0.5 ? crew[0] : crew;
  }
  if (next() < 0.7) {
    manifest.skills = pickFrom(next, ["skills", "./skills/", "guides/skills"]);
    const root = manifest.skills === "guides/skills" ? "guides/skills" : "skills";
    files[`${root}/README.md`] = "What each skill is for.\n";
    for (const name of some(next, ["quiz", "mark-work", "Weekly_plan", "notes2"])) {
      const { front, line } = pickFrom(next, FRONT);
      const text = `${front}\n# ${name}\n\nTEXT-${name}\n`;
      files[`${root}/${name}/SKILL.md`] = text;
      skills.push({ name, text, ...(line === undefined ? {} : { line }) });
      if (next() < 0.4) page(`${root}/${name}/${pickFrom(next, ["card.html", "deep/Score.HTML"])}`);
      if (next() < 0.3) files[`${root}/${name}/nested/SKILL.md`] = "---\ndescription: Inner\n---\n";
    }
    // Neither is a skill, so neither its text nor its page is served.
    if (next() < 0.4) files[`${root}/drafts/page.html`] = "<p>Draft</p>";
    if (next() < 0.3) files[`${root}/.old/SKILL.md`] = "---\ndescription: Old\n---\n";
  }
  if (next() < 0.5) {
    manifest.parts = pickFrom(next, ["parts", "./parts"]);
    files["parts/words.md"] = "How to fill the receipt.\n";
    for (const name of some(next, ["receipt.html", "week/plan.html", "Table.HTML"]))
      page(`parts/${name}`);
  }
  if (next() < 0.3) files["samples/look.html"] = "<p>Not a part</p>";
  const titles: string[] = [];
  if (next() < 0.5) {
    const panels = some(next, ["timer", "progress"]).map((name) => {
      const titled = next() < 0.7;
      titles.push(titled ? `The ${name}` : name);
      files[`panels/${name}/panel.tsx`] = "export default () => null;\n";
      files[`panels/${name}/manifest.json`] = titled
        ? JSON.stringify({ title: `The ${name}` })
        : "{ broken";
      if (next() < 0.3) files[`panels/${name}/frame.html`] = "<p>Panel source</p>";
      return `panels/${name}`;
    });
    manifest.panels = next() < 0.3 ? [...panels, ...panels.map((one) => `./${one}/`)] : panels;
  }
  if (next() < 0.3) manifest.projects = some(next, SELECTORS.project);
  if (next() < 0.3) manifest.files = some(next, SELECTORS.changes, 0.7);
  files["runbook.json"] = JSON.stringify(manifest);
  return { files, skills, parts: [...parts].sort(), titles };
}

function task(next: Next): RunbookFacts {
  const place = pickFrom(next, SELECTORS.place);
  return {
    kind: pickFrom(next, SELECTORS.kind),
    place,
    delivery: pickFrom(next, SELECTORS.delivery),
    care: pickFrom(next, SELECTORS.care),
    backend: pickFrom(next, SELECTORS.backend),
    ...(place === "project" ? { project: pickFrom(next, SELECTORS.project) } : {}),
    ...(next() < 0.3 ? { sideEffect: true } : {}),
    ...(next() < 0.3 ? { reader: true } : {}),
    ...(next() < 0.8 ? { projectFiles: pickFrom(next, PROJECT_FILES) } : {}),
    ...(next() < 0.5 ? { changes: some(next, ["web/site.css", "web/App.tsx", "go.mod"]) } : {}),
  };
}

const ends = (names: readonly string[] | undefined, patterns: readonly string[]) =>
  (names ?? []).some((name) => patterns.some((pattern) => name.endsWith(pattern.slice(1))));

/** Which sections and skills a reader of the page expects this task's crewmate to get. */
function promised({ crew, skills }: Omit<ListedOutline, "turnsOff">, facts: RunbookFacts) {
  const nothing = { sections: [] as string[], skills: [] as string[] };
  if (!crew) return nothing;
  if (crew.projects && !(facts.project !== undefined && crew.projects.includes(facts.project)))
    return nothing;
  if (crew.files && !ends(facts.projectFiles, crew.files)) return nothing;
  const meets = ({ by, values }: { by: string; values: string[] }) => {
    if (by === "changes") return ends(facts.changes, values);
    const fact = facts[by as keyof RunbookFacts];
    const switches = by === "sideEffect" || by === "reader";
    return values.includes(String(switches ? (fact ?? false) : (fact ?? "")));
  };
  return {
    sections: crew.sections.flatMap((conditions, at) =>
      conditions.every(meets) ? [`SECTION-${at}`] : [],
    ),
    skills: skills.map(({ name }) => name),
  };
}

const next = seededRandom(SEED);
const cases = Array.from({ length: CASES }, (_, at) => ({
  at,
  made: generated(next),
  tasks: Array.from({ length: TASKS_PER_CASE }, () => task(next)),
}));
const groups = Array.from({ length: CASES / CASES_PER_TEST }, (_, group) => {
  const from = group * CASES_PER_TEST;
  const to = from + CASES_PER_TEST;
  return [`${from} to ${to - 1}`, cases.slice(from, to)] as const;
});

describe("what an item's page says is inside a runbook", () => {
  it.each(groups)("is what adding it serves, generated runbooks %s", async (_which, group) => {
    const root = scratchDir("infinitary-outline-");
    const builtins = join(root, "builtins");
    mkdirSync(builtins);
    const dir = join(root, "study-coach");
    const met = { sections: 0, withheld: 0, skills: 0, parts: 0, panels: 0, guides: 0 };
    for (const { at, made, tasks } of group) {
      rmSync(dir, { recursive: true, force: true });
      for (const [name, text] of Object.entries(made.files)) {
        mkdirSync(dirname(join(dir, name)), { recursive: true });
        writeFileSync(join(dir, name), text);
      }
      const says = `case ${at}: ${made.files["runbook.json"]}`;
      const page = await runbookOutline(dir, checkRunbookFiles(dir));
      const books = new Runbooks(
        builtins,
        { getRunbookStates: () => ({}), setRunbookStates: () => {} },
        () => [dir],
      );

      const index = books.firstmate().text.split("\n").slice(1);
      expect(index, says).toEqual(
        page.guide === undefined
          ? []
          : [`${runbookIndexEntry({ id: "study-coach", name: "Study coach" })}${page.guide}`],
      );
      expect(
        page.skills.map(({ name, line }) => ({ name, line })),
        says,
      ).toEqual(
        [...made.skills]
          .sort((a, b) => (a.name < b.name ? -1 : 1))
          .map(({ name, line }) => ({ name, line })),
      );
      expect(page.parts, says).toEqual(made.parts);
      expect(page.panels, says).toEqual(made.titles);
      expect(
        [...new Map(books.panels().map((panel) => [panel.dir, panel.id])).values()],
        says,
      ).toHaveLength(page.panels.length);
      expect(
        [
          ...new Set(
            books
              .list()
              .flatMap((book) => book.panels ?? [])
              .map(({ title }) => title),
          ),
        ],
        says,
      ).toEqual(page.panels);

      for (const facts of tasks) {
        const got = books.crew(facts);
        const expected = promised(page, facts);
        const about = `${says}\n${JSON.stringify(facts)}`;
        expect(got.text.match(/SECTION-\d/g) ?? [], about).toEqual(expected.sections);
        expect(
          got.skills.map(({ name }) => name),
          about,
        ).toEqual(expected.skills);
        for (const skill of got.skills) {
          const listed = page.skills.find(({ name }) => name === skill.name);
          const text = Buffer.from(skill.files["SKILL.md"] ?? "", "base64").toString();
          expect(text, about).toBe(made.files[listed?.file ?? ""]);
        }
        met.sections += expected.sections.length;
        met.withheld += (page.crew?.sections.length ?? 0) - expected.sections.length;
      }
      met.skills += page.skills.length;
      met.parts += page.parts.length;
      met.panels += page.panels.length;
      met.guides += page.guide === undefined ? 0 : 1;
    }
    // Every kind of content came up often enough for the comparison to mean something.
    for (const [kind, times] of Object.entries(met))
      expect(times, kind).toBeGreaterThan(CASES_PER_TEST / 6);
  });
});

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { rigorSchema } from "../../shared/rigor";
import { workKindSchema } from "../../shared/routingPolicy";
import type { RunbookFacts } from "../../shared/runbooks";
import { type ProjectRunbookSource, Runbooks } from "./runbooks";

// Intent: INF-17678's approved plan - "the runbook should not add overhead to every
// user, only users whose crew need to work on UI". The fixtures are the bundled
// runbooks and the file names of the project shapes they meet.
const root = join(__dirname, "../../../resources/runbooks");
const SKILL = "clean-ui";
const SECTION = readFileSync(join(root, "clean-ui/review.md"), "utf8").trim();

const service = [
  ...["README.md", "go.mod", "go.sum", "main.go", "Dockerfile", "Makefile", "docs/demo/App.tsx"],
  ...["api/orders.go", "store/orders.go", "store/schema.sql", "deploy/service.yaml"],
];
const task: RunbookFacts = {
  kind: "implement",
  place: "project",
  delivery: "direct-pr",
  care: "standard",
  backend: "pi",
  project: "shop",
};

/** Runbooks over the real bundle, its switches kept in memory. */
function books(personal?: string) {
  let states: Record<string, boolean> = {};
  const settings = {
    getRunbookStates: () => states,
    setRunbookStates: (next: Record<string, boolean>) => {
      states = next;
    },
  };
  return new Runbooks(root, settings, () => [], personal);
}
const bundled = books();
const skills = (from: Runbooks, projectFiles?: readonly string[]) =>
  from.crew({ ...task, ...(projectFiles ? { projectFiles } : {}) }).skills.map(({ name }) => name);

function write(dir: string, manifest: object) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "runbook.json"),
    JSON.stringify({ author: "You", version: "1.0.0", description: "House rules.", ...manifest }),
  );
  writeFileSync(join(dir, "crew.md"), "HOUSE-RULES\n");
}

describe("Clean UI's reach", () => {
  it("adds nothing to any task of a project with no screens, whatever the task's facts", () => {
    const off = books();
    off.set("clean-ui", false);
    const differs: string[] = [];
    let cases = 0;
    const answer = (from: Runbooks, facts: RunbookFacts) => {
      // `sha` covers the served text and every skill file.
      const { sha, served, wakes, sectionAsks } = from.crew(facts);
      return JSON.stringify([sha, served, wakes, sectionAsks]);
    };
    for (const kind of workKindSchema.options)
      for (const place of ["project", "personal"] as const)
        for (const delivery of ["direct-pr", "queue-pr", "local-only", "none"])
          for (const care of [...rigorSchema.options, "none"])
            for (const special of [{}, { sideEffect: true }, { reader: true }]) {
              const facts = {
                ...{ ...task, kind, place, delivery, care, ...special },
                projectFiles: service,
              };
              cases++;
              if (answer(bundled, facts) !== answer(off, facts))
                differs.push(JSON.stringify(facts));
            }
    expect(differs).toEqual([]);
    expect(cases).toBe(864);
  }, 60_000);

  it.each([
    ["a web app", "web/src/App.tsx"],
    ["a Rails app", "app/views/orders/index.html.erb"],
    ["a plain site", "public/index.html"],
    ["an iPhone app", "App/Assets.xcassets/Logo.imageset/Contents.json"],
    ["an Android app", "app/src/main/AndroidManifest.xml"],
    ["a Flutter app", "pubspec.yaml"],
    ["a Unity game", "Assets/UI/Menu.uxml"],
  ])("offers %s's crewmates the skill and adds no words to their prompt", (_shape, screen) => {
    expect(skills(bundled, [...service, screen])).toContain(SKILL);
    expect(bundled.crew({ ...task, projectFiles: [...service, screen] }).text).toBe(
      bundled.crew({ ...task, projectFiles: service }).text,
    );
  });

  it("offers a new project the skill, and a project whose files could not be read nothing", () => {
    expect(skills(bundled, ["README.md"])).toContain(SKILL);
    expect(skills(bundled, undefined)).not.toContain(SKILL);
  });

  it("serves a review its section only for a change that touches a screen", () => {
    const at = { ...task, kind: "review", projectFiles: [...service, "web/App.tsx"] };
    const sections = (changes: string[], kind = "review") =>
      bundled.reviewSections({ ...at, kind, changes });
    expect(sections(["api/orders.go", "web/App.tsx"])).toEqual([SECTION]);
    expect(sections(["app/src/main/res/layout/order.xml"])).toEqual([SECTION]);
    expect(sections(["api/orders.go", "pom.xml"])).toEqual([]);
    expect(sections([])).toEqual([]);
    expect(sections(["web/App.tsx"], "implement")).toEqual([]);
    // Its project holds no screen, so nothing of the runbook reaches it.
    expect(
      bundled.reviewSections({ ...at, projectFiles: service, changes: ["docs/demo/App.tsx"] }),
    ).toEqual([]);
    // The prompt itself never carries it, since the change under review moves.
    expect(bundled.crew(at).text).not.toContain(SECTION);
  });
});

describe("a runbook of your own that names files", () => {
  const manifest = {
    id: "house-rules",
    name: "House rules",
    files: ["*.sql"],
    crew: [
      { file: "crew.md", when: { kind: ["implement"] } },
      { file: "crew.md", when: { kind: ["review"], changes: ["migrations/**"] } },
    ],
  };

  it("reaches by both fields as a personal runbook, and its crew part shows them", () => {
    const personal = join(scratchDir("inf-reach-personal-"), "runbooks");
    write(join(personal, "house-rules"), manifest);
    const own = books(personal);
    const other = service.filter((file) => file !== "store/schema.sql").concat("api/x.go");
    expect(own.crew({ ...task, projectFiles: service }).text).toContain("HOUSE-RULES");
    expect(own.crew({ ...task, projectFiles: other }).text).not.toContain("HOUSE-RULES");
    const review = { ...task, kind: "review", projectFiles: service };
    expect(own.reviewSections({ ...review, changes: ["store/migrations/1.sql"] })).toEqual([
      "HOUSE-RULES",
    ]);
    expect(own.reviewSections({ ...review, changes: ["store/orders.go"] })).toEqual([]);
    // A computer's policy judges a session by the runbooks it names, before any round serves the section.
    expect(own.crew(review).served).toContainEqual({ id: "house-rules", source: "personal" });
    expect(own.crewPart("House rules")).toMatchObject({
      files: ["*.sql"],
      sections: [
        { when: { kind: ["implement"] } },
        { when: { kind: ["review"], changes: ["migrations/**"] } },
      ],
    });
  });

  it("reaches the same way as a copy of Clean UI and as a project's own runbook", () => {
    const personal = join(scratchDir("inf-reach-copy-"), "runbooks");
    const own = books(personal);
    own.copy("clean-ui", "my-clean-ui", "My clean UI");
    own.set("my-clean-ui", true);
    expect(skills(own, [...service, "web/App.tsx"])).toContain(SKILL);
    expect(skills(own, service)).not.toContain(SKILL);

    const dir = join(scratchDir("inf-reach-project-"), "house-rules");
    write(dir, manifest);
    const project = { id: "p", name: "Shop" };
    const theirs = books();
    theirs.bindProjects(
      {
        projectOf: () => project,
        serving: () => [
          { manifest: { ...manifest, id: "house-rules@shop", description: "" }, dir, project },
        ],
        folderOf: () => undefined,
        subscribe: () => () => {},
      } as unknown as ProjectRunbookSource,
      () => true,
    );
    expect(theirs.crew({ ...task, projectFiles: service }).text).toContain("HOUSE-RULES");
    expect(
      theirs.crew({ ...task, projectFiles: ["a.go", ...service.slice(0, 9), "b.go"] }).text,
    ).not.toContain("HOUSE-RULES");
  });

  it("is listed with a reason when a pattern names no file", () => {
    const personal = join(scratchDir("inf-reach-broken-"), "runbooks");
    write(join(personal, "house-rules"), { ...manifest, files: ["/index.html"] });
    const row = books(personal)
      .list()
      .find((book) => book.source === "personal");
    expect(row?.error).toBe("Check runbook.json: its fields could not be read.");
  });

  it("asks for a project's file names only while a runbook that is on names some", () => {
    const own = books();
    expect(own.asksProjectFiles("shop")).toBe(true);
    own.set("clean-ui", false);
    expect(own.asksProjectFiles("shop")).toBe(false);
  });
});

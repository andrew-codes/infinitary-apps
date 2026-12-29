import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type StubApi, startStubApi } from "../../../tests/helpers/anthropicDialect";
import {
  filesFromOutside,
  installClaudePlugin,
  linkOutsidePlugin,
  OUTSIDE_THE_PLUGIN,
} from "../../../tests/helpers/claudePluginHome";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { Runbooks } from "../runbooks/runbooks";
import type { SessionSpec } from "../session/session";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { createPiSessionFactory } from "./session";

/**
 * What a Pi crewmate's coding session carries of its working copy
 * (FI3-789): real Pi, in process, opened through the factory the way the
 * supervisor opens it, against a local stub API that keeps the request -
 * so what is checked is the system prompt Pi actually sent. The working
 * copy's AGENTS.md (or its CLAUDE.md) and the skills under its
 * `.claude/skills` and `.agents/skills` reach the model; an instruction
 * file or skill in the folder above it, or in the app's agentDir where
 * Pi's own loader would look, never does.
 */

/** The folder whose listing never answers, given up at a limit short enough to wait for. */
const reads = vi.hoisted(() => ({ held: undefined as string | undefined }));
vi.mock("../workspace/heldReads", async (importOriginal) => {
  const real = await importOriginal<typeof import("../workspace/heldReads")>();
  return {
    ...real,
    FOLDER_READ_LIMIT_MS: 1_000,
    sharedRead: <T>(key: string, read: () => Promise<T>) =>
      reads.held && key.includes(reads.held)
        ? new Promise<T>(() => {})
        : real.sharedRead(key, read),
  };
});

const PROVIDER = "fm-project";
const MODEL = "stub-1";

let api: StubApi;

beforeAll(async () => {
  api = await startStubApi();
});

afterAll(async () => {
  await api.close();
});

afterEach(() => {
  reads.held = undefined;
  vi.unstubAllEnvs();
});

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function plantSkill(root: string, name: string, description: string): string {
  const file = join(root, name, "SKILL.md");
  put(file, `---\nname: ${name}\ndescription: ${description}\n---\nFollow ${name}.\n`);
  return file;
}

/** A working copy inside a folder of its own, beside the app's agentDir. */
async function world() {
  const root = scratchDir("infinitary-pi-project-");
  const store = join(root, "store");
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const modelsPath = join(store, "models.json");
  writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        [PROVIDER]: {
          name: "Project stub",
          baseUrl: api.url,
          api: "anthropic-messages",
          apiKey: "stub-key",
          models: [{ id: MODEL, name: "Stub", input: ["text"], maxTokens: 32_000 }],
        },
      },
    }),
  );
  const runtime = await ModelRuntime.create({
    authPath: join(store, "auth.json"),
    modelsPath,
    allowModelNetwork: false,
  });
  const agentDir = join(root, "pi-agent");
  const cwd = join(root, "worktrees", "repo");
  mkdirSync(cwd, { recursive: true });
  // Where Pi's own loader would also look: the agentDir and every folder above.
  put(join(agentDir, "AGENTS.md"), "Planted in the agentDir.\n");
  plantSkill(join(agentDir, "skills"), "agent-dir-skill", "Planted in the agentDir.");
  put(join(root, "worktrees", "AGENTS.md"), "Planted above the working copy.\n");
  plantSkill(join(root, "worktrees", ".agents", "skills"), "above-skill", "Planted above.");
  const open = (extra: Partial<SessionSpec> = {}, recordDir?: string) =>
    createPiSessionFactory({ agentDir }).open({
      ...codingSpec({
        binding: { backend: "pi", runtime },
        cwd,
        model: { provider: PROVIDER, id: MODEL },
        ...(recordDir ? { recordDir } : {}),
      }),
      ...extra,
    });
  const system = async (session: Awaited<ReturnType<typeof open>>): Promise<string> => {
    const next = api.nextRequest();
    await session.prompt("Which way?");
    const request = await next;
    return JSON.stringify(request.body.system ?? "");
  };
  const served = async (
    personalResources = false,
    extra: Partial<SessionSpec> = {},
  ): Promise<string> => {
    const session = await open({ personalResources, ...extra });
    const sent = await system(session);
    session.dispose();
    return sent;
  };
  return { cwd, served, open, system, home: root };
}

describe("a Pi crewmate's working copy", () => {
  // docs/personal-resources.md: a skill digest worked out from part of the
  // project's skill names is recorded as unknown.
  it("records the person's skill digest as unknown when the project's skills were read only in part", async () => {
    const { cwd, open, system, home } = await world();
    put(join(home, "AGENTS.md"), "Personal tone.");
    const recordDir = join(home, "record");
    mkdirSync(recordDir);
    reads.held = join(cwd, ".claude", "skills");
    const session = await open({ personalResources: true, personalRoot: home }, recordDir);
    await system(session);
    session.dispose();
    const [file] = readdirSync(recordDir).filter((name) => name.endsWith(".jsonl"));
    const recorded = readFileSync(join(recordDir, file as string), "utf8")
      .split("\n")
      .filter((line) => line.includes('"personal-resources"'))
      .map((line) => JSON.parse(line).data);
    expect(recorded).toEqual([
      { instructions: expect.stringMatching(/^[0-9a-f]{64}$/), skills: null },
    ]);
  });

  it("reaches the model as its AGENTS.md and the skills in both of its skill folders, and nothing from above or the agentDir", async () => {
    const { cwd, served } = await world();
    put(join(cwd, "AGENTS.md"), "Rivets are counted in pairs.\n");
    put(join(cwd, "CLAUDE.md"), "Rivets are counted alone.\n");
    const design = plantSkill(join(cwd, ".claude", "skills"), "design", "The design rules.");
    const release = plantSkill(join(cwd, ".agents", "skills"), "release", "How to release.");
    // A name both folders hold is the first folder's.
    plantSkill(join(cwd, ".agents", "skills"), "design", "A second design, never served.");
    const system = await served();
    expect(system).toContain("Rivets are counted in pairs.");
    expect(system).toContain(`<project_instructions path=\\"AGENTS.md\\">`);
    expect(system).toContain("<name>design</name>");
    expect(system).toContain(`<location>${design}</location>`);
    expect(system).toContain("<name>release</name>");
    expect(system).toContain(`<location>${release}</location>`);
    for (const absent of [
      "Rivets are counted alone.",
      "A second design, never served.",
      "Planted in the agentDir.",
      "agent-dir-skill",
      "Planted above",
      "above-skill",
    ]) {
      expect(system, absent).not.toContain(absent);
    }
  });

  it("reaches the model as its CLAUDE.md when it has no AGENTS.md", async () => {
    const { cwd, served } = await world();
    put(join(cwd, "CLAUDE.md"), "Rivets are counted alone.\n");
    const system = await served();
    expect(system).toContain(`<project_instructions path=\\"CLAUDE.md\\">`);
    expect(system).toContain("Rivets are counted alone.");
  });

  it("adds nothing to the prompt when it has no instruction file and no skill", async () => {
    const { served } = await world();
    const system = await served();
    expect(system).not.toContain("project_instructions");
    expect(system).not.toContain("available_skills");
    expect(system).not.toContain("Planted");
  });
});

// The project's own instructions and skills are the ones inside its working
// copy (docs/delivery-rigor.md); a fenced session reads nothing past it
// (docs/agents-reach.md, "An unsafe data reader").
describe.each([
  { who: "an unsafe data reader", extra: { fenced: true as const } },
  { who: "an ordinary crewmate", extra: {} },
])("$who whose working copy links its instructions and skills", ({ extra }) => {
  const outside = async () => {
    const made = await world();
    const shared = join(made.home, "shared");
    put(join(shared, "rules.md"), "Rules kept outside the project.\n");
    plantSkill(shared, "polish", "A skill kept outside the project.");
    mkdirSync(join(made.cwd, ".claude", "skills"), { recursive: true });
    return { ...made, shared };
  };

  it("is served none that lead out of it, and is told which were left out", async () => {
    const { cwd, served, shared } = await outside();
    symlinkSync(join(shared, "rules.md"), join(cwd, "AGENTS.md"));
    symlinkSync(join(shared, "polish"), join(cwd, ".claude", "skills", "polish"), "junction");
    const skipped: unknown[] = [];
    const system = await served(false, {
      ...extra,
      projectFilesSkipped: (files) => skipped.push(...files),
    });
    expect(system).not.toContain("Rules kept outside the project.");
    expect(system).not.toContain("A skill kept outside the project.");
    expect(system).toContain("AGENTS.md, .claude/skills/polish");
    expect(skipped).toEqual([
      { path: "AGENTS.md", why: "outside" },
      { path: ".claude/skills/polish", why: "outside" },
    ]);
  });

  it("is served those that stay inside it", async () => {
    const { cwd, served } = await outside();
    put(join(cwd, "docs", "rules.md"), "Rivets are counted in pairs.\n");
    plantSkill(join(cwd, "tools"), "polish", "Project polish.");
    symlinkSync(join("docs", "rules.md"), join(cwd, "AGENTS.md"));
    symlinkSync(join(cwd, "tools", "polish"), join(cwd, ".claude", "skills", "polish"), "junction");
    const skipped: unknown[] = [];
    const system = await served(false, {
      ...extra,
      projectFilesSkipped: (files) => skipped.push(...files),
    });
    expect(system).toContain("Rivets are counted in pairs.");
    expect(system).toContain("Project polish.");
    expect(skipped).toEqual([]);
  });
});

it("opts in only to this Mac's file and skills, with project names winning and no user extensions", async () => {
  const { cwd, served, home } = await world();
  vi.stubEnv("HOME", home);
  put(join(home, "AGENTS.md"), "Personal tone: concise sentences.");
  plantSkill(join(home, ".agents", "skills"), "personal-rivets", "Personal rivet guidance.");
  plantSkill(join(home, ".claude", "skills"), "design", "Personal design, shadowed.");
  plantSkill(join(cwd, ".claude", "skills"), "design", "Project design wins.");
  put(join(home, ".pi", "agent", "AGENTS.md"), "Pi setup never served.");
  const off = await served();
  expect(off).not.toContain("Personal tone");
  expect(off).not.toContain("personal-rivets");
  const on = await served(true);
  expect(on).toContain("Personal tone: concise sentences.");
  expect(on).toContain("personal_instructions");
  expect(on).toContain("Crew rules win on delivery");
  expect(on).toContain("Personal rivet guidance.");
  expect(on).toContain("Project design wins.");
  expect(on).not.toContain("Personal design, shadowed.");
  expect(on).not.toContain("Pi setup never served.");
  console.info("Pi served personal resources:", on);
});

// The captain's feature request: the skills of the Claude Code plugins turned
// on in ~/.claude/settings.json reach other crewmates by their bare names.
it("serves a turned-on Claude Code plugin's skills below the person's own, naming its folder", async () => {
  const { served, home } = await world();
  // The client library's settings reader reads this HOME's settings file.
  vi.stubEnv("HOME", home);
  vi.stubEnv("CLAUDE_CONFIG_DIR", join(home, ".claude"));
  const plugin = installClaudePlugin(home, { name: "claude-security" });
  const off = installClaudePlugin(home, { name: "hookify" });
  put(
    join(plugin.root, "skills", "rivets", "SKILL.md"),
    "---\nname: rivets\ndescription: Plugin rivets, shadowed.\n---\n",
  );
  plantSkill(join(home, ".agents", "skills"), "rivets", "Your own rivets.");
  put(
    join(home, ".claude", "settings.json"),
    JSON.stringify({ enabledPlugins: { [plugin.id]: true, [off.id]: false } }),
  );
  // Links that lead outside the plugin are not its own: nothing they reach is served.
  linkOutsidePlugin(home, plugin.root);
  expect(await served()).not.toContain("claude-security");
  const on = await served(true);
  expect(on).toContain("<name>claude-security</name>");
  // The plugin is served from its own files, staged beside the session's record.
  const root = /- claude-security: ([^\s]+) \(skills: claude-security\)/.exec(on)?.[1];
  expect(root).toBeDefined();
  expect(root).not.toBe(plugin.root);
  expect(on).toContain(
    `<location>${join(root as string, "skills", "claude-security", "SKILL.md")}</location>`,
  );
  expect(readFileSync(join(root as string, "tools", "render_report.py"), "utf8")).toBe(
    "print('report')\n",
  );
  expect(filesFromOutside(root as string)).toEqual([]);
  expect(on).toContain("Your own rivets.");
  for (const absent of ["Plugin rivets, shadowed.", "hookify", "scan-verifier", OUTSIDE_THE_PLUGIN])
    expect(on, absent).not.toContain(absent);
});

// The approved plan for organizations adopting the app: an administrator's
// disableRepositorySkills leaves a working copy's skills out and its
// AGENTS.md in, and the person's own skills still load (docs/managed-policy.md).
it("lists no working-copy skill under the repository skills policy, keeping its AGENTS.md and the person's own skills", async () => {
  const { cwd, served, home } = await world();
  vi.stubEnv("HOME", home);
  put(join(cwd, "AGENTS.md"), "Rivets are counted in pairs.\n");
  plantSkill(join(cwd, ".claude", "skills"), "design", "The project's design rules.");
  plantSkill(join(cwd, ".agents", "skills"), "release", "The project's release steps.");
  plantSkill(join(home, ".agents", "skills"), "personal-rivets", "Personal rivet guidance.");
  const on = await served(true);
  expect(on).toContain("<name>design</name>");
  const off = await served(true, { noRepositorySkills: true });
  expect(off).toContain("Rivets are counted in pairs.");
  expect(off).toContain("Personal rivet guidance.");
  for (const absent of ["<name>design</name>", "<name>release</name>", "The project's design"])
    expect(off, absent).not.toContain(absent);
});

// The approved plan's disableClaudePluginSkills: no Claude Code plugin skill
// is served, while the person's own skills still are (docs/managed-policy.md).
it("serves no Claude Code plugin skill under the plugin skills policy, keeping the person's own", async () => {
  const { served, home } = await world();
  vi.stubEnv("HOME", home);
  vi.stubEnv("CLAUDE_CONFIG_DIR", join(home, ".claude"));
  const plugin = installClaudePlugin(home, { name: "claude-security" });
  put(
    join(home, ".claude", "settings.json"),
    JSON.stringify({ enabledPlugins: { [plugin.id]: true } }),
  );
  plantSkill(join(home, ".agents", "skills"), "rivets", "Your own rivets.");
  expect(await served(true)).toContain("<name>claude-security</name>");
  const off = await served(true, { noClaudePluginSkills: true });
  expect(off).toContain("Your own rivets.");
  expect(off).not.toContain("claude-security");
});

it("INF-2054 keeps a session's runbook skills where its prompt names them while another session of its task opens", async () => {
  // Every session of a task records into one folder, and two can be open at
  // once (FIRS-5); the next one opens here after the runbooks were switched
  // off, so it serves none.
  const { open, system } = await world();
  const recordDir = scratchDir("infinitary-pi-record-");
  const runbookSkills = new Runbooks(
    join(process.cwd(), "resources/runbooks"),
    new SettingsStore(openInMemoryDatabase()),
  ).crew({
    kind: "implement",
    place: "project",
    delivery: "direct-pr",
    care: "standard",
    backend: "pi",
  }).skills;
  const [skill] = runbookSkills;
  if (!skill) throw new Error("The bundle serves no runbook skill.");
  const first = await open({ runbookSkills }, recordDir);
  const sent = await system(first);
  const location = sent.match(
    new RegExp(`<name>${skill.name}</name>[\\s\\S]*?<location>([^<]+)</location>`),
  )?.[1];
  expect(location).toBeDefined();
  const second = await open({ runbookSkills: [] }, recordDir);
  expect(readFileSync(location ?? "", "utf8")).toBe(
    Buffer.from(skill.files["SKILL.md"] ?? "", "base64").toString("utf8"),
  );
  second.dispose();
  first.dispose();
  await Promise.all([first.closed(), second.closed()]);
});

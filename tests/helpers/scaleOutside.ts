import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeClaudeProjectDir } from "@core/claude/claudeTranscript";
import { hostEnv } from "@core/hostEnv";
import {
  ClaudeFiles,
  FIRSTMATE_READER,
  IntegrationSettingsStore,
  IntegrationsService,
  mcpIntegration,
  OutsideReads,
  SavedOutsideData,
} from "@core/integrations";
import { McpServerStore } from "@core/integrations/providers/mcp/store";
import type { AppPaths } from "@core/paths";
import type { TaskService } from "@core/tasks/taskService";
import { atUtilityQos } from "@core/utilityQos";
import { fencedAnswer } from "@shared/outsideData";
import { expect, vi } from "vitest";
import { outsidePlaces } from "./outsidePlaces";
import type { scaleMeter } from "./scaleWork";

type Meter = ReturnType<typeof scaleMeter>;

// INF-14977: the server's saved tool descriptions alone are enough to build
// its catalog. No program, network call or account belongs in a list read.
export async function measureTracker(
  { measure, payload, catalogs }: Meter,
  paths: AppPaths,
  large: boolean,
) {
  const root = join(paths.userData, "integrations");
  const tools = [
    "issue",
    "project",
    "comment",
    "label",
    "milestone",
    "sprint",
    "board",
    "epic",
  ].flatMap((record) =>
    ["list", "get", "create", "update", "delete"].flatMap((verb) =>
      Array.from({ length: large ? 7 : 1 }, (_, area) => {
        const tool = `${verb}_${record}_${area}`;
        return {
          tool,
          action: tool,
          readOnly: verb === "list" || verb === "get",
          schema: { type: "object", properties: { id: { type: "string" } } },
        };
      }),
    ),
  );
  new McpServerStore(root).write([
    {
      id: "mcp-tracker",
      name: "Tracker",
      runs: "./tracker-mcp",
      health: "ok",
      tools,
      resources: [],
      subscribe: false,
    },
  ]);
  const binding = mcpIntegration({
    root,
    env: () => hostEnv(),
    belowUi: atUtilityQos,
    cwd: () => root,
    version: "0.0.0-test",
    changed: () => {},
  });
  const service = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(root),
  });
  const builds = vi.spyOn(binding, "connections");
  try {
    let revision: string | undefined;
    await measure("MCP settings", () => {
      const view = service.view();
      revision = view.integrations[0]?.runsRevision;
      catalogs(builds.mock.calls.length);
      payload(view);
      return view.integrations[0]!.actions.length;
    });
    builds.mockClear();
    await measure("MCP rule click", () => {
      const view = service.setRule("mcp-tracker", "create_issue_0", true, revision);
      const actions = view.integrations[0]!.actions;
      expect(actions).toHaveLength(tools.length);
      expect(actions.filter((a) => a.rule === "allow").map((a) => a.name)).toEqual([
        "create_issue_0",
      ]);
      catalogs(builds.mock.calls.length);
      payload(view);
      return actions.length;
    });
    builds.mockClear();
    await measure("crew integration list", async () => {
      const list = await service.forTask("running-0").list();
      const tracker = list.find((row) => row.name === "Tracker");
      expect(tracker?.actions).toHaveLength(tools.length);
      catalogs(builds.mock.calls.length);
      payload(list);
      return tools.length;
    });
  } finally {
    builds.mockRestore();
  }
}

// INF-14728: one pass, two due conversations and many sessions, including
// a copy outside the first login. The sweep must really find and edit it.
export async function measureLogins(
  { measure, catalogs }: Meter,
  paths: AppPaths,
  tasks: TaskService,
  large: boolean,
) {
  const logins = Array.from({ length: large ? 3 : 1 }, (_, n) =>
    join(paths.userData, `.claude-infinitary-${n}`),
  );
  const uuid = (n: number) => `${n.toString(16).padStart(8, "0")}-1ae0-4fc3-b4e1-3c8a17807411`;
  const sessions = Array.from({ length: large ? 61 : 2 }, (_, i) => uuid(i));
  const at = Date.now() - 31 * 86400000;
  const reads = new OutsideReads(join(paths.userData, "integrations"));
  reads.note(FIRSTMATE_READER, at, "google-data");
  reads.note("running-0", at, "google-data");
  // The look over every open task for an earlier version's deletes runs once
  // ever; the sweep measured here is the one the app repeats.
  reads.oweStores([]);
  const text = "Invoice 2214 for the October shoot, from Lena";
  const content = fencedAnswer(text, { label: "google-data", value: "6b1f0c9e2a4d7385", at });
  const line = JSON.stringify({
    type: "user",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "toolu_01", content, is_error: false }],
    },
    sessionId: sessions[0],
    timestamp: new Date(at).toISOString(),
  });
  const files = logins.map((login, index) => {
    const project = join(
      login,
      "projects",
      encodeClaudeProjectDir(join(paths.userData, "worktrees", `task-${index}`)),
    );
    mkdirSync(project, { recursive: true });
    const file = join(project, `${sessions[0]}.jsonl`);
    writeFileSync(file, `${line}\n`);
    return file;
  });
  const logged: string[] = [];
  const saved = new SavedOutsideData({
    paths,
    reads,
    task: (id) => tasks.get(id),
    tasks: () => tasks.listLive(),
    openTasks: () => tasks.liveOrClosedSinceIds(Number.POSITIVE_INFINITY),
    kept: () => [{ label: "google-data", what: "Google content", days: 30 }],
    legacy: () => [],
    claudeConfigDirs: () => logins,
    firstmateClaudeSessions: () => sessions,
    conversations: { busy: () => false, release: async () => true, held: () => false },
    placed: async () => "gone",
    places: outsidePlaces(),
    now: () => Date.now(),
    log: (line) => logged.push(line),
  });
  const builds = vi.spyOn(ClaudeFiles, "list");
  try {
    await measure("outside data sweep", async () => {
      await saved.sweep();
      catalogs(builds.mock.calls.length);
      return files.length;
    });
    expect(builds).toHaveBeenCalledExactlyOnceWith(logins);
    for (const file of files) expect(readFileSync(file, "utf8")).not.toContain(text);
    // Every copy is the live first mate conversation's own transcript, so the
    // sweep lets go of it once and says so; any other line is a failure.
    expect(logged).toEqual([
      `[outside-data] ${FIRSTMATE_READER}: let go of its conversation to rewrite ${files.length} of its files (${files.length} due)`,
    ]);
  } finally {
    builds.mockRestore();
  }
}

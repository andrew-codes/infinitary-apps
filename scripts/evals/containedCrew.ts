import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { containedOpen } from "../../src/core/environments/containedOpen.ts";
import { TaskEnvironments } from "../../src/core/environments/taskEnvironments.ts";
import { configureGitRoute } from "../../src/core/hostEnv.ts";
import { containerRuntimeSchema } from "../../src/shared/runsIn.ts";
import { type CrewCase, caseFolders, crewHost, evaluation as everyday, WORKSPACE } from "./antigravityCrew.ts";
import type { WorkspaceHost } from "./runner.ts";

/**
 * A crewmate's everyday work with its commands in a real container
 * (docs/account-evaluation.md, "Crewmate in a container"): the cases of the
 * Antigravity crewmate evaluation on a provider whose shell can enter one,
 * opened through the app's own `containedOpen`, so the shell runs inside and
 * the app's commands ride the command tool.
 */

const RUNTIME = containerRuntimeSchema.parse(process.env.INFINITARY_CONTAINER_RUNTIME ?? "docker");
const SCRIPTS = fileURLToPath(new URL("../../worker-environments", import.meta.url));

/** The app's git endpoint, which a container's open requires; these cases have no remote, so it refuses all. */
async function gitEndpoint(keyFile: string): Promise<Server> {
  writeFileSync(keyFile, "no-code-host\n", { mode: 0o600 });
  const server = createServer((_, answer) => answer.writeHead(403).end());
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  configureGitRoute({
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    helper: "",
    resetHosts: () => ["github.com"],
    hosts: (hosts) => [...hosts],
    taskKey: () => keyFile,
    fetchKey: () => keyFile,
    operationKey: () => ({ file: keyFile, done: () => {} }),
  });
  return server;
}

const containedHost: typeof crewHost = async (...args): Promise<WorkspaceHost> => {
  const host = await crewHost(...args);
  const { root, id } = args[0] as CrewCase;
  const folders = caseFolders(root, id);
  // Beside the shared folders, never in one.
  const own = join(folders.dir, "environment");
  let git: Server | undefined;
  let environments: TaskEnvironments | undefined;
  let owner = "";
  return {
    ...host,
    enclose: async (spec) => {
      owner = spec.owner;
      mkdirSync(own, { recursive: true });
      environments = new TaskEnvironments({
        stateDir: join(own, "state"),
        scriptsDir: SCRIPTS,
        owner: "infinitary-evaluation",
        folderOf: () => own,
        runsInside: () => true,
      });
      const shared = [folders.evidenceDir, folders.cardBodiesDir, folders.tempDir];
      git = await gitEndpoint(join(folders.dir, "git-key"));
      return containedOpen(environments, { ...spec, runsIn: RUNTIME }, shared);
    },
    cleanup: async (keep) => {
      try {
        await environments?.close(owner);
      } finally {
        environments?.dispose();
        configureGitRoute(undefined);
        git?.close();
        await host.cleanup?.(keep);
      }
    },
  };
};

// A tool list cut to a budget is Antigravity's own, and no container takes its crewmates.
const cases = (everyday.cases as CrewCase[]).filter(({ kind }) => kind !== "largest-tool");

export const evaluation = {
  ...everyday,
  name: "contained-crew",
  cases,
  host: containedHost,
  runCalls: cases.length * WORKSPACE.requests,
  runInputTokens: cases.length * WORKSPACE.inputTokens,
};

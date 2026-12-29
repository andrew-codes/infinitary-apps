import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { join, resolve } from "node:path";
import { inProcess } from "../../src/core/environments/containerDriver";
import { type Connection, DriverHost } from "../../src/core/environments/driverHost";
import {
  TaskEnvironments,
  type TaskEnvironmentsOptions,
} from "../../src/core/environments/taskEnvironments";
import { configureGitRoute } from "../../src/core/hostEnv";
import { ContainerDriver } from "../../worker-environments/drivers/container/driver.ts";
import { MemoryComputer } from "../worker-environments/memoryRuntime";

/** Runs what follows `--`, and says which variables crossed, as the real script would pass them. */
const EXEC = `#!/bin/sh
state=$2
shift 3
crossed=
while [ "$1" != -- ]; do
  if [ "$1" = --env ]; then crossed="$crossed $2"; fi
  shift
done
shift
echo "$crossed" >>"$state.crossed"
exec "$@"
`;

export const RUNTIME_HERE = "docker" as const;

/**
 * Task environments under `root` over the real container driver, whose
 * runtime is kept in memory and whose exec face runs each command on this
 * computer, so inside and outside are one place. With `provider` the driver
 * says its environments are on that provider's machines, as a cloud sandbox's
 * driver does.
 */
export function containersHere(root: string, provider: string | null = null) {
  const computer = new MemoryComputer();
  const scriptsDir = join(root, "scripts");
  const exec = join(scriptsDir, "drivers/container/exec.sh");
  mkdirSync(join(scriptsDir, "drivers/container"), { recursive: true });
  writeFileSync(exec, EXEC);
  symlinkSync(resolve("worker-environments/helpers"), join(scriptsDir, "helpers"));
  const connect = (): Connection => {
    const real = inProcess(new ContainerDriver(computer.runtime("app"), computer.ledger()));
    return {
      ...real,
      request: async (method, params) => {
        const answer = await real.request(method, params);
        return method === "initialize" ? { ...answer, provider } : answer;
      },
    };
  };
  const hostOf = (stateDir: string, owner: string) => () =>
    new DriverHost({
      driver: { command: "/bin/sh", args: [exec, RUNTIME_HERE, join(stateDir, RUNTIME_HERE)] },
      owner,
      connect,
    });
  const stateDir = join(root, "state");
  const options: TaskEnvironmentsOptions = {
    stateDir,
    scriptsDir,
    owner: "this-app",
    folderOf: (taskId) => join(root, taskId),
    runsInside: () => false,
    hostOf: hostOf(stateDir, "this-app"),
  };
  return { computer, hostOf, options };
}

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

/** The git route an environment opens with, its relay at `port` and its task's key in `key`; `configureGitRoute(undefined)` takes it back. */
export function gitRouteHere(port: number, key: string): void {
  configureGitRoute({
    endpoint: `http://127.0.0.1:${port}`,
    helper: "/unused",
    hosts: () => ["github.com"],
    resetHosts: () => ["github.com"],
    taskKey: () => key,
    fetchKey: () => key,
    operationKey: () => ({ file: "", done: () => {} }),
  });
}

/**
 * `taskId`'s environment under `root`, open over `containersHere`. The caller
 * disposes the answer and takes the git route back.
 */
export async function openEnvironmentHere(
  root: string,
  taskId: string,
  provider: string | null = null,
): Promise<TaskEnvironments> {
  const at = realpathSync(root);
  const key = join(at, "key");
  writeFileSync(key, "the-tasks-key\n");
  // An environment opens only with a git route; opening one here uses no git.
  gitRouteHere(await freePort(), key);
  const environments = new TaskEnvironments(containersHere(at, provider).options);
  const cwd = join(at, taskId, "work");
  mkdirSync(cwd, { recursive: true });
  await environments.open({ taskId, runtime: RUNTIME_HERE, cwd, folders: [] });
  return environments;
}

import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../helpers/scratchDirs";

/**
 * Intent: the standard's "`--env NAME` passes one variable" and "hands it on
 * unchanged" (worker-environments/README.md, "The exec face"), which
 * INF-18983's review asked a test for: an approved secret arrives as given
 * under whatever name a crewmate chose, or the name is refused.
 */

/** Runs the command it is asked to run in a container here, with every variable it was handed. */
const RUNTIME = `#!/bin/sh
shift
while :; do
  case $1 in
    --interactive) shift ;;
    --env | --user) shift 2 ;;
    *) break ;;
  esac
done
shift
WORKENV_WORKSPACE=/
export WORKENV_WORKSPACE
exec "$@"
`;

function exec(names: readonly string[]) {
  const root = scratchDir("exec-names-");
  const runtime = join(root, "runtime");
  writeFileSync(runtime, RUNTIME, { mode: 0o755 });
  const state = join(root, "state");
  mkdirSync(state);
  const given = Object.fromEntries(names.map((name) => [name, `given-${name}`]));
  const { status, stdout, stderr } = spawnSync(
    "/bin/sh",
    [
      resolve("worker-environments/drivers/container/exec.sh"),
      runtime,
      state,
      "exec",
      ...names.flatMap((name) => ["--env", name]),
      "an-environment",
      "--",
      "/usr/bin/env",
    ],
    { encoding: "utf8", env: { PATH: "/usr/bin:/bin:/sbin", ...given } },
  );
  const lines = stdout.split("\n");
  const received = Object.fromEntries(
    names.map((name) => [
      name,
      lines.find((line) => line.startsWith(`${name}=`))?.slice(name.length + 1),
    ]),
  );
  return { status, stderr, given, received };
}

describe.skipIf(process.platform === "win32")("the container driver's exec", () => {
  it("hands on every variable as given, under names a script would use for its own", () => {
    const names =
      "user id name names tag state runtime container client kept code failure_file set_here about found turn process hit SWEEP API_KEY".split(
        " ",
      );
    const { status, given, received } = exec(names);
    expect(received).toEqual(given);
    expect(status).toBe(0);
  });

  it.each(["PWD", "IFS", "SHLVL", "PPID", "BASH_VERSION", "WORKENV_TAG", "PATH"])(
    "refuses %s, which would not arrive as given",
    (name) => {
      const { status, stderr } = exec([name]);
      expect(status).toBe(125);
      expect(JSON.parse(stderr)).toMatchObject({ kind: "spec", field: `env.${name}` });
    },
  );
});

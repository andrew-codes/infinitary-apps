import { chmodSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { containerOwner, ENVIRONMENTS_DIR } from "@core/environments/computerEnvironments";
import { containerHost } from "@core/environments/containerDriver";
import { scratchDir } from "./scratchDirs";

/** Docker's own program as the driver calls it: each container is a file in `held`, as `docker inspect` prints it. */
const PROGRAM = (held: string, down: string) => `
const { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const [command, ...args] = process.argv.slice(2);
const held = ${JSON.stringify(held)};
const read = (file) => JSON.parse(readFileSync(join(held, file), "utf8"));
const all = () => readdirSync(held).map((file) => ({ file, ...read(file) }));
const one = (name) => all().find(({ file, Id }) => file === name || Id === name);
const write = ({ file, ...container }) => writeFileSync(join(held, file), JSON.stringify(container));
const end = (code, words) => {
  (code ? process.stderr : process.stdout).write(words + "\\n");
  process.exit(code);
};
if (existsSync(${JSON.stringify(down)})) end(1, "Cannot connect to the Docker daemon");
if (command === "info")
  end(0, JSON.stringify({ OSType: "linux", Architecture: "aarch64", NCPU: 8, MemTotal: 2 ** 34, CpuCfsQuota: true, MemoryLimit: true }));
if (command === "create") {
  const given = (flag) => args.flatMap((arg, at) => (args[at - 1] === flag ? [arg] : []));
  const Labels = Object.fromEntries(given("--label").map((label) => [label.slice(0, label.indexOf("=")), label.slice(label.indexOf("=") + 1)]));
  const [file] = given("--name");
  write({ file, Id: "id-" + file, Config: { Labels }, State: { Running: false, StartedAt: "0001-01-01T00:00:00Z" } });
  end(0, file);
}
if (command === "ps") {
  const [, name, value] = args.at(-1).split("=");
  end(0, all().filter(({ Config }) => Config.Labels[name] === value).map(({ Id }) => Id).join("\\n"));
}
if (command === "exec") end(0, "");
const found = one(args.at(-1));
if (!found) end(1, "Error: No such object: " + args.at(-1));
if (command === "inspect") end(0, JSON.stringify([found]));
if (command === "start") write({ ...found, State: { Running: true, StartedAt: "2026-12-26T00:00:00Z" } });
if (command === "rm") rmSync(join(held, found.file));
end(0, found.Id);
`;

export type DockerStandIn = {
  /** The names of the containers it holds. */
  held: () => string[];
  answers: (yes: boolean) => void;
  /** Makes a task's container as the app whose data folder is `dataDir` does; answers its name. */
  open: (dataDir: string, id: string) => Promise<string>;
};

/** Runs `use` with a `docker` first on the search path, which holds containers and can stop answering. */
export async function withDockerStandIn(
  use: (docker: DockerStandIn) => Promise<void>,
): Promise<void> {
  const root = scratchDir("infinitary-docker-");
  const [bin, held, down] = [join(root, "bin"), join(root, "held"), join(root, "down")];
  mkdirSync(bin);
  mkdirSync(held);
  writeFileSync(join(root, "docker.cjs"), PROGRAM(held, down));
  writeFileSync(
    join(bin, "docker"),
    `#!/bin/sh\nexec '${process.execPath}' '${join(root, "docker.cjs")}' "$@"\n`,
  );
  chmodSync(join(bin, "docker"), 0o755);
  const docker: DockerStandIn = {
    held: () => readdirSync(held),
    answers: (yes) => (yes ? rmSync(down) : writeFileSync(down, "")),
    open: async (dataDir, id) => {
      const before = readdirSync(held);
      await containerHost({
        runtime: "docker",
        stateDir: join(dataDir, ENVIRONMENTS_DIR),
        execScript: "/unused",
        owner: containerOwner(dataDir),
      }).create(id, {
        base: { image: "debian:12" },
        network: { egress: "open" },
        workspace: { mode: "inside", path: "/work" },
      });
      return readdirSync(held).find((name) => !before.includes(name)) ?? "";
    },
  };
  const path = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${path}`;
  try {
    await use(docker);
  } finally {
    process.env.PATH = path;
  }
}

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { serve } from "../../lib/serve.ts";
import { ContainerDriver } from "./driver.ts";
import { FileLedger, ledgerFolder } from "./ledger.ts";
import { RUNTIMES, type RuntimeName } from "./runtimes.ts";

const USAGE = `node main.ts --runtime docker|podman|container serve
node main.ts --runtime docker|podman|container exec [--env NAME]... [--failure-file PATH] ID -- COMMAND...`;

function usage(): never {
  console.error(USAGE);
  process.exit(64);
}

const [flag, name = "", face, ...rest] = process.argv.slice(2);
if (flag !== "--runtime" || !Object.hasOwn(RUNTIMES, name)) usage();
const runtime = RUNTIMES[name as RuntimeName]();
const folder = ledgerFolder(name);
const driver = new ContainerDriver(runtime, new FileLedger(folder));

if (face === "serve") await serve(driver.handlers(), process.stdin, process.stdout);
else if (face === "exec") {
  const script = fileURLToPath(new URL("exec.sh", import.meta.url));
  const child = spawn("sh", [script, name, folder, face, ...rest], { stdio: "inherit" });
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    process.on(signal, () => child.kill(signal));
  }
  child.once("close", (code) => {
    process.exitCode = code ?? 1;
  });
} else usage();

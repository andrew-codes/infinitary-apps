import type { ContainerRuntime } from "@shared/runsIn";
import { ContainerDriver } from "../../../worker-environments/drivers/container/driver.ts";
import { FileLedger, ledgerFolder } from "../../../worker-environments/drivers/container/ledger.ts";
import { RUNTIMES } from "../../../worker-environments/drivers/container/runtimes.ts";
import { hostEnv } from "../hostEnv";
import { type Connection, DriverHost } from "./driverHost";

export type ContainerHostOptions = {
  runtime: ContainerRuntime;
  /** Where the driver keeps its record of each id, shared by its two faces. */
  stateDir: string;
  /** The exec face's script, outside the app's archive so that a shell can read it. */
  execScript: string;
  owner: string;
  log?: (line: string) => void;
};

/** A driver's serve face without its process: the same methods, called here. */
export function inProcess(driver: ContainerDriver): Connection {
  const handlers = driver.handlers();
  return {
    lost: false,
    request: (method, params) => {
      const handler = handlers[method] as (given: typeof params) => Promise<never>;
      return handler(params);
    },
    close: async () => undefined,
  };
}

/**
 * The container driver behind the same host as any other. Its serve face runs
 * in this process, since the packaged app can start no Node program, and its
 * exec face is the shell script the driver itself uses.
 */
export function containerHost(options: ContainerHostOptions): DriverHost {
  const folder = ledgerFolder(options.runtime, { WORKENV_DRIVER_STATE: options.stateDir });
  const driver = new ContainerDriver(
    RUNTIMES[options.runtime](() => hostEnv()),
    new FileLedger(folder),
  );
  return new DriverHost({
    driver: { command: "/bin/sh", args: [options.execScript, options.runtime, folder] },
    owner: options.owner,
    ...(options.log ? { log: options.log } : {}),
    connect: () => inProcess(driver),
  });
}

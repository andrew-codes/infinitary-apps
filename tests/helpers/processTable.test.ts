import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type LongProcessList, longProcessList } from "./longProcessList";
import { processTable } from "./processTable";

// INF-16547: on a Mac mini running about 2,650 processes, `ps` printed 1.4 MB of commands, past
// execFileSync's 1 MiB default, and every test that read the whole list threw ENOBUFS.
describe("processTable", () => {
  let list: LongProcessList;

  beforeAll(async () => {
    // Even shells lead their own process group; odd ones stay in this worker's group.
    list = await longProcessList((shell) => shell % 2 === 0);
  });

  afterAll(() => list?.end());

  it("lists every process with its parent, group and whole command once the list passes 1 MiB", () => {
    const workerGroup = Number(
      execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)], { encoding: "utf8" }).trim(),
    );
    const table = processTable();

    const listedBytes = table.reduce((bytes, row) => bytes + row.command.length, 0);
    expect(listedBytes).toBeGreaterThan(1024 * 1024);
    expect(list.shells.map((shell) => table.find((row) => row.pid === shell.pid))).toEqual(
      list.shells.map((shell, index) => ({
        pid: shell.pid,
        ppid: process.pid,
        pgid: index % 2 === 0 ? shell.pid : workerGroup,
        command: shell.spawnargs.join(" "),
      })),
    );
  });
});

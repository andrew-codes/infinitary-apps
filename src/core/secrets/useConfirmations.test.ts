import { expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ProtectedSecrets } from "./protected";
import type { ElsewhereUse, UseAsker } from "./requests";

// Intent: docs/secrets.md, "Allow for this task": the person's yes covers one
// task, and only a use its card may offer that for. INF-17908 found that no
// test noticed when a confirmation stopped holding to either.

const EXPIRES = 2000;

async function opened() {
  let asked = 0;
  const owner = await ProtectedSecrets.open({
    dir: scratchDir("secrets-use-confirmations-"),
    custody: disposableCustody(),
    initialize: true,
    environment: () => ({}),
    now: () => 1000,
    authentication: {
      available: async () => true,
      confirm: async () => {
        asked += 1;
        return true;
      },
    },
  });
  await owner.putSecret("deploy-key", "Deploy key", Buffer.from("invented-deploy"), {
    discoverable: true,
  });
  /** A use waiting for its card; one no task asked for cannot offer Allow for this task. */
  const waiting = async (request: string, asker?: UseAsker) => {
    const use: ElsewhereUse = {
      id: request,
      reason: "Deploy the site",
      facts: {
        executable: { path: "/usr/bin/deploy", sha256: "a".repeat(64), copied: false },
        argv: ["deploy", "--beta"],
        inputs: [],
        cwd: "/work/site",
        env: { KEY: "deploy-key" },
        delivery: "environment",
      },
      computer: { id: "work-mac", label: "Build Mac", inPlace: true },
      hand: async () => "undeliverable",
    };
    const prepared = await owner.prepareElsewhere(use, request, EXPIRES, asker);
    if (!prepared || "refused" in prepared) throw new Error("The use was not offered.");
    return { request, digest: prepared.digest, expires: EXPIRES };
  };
  return { owner, waiting, asked: () => asked };
}

it("asks the person for no task's yes on a use that cannot offer one, alone or among others", async () => {
  const { owner, waiting, asked } = await opened();
  const task = await waiting("from-a-task", { task: "task-a" });
  const none = await waiting("from-no-task");

  expect(
    await owner.confirmTaskUse(none.request, none.digest, EXPIRES, "Allow for this task"),
  ).toBeUndefined();
  expect(await owner.confirmUses([task, none], "task", "Allow for each task")).toBeUndefined();
  expect(asked()).toBe(0);

  const both = await owner.confirmUses([task, none], "once", "Allow only this time");
  expect(both?.uses).toHaveLength(2);
  expect(asked()).toBe(1);
});

it("holds a task's yes to the task it named, so the same run asked by another task grants nothing", async () => {
  const { owner, waiting } = await opened();
  const first = await waiting("deploy", { task: "task-a" });
  const proof = await owner.confirmTaskUse("deploy", first.digest, EXPIRES, "Allow for this task");
  expect(proof).toBeDefined();

  const second = await waiting("deploy", { task: "task-b" });
  expect(second.digest).toBe(first.digest);
  expect(await owner.authenticate("deploy", second.digest, EXPIRES, proof)).toBe(false);
  expect(owner.taskAllowances()).toEqual([]);

  await waiting("deploy", { task: "task-a" });
  expect(await owner.authenticate("deploy", first.digest, EXPIRES, proof)).toBe(true);
  expect(owner.taskAllowances().map((one) => one.task)).toEqual(["task-a"]);
});

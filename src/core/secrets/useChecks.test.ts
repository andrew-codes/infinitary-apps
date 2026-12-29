import { expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ProtectedSecrets } from "./protected";
import type { RecipientFacts } from "./recipient";
import type { UseComputer } from "./requests";

// Intent: docs/secrets.md, "The crew's pre-check": the check answers the first
// failed check as a typed problem, here and on a computer that runs work, and
// an unknown secret and a hidden one answer alike. INF-17908 found that no
// test noticed when one of the answers below was lost.

const BUILD_MAC: UseComputer = { id: "work-mac", label: "Build Mac", inPlace: true };
const FACTS: RecipientFacts = {
  executable: { path: "/usr/bin/deploy", sha256: "a".repeat(64), copied: false },
  argv: ["deploy", "--beta"],
  inputs: [],
  cwd: "/work/site",
  env: { KEY: "deploy-key" },
  delivery: "environment",
};

async function opened() {
  const custody = disposableCustody();
  const owner = await ProtectedSecrets.open({
    dir: scratchDir("secrets-use-checks-"),
    custody,
    initialize: true,
    environment: () => ({ PATH: "/usr/bin:/bin" }),
    authentication: { available: async () => true, confirm: async () => true },
  });
  await owner.putSecret("deploy-key", "Deploy key", Buffer.from("invented-deploy"), {
    discoverable: true,
  });
  await owner.putSecret("app-sign-in", "App sign-in", Buffer.from("invented-sign-in"));
  const run = {
    argv: ["/bin/sh", "-c", "true"],
    cwd: scratchDir("secrets-use-checks-folder-"),
    env: { KEY: "deploy-key" },
  };
  return { custody, owner, run };
}

it("answers unavailable once the store locks while Secrets are open, here and on a computer that runs work", async () => {
  const { custody, owner, run } = await opened();
  expect(await owner.check(run)).toMatchObject({ decision: "ask" });
  expect(await owner.checkElsewhere(BUILD_MAC, FACTS)).toEqual({ decision: "ask" });

  custody.state = "locked";
  expect(await owner.check(run)).toEqual({ problem: "unavailable" });
  expect(await owner.checkElsewhere(BUILD_MAC, FACTS)).toEqual({ problem: "unavailable" });
});

it("names a run with no working folder, and a variable that would steer the program", async () => {
  const { owner, run } = await opened();
  expect(await owner.check({ argv: run.argv, env: run.env })).toEqual({ problem: "folder" });
  expect(await owner.check({ ...run, env: { NODE_OPTIONS: "deploy-key" } })).toEqual({
    problem: "variable",
  });
});

it("answers a hidden secret as an unknown one for a run on a computer that runs work", async () => {
  const { owner } = await opened();
  for (const ref of ["app-sign-in", "no-such-secret"])
    expect(await owner.checkElsewhere(BUILD_MAC, { ...FACTS, env: { KEY: ref } })).toEqual({
      problem: "secret",
    });
});

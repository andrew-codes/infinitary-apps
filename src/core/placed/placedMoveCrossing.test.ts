import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { expect, it, vi } from "vitest";
import {
  adoptHere,
  api,
  computerAccount,
  gate,
  gitProject,
  MODEL,
  model,
  PROVIDER,
  placedWorldHooks,
  said,
  world,
} from "../../../tests/helpers/placedWorld";
import { crossingTold, outcomeKind, waitsFor } from "../orchestrator/moveCrossing";
import { crewmateEvidenceDir, crewmateTempDir } from "../paths";

// Intent: the crossing map's part of the plan for robust task moves: one list says what a
// task's move to another computer does with each thing it holds on the computer it leaves,
// the move reads its behavior from it, and the new conversation's first message names what
// stayed behind and what ended. One case per outcome the list can name, each on a real home
// and computer, each asserting the list's own row beside what the move did.

// Integration budget (docs/test-cohorts.md, "Budgets"): real git on both sides of one move.
vi.setConfig({ testTimeout: 20_000 });

// As placedWorkingCopies.test.ts: git here runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

placedWorldHooks({ now: () => Date.now(), reset: () => {} });

async function startedThere(
  taskId: string,
  first: Parameters<typeof model>[0] = [{ text: "Started." }],
) {
  const project = await gitProject();
  const at = await world(() => project.forge(Buffer.from("")), {
    runsHere: true,
    leftovers: true,
    signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
    served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
  });
  const home = at.home();
  const { repo } = await adoptHere(home.repos, project.home);
  model(first);
  return { at, home, repo };
}

async function moved(
  home: Awaited<ReturnType<typeof startedThere>>["home"],
  taskId: string,
  to: string,
) {
  await expect.poll(() => home.tasks.get(taskId)?.shape?.computer_move).toBeUndefined();
  expect(
    home.tasks.timeline(taskId).filter((event) => event.text.includes("did not finish")),
  ).toEqual([]);
  expect(home.tasks.get(taskId)?.deviceId ?? RUNS_ON_THIS_MAC).toBe(to);
}

/** The new conversation's first request after the move, which carries its first message. */
async function firstMessageAfter(from: number): Promise<string> {
  await expect
    .poll(() => api.requests.slice(from).some((request) => said(request).includes("moved")))
    .toBe(true);
  return said(api.requests.slice(from).find((request) => said(request).includes("moved")));
}

it("waits for the crewmate's turn under way before a move starts", async () => {
  const turn = gate();
  const { at, home, repo } = await startedThere("t-waits", [{ text: "Started.", held: turn.held }]);
  await at.start("t-waits", "Make the footer blue.", repo.id);
  await expect.poll(() => home.tasks.get("t-waits")?.activity).toBe("running");

  expect(outcomeKind("crewTurn", "computer")).toBe("waits");
  const asked = await home.supervisor.moves.requestComputerMove(
    "t-waits",
    RUNS_ON_THIS_MAC,
    "captain",
  );

  expect(asked).toMatchObject({ ok: true });
  expect(waitsFor("crewTurn", "computer")).toEqual({ m: "crewmateMoveTurnEnds" });
  expect(asked.text).toContain("moves once its crewmate's current turn ends");
  expect(home.tasks.get("t-waits")?.deviceId).toBe(at.deviceId);
  turn.open();
  await moved(home, "t-waits", RUNS_ON_THIS_MAC);
});

it("carries a task's evidence across a move off a computer that runs work", async () => {
  const { at, home, repo } = await startedThere("t-crosses");
  await at.start("t-crosses", "Make the footer blue.", repo.id);
  await expect.poll(() => home.tasks.get("t-crosses")?.activity).toBe("idle");
  mkdirSync(at.folders("t-crosses").evidence, { recursive: true });
  writeFileSync(join(at.folders("t-crosses").evidence, "footer.txt"), "the footer is blue\n");

  expect(outcomeKind("taskFolders", "computer")).toBe("crosses");
  await home.supervisor.moves.requestComputerMove("t-crosses", RUNS_ON_THIS_MAC, "captain");
  await moved(home, "t-crosses", RUNS_ON_THIS_MAC);

  expect(
    readFileSync(join(crewmateEvidenceDir(home.paths, "t-crosses"), "footer.txt"), "utf8"),
  ).toBe("the footer is blue\n");
});

it("opens the conversation again on the computer the task moves to", async () => {
  const { at, home, repo } = await startedThere("t-again");
  await at.start("t-again", "Make the footer blue.", repo.id);
  await expect.poll(() => home.tasks.get("t-again")?.activity).toBe("idle");
  const before = home.tasks.get("t-again")?.sessionFile;
  const from = api.requests.length;

  expect(outcomeKind("conversation", "computer")).toBe("madeAgain");
  await home.supervisor.moves.requestComputerMove("t-again", RUNS_ON_THIS_MAC, "captain");
  await moved(home, "t-again", RUNS_ON_THIS_MAC);

  const first = await firstMessageAfter(from);
  expect(first).toContain("your task moved");
  expect(before).toBeTruthy();
  expect(home.tasks.get("t-again")?.sessionFile).toBeTruthy();
  expect(home.tasks.get("t-again")?.sessionFile).not.toBe(before);
});

it("leaves the temporary folder on the first mate's computer and names it to the new conversation", async () => {
  const { at, home, repo } = await startedThere("t-stays", [
    { text: "Started here." },
    { text: "Carrying on there." },
  ]);
  await at.start("t-stays", "Make the footer blue.", repo.id, "here");
  await expect.poll(() => home.tasks.get("t-stays")?.activity).toBe("idle");
  const temp = crewmateTempDir(home.paths, "t-stays");
  mkdirSync(temp, { recursive: true });
  writeFileSync(join(temp, "notes.txt"), "half a footer\n");
  const from = api.requests.length;

  expect(outcomeKind("temp", "home")).toBe("staysBehind");
  await home.supervisor.moves.requestComputerMove("t-stays", at.deviceId, "captain");
  await moved(home, "t-stays", at.deviceId);

  expect(readFileSync(join(temp, "notes.txt"), "utf8")).toBe("half a footer\n");
  expect(existsSync(join(at.folders("t-stays").temp, "notes.txt"))).toBe(false);
  const first = await firstMessageAfter(from);
  expect(first).toContain("What stays on the computer where your first mate lives: ");
  expect(first).toContain(crossingTold("home").stayed.join("; "));
});

it("runs the task's stops on the computer it leaves and names what ended to the new conversation", async () => {
  const { at, home, repo } = await startedThere("t-ends");
  await at.start("t-ends", "Run the footer's dev server.", repo.id);
  await expect.poll(() => home.tasks.get("t-ends")?.activity).toBe("idle");
  const root = at.folders("t-ends").root;
  const stopRan = join(root, "..", "..", "dev-server-stopped");
  mkdirSync(at.folders("t-ends").temp, { recursive: true });
  writeFileSync(join(at.folders("t-ends").temp, "server.log"), "listening\n");
  writeFileSync(
    join(root, "stops.json"),
    `${JSON.stringify({
      next: 2,
      stops: [{ id: "s1", label: "the dev server", command: `touch '${stopRan}'`, at: Date.now() }],
    })}\n`,
  );
  const from = api.requests.length;

  expect(outcomeKind("stops", "computer")).toBe("ends");
  expect(outcomeKind("temp", "computer")).toBe("ends");
  await home.supervisor.moves.requestComputerMove("t-ends", RUNS_ON_THIS_MAC, "captain");
  await moved(home, "t-ends", RUNS_ON_THIS_MAC);

  await expect.poll(() => existsSync(stopRan)).toBe(true);
  await expect.poll(() => existsSync(join(at.folders("t-ends").temp, "server.log"))).toBe(false);
  const first = await firstMessageAfter(from);
  expect(first).toContain("What ended on Mac mini when your task left it: ");
  expect(first).toContain(crossingTold("computer").ended.join("; "));
});

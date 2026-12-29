import { describe, expect, it, vi } from "vitest";
import { type CrewDelegate, createCrewTools } from "./crewTools";
import { createTaskTools, type TaskToolsDelegate } from "./taskTools";
import { piToolsOf } from "./toolSpec";

/**
 * Source: docs/orchestrator-contract.md, "How a trim works" - a trim loses no rule. The first
 * mate is served these fields as open objects whose shapes its guides spell
 * (docs/orchestrator-contract.md, "Guides read when their moment comes"), so the tools must
 * still refuse a shape the guide does not give, by name and with nothing written, and pass a
 * right one whole.
 */

const refused = () => {
  throw new Error("This call writes nothing in these tests");
};

function tools() {
  const plan = vi.fn(() => ({ taskId: "ab12cd34", key: "SCR-3", text: "Planned SCR-3" }));
  const update = vi.fn(() => ({ text: "Updated SCR-3: computer needs", ok: true }));
  const reviseRequiredAction = vi.fn(() => "Corrected the instructions.");
  const commission = vi.fn(async () => ({ taskId: "ab12cd34", crewmate: "starting" }));
  const tasks: TaskToolsDelegate = {
    plan,
    reviseRequiredAction,
    update,
    drop: refused,
    withdrawMerge: refused,
    pin: refused,
    override: refused,
    withdrawOverride: refused,
    withdrawAllowance: refused,
    link: refused,
    query: () => ({ rows: [], total: 0 }),
    startAgain: refused,
    startNow: refused,
  };
  const crew: CrewDelegate = {
    commission,
    steerCrewmate: refused,
    interruptCrewmate: refused,
    crewStatus: () => [],
    isCaptainTurn: () => true,
    settleTask: refused,
    closeDone: refused,
  };
  const served = [...piToolsOf(createTaskTools(tasks)), ...piToolsOf(createCrewTools(crew))];
  const run = async (name: string, args: Record<string, unknown>) => {
    const tool = served.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`No tool named ${name}`);
    // Pi readies a call's arguments before it runs the tool, as a served session does.
    const ready = tool.prepareArguments?.(args) ?? args;
    return tool.execute("call-1", ready as never, undefined, undefined, {} as never);
  };
  return { plan, update, reviseRequiredAction, commission, run };
}

const WORK = {
  title: "Check the Linux installer",
  goal: "The installer finishes on a Linux computer with an Arm chip.",
  user_words: "check the installer on the Linux box, it needs docker",
};
const NEEDS = { systems: ["linux"], chips: ["arm64"], tools: ["docker"], profile: "heavy" };

describe("placement_requirements", () => {
  it.each([
    ["a system no worker runs", { systems: ["windows"] }, "placement_requirements.systems[0]"],
    ["a field the guide does not list", { os: "linux" }, "os"],
    [
      "a command line for a program",
      { tools: ["docker compose"] },
      "placement_requirements.tools[0]",
    ],
  ])("refuses %s by name and files, starts or changes nothing", async (_what, needs, named) => {
    const { plan, update, commission, run } = tools();
    await expect(run("create_task", { ...WORK, placement_requirements: needs })).rejects.toThrow(
      named,
    );
    await expect(run("spawn_crewmate", { ...WORK, placement_requirements: needs })).rejects.toThrow(
      named,
    );
    await expect(
      run("update_task", { task: "SCR-3", placement_requirements: needs }),
    ).rejects.toThrow(named);
    expect(plan).not.toHaveBeenCalled();
    expect(commission).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  // The loose forms are ones Pi converts in a field its served schema lists, so they passed
  // before the shape moved to the guide.
  it.each([
    ["every need the guide lists, as asked", NEEDS, NEEDS],
    [
      "one system and program outside a list, and an empty profile",
      { systems: "linux", tools: "docker", profile: null },
      { systems: ["linux"], tools: ["docker"] },
    ],
  ])("files, starts and changes work with %s", async (_what, needs, kept) => {
    const { plan, update, commission, run } = tools();
    await run("create_task", { ...WORK, placement_requirements: needs });
    await run("spawn_crewmate", { ...WORK, placement_requirements: needs });
    await run("update_task", { task: "SCR-3", placement_requirements: needs });
    const shaped = { shape: expect.objectContaining({ placement_requirements: kept }) };
    expect(plan).toHaveBeenCalledWith(expect.objectContaining(shaped));
    expect(commission).toHaveBeenCalledWith(expect.objectContaining(shaped));
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ placementRequirements: kept }));
  });

  it("resets a saved task's needs with null", async () => {
    const { update, run } = tools();
    await run("update_task", { task: "SCR-3", placement_requirements: null });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ placementRequirements: null }));
  });
});

// The step is DOP-217's, as in src/core/tasks/requiredActionCorrection.test.ts: a remover path
// the captain could not find.
const CORRECTION = {
  source: "DOP-208",
  action_id: "remove-job-host",
  expected_generation: 2,
  patch: { instructions: ["Run C:\\FleetCheckSetup\\remove-job-host.cmd as an administrator."] },
  reason: "The remover lives under FleetCheckSetup",
  operation_id: "remover-path-1",
  same_action: true,
};

describe("update_task revise_required_action", () => {
  it.each([
    ["a left out generation", { expected_generation: undefined }, "expected_generation"],
    ["an empty source", { source: null }, "source"],
    ["a field no correction changes", { patch: { target: "the office PC" } }, "target"],
    [
      "an instruction that is no text",
      { patch: { instructions: [["Run it"]] } },
      "patch.instructions[0]",
    ],
  ])("refuses %s by name and corrects nothing", async (_what, wrong, named) => {
    const { reviseRequiredAction, run } = tools();
    await expect(
      run("update_task", { task: "DOP-217", revise_required_action: { ...CORRECTION, ...wrong } }),
    ).rejects.toThrow(named);
    expect(reviseRequiredAction).not.toHaveBeenCalled();
  });

  it.each([
    ["in the guide's shape", CORRECTION],
    [
      "with its generation as text, its operation id as a number, one instruction outside a list and an empty title",
      {
        ...CORRECTION,
        expected_generation: "2",
        operation_id: 217,
        same_action: "true",
        patch: { title: null, instructions: CORRECTION.patch.instructions[0] },
      },
    ],
  ])("hands a correction %s to the record whole", async (_what, correction) => {
    const { reviseRequiredAction, run } = tools();
    await run("update_task", { task: "DOP-217", revise_required_action: correction });
    expect(reviseRequiredAction).toHaveBeenCalledWith({
      action: "DOP-217",
      source: "DOP-208",
      actionId: "remove-job-host",
      expectedGeneration: 2,
      patch: CORRECTION.patch,
      reason: "The remover lives under FleetCheckSetup",
      operationId: String(correction.operation_id),
      sameAction: true,
    });
  });
});

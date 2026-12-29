import { describe, expect, it } from "vitest";
import { createAppTools } from "../pi/appTools";
import { validateToolArgs } from "../session/toolArgs";
import { seatCommandTool } from "./seatCommands";

const STATE = "infinitary-app-axi state";
const CHANGE = "infinitary-app-axi change";

function fixture() {
  const tools = createAppTools({
    actor: () => ({ kind: "firstmate", wake: "captain" }),
    dispatch: () => {
      throw new Error("Catalog discovery and command preflight need no settings change.");
    },
  });
  const change = tools.find(({ name }) => name === "app_change");
  if (!change) throw new Error("The first mate holds no app change command.");
  const started: string[] = [];
  const command = seatCommandTool(tools, (step) => {
    if (step.type === "start") started.push(step.tool);
  });
  return { change, started, run: (line: string) => command.run({ command: line }) };
}

// Prompt trim: discover the full catalog through state; do not change what change accepts
// or when a malformed line is refused (docs/axi-commands/app-action-catalog.md).
describe("the catalog behind the first mate's change command", () => {
  it("recognizes every action name listed by state", async () => {
    const { change, run } = fixture();
    const { areas } = JSON.parse((await run(STATE)).text) as {
      areas: { actions: string[] }[];
    };
    const names = areas.flatMap(({ actions }) => actions);
    expect(names).toContain("project-setup");
    expect(names).toContain("direction");
    const invalid = names.filter(
      (action) =>
        !validateToolArgs(change, { action, value: {}, evidence: "Set up the project" }).ok,
    );
    expect(invalid).toEqual([]);
  });

  it("runs nothing on a line naming an action outside the catalog", async () => {
    const { run, started } = fixture();
    for (const action of ["project-set-up", "PROJECT-SETUP", "project-setup ", "constructor"]) {
      for (const join of [";", "&&"]) {
        const input = JSON.stringify({ action, value: {}, evidence: "Set up the project" });
        await expect(run(`${STATE} ${join} ${CHANGE} --input '${input}'`)).rejects.toThrow(
          /Nothing on this line ran\./,
        );
        expect(started, action).toEqual([]);
      }
    }
  });
});

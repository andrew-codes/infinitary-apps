import { describe, expect, it } from "vitest";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { TaskShell } from "../session/session";
import type { BoundTool } from "../session/tools";
import { AXI_ADDRESS_ENV, AXI_KEY_ENV } from "./channel";
import { containedCrewSpec, sandboxedCrewSpec } from "./crewCommandTool";

// INF-18976's goal: "The app's commands take ... the app's existing command tool", "No command
// inside waits in the line of heavy runs", and a program's script, which the app runs on the
// computer (docs/programs.md), starts nowhere. INF-18983's: "The ask stays the check and inject
// commands, and the app's command tool accepts them for a task in an environment".

/** A channel nobody answers, so a line that passes fails at the channel and one refused never gets there. */
const shell: TaskShell = {
  env: { [AXI_ADDRESS_ENV]: "127.0.0.1:9", [AXI_KEY_ENV]: scratchDir("inf-contained-no-key-") },
  path: [],
};

const contained = (more: { shell?: TaskShell; tools?: BoundTool[] } = {}) =>
  containedCrewSpec(
    codingSpec({
      binding: { backend: "claude", accountId: "acct-1" },
      cwd: scratchDir("inf-contained-"),
      ...more,
    }),
    { enter: "/enter/t1", runtime: "Docker" },
  );

async function answer(command: string): Promise<string> {
  const tool = contained({ shell }).tools.find((one) => one.name === "app_command");
  if (!tool) throw new Error("no command tool");
  return tool.run({ command }, new AbortController().signal).then(
    (done) => done.text,
    (error: Error) => error.message,
  );
}

const REFUSED = "Your shell runs in this task's own container";

describe("the app's commands of a crewmate whose shell is in a container", () => {
  it.each([
    ["infinitary-load-axi run --processors 2 --memory-mib 512 -- pnpm test", "waits in line"],
    ["infinitary-load-axi", "waits in line"],
    [
      `infinitary-secrets-axi bring --from '{"source":{"run":["op","read","op://work/key"]}}'`,
      "source's run",
    ],
    ["infinitary-stops-axi keep --label server", "no job can be kept"],
    ["infinitary-task-axi program --title a --script b", "runs a program's script"],
    // Behind a command that passes, and with its help flag only for the program it would run.
    ["infinitary-task-axi tasks; infinitary-load-axi run -- pnpm test --help", "waits in line"],
  ])("refuses %s, saying why", async (line, why) => {
    const said = await answer(line);
    expect(said).toContain(REFUSED);
    expect(said).toContain(why);
  });

  it.each([
    "infinitary-task-axi tasks",
    "infinitary-stops-axi add --label server 'pkill node'",
    "infinitary-stops-axi",
    "infinitary-browser-axi open http://127.0.0.1:5173 --start 'pnpm dev'",
    "infinitary-secrets-axi",
    "infinitary-secrets-axi inject --request '{}'",
    `infinitary-secrets-axi bring --from '{"source":{"file":"/work/.env"}}'`,
    "infinitary-load-axi --help",
    "infinitary-task-axi program --help",
  ])("lets %s through", async (line) => {
    expect(await answer(line)).not.toContain(REFUSED);
  });

  it("has no tool that starts a program on the computer, and keeps every other", () => {
    const tool = (name: string): BoundTool => ({
      name,
      label: name,
      description: name,
      parameters: {} as never,
      run: async () => ({ text: "" }),
    });
    const spec = contained({ shell, tools: [tool("start_program"), tool("report")] });
    expect(spec.tools.map((one) => one.name)).toEqual(["report", "app_command"]);
  });

  it("is refused a session under a policy that sandboxes every command on the computer", () => {
    expect(() => sandboxedCrewSpec(contained({ shell }))).toThrow("run in a working copy");
  });
});

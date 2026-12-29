import { mkdir } from "node:fs/promises";
import { RUNTIME_NAMES } from "@shared/runsIn";
import { saidPart } from "../../shared/i18n/said";
import { SaidError } from "../../shared/i18n/saidError";
import { containedCrewSpec } from "../axi/crewCommandTool";
import { APP_COMMAND_TOOL_NAME } from "../axi/names";
import type { SessionSpec } from "../session/session";
import type { BoundTool, ToolOutput } from "../session/tools";
import { type BranchApart, syncTaskClone } from "../workspace/taskClone";
import { PROJECT_BRANCH_REF } from "../workspace/workspaceRefs";
import { runtimeRefusal } from "./runtimeFacts";
import type { TaskEnvironments } from "./taskEnvironments";
import type { TaskFiles } from "./taskFiles";

// i18n-exempt: said to the first mate and an agent as an open's failure
const NOT_HERE =
  "This computer's Infinitary cannot open a container, so this task's commands have nowhere to run";

/**
 * A crewmate's spec as this computer opens it: with the task's container open
 * and every command going into it, or as it came for a task in a working
 * copy. A container that cannot open fails the session's open, so no command
 * ever runs on the computer in its place.
 */
export async function containedOpen(
  environments: Pick<TaskEnvironments, "open" | "fact"> | undefined,
  spec: SessionSpec,
  folders: readonly string[],
): Promise<SessionSpec> {
  const { runsIn: runtime } = spec;
  if (!runtime) return spec;
  if (!environments) throw new Error(NOT_HERE);
  // Its own program runs its commands, so no container could hold them.
  if (spec.binding.backend === "antigravity")
    throw new SaidError(saidPart("crewmateContainerNoAntigravity"));
  // A runtime makes a missing shared folder itself, as root on some computers.
  for (const folder of folders) await mkdir(folder, { recursive: true, mode: 0o700 });
  const { enter, inside } = await environments
    .open({
      taskId: spec.owner,
      runtime,
      cwd: spec.cwd,
      folders,
      ...(spec.scratch ? { lent: [spec.scratch] } : {}),
      // Its client's own tools read and write files where the client runs.
      needsShared: spec.binding.backend === "claude",
    })
    .catch(async (caught: unknown) => {
      // A runtime that stopped since the task began, as with its computer, is named with what helps.
      const refused = runtimeRefusal(await environments.fact(runtime), null);
      throw refused ? new SaidError(refused) : caught;
    });
  const contained = containedCrewSpec(spec, {
    enter,
    runtime: RUNTIME_NAMES[runtime],
    ...(inside ? { inside: { start: inside.start, give: () => inside.files.give() } } : {}),
  });
  const withFiles = (tool: BoundTool) => (inside ? aroundFiles(tool, inside.files) : tool);
  return {
    ...contained,
    tools: contained.tools.map((tool) => afterSync(withFiles(tool), spec.cwd)),
  };
}

/**
 * The app reads a task's commits in the project's repository, so its clone's
 * go there before each of the app's commands. One that cannot be read stops
 * no command, a report that says so among them: each reading that needs the
 * commits brings them itself and fails there. While the project's branch
 * holds commits the clone's lacks, each command also tells the crewmate to
 * merge them, since only its clone can hold both.
 */
function afterSync(tool: BoundTool, cwd: string): BoundTool {
  if (tool.name !== APP_COMMAND_TOOL_NAME) return tool;
  return {
    ...tool,
    run: async (params, signal) => {
      const apart = await syncTaskClone(cwd).catch((caught: unknown) => {
        console.warn(`[environments] the commits of ${cwd} did not come home:`, caught);
        return undefined;
      });
      const output = await tool.run(params, signal);
      return apart ? withApartWords(output, apart) : output;
    },
  };
}

/** Any of the app's tools can name a file, and the task's are inside (`TaskFiles`). */
function aroundFiles(tool: BoundTool, files: TaskFiles): BoundTool {
  return {
    ...tool,
    run: async (params, signal) => {
      let missed: string | undefined;
      const output = await files.around(
        JSON.stringify(params) ?? "",
        () => tool.run(params, signal),
        ({ text }) => text,
        (caught) => {
          missed = caught instanceof Error ? caught.message : String(caught);
          console.warn("[environments] a task's files did not cross:", caught);
        },
      );
      if (missed === undefined) return output;
      // i18n-exempt: said to the crewmate with its command's answer, never shown to a person
      const words = `Not every file crossed between this task's container and the computer (${missed}), so this command may have read or written an older one.`;
      return { ...output, text: `${output.text}\n\n${words}` };
    },
  };
}

// i18n-exempt: said to the crewmate with its command's answer, never shown to a person
const withApartWords = (output: ToolOutput, { branch, tip }: BranchApart): ToolOutput => ({
  ...output,
  text: `${output.text}

The project's own branch ${branch} holds commits your clone's ${branch} does not, up to ${tip.slice(0, 10)}, such as ones a person made in the project's folder. Your commits stay off that branch, and nothing can merge them, until you merge those in: run "git merge ${PROJECT_BRANCH_REF}" on ${branch} in your clone.`,
});

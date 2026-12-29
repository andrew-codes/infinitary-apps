import { describe, expect, it } from "vitest";
import { fakeBinding } from "../../../tests/helpers/fakeSession";
import { isBridgedAppTool } from "../axi/appToolRegistry";
import { type ContractChangeName, contractChange } from "../connection/contractChanges";
import { appPathsFor } from "../paths";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import { PlacedOpens } from "../placed/placedOpens";
import { LOCAL_MACHINE_ID, type SessionBinding } from "../session/session";
import { opensGuides, withAppCommands } from "./crewAppCommands";
import { type CrewmateSpec, crewmateSessionSpec } from "./crewSession";

// Formal verification (bounded check). Intent: the captain's ask that commands reach every seat,
// "always enable commands everywhere, including first mate and crewmates" (direction d:d-ujycf8),
// and the approved plan for retiring the typed path: a computer that runs work on a version before
// commands gets no new crewmate until it updates. Run on the real carrier choice, the real session
// spec and the real open, over every case below, of four rules:
// 1. Every crewmate holds the app's tools only as commands, in its shell or through its command
//    tool, and is served none of them as a tool.
// 2. An unsafe data reader, which has no shell, runs them only through its command tool.
// 3. Here, a crewmate runs them in its shell where this Mac's task channel grants them, and
//    otherwise through its command tool.
// 4. On a computer that runs work, it runs them in its shell where that computer lists
//    app-tool-commands and supports task commands, whether or not it supports a task browser
//    (INF-10427, policy-browser-off), and otherwise through its command tool; a computer that
//    does not list the change that way needs is refused as behind, naming it, and asked nothing.
// Bound: 3 runtimes x 2 reader states x 18 places (2 local grant states and 16 combinations of
// the remote facts) = 108 cases.

const RUNTIMES = ["claude", "pi", "antigravity"] as const;
type Place =
  | { local: true; grant: boolean }
  | { local: false; lists: boolean; tool: boolean; commands: boolean; browsers: boolean };
const EITHER = [true, false];
const PLACES: Place[] = [
  { local: true, grant: true },
  { local: true, grant: false },
  ...EITHER.flatMap((lists) =>
    EITHER.flatMap((tool) =>
      EITHER.flatMap((commands) =>
        EITHER.map((browsers) => ({ local: false as const, lists, tool, commands, browsers })),
      ),
    ),
  ),
];
const COMMANDS = contractChange("app-tool-commands");
const COMMAND_TOOL = contractChange("app-command-tool");
const GUIDES = contractChange("crew-guides");
const REMOTE = "mac-studio";

/** Whether `place`'s computer lists `change`; it lists every change but the two a case varies. */
function lists(place: Place, change: ContractChangeName): boolean {
  if (place.local) return false;
  if (change === COMMANDS) return place.lists;
  return change === COMMAND_TOOL ? place.tool : true;
}

function reachAt(place: Place, guides = true) {
  return {
    ...(place.local && place.grant ? { taskCommands: { grantAppTools: () => undefined } } : {}),
    machines: {
      keepsBrowsers: (id: string) => id === REMOTE && !place.local && place.browsers,
      keepsTaskCommands: (id: string) => id === REMOTE && !place.local && place.commands,
      listsChange: (id: string, change: ContractChangeName) =>
        id === REMOTE && (change === GUIDES ? guides : lists(place, change)),
    },
  } as unknown as Parameters<typeof withAppCommands>[0];
}

/** What the real open does at `place` for `spec`: the error it ends in, and whether it got past every refusal. */
async function openAt(place: Place, backend: SessionBinding["backend"], spec: CrewmateSpec) {
  let went = false;
  const binding: SessionBinding =
    backend === "pi" ? fakeBinding("acct") : { backend, accountId: "acct" };
  const session = crewmateSessionSpec(appPathsFor("/nowhere/infinitary-commands"), spec, binding);
  if (place.local) return { session, went, error: undefined };
  const opens = new PlacedOpens(
    {
      tasks: { get: () => undefined },
      devices: {
        inReach: () => true,
        takesCurrentWork: () => true,
        version: () => ({ contract: "5.9" }),
      },
      profiles: { pi: PI_CONTROL_PROFILE },
      now: () => Date.now(),
    } as unknown as ConstructorParameters<typeof PlacedOpens>[0],
    {
      device: () => ({ roster: {} }),
      nameOf: () => "Mac Studio",
      listsChange: (_id: string, change: ContractChangeName) => lists(place, change),
      takes: { listsChange: (_id: string, change: ContractChangeName) => lists(place, change) },
      load: () => {
        went = true;
        throw new Error("the open reached that computer");
      },
    } as unknown as ConstructorParameters<typeof PlacedOpens>[1],
  );
  const error = await opens.open(REMOTE, backend, PI_CONTROL_PROFILE, session).then(
    () => undefined,
    (caught: unknown) => caught,
  );
  return { session, went, error };
}

describe("where a crewmate runs the app's commands", () => {
  it("is its shell or its command tool in every bounded case, and a computer that can serve neither is refused as behind", async () => {
    let cases = 0;
    let refused = 0;
    for (const backend of RUNTIMES)
      for (const fenced of [false, true])
        for (const place of PLACES) {
          cases++;
          const at = `${backend} fenced=${fenced} ${JSON.stringify(place)}`;
          const crewmate: CrewmateSpec = {
            taskId: "t1",
            cwd: "/work/t1",
            machineId: place.local ? LOCAL_MACHINE_ID : REMOTE,
            model: { provider: "openai-codex", id: "gpt-5.5" },
            ...(fenced ? { fenced: true } : {}),
            onReport: async () => "Reported.",
            onCard: () => "card-1",
          };
          const shell = !fenced && (place.local ? place.grant : place.lists && place.commands);
          const chosen = withAppCommands(reachAt(place), crewmate);
          expect(chosen.appCommandTool, at).toBe(shell ? undefined : true);

          const { session, went, error } = await openAt(place, backend, chosen);
          const held = (session.appCommands ?? []).map((tool) => tool.name);
          expect(held, at).toEqual(expect.arrayContaining(["report", "emit_card"]));
          const served = session.tools.map((tool) => tool.name);
          expect(served.filter(isBridgedAppTool), at).toEqual([]);
          expect(served.includes("app_command"), at).toBe(!shell);

          const behind = !place.local && !shell && !place.tool;
          if (behind) {
            refused++;
            expect(went, at).toBe(false);
            expect(error, at).toMatchObject({
              name: "ComputerBehindError",
              deviceId: REMOTE,
              change: COMMAND_TOOL,
            });
          } else expect(went, at).toBe(!place.local);
        }
    expect(cases).toBe(108);
    // Per runtime: a reader where no command tool is listed (8 places), and any other crewmate
    // where neither way is (6 of those 8).
    expect(refused).toBe(3 * (8 + 6));
  });
});

// Formal verification (bounded check), from INF-16001's approved plan, part 4 ("Move them"), with
// every setup keeping every rule: a guide is named only where the crewmate can open it. An unsafe
// data reader never opens guides; any other crewmate does here, and on a computer that runs work
// only where that computer lists crew-guides. Every other is opened with none, which puts each
// guide's text in its prompt.
// Bound: 2 reader states x 34 places (2 local grant states and 32 combinations of the remote facts).
it("names guides only to a crewmate that can open them, across every bounded case", () => {
  let cases = 0;
  for (const fenced of [false, true])
    for (const place of PLACES)
      for (const guides of place.local ? [true] : EITHER) {
        cases++;
        const crewmate = {
          taskId: "t1",
          cwd: "/work/t1",
          machineId: place.local ? LOCAL_MACHINE_ID : REMOTE,
          ...(fenced ? { fenced: true } : {}),
        } as CrewmateSpec;
        const reach = reachAt(place, guides);
        const at = `fenced=${fenced} guides=${guides} ${JSON.stringify(place)}`;
        const expected = !fenced && guides;
        expect(opensGuides(reach, crewmate), at).toBe(expected);
        expect(withAppCommands(reach, crewmate).guides, at).toBe(expected ? true : undefined);
      }
  expect(cases).toBe(68);
});

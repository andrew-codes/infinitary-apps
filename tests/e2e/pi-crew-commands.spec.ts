import { expect, test } from "@playwright/test";
import { reportSummary } from "@shared/feed";
import { isBridgedAppTool } from "../../src/core/axi/appToolRegistry";
import { SEAT_COMMAND_TOOL_NAME } from "../../src/core/axi/seatCommands";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import {
  isTaskRequest,
  providerToolCalls,
  requestToolNames,
  servedInstructions,
} from "./providerRequest";
import { reportLine } from "./rails";
import { PI_COMMAND_SUMMARY, PI_COMMANDS_MARKER, piCrewCommands } from "./scenarios/piCrewCommands";

/**
 * INF-15109's answer `release`: a release build serves Pi crewmates the app's tools as commands;
 * INF-15553's answer `switch-now`, "Switch Claude now; Pi after its title fix passes a rerun",
 * serves them to the Pi first mate there too since INF-16711's rerun passed. The app runs at the
 * repository's own version, which is no alpha, and serves every seat commands
 * (docs/axi-commands.md, "Served as commands"). The first mate commissions the crewmate through its
 * command tool, and the crewmate's report crosses Pi's own shell and the task command channel to
 * land on its task.
 */

const TITLE = `count the hatch hinges ${PI_COMMANDS_MARKER}`;

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

test("a Pi first mate and crewmate in a release build work through their commands", async () => {
  launched = await launchApp({
    withMockProvider: true,
    scenarios: [piCrewCommands],
  });
  const { page, mockProvider } = launched;
  const input = page.getByRole("textbox", { name: "Task prompt" });
  await expect(input).toBeEnabled({ timeout: 30_000 });
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${TITLE}`);
  await input.press("Enter");

  const key = () =>
    page.evaluate(
      async (wanted) =>
        (await window.infinitary.tasks.board()).tasks.find((task) => task.title.includes(wanted))
          ?.key ?? null,
      PI_COMMANDS_MARKER,
    );
  await expect.poll(key, { timeout: 30_000 }).not.toBeNull();
  await expect(
    reportLine(page, (await key()) as string).filter({
      hasText: reportSummary(PI_COMMAND_SUMMARY),
    }),
  ).toBeVisible({ timeout: 60_000 });

  const bodies = mockProvider?.requestBodies() ?? [];
  const crewmate = bodies.filter((body) => isTaskRequest(body, TITLE));
  expect(crewmate.length).toBeGreaterThan(0);
  for (const body of crewmate) {
    expect(requestToolNames(body)).toContain("bash");
    expect(requestToolNames(body).filter(isBridgedAppTool)).toEqual([]);
    expect(servedInstructions(body)).toContain("infinitary-task-axi report");
  }

  const firstmate = bodies.filter((body) => body.includes(FIRSTMATE_PERSONA));
  expect(firstmate.length).toBeGreaterThan(0);
  for (const body of firstmate) {
    expect(requestToolNames(body).sort()).toEqual([SEAT_COMMAND_TOOL_NAME, "read_more"]);
    expect(servedInstructions(body)).toContain("infinitary-crew-axi spawn");
  }
  const commissions = firstmate
    .flatMap(providerToolCalls)
    .filter((call) => call.name === "spawn_crewmate" && String(call.args.title).includes(TITLE));
  expect(commissions.length).toBeGreaterThan(0);
});

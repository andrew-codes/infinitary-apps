import { basename, join } from "node:path";
import { expect, test } from "@playwright/test";
import { SECRET_INSIDE_WORDS } from "../../src/shared/secretInsideWords";
import { SECRETS_WORDS } from "../../src/shared/secrets";
import { cardBody } from "../e2e/frames";
import { SPAWN_PROMPT_MARKER } from "../e2e/mockProvider";
import { regionShot } from "../e2e/pictures";
import { promptInput } from "../e2e/prompt";
import { pressRow, recordBar, reportLine, taskKey } from "../e2e/rails";
import { savedText } from "../e2e/savedText";
import { programTitle } from "../e2e/secretsFixtures";
import { launchSecrets, type SecretsJourneyGlobal } from "../e2e/secretsHarness";
import { shownCard } from "../e2e/stack";
import { pressKey, runFromSearch } from "../e2e/windowKeys";
import {
  SECRET_RECEIVED,
  SECRET_REFERENCE,
  SECRET_REPORT,
  SECRET_TITLE,
  SECRET_VALUE,
  secretCrew,
} from "./containerCrew";
import { containers, RUNTIME, readInside, runtimeEnv } from "./runtime";

/**
 * A protected run inside a task's container (docs/secrets.md, "In a task's
 * environment"; INF-18983's own check, from INF-18770's approved plan): "a
 * run inside a container receives a stand-in value and the crewmate's answer
 * holds none". The app, the runtime and the program are real; the model, the
 * secret's store and the person's confirmation are stand-ins, and the value
 * is invented.
 */
const LABEL = "Website deploy key";

test("a crewmate's protected run starts inside its container, and no answer to it holds the value", async () => {
  test.setTimeout(6 * 60_000);
  const before = containers();
  const answered: string[] = [];
  const launched = await launchSecrets({ scenarios: [secretCrew(answered)], env: runtimeEnv() });
  const { app, page, mockProvider, userDataDir } = launched;
  try {
    await app.evaluate(
      async (_electron, input) => {
        await (globalThis as SecretsJourneyGlobal).secretsJourney.onTurn(({ services }) =>
          services.secrets.put(input),
        );
      },
      {
        ref: SECRET_REFERENCE,
        label: LABEL,
        value: SECRET_VALUE,
        expectedVersion: 0,
        expectedRevision: null,
        environment: "",
      },
    );
    await page.evaluate(async (runsIn) => {
      const { repo } = await window.infinitary.repos.setup({ kind: "init", name: "website" });
      await window.infinitary.repos.configure(repo.id, { runsIn });
    }, RUNTIME);
    const input = promptInput(page);
    await expect(input).toBeEnabled({ timeout: 30_000 });
    await input.fill(`${SPAWN_PROMPT_MARKER} ${SECRET_TITLE}`);
    await input.press("Enter");
    const key = await taskKey(page, SECRET_TITLE);

    // Debian's /bin/sh is dash, whatever this computer's own is.
    const title = programTitle([{ ref: SECRET_REFERENCE, label: LABEL }], "dash");
    const approval = shownCard(page, title);
    await expect(approval).toBeVisible({ timeout: 4 * 60_000 });
    const name = { docker: "Docker", podman: "Podman", container: "Apple container" }[RUNTIME];
    await expect(cardBody(page, title).locator("body")).toContainText(
      SECRET_INSIDE_WORDS.of({ name }, false),
    );
    const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
    if (evidence) await regionShot(approval, join(evidence, "secret-run-in-container-after.png"));
    const [mine = ""] = containers().filter((one) => !before.includes(one));
    await pressKey(
      approval.getByRole("button", { name: SECRETS_WORDS.once, exact: true }),
      "Enter",
    );
    await expect(reportLine(page, key).filter({ hasText: SECRET_REPORT })).toBeVisible({
      timeout: 60_000,
    });

    // The program saw Linux and the value, in a file this computer has no copy of.
    expect(readInside(mine, SECRET_RECEIVED)).toBe(`Linux\n${SECRET_VALUE}`);
    expect(readInside(mine, "/proc/1/environ")).not.toContain(SECRET_VALUE);
    const [checked = "", waiting = "", receipt = ""] = answered;
    expect(checked).toContain("ask");
    expect(waiting).toContain("waiting");
    expect(receipt).toContain("completed");
    for (const held of [SECRET_VALUE, Buffer.from(SECRET_VALUE).toString("base64")]) {
      expect((mockProvider?.requestBodies() ?? []).join("\n")).not.toContain(held);
      for (const { file, text } of savedText(userDataDir))
        expect(text, basename(file)).not.toContain(held);
    }

    // Quitting the app keeps a task's container, so only the task's close leaves none running here.
    await pressRow(page, key);
    await runFromSearch(app, page, "task.close-done");
    await pressKey(recordBar(page).locator("[data-record-close-done-confirm]"), "Enter");
    await expect.poll(containers, { timeout: 90_000 }).not.toContain(mine);
  } finally {
    await launched.close();
  }
});

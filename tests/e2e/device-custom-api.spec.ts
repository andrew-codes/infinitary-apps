import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { HERE } from "../../src/shared/deviceNames";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import {
  addCustomHeader,
  customApiBlock,
  customApiEditDialog,
  customApiFile,
  customApiForm,
  customNetworkLabel,
  fillCustomApi,
  saveCustomApi,
} from "./customApi";
import { startCustomApiFixture } from "./customApiFixture";
import { showComputerAccounts, showHomeAccounts } from "./deviceFixtures";
import { savedText } from "./savedText";
import { closeHomeAndComputer, homeAndComputer, openIntelligence, PLACE } from "./signInComputer";

/**
 * A custom API connected on this Mac is used on a computer that runs work
 * (docs/helper.md, "Its own sign-ins"): Use as that computer copies the
 * connection's settings there with a key of its own, runs its own checks and
 * follows later edits, and a change that needs a yes there holds it until it
 * is approved again. A custom API added on the computer itself is
 * `device-sign-ins.spec.ts`'s.
 */

test.afterEach(() => closeHomeAndComputer());

// INF-6581's plan, piece 3: a connection here is used on a computer that runs
// work, which keeps its own key, runs its own check and follows later edits.
test("a custom API here is used on a computer, which keeps its own key and follows its edits", async () => {
  test.setTimeout(150_000);
  const { app, page, deviceId, dataDir } = await homeAndComputer();
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");
  const api = await startCustomApiFixture(port, undefined, {
    object: "list",
    data: [{ id: "operator-model", context_length: 8192, max_completion_tokens: 1024 }],
  });
  const thereKey = "sk-e2e-custom-used-there";
  /** The computer's connection that follows the one here, as it says it. */
  const there = (homeId: string) =>
    page.evaluate(
      ({ id, homeId }) =>
        window.infinitary.devices
          .signIns()
          .then((rows) =>
            rows
              .find((row) => row.deviceId === id)
              ?.signIns?.custom?.find((view) => view.home?.name === homeId),
          ),
      { id: deviceId, homeId },
    );
  try {
    await openIntelligence(page);
    await page.locator('[data-connect-chips="foot"] [data-connect-custom-api]').first().click();
    await fillCustomApi(page, {
      name: "Studio models",
      address: api.baseUrl,
      network: "local",
      key: "sk-e2e-custom-here",
      pick: ["operator-model"],
    });
    expect(await saveCustomApi(page)).toBe("saved");
    const homeId = await page.evaluate(() =>
      window.infinitary.accounts.custom.list().then((rows) => rows[0]?.accountId ?? ""),
    );
    const here = customApiBlock(page, homeId);
    await expect(here.block).toContainText("Ready");

    // Use as Builder: the connection's settings are fixed, and only Builder's own key is typed.
    await here.offerOn("as Builder").click();
    await expect(
      page.getByRole("dialog", { name: "Use Studio models as Builder", exact: true }),
    ).toBeVisible();
    const f = customApiForm(page);
    await expect(f.name).toHaveValue("Studio models");
    await expect(f.address).toHaveAttribute("readonly", "");
    await expect(f.sendsTo).toContainText(customNetworkLabel("local", "Builder"));
    await f.http.check();
    await f.key.fill(thereKey);
    expect(await saveCustomApi(page)).toBe("saved");
    await expect.poll(async () => (await there(homeId))?.home?.state).toBe("current");
    const thereId = (await there(homeId))?.accountId ?? "";
    const followed = customApiBlock(page, thereId);
    await expect(followed.block).toContainText(m.accountsCustomApiHomeTag({ home: HERE.this }));
    await expect(followed.block).toContainText("Ready");
    // Builder follows it now, so it is no longer offered for Builder.
    await expect(here.offerOn("as Builder")).toHaveCount(0);
    // The key went to the computer once; this Mac keeps no copy.
    expect(savedText(app.userDataDir).some(({ text }) => text.includes(thereKey))).toBe(false);
    expect(savedText(dataDir).some(({ text }) => text.includes(thereKey))).toBe(true);

    // A new name here reaches it at once, with no request to the server.
    const before = api.requests.length;
    await page.evaluate((id) => window.infinitary.accounts.rename(id, "Team models"), homeId);
    await expect.poll(async () => (await there(homeId))?.label).toBe("Team models");
    expect(api.requests.length).toBe(before);

    // A new limit here checks that model again there, with that computer's own key.
    const beforeLimit = api.requests.length;
    await here.edit.click();
    await expect(customApiEditDialog(page, "Team models")).toBeVisible();
    await customApiForm(page)
      .form.locator("[data-custom-model-row]")
      .first()
      .getByLabel(/^Context tokens/)
      .fill("4096");
    expect(await saveCustomApi(page)).toBe("saved");
    await expect
      .poll(async () => (await there(homeId))?.models.map(({ context }) => context))
      .toEqual([4096]);
    await expect
      .poll(() => api.requests.slice(beforeLimit).filter(({ key }) => key === thereKey).length)
      .toBeGreaterThan(0);
    expect((await there(homeId))?.models[0]?.checked).toBe(true);

    // A new header here pauses it there until it is approved again there.
    await here.edit.click();
    await expect(customApiEditDialog(page, "Team models")).toBeVisible();
    await addCustomHeader(page, "X-Org-Id", "synthetic-org");
    expect(await saveCustomApi(page)).toBe("saved");
    await expect.poll(async () => (await there(homeId))?.home?.state).toBe("changed");
    await expect(followed.block).toContainText(
      m.accountsCustomApiHomeChanged({ home: HERE.this, who: PLACE.who }),
    );
    await showComputerAccounts(page, deviceId);
    await followed.approveAgain.click();
    await expect(f.form).toBeVisible();
    await f.key.fill(thereKey);
    expect(await saveCustomApi(page)).toBe("saved");
    await expect
      .poll(async () => {
        const view = await page.evaluate(
          (id) =>
            window.infinitary.devices
              .signIns()
              .then((rows) => rows.find((row) => row.deviceId === id)?.signIns?.custom ?? []),
          deviceId,
        );
        return view.map((entry) => `${entry.home?.state}:${entry.headers.map((h) => h.name)}`);
      })
      .toContain("current:X-Org-Id");

    // Disconnected here: paused there, never deleted.
    await showHomeAccounts(page);
    await here.block.getByRole("button", { name: "Disconnect", exact: true }).click();
    await here.block.getByRole("button", { name: "Stop work and disconnect", exact: true }).click();
    await expect
      .poll(async () => (await there(homeId))?.home?.state, { timeout: 15_000 })
      .toBe("missing");
    const gone = customApiBlock(page, (await there(homeId))?.accountId ?? "");
    await expect(gone.block).toContainText(
      m.accountsCustomApiHomeGone({ home: HERE.this, who: PLACE.who }),
    );
  } finally {
    await api.close();
  }
});

// INF-8364's plan, part 4 (the captain's answer "borrow"): Use checks the
// first model this Mac checked with that computer's own key, and each other
// model its list names takes this Mac's check; one it does not list is checked
// there. Approve again, after a change here holds it there, does the same.
test("a custom API used on a computer, and approved again there, checks there only the first model this Mac checked and each model its list does not name", async () => {
  test.setTimeout(150_000);
  const { app, page, deviceId } = await homeAndComputer();
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");
  const listed = ["studio-large", "studio-small", "studio-fast"];
  const api = await startCustomApiFixture(port, undefined, {
    object: "list",
    data: listed.map((id) => ({ id, context_length: 8192, max_completion_tokens: 1024 })),
  });
  const thereKey = "sk-e2e-custom-borrowed-there";
  try {
    await openIntelligence(page);
    await page.locator('[data-connect-chips="foot"] [data-connect-custom-api]').first().click();
    await fillCustomApi(page, {
      name: "Studio models",
      address: api.baseUrl,
      network: "local",
      key: "sk-e2e-custom-here",
      pick: listed,
      models: [{ id: "studio-private", context: 8192, output: 1024 }],
    });
    expect(await saveCustomApi(page)).toBe("saved");
    const homeId = await page.evaluate(() =>
      window.infinitary.accounts.custom.list().then((rows) => rows[0]?.accountId ?? ""),
    );
    const here = customApiBlock(page, homeId);
    await expect(here.block).toContainText("Ready");

    const fromThere = api.requests.length;
    await here.offerOn("as Builder").click();
    const f = customApiForm(page);
    await f.http.check();
    await f.key.fill(thereKey);
    expect(await saveCustomApi(page)).toBe("saved");
    const there = await page.evaluate(
      ({ id, homeId }) =>
        window.infinitary.devices
          .signIns()
          .then((rows) =>
            rows
              .find((row) => row.deviceId === id)
              ?.signIns?.custom?.find((view) => view.home?.name === homeId),
          ),
      { id: deviceId, homeId },
    );
    const followed = customApiBlock(page, there?.accountId ?? "");
    await expect(followed.block).toContainText("Ready");
    // Only the first model this Mac checked, and the one the list does not name, sent a check with that computer's key.
    const checkedThere = new Set(
      api.requests
        .slice(fromThere)
        .filter(({ key, path }) => key === thereKey && !path.endsWith("/models"))
        .map(({ body }) => body.model),
    );
    expect([...checkedThere].sort()).toEqual(["studio-large", "studio-private"]);
    expect(
      Object.fromEntries(
        (there?.models ?? []).map((model) => [model.id, model.checkedOnHome === true]),
      ),
    ).toEqual({
      "studio-large": false,
      "studio-small": true,
      "studio-fast": true,
      "studio-private": false,
    });
    // Each model that took this Mac's check says so in its folded detail.
    const marks = followed.block.locator("[data-custom-checked-on-home]");
    await expect(marks).toHaveCount(2);
    await showComputerAccounts(page, deviceId);
    await marks.first().locator("summary").click();
    await expect(marks.first()).toContainText(
      m.accountsCustomApiCheckedOnHome({ home: HERE.this }),
    );

    // A new header here holds it there; Approve again takes this Mac's checks as Use did.
    await showHomeAccounts(page);
    await here.edit.click();
    await expect(customApiEditDialog(page, "Studio models")).toBeVisible();
    await addCustomHeader(page, "X-Org-Id", "synthetic-org");
    expect(await saveCustomApi(page)).toBe("saved");
    const approvedThere = () =>
      page.evaluate(
        ({ id, homeId }) =>
          window.infinitary.devices
            .signIns()
            .then((rows) =>
              rows
                .find((row) => row.deviceId === id)
                ?.signIns?.custom?.find(
                  (view) =>
                    view.home?.name === homeId &&
                    view.home.state === "current" &&
                    view.headers.some((header) => header.name === "X-Org-Id"),
                ),
            ),
        { id: deviceId, homeId },
      );
    await expect(followed.block).toContainText(
      m.accountsCustomApiHomeChanged({ home: HERE.this, who: PLACE.who }),
    );
    const fromApproval = api.requests.length;
    await showComputerAccounts(page, deviceId);
    await followed.approveAgain.click();
    await expect(f.form).toBeVisible();
    await f.key.fill(thereKey);
    expect(await saveCustomApi(page)).toBe("saved");
    await expect.poll(async () => (await approvedThere())?.accountId).toBeTruthy();
    const approved = await approvedThere();
    expect(
      [
        ...new Set(
          api.requests
            .slice(fromApproval)
            .filter(({ key, path }) => key === thereKey && !path.endsWith("/models"))
            .map(({ body }) => body.model),
        ),
      ].sort(),
    ).toEqual(["studio-large", "studio-private"]);
    expect(
      Object.fromEntries(
        (approved?.models ?? []).map((model) => [model.id, model.checkedOnHome === true]),
      ),
    ).toEqual({
      "studio-large": false,
      "studio-small": true,
      "studio-fast": true,
      "studio-private": false,
    });
    const reapproved = customApiBlock(page, approved?.accountId ?? "");
    await expect(reapproved.block).toContainText("Ready");
    await expect(reapproved.block.locator("[data-custom-checked-on-home]")).toHaveCount(2);
  } finally {
    await api.close();
  }
});

// INF-6581's plan, piece 3: a connection from the connection file here is
// used on a computer too, and the file moving its address pauses it there
// until it is approved again there, which leaves one working connection.
test("a connection from the connection file here is used on a computer, and a new address there is approved again there", async () => {
  test.setTimeout(150_000);
  const { app, page, deviceId } = await homeAndComputer();
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");
  const list = {
    object: "list",
    data: [{ id: "operator-model", context_length: 8192, max_completion_tokens: 1024 }],
  };
  const api = await startCustomApiFixture(port, undefined, list);
  const moved = await startCustomApiFixture(port, undefined, list);
  const thereKey = "sk-e2e-custom-file-there";
  const path = join(scratchDir("custom-connection-file-"), "models.json");
  const reading = (baseUrl: string) =>
    JSON.stringify({
      providers: {
        "team-gateway": {
          name: "Team gateway",
          baseUrl,
          api: "openai-completions",
          models: [{ id: "operator-model", contextWindow: 8192, maxTokens: 1024 }],
        },
      },
    });
  /** The computer's connections that follow the one here, as it says them. */
  const there = (homeId: string) =>
    page.evaluate(
      ({ id, homeId }) =>
        window.infinitary.devices
          .signIns()
          .then(
            (rows) =>
              rows
                .find((row) => row.deviceId === id)
                ?.signIns?.custom?.filter((view) => view.home?.name === homeId) ?? [],
          ),
      { id: deviceId, homeId },
    );
  try {
    writeFileSync(path, reading(api.baseUrl));
    // The picker is the system's own sheet, answered in the main process.
    await app.app.evaluate(({ dialog }, answer) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [answer],
      })) as unknown as typeof dialog.showOpenDialog;
    }, path);
    await openIntelligence(page);
    const file = customApiFile(page);
    await file.choose.click();
    await file.pending("team-gateway").approve.click();
    const f = customApiForm(page);
    // A person ticks the HTTP box after reading where Save sends, so each tick
    // first waits for the line under the address to name it (INF-6840).
    const approveHttp = async (address: string) => {
      await expect(f.sendsTo).toContainText(address);
      await f.http.check();
    };
    await approveHttp(api.baseUrl);
    await f.key.fill("sk-e2e-custom-file-here");
    expect(await saveCustomApi(page)).toBe("saved");
    const homeId = await page.evaluate(() =>
      window.infinitary.accounts.custom.list().then((rows) => rows[0]?.accountId ?? ""),
    );
    const here = customApiBlock(page, homeId);
    await expect(here.block).toContainText("Ready");

    await here.offerOn("as Builder").click();
    await expect(f.address).toHaveValue(api.baseUrl);
    await approveHttp(api.baseUrl);
    await f.key.fill(thereKey);
    expect(await saveCustomApi(page)).toBe("saved");
    await expect
      .poll(async () => (await there(homeId)).map((view) => view.home?.state))
      .toEqual(["current"]);
    const firstId = (await there(homeId))[0]?.accountId ?? "";
    const first = customApiBlock(page, firstId);
    await expect(first.block).toContainText("Ready");

    // The file names a new address: paused there until approved again there.
    writeFileSync(path, reading(moved.baseUrl));
    await expect
      .poll(async () => (await there(homeId)).map((view) => view.home?.state))
      .toEqual(["changed"]);
    await expect(first.block).toContainText(
      m.accountsCustomApiHomeChanged({ home: HERE.this, who: PLACE.who }),
    );
    await showComputerAccounts(page, deviceId);
    await first.approveAgain.click();
    await expect(f.address).toHaveValue(moved.baseUrl);
    await approveHttp(moved.baseUrl);
    await f.key.fill(thereKey);
    expect(await saveCustomApi(page)).toBe("saved");

    // One connection works there, at the new address; the old one only waits to be disconnected.
    await expect
      .poll(async () =>
        (await there(homeId)).map((view) => `${view.home?.state}:${view.baseUrl}`).sort(),
      )
      .toEqual([`changed:${api.baseUrl}`, `current:${moved.baseUrl}`].sort());
    const nextId =
      (await there(homeId)).find((view) => view.home?.state === "current")?.accountId ?? "";
    await expect(customApiBlock(page, nextId).block).toContainText("Ready");
    await expect(first.block).toContainText(
      m.accountsCustomApiHomeReplaced({ home: HERE.this, who: PLACE.who }),
    );
    await expect(first.approveAgain).toHaveCount(0);
    expect(moved.requests.some(({ key }) => key === thereKey)).toBe(true);
  } finally {
    await api.close();
    await moved.close();
  }
});

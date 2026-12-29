import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
  AGY,
  BEDROCK,
  CLAUDE,
  CODEX,
  checkItem,
  computer,
  openComputer,
  PAUSED,
  sentTo,
} from "./computerModelCheck";

// The check-other-computers part of the approved plan for checking new
// models while the fleet works: a row of an account signed in on a computer
// that runs work offers Check for new models as this Mac's rows do, sends
// the check to that computer and shows its answer on the row, for every
// provider that has a free read, and a failed check in the usual words; a
// paused or Bedrock row offers none (a custom connection is drawn as its
// own row, with no account menu); command search checks those rows too.
test("rows on a computer that runs work check there, show what the check found, and command search checks them", async () => {
  const bridge = await openComputer(computer(true, [CLAUDE, CODEX, AGY, PAUSED, BEDROCK]));

  const item = await checkItem(CLAUDE);
  if (!item) throw new Error("the Claude row offers no Check for new models");
  await expect.element(item).toHaveTextContent(m.settingsSubscriptionsMenuCheckModelsDetail());
  await userEvent.click(item);
  const line = page.getByText(m.settingsSubscriptionsModelCheckDoneClaude({ version: "2.1.356" }));
  await expect.element(line).toBeVisible();
  await expect
    .element(
      page.getByText(m.settingsSubscriptionsModelCheckNewNotInUse({ model: "Claude Sonnet 5.7" })),
    )
    .toBeVisible();
  expect(sentTo(bridge)).toEqual([[CLAUDE.id, "mbp"]]);

  for (const account of [CODEX, AGY]) {
    const offered = await checkItem(account);
    if (!offered) throw new Error(`${account.label} offers no Check for new models`);
    await userEvent.click(offered);
  }
  await expect
    .poll(() => sentTo(bridge).slice(1))
    .toEqual([
      [CODEX.id, "mbp"],
      [AGY.id, "mbp"],
    ]);
  await expect
    .element(page.getByText(m.settingsSubscriptionsModelCheckDoneAsked({ version: "0.178.0" })))
    .toBeVisible();
  await expect.element(page.getByText(m.settingsSubscriptionsModelCheckNoNew())).toBeVisible();
  // A computer out of reach answers failed, and its row says so in the usual words.
  await expect.element(page.getByText(m.settingsSubscriptionsModelCheckFailed())).toBeVisible();

  for (const account of [PAUSED, BEDROCK]) {
    expect(await checkItem(account), account.label).toBeNull();
    await userEvent.keyboard("{Escape}");
  }

  bridge.push("inf:keyboard:command", { command: "models.check" });
  await expect
    .poll(() => sentTo(bridge).slice(3))
    .toEqual([
      [CLAUDE.id, "mbp"],
      [CODEX.id, "mbp"],
      [AGY.id, "mbp"],
    ]);
});

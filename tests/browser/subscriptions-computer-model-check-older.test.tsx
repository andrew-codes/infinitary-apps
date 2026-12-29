import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { CLAUDE, checkItem, computer, openComputer, sentTo } from "./computerModelCheck";

// The check-other-computers part of the approved plan for checking new
// models while the fleet works: a computer whose app predates the check
// shows its rows' item dim, saying to update Infinitary there, and neither
// the item nor command search sends it a check.
test("a computer whose app predates the check shows the item dim, saying to update Infinitary there", async () => {
  const bridge = await openComputer(computer(false, [CLAUDE]));
  const item = await checkItem(CLAUDE);
  if (!item) throw new Error("the row offers no Check for new models");
  await expect.element(item).toHaveTextContent(m.viewModelCheckUpdateThere({ mac: "MacBook Pro" }));
  await expect.element(item).toHaveAttribute("aria-disabled", "true");
  await userEvent.keyboard("{Escape}");

  const read = bridge.requests("inf:devices:sign-ins").length;
  bridge.push("inf:keyboard:command", { command: "models.check" });
  // The command reads the computers' rows once and sends any check in the same pass.
  await expect.poll(() => bridge.requests("inf:devices:sign-ins").length).toBeGreaterThan(read);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(sentTo(bridge)).toEqual([]);
});

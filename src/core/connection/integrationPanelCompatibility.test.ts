import type { IntegrationsView } from "@shared/integrations";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// A panel's kind (`panel-offers`): a view from before reads the kind list
// strictly, so it is never answered or pushed an offering panel's row; a view
// naming the change reads it.
it("leaves an offering panel's row out for a view without the change", async () => {
  const notion = {
    id: "mcp-notion",
    kind: "mcp" as const,
    name: "Notion",
    account: null,
    health: "ok" as const,
    paused: false,
    runs: "https://mcp.notion.com/mcp",
    actions: [],
  };
  const listed: IntegrationsView = {
    integrations: [
      notion,
      {
        id: "panel-meals",
        kind: "panel",
        name: "Meals",
        account: null,
        health: "ok",
        paused: false,
        actions: [
          {
            name: "add_meal",
            label: "Add meal",
            effect: "changes",
            enabled: true,
            rule: "ask",
          },
        ],
      },
    ],
    addable: [{ kind: "mcp", name: "MCP server" }],
  };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:integrations:list") return listed;
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const changes = ["x-integration", "discord-integration"];
  const older = await connectClient(grant, { changes });
  const current = await connectClient(grant, { changes: [...changes, "panel-offers"] });
  const asOlder = { ...listed, integrations: [notion] };
  expect(await older.invoke("inf:integrations:list", [])).toEqual(asOlder);
  expect(await current.invoke("inf:integrations:list", [])).toEqual(listed);
  at.events.emit("inf:integrations", listed);
  expect((await older.push((push) => push.channel === "inf:integrations")).payload).toEqual(
    asOlder,
  );
  expect((await current.push((push) => push.channel === "inf:integrations")).payload).toEqual(
    listed,
  );
  await older.close();
  await current.close();
});

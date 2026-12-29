import { afterEach, describe, expect, it, vi } from "vitest";
import {
  disposeRuntimes,
  harness,
  PANEL,
  until,
} from "../../../tests/helpers/personalExtensionsHarness";
import { PersonalExtensions } from "./personalExtensions";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

afterEach(disposeRuntimes);

/**
 * A server's background run starts as its module loads, before the app has
 * recorded the panel; its first asks are answered for that panel all the
 * same (INF-18128), never refused as a panel that names no integration.
 */
describe("a panel's first asks as its server loads", () => {
  it("answers an integration call and a query made in the same moment the server loads", async () => {
    const h = await harness();
    h.write(
      "meter/manifest.json",
      JSON.stringify({
        api: 2,
        title: "Meter",
        sql: ["v_usage_v1"],
        integrations: [{ integration: "Notes", actions: ["list_notes"], why: "Counts notes." }],
      }),
    );
    h.write("meter/panel.tsx", PANEL);
    h.write(
      "meter/server.ts",
      `import type { ServerContext } from "@infinitary/contracts";
export const actions = {};
export const background = {
  read: {
    everyMs: 3_600_000,
    run: async (context: ServerContext) => {
      const [called, queried] = await Promise.all([
        context.integrations.call("Notes", "list_notes", {}),
        context.sql("SELECT 1 AS n FROM v_usage_v1"),
      ]);
      await context.db.set("atStart", JSON.stringify({ called, queried }));
    },
  },
};
`,
    );
    const calls: { panel: string; name: string; action: string }[] = [];
    const views: unknown[] = [];
    const service = await PersonalExtensions.start({
      ...h,
      watch: false,
      integrations: (panel) =>
        ({
          list: () => [],
          show: () => ({ text: "" }),
          call: async (name: string, action: string) => {
            calls.push({ panel: panel.key, name, action });
            return { text: "three notes" };
          },
        }) as never,
      sql: async (request) => {
        views.push(request.views);
        return { columns: ["n"], rows: [{ n: 1 }], truncated: false, elapsedMs: 1 };
      },
    });
    try {
      await until(() => typeof h.store.get("meter", "atStart") === "string");
      const atStart = JSON.parse(String(h.store.get("meter", "atStart")));
      expect(atStart.called).toEqual({ text: "three notes" });
      expect(atStart.queried.rows).toEqual([{ n: 1 }]);
      expect(calls).toEqual([{ panel: "yours:meter", name: "Notes", action: "list_notes" }]);
      expect(views).toEqual([["v_usage_v1"]]);
    } finally {
      service.dispose();
    }
  }, 60_000);
});

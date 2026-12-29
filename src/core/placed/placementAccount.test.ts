import { PLACEMENT_FACTS_SINCE } from "@shared/placement";
import type { WorkShape } from "@shared/routingPolicy";
import { expect, it } from "vitest";
import { ledger, macMini, world } from "../../../tests/helpers/automaticPlacementWorld";
import type { WorkDevices } from "./workDevices";

// docs/forge.md, "Several accounts on one host". An older computer refuses a request with a field it does not know.
it("names the project's account to a computer that takes it, and never to an older one", async () => {
  const reads = async (changes: readonly string[]) => {
    const asked: unknown[] = [];
    const w = world(undefined, {
      work: {
        onWorkDevice: () => () => {},
        inReach: () => true,
        version: () => ({ contract: PLACEMENT_FACTS_SINCE, changes }),
        ask: async (_id: string, _order: string, [request]: unknown[]) => {
          asked.push(request);
          throw new Error("Only what it was asked matters here.");
        },
      } as unknown as WorkDevices,
    });
    try {
      await w.placement.projectReading(macMini.id, "https://github.com/acme/ledger.git", "9002");
      await w.placement.moveRefusal(
        { shape: { kind: "fix" } as WorkShape, startedAt: null },
        { ...ledger, origin: "https://github.com/acme/fonts.git", forgeAccount: "9002" },
        macMini.id,
        "Mac mini",
      );
    } finally {
      w.dispose();
    }
    return asked;
  };
  const origins = ["ledger", "fonts"].map((name) => `https://github.com/acme/${name}.git`);
  expect(await reads(["project-organization-block"])).toMatchObject(
    origins.map((origin) => ({ origin, account: "9002" })),
  );
  const older = await reads([]);
  expect(older).toMatchObject(origins.map((origin) => ({ origin })));
  for (const request of older) expect(request).not.toHaveProperty("account");
});

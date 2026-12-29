import { DEFAULT_DECISIONS, type DecisionsView, decisionsViewSchema } from "@shared/decisions";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// Intent: every decision provider in the Decisions list, signed in or not
// (`decision-catalog.md`, INF-16365): a view from before the change reads the
// Decisions view strictly, so it gets the view without `catalog` and still
// reads its signed-in providers, while a current view gets every provider.

/** The Decisions view as a view from before the change reads it: the same shape, strict, without `catalog`. */
const olderView = decisionsViewSchema.omit({ catalog: true });

const jev = { id: "typesafe/jev-1.13", name: "Jev 1.13", vendor: "TypeSafe", inputPrice: 0.042 };

const listed: DecisionsView = {
  settings: DEFAULT_DECISIONS,
  stateVersion: 1,
  providers: [
    { provider: "openrouter", models: [jev], state: "ready", consented: false, last: null },
  ],
  catalog: [
    { provider: "openrouter", state: "ready", models: 1 },
    { provider: "opencode-go", state: "locked", reason: "no-account", models: 3 },
  ],
  natives: [],
};

const before = [
  "decision-providers",
  "decision-checks",
  "gemini-decision-model",
  "decision-last-use",
];

it("leaves every provider out for an older view, which still reads its signed-in providers, and gives a current view the whole list", async () => {
  const at = await home({ dispatch: (async () => listed) as CoreDispatch });
  const grant = await at.join();
  const older = await connectClient(grant, { changes: before });
  const current = await connectClient(grant, { changes: [...before, "decision-catalog"] });
  try {
    const asks = [
      ["inf:settings:decisions", []],
      ["inf:settings:decisions:set", [{ answerer: { kind: "adapted", offering: "auto" } }]],
      ["inf:decisions:key:remove", ["jev"]],
    ] as const;
    for (const [channel, args] of asks) {
      const read = await older.invoke(channel, [...args] as never);
      expect(read).not.toHaveProperty("catalog");
      expect(
        olderView
          .strict()
          .parse(read)
          .providers?.map((row) => row.provider),
      ).toEqual(["openrouter"]);
      expect(decisionsViewSchema.parse(await current.invoke(channel, [...args] as never))).toEqual(
        listed,
      );
    }
  } finally {
    await older.close();
    await current.close();
  }
});

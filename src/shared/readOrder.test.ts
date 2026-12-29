import { expect, it } from "vitest";
import orders from "../../ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures/ReadOrder.json";
import { ReadDrain, readOrder } from "./readOrder";

// docs/view.md: a foldable delta saves a read, not one separately owed by a push.
it("keeps the same outstanding read as both phone kits", () => {
  for (const { during, again } of orders) {
    let state: keyof typeof readOrder = "clean";
    for (const event of during) {
      if (event !== "folded" && event !== "gap" && event !== "invalidate") throw new Error(event);
      state = readOrder[state][event];
    }
    expect(state === "again", during.join(",")).toBe(again);
  }
});

// docs/view.md: a burst causes one follow-up, even when the first push comes from the read itself.
it("joins the whole drain and keeps unrelated links independent", async () => {
  const reads = new ReadDrain();
  const starts: string[] = [];
  const completions: Promise<void>[] = [];
  const read = async () => {
    starts.push("votes");
    if (starts.length === 1) {
      completions.push(reads.run("buoys", read), reads.run("buoys", read));
      await reads.run("lights", async () => {
        starts.push("notes");
      });
    }
  };
  const first = reads.run("buoys", read);
  expect(completions).toHaveLength(2);
  await Promise.all(
    completions.map(async (joined) => {
      expect(joined).toBe(first);
      await joined;
      expect(starts).toEqual(["votes", "notes", "votes"]);
    }),
  );
});

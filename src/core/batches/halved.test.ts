import { describe, expect, it } from "vitest";
import { halved } from "./halved";

// Intent: INF-19268's approved plan, "Fit on approval": "find the change it clashes with by halving
// over the tip's commits", so naming it costs a few reads however long the waiting line is.

describe("the change a clash is with", () => {
  it("is found among 60 combined changes in at most six reads, wherever it is", async () => {
    const chain = Array.from({ length: 60 }, (_, index) => index);
    const found: number[] = [];
    let most = 0;
    for (const culprit of chain) {
      let reads = 0;
      found.push(
        await halved(chain, async (entry) => {
          reads += 1;
          return entry >= culprit;
        }),
      );
      most = Math.max(most, reads);
    }
    expect(found).toEqual(chain);
    expect(most).toBe(6);
  });
});

import { describe, expect, it, vi } from "vitest";
import { BRANCH, HEAD, home, REPO, TASK } from "../../../tests/helpers/ownBatchChangeHome";

describe("a change whose own checks still run", () => {
  // The approved plan's "Fit before checks" (INF-19268): "A change you approve while its own checks
  // still run is tried at once", and it stays out of line until they pass.
  it("asks for a try on the waiting batch while its own checks run, and only then", async () => {
    const at = home();
    await at.confirmed();
    const tried = vi.spyOn(at.batches, "tryEarly");
    at.forge.states = ["failure"];
    await at.service.merges.merge(TASK, at.guard());
    expect(tried).not.toHaveBeenCalled();
    at.forge.states = ["pending"];
    await at.service.merges.merge(TASK, at.guard({ held: () => "newer words wait" }));
    await at.service.merges.merge(
      TASK,
      at.guard({ beforeDispatch: () => "The merge approval was withdrawn" }),
    );
    expect(tried).not.toHaveBeenCalled();
    await at.service.merges.merge(TASK, at.guard({ approvedAt: 9_000 }));
    expect(tried.mock.calls).toEqual([
      [REPO, expect.objectContaining({ taskId: TASK, branch: BRANCH, head: HEAD, at: 9_000 })],
    ]);
    expect(at.line()).toEqual([]);
    at.forge.states = ["success"];
    await at.service.merges.merge(TASK, at.guard());
    expect(tried).toHaveBeenCalledTimes(1);
    expect([...at.line(), ...(at.open()?.members ?? [])].map(({ head }) => head)).toEqual([HEAD]);
  });
});

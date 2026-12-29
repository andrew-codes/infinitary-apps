import { describe, expect, it } from "vitest";
import { arrange, BRANCH, HEAD, TASK } from "../../../tests/helpers/changePresentationsHarness";
import { stageChangePresentation } from "../pi/changePresentation";

// Intent: INF-19449, "A batch's push and its pull request open in a few seconds": the app sends an
// approved change's pictures while it waits for a batch, at a time its crewmate does not see.
describe("a story's pictures sent for a batch", () => {
  async function waiting() {
    const at = await arrange();
    await at.prepare();
    await at.service.confirmBranch(TASK, 1, at.forge, BRANCH, at.draft.title);
    /** Holds the next upload until the test lets it go. */
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let signal = () => {};
    const entered = new Promise<void>((resolve) => (signal = resolve));
    const upload = at.upload.getMockImplementation() as typeof at.upload;
    at.upload.mockImplementationOnce(async () => {
      signal();
      await gate;
      return upload();
    });
    return {
      at,
      entered,
      release,
      send: () => at.service.batchRegion(TASK, BRANCH, HEAD, at.forge),
    };
  }

  it("go up once: the batch's opening waits for the ones on their way and sends none again", async () => {
    const { at, entered, release, send } = await waiting();
    const ahead = send();
    await entered;
    const opening = send();
    release();
    expect((await opening).region).toBe((await ahead).region);
    expect(at.upload).toHaveBeenCalledTimes(2);
  });

  it("hold the crewmate's next story until they are up, and never refuse it", async () => {
    const { at, entered, release, send } = await waiting();
    const ahead = send();
    await entered;
    const opening = send();
    const newer = await stageChangePresentation(
      { ...at.draft, why: ["The story says more."] },
      { taskId: TASK, worktree: at.worktree, dir: at.media },
    );
    const prepared = at.service.prepare(TASK, newer, at.forge);
    release();
    expect(await prepared).toBe(2);
    await Promise.all([ahead, opening]);
    expect(at.upload).toHaveBeenCalledTimes(2);
  });
});

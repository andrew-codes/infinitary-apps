import { onTestFinished, vi } from "vitest";
import { resetCrewGroups, startCrewGroups } from "../../src/core/crewGroups";
import { CrewMemory } from "../../src/core/placed/crewMemory";

/**
 * Follows each crew memory watch started from here to the end of the calling
 * test: how many started, and how many still run because nothing called the
 * stop their start handed back. Each watch looks and stops as it would
 * unfollowed; whether that stop ends its timer is `crewMemory.test.ts`'s.
 *
 * A closed run keeps every start off the computer's crew groups, so the call
 * lifts that for this test alone, and answers the groups' start with a Mac's
 * first: no groups and no ceiling on any computer, where a Linux runner's own
 * crew slice would be set (`startCrewWatch`).
 */
export async function followCrewWatches(): Promise<{
  started: () => number;
  running: () => number;
}> {
  vi.stubEnv("INFINITARY_MEMORY_PRESSURE", undefined);
  resetCrewGroups();
  await startCrewGroups({
    platform: "darwin",
    uid: 501,
    env: {},
    read: () => undefined,
    exists: () => false,
    run: async () => ({ ok: false, out: "" }),
  });
  // The test restores the environment itself (`vi.unstubAllEnvs`): the leak check after each
  // test runs before this hook does.
  onTestFinished(() => resetCrewGroups());
  const watches: { stopped: boolean }[] = [];
  const start = CrewMemory.prototype.start;
  const spy = vi.spyOn(CrewMemory.prototype, "start").mockImplementation(function (
    this: CrewMemory,
  ) {
    const stop = start.call(this);
    const watch = { stopped: false };
    watches.push(watch);
    return () => {
      watch.stopped = true;
      stop();
    };
  });
  onTestFinished(() => spy.mockRestore());
  return {
    started: () => watches.length,
    running: () => watches.filter((watch) => !watch.stopped).length,
  };
}

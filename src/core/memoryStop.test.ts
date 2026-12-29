/**
 * #759: when Linux stops the app for memory, the next start says so. The lines
 * are ones an Ubuntu 24.04 machine's journal kept (systemd 255), cut to the
 * fields read here: the app was started from `app-infinitary-29292.scope`, its
 * main process moved to `app-infinitary-7074.scope`, and systemd-oomd stopped
 * the first, then the crew's run.
 */
import { describe, expect, it } from "vitest";
import { memoryStopIn, tellMemoryStop } from "./memoryStop";
import type { NotedRun } from "./runNote";

const OOMD_APP =
  '{"__REALTIME_TIMESTAMP":"1798281826357196","USER_UNIT":"app-infinitary-29292.scope","MESSAGE_ID":"d989611b15e44c9dbf31e3c81256e4ed","MESSAGE":"app-infinitary-29292.scope: systemd-oomd killed 9 process(es) in this unit."}';
const FAILED_APP =
  '{"__REALTIME_TIMESTAMP":"1798281826358227","USER_UNIT":"app-infinitary-29292.scope","UNIT_RESULT":"oom-kill","MESSAGE_ID":"d9b373ed55a64feb8242e02dbe79a49c","MESSAGE":"app-infinitary-29292.scope: Failed with result \'oom-kill\'."}';
const OOMD_CREW =
  '{"__REALTIME_TIMESTAMP":"1798281841501381","USER_UNIT":"infinitary-task-41d1728a-0592547a.scope","MESSAGE_ID":"d989611b15e44c9dbf31e3c81256e4ed","MESSAGE":"infinitary-task-41d1728a-0592547a.scope: systemd-oomd killed 6 process(es) in this unit."}';
const STOPPED_AT = 1_798_281_826_357;

const run: NotedRun = {
  pid: 7074,
  startedAt: 1_798_281_762_786,
  units: ["app-infinitary-7074.scope", "app-infinitary-29292.scope"],
};

describe("why Linux stopped the app", () => {
  it("finds systemd-oomd's stop of either group the app was in, and never the crew's", () => {
    expect(memoryStopIn([OOMD_APP, FAILED_APP, OOMD_CREW].join("\n"), run)).toEqual({
      by: "pressure",
      at: STOPPED_AT,
    });
    expect(memoryStopIn(OOMD_CREW, run)).toBeUndefined();
  });

  it("reads a stop at a memory limit, where systemd-oomd wrote nothing", () => {
    expect(memoryStopIn(FAILED_APP, run)).toEqual({ by: "limit", at: STOPPED_AT + 1 });
    const otherFailure = FAILED_APP.replace('"oom-kill"', '"exit-code"');
    expect(memoryStopIn(otherFailure, run)).toBeUndefined();
  });

  // The comment on #759: under a memory limit the kernel kills one program in the app's group, systemd
  // asks the rest to stop, and the app quits in order before systemd writes that the group failed. The
  // sent times and the quit are from a run on Ubuntu 24.04 under a memory limit; the 576 ms journald took
  // to write the kill is from another run there.
  it("names a memory limit's stop when the app quit in order before journald wrote the kill", () => {
    const unit = "app-infinitary-84365.scope";
    const killed = `{"__REALTIME_TIMESTAMP":"1798312631911881","_SOURCE_REALTIME_TIMESTAMP":"1798312631335881","USER_UNIT":"${unit}","MESSAGE_ID":"fe6faa94e7774663a0da52717891d8ef","MESSAGE":"${unit}: A process of this unit has been killed by the OOM killer."}`;
    const failed = `{"__REALTIME_TIMESTAMP":"1798312632218702","_SOURCE_REALTIME_TIMESTAMP":"1798312632218691","USER_UNIT":"${unit}","UNIT_RESULT":"oom-kill","MESSAGE_ID":"d9b373ed55a64feb8242e02dbe79a49c","MESSAGE":"${unit}: Failed with result 'oom-kill'."}`;
    const quit: NotedRun = {
      pid: 84365,
      startedAt: 1_798_312_616_396,
      endedAt: 1_798_312_631_346,
      units: [unit],
    };
    expect(memoryStopIn(`${killed}\n${failed}`, quit)).toEqual({
      by: "limit",
      at: 1_798_312_631_335,
    });
    // A group that outlived the kill did not take the app with it, and one stopped after the app quit did not either.
    expect(memoryStopIn(killed, quit)).toBeUndefined();
    expect(
      memoryStopIn(`${killed}\n${failed}`, { ...quit, endedAt: 1_798_312_631_000 }),
    ).toBeUndefined();
  });

  it("does not blame memory for a run that began later or had already quit", () => {
    expect(memoryStopIn(OOMD_APP, { ...run, startedAt: STOPPED_AT + 1 })).toBeUndefined();
    expect(memoryStopIn(OOMD_APP, { ...run, endedAt: STOPPED_AT - 1 })).toBeUndefined();
    // Its helpers gone, the app can still go through its own quit a moment later.
    expect(memoryStopIn(OOMD_APP, { ...run, endedAt: STOPPED_AT + 900 })).toMatchObject({
      by: "pressure",
    });
  });

  it("reads past a line cut off in the middle", () => {
    expect(memoryStopIn(`${OOMD_APP.slice(0, 90)}\n${FAILED_APP}`, run)).toMatchObject({
      by: "limit",
    });
  });
});

describe("telling the captain at the next start", () => {
  async function told(previous: NotedRun | undefined, journal: string) {
    const notes: { id: string; title: string; body: string }[] = [];
    await tellMemoryStop({
      previous: Promise.resolve(previous),
      computer: () => "<b>Studio</b>",
      addNote: (id, title, body) => notes.push({ id, title, body }),
      read: async (noted) => memoryStopIn(journal, noted),
    });
    return notes;
  }

  it("puts up one note naming the memory guard and the computer", async () => {
    const [note, ...rest] = await told(run, OOMD_APP);
    expect(rest).toEqual([]);
    expect(note?.id).toBe("card-memory-stop-1798281762786");
    expect(note?.body).toContain("systemd-oomd");
    expect(note?.body).toContain("&lt;b&gt;Studio&lt;/b&gt;");
  });

  it("says nothing on a first run, or after a run memory did not end", async () => {
    expect(await told(undefined, OOMD_APP)).toEqual([]);
    expect(await told(run, OOMD_CREW)).toEqual([]);
  });
});

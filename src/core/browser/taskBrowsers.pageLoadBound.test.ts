import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type FakePage, flush, harness } from "../../../tests/helpers/taskBrowserStandIn";
import type { HostLoadOutcome } from "../host";
import { WebSignIns } from "./webSignIns";

/**
 * A page whose load never finishes, on each host step that holds a task's
 * browser queue while it loads (docs/task-browser.md, "Taking control"): the
 * step ends at the command's 30 seconds with the page still loading, so the
 * captain's later moves and the crewmate's commands go on. #1695: a saved
 * sign-in click and a sign-in take waited for good, and the captain's Take
 * control after them never came.
 */

const BOUND_MS = 30_000;
const SITE = "console.cloud.example";
const CREDENTIALS = `https://${SITE}/apis/credentials`;
const REQUEST = {
  site: SITE,
  reason: "The credentials page needs your sign-in",
  after: "create the key",
};
const TOOK = "t1: you took control of its browser";
const KEPT_PROFILE_FAILED =
  "t1: its browser could not open the kept profile, so this sign-in will not stay for later tasks";

/** What a step answered, or that it still waits once everything ready to run has run. */
async function answered<T>(step: Promise<T>): Promise<T | "still waiting"> {
  let answer: { value: T } | undefined;
  void step.then((value) => {
    answer = { value };
  });
  for (let turn = 0; turn < 20; turn += 1) await flush();
  return answer ? answer.value : "still waiting";
}

function onThisComputer(options: Parameters<typeof harness>[0] = {}) {
  const signIns = new WebSignIns(scratchDir("infinitary-web-sign-ins-"), () => 1_000);
  const h = harness({ signIns, now: () => 1_000, ...options });
  const stalled: ((outcome: HostLoadOutcome) => void)[] = [];
  /** Every page the host opens from now on starts its load and never finishes it. */
  const stall = () => {
    const push = h.pages.push.bind(h.pages);
    h.pages.push = (...added: FakePage[]) => {
      for (const page of added) stallPage(page);
      return push(...added);
    };
  };
  const stallPage = (page: FakePage) => {
    page.pendingLoad = new Promise((resolve) => stalled.push(resolve));
    // A closed page ends its load, as Chrome's page does.
    const close = page.close;
    page.close = () => {
      close();
      for (const end of stalled.splice(0)) end({ ok: false, code: "ERR_ABORTED" });
    };
  };
  const control = () => {
    const fact = h.browsers.fact("t1");
    return fact?.state === "open" ? fact.control : fact?.state;
  };
  return { ...h, signIns, stall, stallPage, control };
}

async function asked(h: ReturnType<typeof onThisComputer>, signIn: boolean) {
  const crew = h.browsers.forTask("t1");
  await crew.navigate({ url: CREDENTIALS });
  const answer = await h.browsers.requestHelp("t1", {
    ...REQUEST,
    ...(signIn ? { signIn: true as const } : {}),
  });
  if (!answer.ok) throw new Error(answer.text);
  return { crew, handle: answer.handle };
}

describe("a host step whose page never finishes loading (#1695)", () => {
  it("gives the captain the browser for a sign-in at the bound, says so once, and takes it back", async () => {
    const h = onThisComputer();
    const { crew, handle } = await asked(h, true);
    h.stall();
    const take = h.browsers.takeControl("t1", handle);
    expect(await answered(take)).toBe("still waiting");
    h.fire(BOUND_MS);
    expect(await answered(take)).toEqual({ ok: true });
    expect(h.notes.filter((line) => line === TOOK)).toHaveLength(1);
    expect(h.notes).not.toContain(KEPT_PROFILE_FAILED);
    // The page stays, still loading, in the kept profile.
    expect(h.pages.at(-1)).toMatchObject({ closed: false, opened: { kept: true } });
    expect(await answered(h.browsers.returnControl("t1", handle, { site: SITE }))).toMatchObject({
      ok: true,
    });
    expect(await answered(crew.inspect({}))).not.toBe("still waiting");
  });

  it("answers a saved sign-in click at the bound, wakes the crewmate, and lets Take control through", async () => {
    const h = onThisComputer();
    h.signIns.record(SITE, { automatic: false });
    const { handle } = await asked(h, false);
    h.stall();
    const grant = h.browsers.grantSavedSignIn("t1", handle, SITE);
    expect(await answered(grant)).toBe("still waiting");
    // The captain presses Take control in the view the click opened.
    const take = h.browsers.takeControl("t1", handle);
    expect(await answered(take)).toBe("still waiting");
    expect(h.control()).toBe("taking");
    h.fire(BOUND_MS);
    expect(await answered(grant)).toEqual({ ok: true });
    expect(h.notes).toContain(`t1: you let it use your sign-in at ${SITE}`);
    expect(h.returned).toHaveLength(1);
    expect(await answered(take)).toEqual({ ok: true });
    expect(h.control()).toBe("captain");
    expect(await h.browsers.captainInput("t1", { kind: "page", page: 1 })).toEqual({ ok: true });
  });

  it("writes no kept-profile failure when Stop browser cuts a sign-in take short", async () => {
    const h = onThisComputer();
    const { handle } = await asked(h, true);
    h.stall();
    const take = h.browsers.takeControl("t1", handle);
    expect(await answered(take)).toBe("still waiting");
    h.browsers.stopByCaptain("t1");
    expect(await answered(take)).toEqual({
      ok: false,
      text: "This browser stopped before you had control.",
    });
    expect(h.notes).not.toContain(KEPT_PROFILE_FAILED);
  });

  it("still says when the kept profile could not open for a sign-in take", async () => {
    const refuse = { open: false };
    const h = onThisComputer({ refuseOpen: () => refuse.open });
    const { handle } = await asked(h, true);
    refuse.open = true;
    expect(await answered(h.browsers.takeControl("t1", handle))).toEqual({ ok: true });
    expect(h.notes).toContain(KEPT_PROFILE_FAILED);
  });

  it("ends Open again and a page from the project at the bound", async () => {
    const h = onThisComputer({
      serve: async (folder) => ({ folder, origin: "http://127.0.0.1:4100", close: () => {} }),
    });
    await h.browsers.forTask("t1").navigate({ url: CREDENTIALS });
    h.browsers.stopByCaptain("t1");
    h.stall();
    const again = h.browsers.reopen("t1");
    expect(await answered(again)).toBe("still waiting");
    h.fire(BOUND_MS);
    expect(await answered(again)).toEqual({ ok: true });
    const page = h.browsers.openPage("t1", { folder: "/work/site", path: "index.html" });
    expect(await answered(page)).toBe("still waiting");
    h.fire(BOUND_MS);
    expect(await answered(page)).toMatchObject({ ok: true });
  });

  it("ends the load of a page whose saved start answered at the bound", async () => {
    let answers = true;
    const start = {
      command: "pnpm dev",
      folder: "/work/copy",
      origin: "http://localhost:5173",
      withinMs: 60_000,
    };
    const h = onThisComputer({
      probe: async () => (answers ? "answered" : "refused"),
      starts: {
        keep: () => {},
        kept: () => start,
        starting: () => false,
        run: async () => {
          answers = true;
          return { kind: "answered", log: "/tasks/t1/temp/page-start.log" };
        },
        stopWithBrowser: () => {},
        turn: () => {},
        forget: () => {},
        stopAll: () => {},
      },
    });
    const crew = h.browsers.forTask("t1");
    await crew.navigate({ url: "http://localhost:5173/settings" });
    const page = h.pages[0] as FakePage;
    h.stallPage(page);
    answers = false;
    // The captain looks at the page: nothing answers there, so its saved start runs and it loads again.
    h.browsers.watch("t1", () => {});
    for (let turn = 0; turn < 20; turn += 1) await flush();
    expect(page.effects.filter((one) => one.startsWith("load "))).toHaveLength(2);
    const read = crew.inspect({});
    expect(await answered(read)).toBe("still waiting");
    h.fire(BOUND_MS);
    expect(await answered(read)).toMatchObject({ text: expect.stringContaining("localhost:5173") });
  });
});

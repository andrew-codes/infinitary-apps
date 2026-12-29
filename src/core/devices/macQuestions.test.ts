import type { DeviceView } from "@shared/devices";
import { type PrivacyWait, STOP_WAITING_ORDER } from "@shared/load";
import { expect, it, vi } from "vitest";
import { asAView } from "../askedFromAView";
import { LOAD_PRIVACY_WAITS, MacQuestions } from "./macQuestions";

/**
 * #922, by INF-18541's approved plan: "every question macOS puts up for a
 * crewmate's program shows on its task, from the first mate's Mac and every
 * Mac that runs work", and Stop reaches another Mac "by a new order", which an
 * older computer never gets.
 */
const STUDIO: DeviceView = {
  id: "studio-mac",
  kind: "work",
  name: "Studio Mac",
  pairedAt: 1,
  remoteLogin: "sam@studio-mac.local",
};
const wait = (over: Partial<PrivacyWait> = {}): PrivacyWait => ({
  id: "3f0b7c52-8a14-4a0e-9d1b-6f2c9e5d7a18",
  taskId: "tidy-notes",
  question: "documents",
  program: "ls",
  state: "waiting",
  standing: true,
  agoMs: 1_200,
  ...over,
});

function home(
  options: {
    here?: PrivacyWait[];
    there?: PrivacyWait[];
    changes?: string[];
    inReach?: boolean;
    device?: DeviceView;
    taskOn?: string;
  } = {},
) {
  const { here = [], there = [], changes = [LOAD_PRIVACY_WAITS], inReach = true } = options;
  const ask = vi.fn(async () => true);
  const stopHere = vi.fn(async () => true);
  const questions = new MacQuestions({
    here: { reading: () => here, stopCommand: stopHere, stop: () => {} },
    ownLabel: () => "Mac mini",
    devices: () => [options.device ?? STUDIO],
    loads: {
      read: () => ({ status: "fresh", runs: [], privacyWaits: there }),
      refresh: async () => {},
    } as never,
    work: { ask, inReach: () => inReach, version: () => ({ changes }) } as never,
    livePeer: () => undefined,
    task: () => ({ status: "active", deviceId: options.taskOn ?? "" }) as never,
    read: () => {},
  });
  return { questions, ask, stopHere };
}

it("sends a stop to the Mac that holds the program, and none to a computer without the change", async () => {
  const { id } = wait();
  const now = home({ there: [wait()], taskOn: STUDIO.id });
  expect(await now.questions.stop("tidy-notes", id)).toBe(true);
  expect(now.ask).toHaveBeenCalledWith(STUDIO.id, STOP_WAITING_ORDER, ["tidy-notes", id]);
  expect(now.stopHere).not.toHaveBeenCalled();
  for (const missing of [{ changes: [] }, { inReach: false }]) {
    const older = home({ there: [wait()], taskOn: STUDIO.id, ...missing });
    expect(await older.questions.stop("tidy-notes", id)).toBe(false);
    expect(older.ask).not.toHaveBeenCalled();
    expect(older.stopHere).not.toHaveBeenCalled();
  }
});

it("tells an older window only of other apps' data on the first mate's Mac, and a newer one of every question", () => {
  const seen = (options: Parameters<typeof home>[0], changes: string[]) =>
    asAView(() => home(options).questions.forTask("tidy-notes"), { changes });
  const appData = wait({ question: "app-data", program: "find" });
  const { id } = appData;
  expect(seen({ here: [appData] }, [])).toEqual({ computer: "Mac mini", token: id });
  expect(seen({ here: [wait()] }, [])).toBeNull();
  expect(seen({ there: [appData], taskOn: STUDIO.id }, [])).toBeNull();
  expect(seen({ there: [wait()], taskOn: STUDIO.id }, [LOAD_PRIVACY_WAITS])).toEqual({
    computer: "Studio Mac",
    computerId: STUDIO.id,
    question: "documents",
    program: "ls",
    screenSharing: true,
    token: id,
  });
});

it("names each Mac whose question stands, also after its program ended, and none out of reach", () => {
  const stopped = wait({ state: "stopped" });
  const { standing: _answered, ...answered } = wait({ state: "allowed" });
  const names = (options: Parameters<typeof home>[0]) =>
    home(options)
      .questions.standing()
      .map(({ computer }) => computer);
  expect(names({ here: [stopped], there: [stopped] })).toEqual(["Mac mini", "Studio Mac"]);
  expect(names({ here: [answered], there: [answered] })).toEqual([]);
  expect(names({ there: [stopped], inReach: false })).toEqual([]);
});

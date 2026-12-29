import { invokeContract } from "@shared/ipc";
import { STAR_PAGE_URL } from "@shared/releaseTracking";
import { afterEach, describe, expect, it, vi } from "vitest";
import { answerHere, answersHere, HOST_NOT_ANSWERED_HERE, type StandInContext } from "./standIns";

/** A browser that opens every page, answering its new tab as `window.open` does. */
function tabFor(opened: string[]) {
  return (url: string) => {
    opened.push(url);
    return { opener: {} };
  };
}

const PAGE: StandInContext = {
  system: "mac",
  push: () => {},
  thisMac: () => null,
  appVersion: "0.0.0",
  leave: () => {},
  ask: async (channel) => Promise.reject(new Error(channel)),
  blocked: () => {},
  takeNotified: () => null,
  notifications: {
    state: async () => ({ state: "unsupported" }),
    turnOn: async () => ({ state: "unsupported" }),
  },
};

/**
 * From the careful review of the browser door (its keyboard-save-in-browser
 * finding): every request the desktop program answers for its window is
 * answered in the browser page, or named with where the browser window
 * leaves it, so a new one cannot reach a browser as a refusal that names
 * a channel.
 */
describe("the desktop program's requests in a browser", () => {
  const hostChannels = Object.entries(invokeContract)
    .filter(([, contract]) => (contract as { surface?: string }).surface === "host")
    .map(([channel]) => channel);

  it("are each answered in the page or named as never reached there", () => {
    const undecided = hostChannels.filter(
      (channel) => !answersHere(channel) && !(channel in HOST_NOT_ANSWERED_HERE),
    );
    expect(undecided).toEqual([]);
  });

  it("names none the page answers, nor one the program no longer has", () => {
    const named = Object.keys(HOST_NOT_ANSWERED_HERE);
    expect(named.filter((channel) => answersHere(channel))).toEqual([]);
    expect(named.filter((channel) => !hostChannels.includes(channel))).toEqual([]);
  });
});

// INF-17086: a card opens plain http to a name on the captain's Private sites list, and a paired
// browser shows the desktop window's cards (docs/browser-door.md).
describe("a private site's link in a paired browser", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("opens when the first mate's list covers its name, and is refused otherwise", async () => {
    const opened: string[] = [];
    vi.stubGlobal("window", { open: tabFor(opened) });
    const context: StandInContext = {
      ...PAGE,
      ask: async (channel) =>
        channel === "inf:browser:private-sites"
          ? { available: true, sites: ["macbook", ".corp.example"] }
          : Promise.reject(new Error(channel)),
    };
    const press = (url: string) => answerHere("inf:app:open-external", [url], context)?.value;
    await expect(press("http://macbook:8300/")).resolves.toEqual({ ok: true });
    await expect(press("http://wiki.corp.example/tides")).resolves.toEqual({ ok: true });
    await expect(press("http://studio:8300/")).resolves.toEqual({ ok: false, refused: true });
    await expect(press("http://192.168.1.20:8300/")).resolves.toEqual({ ok: false, refused: true });
    expect(opened).toEqual(["http://macbook:8300/", "http://wiki.corp.example/tides"]);
  });

  // The careful review's listed-site-link-blocked-in-safari finding, and docs/browser-door.md,
  // "Pages it would open": a page the browser blocks shows its address to press.
  it("shows its address when the browser blocks the page, as an https link does", async () => {
    // Every browser answers null for a blocked page, and for any page opened with `noopener`.
    vi.stubGlobal("window", { open: () => null });
    const blocked: string[] = [];
    const context: StandInContext = {
      ...PAGE,
      blocked: (url) => blocked.push(url),
      ask: async () => ({ available: true, sites: ["macbook"] }),
    };
    const press = async (url: string) => answerHere("inf:app:open-external", [url], context)?.value;
    await press("http://macbook:8300/");
    await press("https://docs.example.com/tides");
    await press("http://studio:8300/");
    expect(blocked).toEqual(["http://macbook:8300/", "https://docs.example.com/tides"]);
  });

  it("shows no address for a page that opened, and cuts the new tab's way back", async () => {
    const tab: { opener: unknown } = { opener: {} };
    vi.stubGlobal("window", {
      open: (_url: string, _target: string, features?: string) =>
        features?.includes("noopener") ? null : tab,
    });
    const blocked: string[] = [];
    const context: StandInContext = {
      ...PAGE,
      blocked: (url) => blocked.push(url),
      ask: async () => ({ available: true, sites: ["macbook"] }),
    };
    await answerHere("inf:app:open-external", ["http://macbook:8300/"], context)?.value;
    expect(blocked).toEqual([]);
    expect(tab.opener).toBeNull();
  });
});

describe("the project's page opened from a paired browser", () => {
  afterEach(() => vi.unstubAllGlobals());

  // docs/release-notes.md, "The star ask": opening that address from any window is recorded on the
  // first mate's computer, so its notes stop asking. No other link says anything to it.
  it("is recorded by the first mate, and another link is not", () => {
    const opened: string[] = [];
    vi.stubGlobal("window", { open: tabFor(opened) });
    const asked: string[] = [];
    const context: StandInContext = {
      ...PAGE,
      ask: async (channel) => asked.push(channel),
    };
    answerHere("inf:app:open-external", ["https://docs.example.com/tides"], context);
    expect(asked).toEqual([]);
    answerHere("inf:app:open-external", [STAR_PAGE_URL], context);
    expect(asked).toEqual(["inf:star:opened"]);
    expect(opened).toEqual(["https://docs.example.com/tides", STAR_PAGE_URL]);
  });
});

import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { WebSignIns } from "./webSignIns";

/**
 * A saved sign-in click uses the kept sign-in its button named, or none
 * (docs/task-browser.md, "Signed-in sites": the captain's click lets the
 * browser use that one site). #1695: the click looked the sign-in up again,
 * so a page that moved or a sign-in kept in between gave the task one the
 * button never named, and the timeline named that other site.
 *
 * Every change of the kept list here, with every place the page may be by
 * the click, runs on the real store and browsers.
 */

const OFFERED = "analytics.example";
const OTHER = "cloud.example";
const SHARED = "accounts.idp.example";

/** What happens to this computer's kept sign-ins between the card and the click. */
const CHANGES: Record<string, { kept: boolean; run: (signIns: WebSignIns) => void }> = {
  "nothing changes": { kept: true, run: () => {} },
  "another task keeps a newer sign-in through the same page": {
    kept: true,
    run: (signIns) => signIns.record(OTHER, { automatic: false, via: [SHARED] }),
  },
  "another task keeps the shared page's own sign-in": {
    kept: true,
    run: (signIns) => signIns.record(SHARED, { automatic: false }),
  },
  "the offered one is signed in to again": {
    kept: true,
    run: (signIns) => signIns.record(OFFERED, { automatic: false }),
  },
  "the offered one is removed": { kept: false, run: (signIns) => signIns.remove(OFFERED) },
  "the offered one is removed and another kept in its place": {
    kept: false,
    run: (signIns) => {
      signIns.remove(OFFERED);
      signIns.record(OTHER, { automatic: false, via: [SHARED] });
    },
  },
};

/** Where the page is at the click, and whether the offered sign-in covers it. */
const PAGES: Record<string, { url: string; covered: boolean }> = {
  "the shared sign-in page": { url: `https://${SHARED}/signin?continue=x`, covered: true },
  "the offered site": { url: `https://${OFFERED}/home`, covered: true },
  "a page under the offered site": { url: `https://app.${OFFERED}/home`, covered: true },
  "the other kept site": { url: `https://console.${OTHER}/apis`, covered: false },
  "a site no sign-in covers": { url: "https://news.example/", covered: false },
};

const cases = Object.entries(CHANGES).flatMap(([change, { kept, run }]) =>
  Object.entries(PAGES).map(([place, { url, covered }]) => ({
    change,
    place,
    run,
    url,
    granted: kept && covered,
  })),
);

describe("a saved sign-in click uses the sign-in its button named, or none (#1695)", () => {
  it.each(cases)("bounded check: $change, at $place", async ({ run, url, granted }) => {
    let clock = 1_000;
    const signIns = new WebSignIns(scratchDir("infinitary-web-sign-ins-"), () => clock);
    signIns.record(OFFERED, { automatic: false, via: [SHARED] });
    signIns.record(OTHER, { automatic: false });
    // The offered sign-in is the newer one, until a change keeps another.
    clock = 2_000;
    signIns.record(OFFERED, { automatic: false, via: [SHARED] });
    const h = harness({ signIns, now: () => clock });
    await h.browsers.forTask("t1").navigate({ url: `https://${SHARED}/signin?continue=x` });
    const asked = await h.browsers.requestHelp("t1", {
      site: SHARED,
      reason: "The page needs your sign-in",
      after: "read the report",
    });
    if (!asked.ok) throw new Error(asked.text);
    expect(h.browsers.savedSignInFor("t1", SHARED)?.site).toBe(OFFERED);

    clock = 3_000;
    run(signIns);
    const page = h.pages.at(-1) as FakePage;
    page.current = url;
    page.opened.onNavigated(url);

    const before = h.notes.length;
    const answer = await h.browsers.grantSavedSignIn("t1", asked.handle, OFFERED);
    const fact = h.browsers.fact("t1");
    if (fact?.state !== "open") throw new Error("the browser stays open");
    const lines = h.notes.slice(before);
    if (granted) {
      expect(answer).toEqual({ ok: true });
      expect(fact.saved).toEqual([OFFERED]);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(`you let it use your sign-in at ${OFFERED}`);
    } else {
      expect(answer).toEqual({ ok: false, text: m.cardBrowserSignInChanged() });
      expect(fact.saved ?? []).toEqual([]);
      expect(fact.control).toBe("waiting");
      expect(lines).toEqual([]);
      expect(h.pages.some((one) => one.opened.kept)).toBe(false);
    }
  });
});

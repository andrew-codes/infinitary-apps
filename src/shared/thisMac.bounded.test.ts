import { expect, it } from "vitest";
import { screenSharingHost, type ThisMac } from "./thisMac";

// docs/macos-privacy.md: the window must not offer or open Screen Sharing to its own Mac.
it("only another Mac can reach the first mate through Screen Sharing", () => {
  const home: ThisMac = { role: "home", left: null };
  const paired: ThisMac = {
    role: "view",
    name: "Mac mini",
    address: "mac-mini.local",
    joinedAt: 1,
    heardAt: 2,
    caughtUp: 0,
    contact: "in-reach",
    readOnly: null,
  };
  for (const mac of [false, true]) {
    expect(screenSharingHost(null, mac)).toBeNull();
    expect(screenSharingHost(home, mac)).toBeNull();
    expect(screenSharingHost(paired, mac)).toBe(mac ? "mac-mini.local" : null);
  }
});

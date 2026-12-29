import { expect, it } from "vitest";
import { screenSharingAddressOf, screenSharingUrl } from "./screenSharing";

// INF-18541's approved plan: "Open Screen Sharing there uses only an address
// the home holds; none held, no button."
const LIVE = "100.101.102.103";
const cases = [
  { remoteLogin: "sam@studio-mac.local", url: "vnc://studio-mac.local" },
  { remoteLogin: "ssh://sam@studio-mac.local:2222", url: "vnc://studio-mac.local" },
  { remoteLogin: "sam@192.168.1.20", url: "vnc://192.168.1.20" },
  { remoteLogin: "sam@[fd7a:115c:a1e0::5]", url: "vnc://[fd7a:115c:a1e0::5]" },
  // An SSH alias, and an address of one network interface, mean nothing to Screen Sharing.
  { remoteLogin: "studio", url: null },
  { remoteLogin: "sam@fe80::1%en0", url: null },
  // Reached through a tunnel: the address is the asking Mac's own.
  { remoteLogin: "sam@127.0.0.1:2222", url: null },
  { remoteLogin: "sam@[::1]", url: null },
  { remoteLogin: undefined, url: null },
];

it("sends Screen Sharing only to an address the home holds, and to none without one", () => {
  for (const { remoteLogin, url } of cases)
    for (const live of [undefined, LIVE])
      for (const onThisMac of [undefined, true]) {
        const address = screenSharingAddressOf(
          { ...(remoteLogin ? { remoteLogin } : {}), ...(onThisMac ? { onThisMac } : {}) } as never,
          live,
        );
        const expected = onThisMac ? null : (url ?? (live ? `vnc://${LIVE}` : null));
        expect(address && screenSharingUrl(address), `${remoteLogin} ${live}`).toBe(expected);
      }
});

it("opens nothing for text that is not a host", () => {
  for (const host of [
    "",
    "a b.c",
    "studio.local/x",
    "x@studio.local",
    "studio.local?u=1",
    "-",
    "javascript:1",
    "mac.localhost",
    "127.1.2.3",
  ])
    expect(screenSharingUrl(host), host).toBeNull();
});

import { MacQuestions } from "@core/devices/macQuestions";
import type { DeviceView } from "@shared/devices";
import { expect, it } from "vitest";
import { openScreenSharing } from "./screenSharing";

/**
 * #922, by INF-18541's approved plan: "Open Screen Sharing there uses only an
 * address the home holds; none held, no button." A page names a computer, and
 * whatever else it names opens nothing.
 */
const STUDIO: DeviceView = {
  id: "studio-mac",
  kind: "work",
  name: "Studio Mac",
  pairedAt: 1,
  remoteLogin: "sam@studio-mac.local",
};

async function press(named: string | undefined, device = STUDIO, mac = true): Promise<string[]> {
  const questions = new MacQuestions({
    devices: () => [device],
    livePeer: () => undefined,
    work: { inReach: () => false },
  } as unknown as ConstructorParameters<typeof MacQuestions>[0]);
  const opened: string[] = [];
  const answer = await openScreenSharing(named, {
    mac,
    thisMac: () => null,
    addressOf: async (id) => questions.screenAddress(id),
    open: async (url) => {
      opened.push(url);
    },
  });
  expect(answer).toBe(opened.length > 0);
  return opened;
}

it("opens Screen Sharing at the address the home holds, and nothing for an address a page names", async () => {
  expect(await press(STUDIO.id)).toEqual(["vnc://studio-mac.local"]);
  for (const named of ["studio-mac.local", "vnc://192.168.1.20", "192.168.1.20", undefined])
    expect(await press(named)).toEqual([]);
  const { remoteLogin: _address, ...unheld } = STUDIO;
  expect(await press(STUDIO.id, unheld)).toEqual([]);
  expect(await press(STUDIO.id, { ...STUDIO, kind: "view" })).toEqual([]);
  expect(await press(STUDIO.id, STUDIO, false)).toEqual([]);
});

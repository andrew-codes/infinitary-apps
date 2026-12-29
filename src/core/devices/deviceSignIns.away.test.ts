import type { DeviceView } from "@shared/devices";
import type { ComputerSignIns } from "@shared/signIns";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import { WorkDevices } from "../placed/workDevices";
import { DeviceSignIns } from "./deviceSignIns";

// The task's ask (INF-17005): a computer that runs work and is out of reach
// keeps its account rows' items as for its last known version, rather than
// reading as one to update. The home hears the computer over the real
// connection, which drops its version with its last link.

/** An app from before Use on, which takes every other item of a row. */
const BEFORE_USE_ON = CONTRACT_CHANGES.names.filter((name) => name !== "account-use-on");

const SIGN_INS: ComputerSignIns = {
  providers: [],
  accounts: [
    {
      id: "acct_work",
      providerId: "openai-codex",
      kind: "subscription_oauth",
      label: "Work",
      enabled: true,
      connected: true,
      pinned: false,
      createdAt: 1_700_000_000_000,
    },
  ],
  quota: null,
};

it("keeps an away computer's row items as its last version takes them, an older one's and then an updated one's", async () => {
  const at = await home();
  const grant = await at.join("work", "Mac mini");
  const work = new WorkDevices();
  const mini: DeviceView = {
    id: grant.deviceId,
    kind: "work",
    name: "Mac mini",
    pairedAt: 1_700_000_000_000,
  } as DeviceView;
  const signIns = new DeviceSignIns({
    devices: () => [mini],
    work,
    emit: () => {},
    broadcastEvent: () => {},
  });
  work.attach(at.connection);
  const connected = (changes: readonly string[]) =>
    connectClient(grant, {
      changes,
      answer: (channel) => (channel === "inf:sign-ins:list" ? SIGN_INS : { ok: true }),
    });
  const row = () => {
    const [view] = signIns.view();
    return {
      reach: view?.reach,
      useOn: view?.useOn ?? false,
      keepGoing: view?.keepGoing,
      allowanceReader: view?.allowanceReader,
      renamesAndPauses: view?.accountSettings,
      savedReset: view?.savedReset ?? false,
      savedResetsOnTheirOwn: view?.autoSavedResets ?? false,
    };
  };
  const everyItem = {
    useOn: true,
    keepGoing: true,
    allowanceReader: true,
    renamesAndPauses: true,
    savedReset: true,
    savedResetsOnTheirOwn: true,
  };
  try {
    const older = await connected(BEFORE_USE_ON);
    await signIns.refresh(grant.deviceId);
    expect(row()).toEqual({ ...everyItem, reach: "in-reach", useOn: false });
    await older.close();
    await expect.poll(() => work.inReach(grant.deviceId)).toBe(false);
    expect(row()).toEqual({ ...everyItem, reach: "out-of-reach", useOn: false });

    const updated = await connected(CONTRACT_CHANGES.names);
    await expect.poll(() => work.inReach(grant.deviceId)).toBe(true);
    expect(row()).toEqual({ ...everyItem, reach: "in-reach" });
    await updated.close();
    await expect.poll(() => work.inReach(grant.deviceId)).toBe(false);
    expect(row()).toEqual({ ...everyItem, reach: "out-of-reach" });
    expect(signIns.lastSaidAccounts(grant.deviceId)?.accounts).toHaveLength(1);
  } finally {
    signIns.dispose();
  }
});

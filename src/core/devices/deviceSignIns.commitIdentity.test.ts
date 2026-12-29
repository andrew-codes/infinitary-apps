import type { DeviceView } from "@shared/devices";
import type { ComputerSignIns } from "@shared/signIns";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import { WorkDevices } from "../placed/workDevices";
import { DeviceSignIns } from "./deviceSignIns";

// The home hears the computer over the real connection, which drops its
// version with its last link, so an away computer has no version of its own
// to blame.

const BEFORE_COMMIT_IDENTITY = CONTRACT_CHANGES.names.filter(
  (name) => name !== "forge-commit-identity",
);

const SIGN_INS: ComputerSignIns = { providers: [], accounts: [], quota: null };

it("refuses Commits as on an away computer as out of reach, and on an older one in reach as needing an update", async () => {
  const at = await home();
  const grant = await at.join("work", "Mac mini");
  const work = new WorkDevices();
  const mini = {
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
  const identity = { name: "Builder", email: "builder@example.com" };
  const set = () => signIns.setCommitIdentity(grant.deviceId, "github.com", identity, "r1");
  const orders = (client: { asked: { channel: string }[] }) =>
    client.asked.filter((order) => order.channel === "inf:sign-ins:commit-identity");
  try {
    const older = await connected(BEFORE_COMMIT_IDENTITY);
    await expect.poll(() => work.inReach(grant.deviceId)).toBe(true);
    await expect(set()).rejects.toThrow(
      "Mac mini needs an update before it can set a commit identity.",
    );
    expect(orders(older)).toEqual([]);
    await older.close();

    const updated = await connected(CONTRACT_CHANGES.names);
    await expect.poll(() => work.inReach(grant.deviceId)).toBe(true);
    await set();
    expect(orders(updated)).toHaveLength(1);
    await updated.close();
    await expect.poll(() => work.inReach(grant.deviceId)).toBe(false);

    await expect(set()).rejects.toThrow("Mac mini is out of reach, so nothing was sent.");
  } finally {
    signIns.dispose();
  }
});

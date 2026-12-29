import { deviceViewSchema } from "@shared/devices";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { packageUpdateAddressQuestionSchema } from "@shared/remoteLogin";
import { describe, expect, it } from "vitest";
import { lookFor } from "./cardCompatibility";
import { CONTRACT_CHANGES } from "./contractChanges";
import { unreadLook } from "./viewHello";

// The package install order's compatibility rule (`package-install-order.md`):
// a view whose hello does not list the change gets the device list and the
// package-address question without `packageOrder`, `packageLine`,
// `packageLineUbuntu`, `line` and `lineUbuntu`, so its strict decoders read
// them. A Linux worker older than the package kind, on its system package,
// is sent a guessed Ubuntu line, and `packageLineUbuntu` reached such a view.
// Bounded check: every subset of the change's fields, on the list reply, its
// push and Update's question, for a view with the change and one without.

const LINE =
  "curl -fsSL https://example.invalid/infinitary.deb -o /tmp/i.deb && sudo apt install /tmp/i.deb";
const DEVICE_FIELDS = { packageOrder: true, packageLine: LINE, packageLineUbuntu: true } as const;
const QUESTION_FIELDS = { line: LINE, lineUbuntu: true } as const;
const WORKER = {
  id: "d-ubuntu",
  kind: "work",
  name: "Ubuntu desktop",
  system: "linux",
  pairedAt: 1_000,
  inReach: true,
  systemPackage: true,
} as const;
const QUESTION = { asks: "package-address" } as const;

const olderDevice = deviceViewSchema.omit({
  packageOrder: true,
  packageLine: true,
  packageLineUbuntu: true,
});
const olderQuestion = packageUpdateAddressQuestionSchema.omit({ line: true, lineUbuntu: true });

function subsets<T extends Record<string, unknown>>(fields: T): Partial<T>[] {
  const all: Partial<T>[] = [{}];
  for (const [name, value] of Object.entries(fields))
    for (const some of all.slice()) all.push({ ...some, [name]: value });
  return all;
}

const older = unreadLook({
  protocolVersion: PROTOCOL_VERSION,
  changes: CONTRACT_CHANGES.names.filter((name) => name !== "package-install-order"),
});
const newer = unreadLook({ protocolVersion: PROTOCOL_VERSION, changes: CONTRACT_CHANGES.names });

describe("the package install order's fields sent to a view", () => {
  it("leaves every one out of each device row for a view without the change, and keeps them for one with it", () => {
    for (const some of subsets(DEVICE_FIELDS)) {
      const row = { ...WORKER, ...some };
      const label = JSON.stringify(some);
      const listed = lookFor("inf:devices:list", [row], older);
      expect(listed, label).toEqual([WORKER]);
      expect(() => olderDevice.array().parse(listed), label).not.toThrow();
      expect(lookFor("inf:devices", [row], older), label).toEqual([WORKER]);
      expect(lookFor("inf:devices:list", [row], newer), label).toEqual([row]);
      expect(lookFor("inf:devices", [row], newer), label).toEqual([row]);
    }
  });

  it("leaves the line and its Ubuntu guess out of Update's question for a view without the change", () => {
    for (const some of subsets(QUESTION_FIELDS)) {
      const asked = { ...QUESTION, ...some };
      const label = JSON.stringify(some);
      const answered = lookFor("inf:devices:update", asked, older);
      expect(answered, label).toEqual(QUESTION);
      expect(() => olderQuestion.parse(answered), label).not.toThrow();
      expect(lookFor("inf:devices:update", asked, newer), label).toEqual(asked);
    }
  });
});

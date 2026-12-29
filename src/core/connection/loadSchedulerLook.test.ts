import { PROTOCOL_VERSION } from "@shared/ipc";
import { expect, it } from "vitest";
import { lookFor } from "./cardCompatibility";
import { CONTRACT_CHANGES } from "./contractChanges";
import { unreadLook } from "./viewHello";

// The System resource scheduler's contract note (`load-scheduler.md`): a window
// built before the switch, whose strict device list and own computer names know
// no `scheduler`, still reads both, without the field.
const ROW = { id: "box", kind: "work", name: "Build box", pairedAt: 1, scheduler: true };
const OWN = { name: "Studio Mac", scheduler: false };

it("leaves the scheduler out of a computer's row and the home's own names for a window without the change", () => {
  const without = CONTRACT_CHANGES.names.filter((name) => name !== "load-scheduler");
  const older = unreadLook({ protocolVersion: PROTOCOL_VERSION, changes: without });
  expect(lookFor("inf:devices:list", [ROW], older)).toEqual([
    { id: "box", kind: "work", name: "Build box", pairedAt: 1 },
  ]);
  expect(lookFor("inf:devices:own-name", OWN, older)).toEqual({ name: "Studio Mac" });
  const newer = unreadLook({ protocolVersion: PROTOCOL_VERSION, changes: CONTRACT_CHANGES.names });
  expect(lookFor("inf:devices:list", [ROW], newer)).toEqual([ROW]);
  expect(lookFor("inf:devices:own-name", OWN, newer)).toEqual(OWN);
});

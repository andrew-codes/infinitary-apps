import { describe, expect, it, vi } from "vitest";
import { bundleForElectron } from "../../../tests/helpers/electronBundle";

// Five times the slowest case's fastest run on the Linux check machine
// (7.7 s), rounded up (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 40_000 });

// Integration budget (docs/test-cohorts.md): a vite build and the Electron
// binary, once.
//
// Intent: INF-8542's approved plan, "ML-KEM-768 available in Electron's
// runtime on the Mac, Windows and Linux runners": the app seals with the
// crypto Electron bundles, not this test runner's Node, so the hybrid seal is
// checked inside Electron on each computer that runs this file.
describe("the hybrid seal inside Electron", () => {
  it("makes an ML-KEM-768 half, seals a hybrid entry, and opens it only with both halves", async () => {
    const inElectron = await bundleForElectron("tests/helpers/hybridSealProcess.ts");
    const run = inElectron();
    expect(run.status, run.stderr).toBe(0);
    const result = JSON.parse(run.stdout.trim().split("\n").at(-1) ?? "{}");
    expect(result).toMatchObject({
      electron: expect.any(String),
      half: true,
      hybrid: true,
      opened: true,
      alone: false,
    });
    // Windows Credential Manager keeps at most CRED_MAX_CREDENTIAL_BLOB_SIZE,
    // 2,560 bytes, in one item, and its custody writes the half as one item.
    expect(result.heldBytes).toBeLessThanOrEqual(2560);
  });
});

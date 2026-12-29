import { describe, expect, it } from "vitest";
import { probeViolations, verifyWebPreferences } from "./baseline";

describe("verifyWebPreferences", () => {
  it("passes the required baseline", () => {
    expect(
      verifyWebPreferences({
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        webviewTag: false,
        autoplayPolicy: "document-user-activation-required",
      }),
    ).toEqual([]);
  });

  it("flags every weakened setting", () => {
    const violations = verifyWebPreferences({
      contextIsolation: false,
      nodeIntegration: true,
      sandbox: false,
      webSecurity: false,
      webviewTag: true,
      autoplayPolicy: "no-user-gesture-required",
    });
    expect(violations).toHaveLength(6);
  });

  it("treats a missing sandbox flag as a violation", () => {
    const violations = verifyWebPreferences({
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      autoplayPolicy: "document-user-activation-required",
    });
    expect(violations).toEqual(["webPreferences.sandbox must be true, found undefined"]);
  });

  it("treats a missing autoplay policy as a violation, since Electron's default lets a frame start sound unasked", () => {
    const violations = verifyWebPreferences({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
    });
    expect(violations).toEqual([
      "webPreferences.autoplayPolicy must be document-user-activation-required, found undefined",
    ]);
  });
});

describe("probeViolations", () => {
  it("passes a healthy probe", () => {
    expect(probeViolations({ nodeGlobalsAbsent: true, bridgePresent: true })).toEqual([]);
  });

  it("names each broken invariant", () => {
    const violations = probeViolations({
      nodeGlobalsAbsent: false,
      bridgePresent: false,
    });
    expect(violations).toHaveLength(2);
  });
});

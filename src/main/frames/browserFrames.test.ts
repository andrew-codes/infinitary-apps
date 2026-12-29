import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HARBOUR_LIBRARY, keptLibraryName } from "../../../tests/helpers/cardLibraryFixture";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { BrowserFrames } from "./browserFrames";
import { readCardLibrary } from "./cardLibraries";
import { FrameMountRegistry } from "./frameMounts";

// The captain's choice on the browser door's review (2026-12-22): show pictures, scripted
// parts and panels in a paired browser now, each frame still sandboxed and the browser's own.

const ORIGIN = "http://localhost:47624";
const PICTURE = "t1-0123456789abcdef0123456789abcdef";
const LIBRARY = keptLibraryName("t1", HARBOUR_LIBRARY, "js");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

function frames() {
  const root = scratchDir("browser-frames");
  mkdirSync(join(root, "t1", "cards"), { recursive: true });
  writeFileSync(join(root, "t1", "cards", `${PICTURE}.png`), PNG);
  writeFileSync(join(root, "t1", "cards", LIBRARY), HARBOUR_LIBRARY);
  const mounts = new FrameMountRegistry({ library: (name) => readCardLibrary({ root }, name) });
  const served = new BrowserFrames(() => ({ mounts, fonts: {}, pictures: () => ({ root }) }));
  return { served, mounts };
}

/** A card body whose own script names one of its pictures, as an agent's card does. */
const card = {
  kind: "card" as const,
  title: "Probe",
  theme: "dark" as const,
  style: "",
  template: {
    html: `<img src="app-frame://images/${PICTURE}.png"><script>document.body.dataset.picture = "app-frame://images/${PICTURE}.png";</script>`,
  },
};

const hash = (text: string) => `sha256-${createHash("sha256").update(text).digest("base64")}`;

describe("BrowserFrames", () => {
  it("serves a browser its own card at its key's base, pinned to the script it now runs", async () => {
    const { served } = frames();
    const key = served.keyOf("browser-a");
    const mount = await served.mount("browser-a", card);
    if (!("mountId" in mount)) throw new Error(`refused: ${mount.refused}`);
    const base = `${ORIGIN}/frame/${key}/`;
    expect(mount.url).toBe(`app-frame://card-${mount.mountId}/`);

    const answer = await served.answer(`/frame/${key}/card-${mount.mountId}/`, ORIGIN);
    expect(answer?.status).toBe(200);
    const html = (await answer?.text()) ?? "";
    expect(html).toContain(`<img src="${base}images/${PICTURE}.png">`);
    expect(html).not.toContain("app-frame:");
    // The card's own script, as the browser runs it, after the guard the host puts before it.
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
      .map((match) => match[1] ?? "")
      .find((each) => each.includes("dataset.picture"));
    expect(script).toContain(`document.body.dataset.picture = "${base}images/${PICTURE}.png";`);
    const policy = answer?.headers.get("content-security-policy") ?? "";
    expect(policy).toContain(`'${hash(script ?? "")}'`);
    expect(policy).toContain(`img-src data: ${base}`);
    expect(policy).not.toContain("app-frame:");
    expect(policy.endsWith("; sandbox allow-scripts")).toBe(true);
    expect(answer?.headers.get("access-control-allow-origin")).toBe("*");
  });

  // From the held page journey's first run: Tasks and Activity never drew in a paired browser.
  it("names each module of a panel by its own address, which a browser maps only entry by entry", async () => {
    const lib = {
      "boot.mjs": "sha256-Ym9vdA==",
      "react.mjs": "sha256-cmVhY3Q=",
      "builtin/now/panel.mjs": "sha256-bm93",
    };
    const mounts = new FrameMountRegistry({
      panels: { libPins: lib, version: "0.7.0", panelFiles: async () => null },
    });
    const root = scratchDir("browser-frames");
    const served = new BrowserFrames(() => ({ mounts, fonts: {}, pictures: () => ({ root }) }));
    const key = served.keyOf("browser-a");
    const mount = await served.mount("browser-a", {
      kind: "panel",
      title: "Tasks",
      theme: "dark",
      style: "",
      panel: { source: "builtin", id: "now" },
      config: { id: "now", reads: [], sql: [] },
    });
    if (!("mountId" in mount)) throw new Error(`refused: ${mount.refused}`);
    const answer = await served.answer(`/frame/${key}/panel-${mount.mountId}/`, ORIGIN);
    const html = (await answer?.text()) ?? "";
    const map = JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(html)?.[1] ?? "null");
    const at = `${ORIGIN}/frame/${key}/lib/`;
    expect(map).toEqual({
      imports: {
        "app-frame://lib/boot.mjs": `${at}boot.mjs`,
        "app-frame://lib/react.mjs": `${at}react.mjs`,
        "app-frame://lib/builtin/now/panel.mjs": `${at}builtin/now/panel.mjs`,
      },
      integrity: {
        [`${at}boot.mjs`]: lib["boot.mjs"],
        [`${at}react.mjs`]: lib["react.mjs"],
        [`${at}builtin/now/panel.mjs`]: lib["builtin/now/panel.mjs"],
      },
    });
  });

  // INF-17658 lets a card bring its own library; the approved plan gives a browser the same window.
  it("serves a card the library it names, whole and pinned", async () => {
    const { served } = frames();
    const key = served.keyOf("browser-a");
    const mount = await served.mount("browser-a", {
      ...card,
      template: { html: `<script src="app-frame://code/${LIBRARY}"></script>` },
    });
    if (!("mountId" in mount)) throw new Error(`refused: ${mount.refused}`);
    const answer = await served.answer(`/frame/${key}/card-${mount.mountId}/`, ORIGIN);
    const html = (await answer?.text()) ?? "";
    const block = /<script type="application\/json">([\s\S]*?)<\/script>/.exec(html)?.[1];
    const library = JSON.parse(block ?? '""') as string;
    expect(library).toContain(HARBOUR_LIBRARY.slice('"use strict";'.length));
    expect(answer?.headers.get("content-security-policy")).toContain(`'${hash(library)}'`);
  });

  it("serves a card's picture unchanged under the key", async () => {
    const { served } = frames();
    const key = served.keyOf("browser-a");
    const answer = await served.answer(`/frame/${key}/images/${PICTURE}.png`, ORIGIN);
    expect(answer?.status).toBe(200);
    expect(answer?.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array((await answer?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(PNG);
  });

  it("answers another browser's key no mount it did not make, and an unknown key nothing", async () => {
    const { served } = frames();
    served.keyOf("browser-a");
    const other = served.keyOf("browser-b");
    const mount = await served.mount("browser-a", card);
    if (!("mountId" in mount)) throw new Error(`refused: ${mount.refused}`);
    expect((await served.answer(`/frame/${other}/card-${mount.mountId}/`, ORIGIN))?.status).toBe(
      404,
    );
    expect(
      await served.answer(`/frame/${"x".repeat(32)}/images/${PICTURE}.png`, ORIGIN),
    ).toBeNull();
  });

  it("opens nothing for a forgotten browser's key and ends its mounts", async () => {
    const { served, mounts } = frames();
    const key = served.keyOf("browser-a");
    const mount = await served.mount("browser-a", card);
    if (!("mountId" in mount)) throw new Error(`refused: ${mount.refused}`);
    served.forget("browser-a");
    expect(await served.answer(`/frame/${key}/images/${PICTURE}.png`, ORIGIN)).toBeNull();
    expect(mounts.cardDocument(mount.mountId)).toBeUndefined();
    expect(served.keyOf("browser-a")).not.toBe(key);
  });

  it("leaves a mount another browser made when one browser unmounts it", async () => {
    const { served, mounts } = frames();
    const mount = await served.mount("browser-a", card);
    if (!("mountId" in mount)) throw new Error(`refused: ${mount.refused}`);
    served.unmount("browser-b", mount.mountId);
    expect(mounts.cardDocument(mount.mountId)).toBeDefined();
    served.unmount("browser-a", mount.mountId);
    expect(mounts.cardDocument(mount.mountId)).toBeUndefined();
  });
});

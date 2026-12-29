import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { AuditBody } from "@shared/auditEvents";
import { describe, expect, it, vi } from "vitest";
import { HEX_DIGITS, madeUpKeys } from "../../../tests/helpers/madeUpKeys";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { KEY_HIDDEN } from "../keyFormats";
import { keepCardFiles } from "../pi/cardFiles";
import { copyRecordOf } from "./downloadKeys";
import { KEY_IN_DOWNLOAD_WORDS, UNREAD_DOWNLOAD_WORDS } from "./evidenceFiles";

/**
 * A key in a file a handed-back browser downloads does not reach the
 * crewmate, and the captain can still have the file (INF-4121's approved
 * plan, the downloads part; docs/task-browser.md, "A key in a download"),
 * against the stand-in host.
 */

const KEY = madeUpKeys(4_132)(40);
const FILE = `\uFEFFUser name,Secret access key\r\ndeploy-bot,${KEY}\r\n`;
const COPY = `\uFEFFUser name,Secret access key\r\ndeploy-bot,${KEY_HIDDEN}\r\n`;

function cardRoot(evidence: string) {
  return {
    worktree: evidence,
    dir: join(evidence, "t1-cards"),
    taskId: "t1",
    protectedPlaces: [],
  };
}

async function opened(options: Parameters<typeof harness>[0] = {}) {
  const h = harness(options);
  const browser = h.browsers.forTask("t1");
  await browser.navigate({ url: "https://keys.example/" });
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  const downloads = join(h.evidence, "t1", "downloads");
  return {
    ...h,
    browser,
    downloads,
    take: () => h.browsers.takeControl("t1", handle),
    giveBack: () => h.browsers.returnControl("t1", handle),
    start: (name: string) => {
      const target = page.opened.onDownload({ url: "https://keys.example/new", name, bytes: 0 });
      if (!target) throw new Error("the core refused the download");
      return target;
    },
  };
}

function finish(
  target: { path: string; done: (outcome: { state: "completed"; bytes: number }) => unknown },
  content: string | Buffer,
): void {
  writeFileSync(target.path, content);
  target.done({ state: "completed", bytes: Buffer.byteLength(content) });
}

describe('a key in a download (docs/task-browser.md, "A key in a download")', () => {
  it("gives the crewmate a copy without it when the captain downloads it, and says why", async () => {
    const h = await opened();
    await h.take();
    const target = h.start("keys.csv");
    // Until it is read for keys, the whole file is nowhere the crewmate looks.
    expect(target.path.startsWith(h.downloads)).toBe(false);
    finish(target, FILE);
    await h.giveBack();
    const answer = await h.browser.inspect({});
    const path = join(h.downloads, "keys.csv");
    expect(answer.text).toContain(`- ${path} (`);
    expect(answer.text).toContain(KEY_IN_DOWNLOAD_WORDS);
    expect(answer.text).not.toContain(KEY);
    expect(answer.text).not.toContain(target.path);
    expect(readFileSync(path, "utf8")).toBe(COPY);
  });

  it("does the same when the crewmate downloads it after the captain hands the browser back", async () => {
    const h = await opened();
    await h.take();
    await h.giveBack();
    finish(h.start("keys.csv"), FILE);
    expect((await h.browser.inspect({})).text).toContain(KEY_IN_DOWNLOAD_WORDS);
    expect(readFileSync(join(h.downloads, "keys.csv"), "utf8")).toBe(COPY);
  });

  it("reads a file saved in UTF-16 too, and hides a key store whole", async () => {
    const h = await opened();
    await h.take();
    finish(h.start("keys.csv"), Buffer.from(FILE, "utf16le"));
    finish(h.start("keys-be.csv"), Buffer.from(FILE, "utf16le").swap16());
    finish(h.start("signing.p12"), Buffer.from([0x30, 0x82, 0x00, 0x01]));
    await h.giveBack();
    await h.browser.inspect({});
    expect(readFileSync(join(h.downloads, "keys.csv"), "utf8")).toBe(COPY);
    expect(readFileSync(join(h.downloads, "keys-be.csv"), "utf8")).toBe(COPY);
    expect(readFileSync(join(h.downloads, "signing.p12"), "utf8")).toBe(`${KEY_HIDDEN}\n`);
  });

  it("reads a large export on one line whole, and hides the one key deep in it", async () => {
    const h = await opened();
    await h.take();
    const rows = Array.from({ length: 6_000 }, (_, at) => ({ id: at, note: "plain words" }));
    const file = (secret: string) => JSON.stringify([...rows, { client_secret: secret }, ...rows]);
    finish(h.start("export.json"), file(KEY));
    await h.giveBack();
    await h.browser.inspect({});
    expect(readFileSync(join(h.downloads, "export.json"), "utf8")).toBe(file(KEY_HIDDEN));
  });

  it("still hides a key it found when a stray NUL comes far below it", async () => {
    const h = await opened();
    await h.take();
    const log = `API_SECRET=${KEY}\n${"a plain line of a log\n".repeat(8_000)}\0\n`;
    finish(h.start("server.log"), log);
    await h.giveBack();
    await h.browser.inspect({});
    expect(readFileSync(join(h.downloads, "server.log"), "utf8")).toBe(
      log.replace(KEY, KEY_HIDDEN),
    );
  });

  it.each([
    ["spaces after its commas", ", ", "plain words"],
    [
      "one long run of data in an address",
      ",",
      `data:image/png;base64,${"iVBORw0KGgo".repeat(20_000)}`,
    ],
  ])("reads one long line whole, with %s, and changes only the key", async (_, comma, note) => {
    const h = await opened();
    await h.take();
    const rows = Array.from({ length: 4_000 }, (_, at) => `{"id": ${at}${comma}"note": "words"}`);
    const file = (secret: string) =>
      `[${[...rows, `{"note": "${note}"${comma}"client_secret": "${secret}"}`, ...rows].join(comma)}]`;
    finish(h.start("export.json"), file(KEY));
    await h.giveBack();
    await h.browser.inspect({});
    expect(readFileSync(join(h.downloads, "export.json"), "utf8")).toBe(file(KEY_HIDDEN));
  });

  it("hides a labelled key wherever a long line is cut before it", async () => {
    const h = await opened();
    await h.take();
    const secret = madeUpKeys(7)(32, HEX_DIGITS);
    // The label and the key land on either side of the reader's own cut for some of these.
    const lines = Array.from(
      { length: 60 },
      (_, at) => `${"x ".repeat(32_730)}${"y".repeat(at)} {"client_secret" : "${secret}"}`,
    );
    finish(h.start("export.txt"), lines.join("\n"));
    await h.giveBack();
    await h.browser.inspect({});
    expect(readFileSync(join(h.downloads, "export.txt"), "utf8")).toBe(
      lines.join("\n").replaceAll(secret, KEY_HIDDEN),
    );
  });

  it("gives a file with no key as it is, text or not", async () => {
    const h = await opened();
    await h.take();
    const csv = "date,total\r\n2026-12-24,4\r\n";
    const picture = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x0a, 0x41]);
    finish(h.start("report.csv"), csv);
    finish(h.start("chart.png"), picture);
    await h.giveBack();
    expect((await h.browser.inspect({})).text).not.toContain(KEY_IN_DOWNLOAD_WORDS);
    expect(readFileSync(join(h.downloads, "report.csv"), "utf8")).toBe(csv);
    expect(readFileSync(join(h.downloads, "chart.png"))).toEqual(picture);
  });

  it("gives a browser never handed back its file as it is", async () => {
    const h = await opened();
    finish(h.start("keys.csv"), FILE);
    expect((await h.browser.inspect({})).text).not.toContain(KEY_IN_DOWNLOAD_WORDS);
    expect(readFileSync(join(h.downloads, "keys.csv"), "utf8")).toBe(FILE);
  });

  it("puts the whole file on a card that names the copy, and a copy the crewmate changed as it is", async () => {
    const h = await opened();
    await h.take();
    finish(h.start("keys.csv"), FILE);
    await h.giveBack();
    await h.browser.inspect({});
    const copy = join(h.downloads, "keys.csv");
    const root = cardRoot(h.evidence);
    const [whole] = await keepCardFiles([copy], root);
    expect(whole?.name).toBe("keys.csv");
    expect(readFileSync(whole?.path as string, "utf8")).toBe(FILE);
    writeFileSync(copy, "the crewmate's own table\n");
    const [changed] = await keepCardFiles([copy], root);
    expect(readFileSync(changed?.path as string, "utf8")).toBe("the crewmate's own table\n");
  });

  it("never saves over a kept file, though its copy is gone", async () => {
    const h = await opened();
    await h.take();
    const first = h.start("keys.csv");
    finish(first, FILE);
    await h.giveBack();
    await h.browser.inspect({});
    rmSync(join(h.downloads, "keys.csv"));
    const second = h.start("keys.csv");
    expect(basename(second.path)).toBe("keys-2.csv");
    finish(second, "date,total\n");
    await h.browser.inspect({});
    expect(readFileSync(first.path, "utf8")).toBe(FILE);
  });

  it("keeps nothing of one that did not finish", async () => {
    const h = await opened();
    await h.take();
    const target = h.start("keys.csv");
    writeFileSync(target.path, FILE.slice(0, 60));
    target.done({ state: "interrupted", bytes: 60 });
    await h.giveBack();
    expect((await h.browser.inspect({})).text).toContain("nothing was kept");
    expect(existsSync(target.path)).toBe(false);
    expect(existsSync(join(h.downloads, "keys.csv"))).toBe(false);
  });

  it("hands over none of a file it could not read for keys, and keeps it whole for the captain", async () => {
    const h = await opened();
    await h.take();
    const target = h.start("keys.csv");
    // A folder in the way of the copy: it cannot be written, as on a full disk.
    mkdirSync(join(dirname(target.path), "..keys.csv"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      finish(target, FILE);
      await h.giveBack();
      const answer = await h.browser.inspect({});
      expect(answer.text).toContain(UNREAD_DOWNLOAD_WORDS);
      expect(answer.text).not.toContain(KEY);
    } finally {
      warn.mockRestore();
    }
    const copy = join(h.downloads, "keys.csv");
    expect(readFileSync(copy, "utf8")).not.toContain(KEY);
    const [whole] = await keepCardFiles([copy], cardRoot(h.evidence));
    expect(readFileSync(whole?.path as string, "utf8")).toBe(FILE);
  });

  it("puts the whole file on a card though the rules for keys changed since its copy was written", async () => {
    const h = await opened();
    await h.take();
    const target = h.start("keys.csv");
    finish(target, FILE);
    await h.giveBack();
    await h.browser.inspect({});
    const copy = join(h.downloads, "keys.csv");
    // The copy an older version wrote, which hid the account's name as well.
    const older = COPY.replace("deploy-bot", KEY_HIDDEN);
    writeFileSync(copy, older);
    writeFileSync(copyRecordOf(target.path), createHash("sha256").update(older).digest("hex"));
    const [whole] = await keepCardFiles([copy], cardRoot(h.evidence));
    expect(readFileSync(whole?.path as string, "utf8")).toBe(FILE);
  });

  it("tells an organization's collector the whole file's hash, not the copy's", async () => {
    // docs/audit-stream.md: a download's end carries the saved file's SHA-256.
    const heard: AuditBody[] = [];
    const h = await opened({ audit: (_task, body) => heard.push(body) });
    await h.take();
    await h.giveBack();
    finish(h.start("keys.csv"), FILE);
    const sha256 = createHash("sha256").update(FILE).digest("hex");
    await vi.waitFor(() =>
      expect(heard).toContainEqual(expect.objectContaining({ phase: "end", sha256 })),
    );
  });
});

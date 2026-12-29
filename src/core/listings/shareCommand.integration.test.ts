import {
  appendFileSync,
  cpSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SENTENCE } from "../../../scripts/contributor-agreement.mjs";
import { freshDatabase } from "../../../tests/helpers/database";
import { pngOf } from "../../../tests/helpers/pngs";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AUTHOR, REGISTRY, ShareGitHubStandIn } from "../../../tests/helpers/shareGitHub";
import type { HeldIdentifier } from "../feedback/guard";
import type { Forge } from "../forge";
import { GithubGatewayService } from "../orchestrator/githubGateway";
import { keepPictureFile } from "../pi/cardImages";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { type TaskShare, taskShare } from "./shareCommand";
import { ShareGitHub } from "./shareGitHub";
import { shareStrip } from "./shareStrip";

/**
 * The share command and the card's click, through the real gateway, git and a
 * stand-in GitHub (the approved registry plan, part share-from-app: "a panel
 * with a server.ts is refused with the plain reason", "a tree holding a
 * planted secret is stopped before the share card", "nothing leaves the
 * computer before the click", "without a GitHub sign-in the app says so").
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
vi.setConfig({ testTimeout: 60_000 });

const TASK = "11111111-2222-4333-8444-555555555555";
/** Made up, in the shape of a GitHub token. */
const PLANTED = `ghp_${"a1B2c3D4e5F6".repeat(3)}`;
const HELD: HeldIdentifier[] = [
  { kind: "account name", value: "monalisa" },
  { kind: "sign-in", value: AUTHOR.login },
];

let root: string;
let hub: ShareGitHubStandIn;
let tasks: TaskService;
let gateway: GithubGatewayService;
let share: TaskShare;
let signedIn: boolean;

beforeEach(() => {
  root = scratchDir("infinitary-share-command-");
  hub = new ShareGitHubStandIn(join(root, "github"));
  vi.stubEnv("GIT_CONFIG_GLOBAL", hub.gitConfig());
  signedIn = true;
  const db = freshDatabase();
  tasks = new TaskService({ db });
  seedTask(tasks, { id: TASK, title: "Share Tokyo clock", status: "running" });
  const forge = {
    kind: "github",
    host: "github.com",
    api: { place: "GitHub", call: hub.call },
  } as unknown as Forge;
  gateway = new GithubGatewayService({
    tasks,
    repos: new RepoRegistry(db, join(root, "fleet")),
    forgeFor: () => forge,
    accountForge: () => forge,
    accountOfSignIn: () => String(AUTHOR.id),
    readChecks: async () => "",
    now: Date.now,
    sleep: async () => {},
  });
  share = taskShare(
    {
      registry: REGISTRY,
      builtinRunbooksDir: join(process.cwd(), "resources/runbooks"),
      held: async () => HELD,
      now: Date.now,
      github: () => (signedIn ? new ShareGitHub(hub) : undefined),
      login: () => AUTHOR.login,
      items: async () => [],
      root: () => join(root, "share"),
      keepPicture: (taskId, file) =>
        keepPictureFile(file, { dir: join(root, "cards"), taskId })?.src,
      keep: (taskId, facts) => gateway.keepShare(taskId, facts),
      shareOf: (taskId) => gateway.shareOf(taskId),
      finish: (taskId) => gateway.finishShare(taskId),
    },
    TASK,
  );
});
afterEach(() => vi.unstubAllEnvs());

function panel(extra: Record<string, string | Buffer> = {}): string {
  const dir = join(root, "made", "tokyo-clock");
  cpSync(join(process.cwd(), "tests/fixtures/personal-skills/tokyo-clock"), dir, {
    recursive: true,
  });
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  const named = { ...manifest, name: AUTHOR.login, version: "1.0.0" };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(named));
  writeFileSync(join(dir, "LICENSE"), "MIT License\n\nCopyright octocat\n");
  for (const [path, text] of Object.entries(extra)) writeFileSync(join(dir, path), text);
  return dir;
}

const draft = (folder: string, meantPublic: string[] = [], repository?: string) =>
  share.draft({
    folder,
    name: "Tokyo clock",
    description: "The time in Tokyo.",
    license: "MIT",
    meantPublic,
    ...(repository ? { repository } : {}),
  });
const asks = () => tasks.get(TASK)?.delivery?.writeAsks ?? [];
const click = (ask: unknown) => gateway.sendAsk(TASK, String(ask));

describe("what stops a share before its card", () => {
  it.each([
    [
      "background code",
      { "server.ts": "export default () => {};\n" },
      ["server.ts:", "server code"],
    ],
    ["a planted secret", { "notes.md": `key ${PLANTED}\n` }, ["notes.md:", "secret key"]],
    [
      "a home folder's path",
      { "notes.md": "see /Users/monalisa/notes\n" },
      ["notes.md:", "home folder"],
    ],
    [
      "a name the app knows",
      { "notes.md": "made by monalisa\n" },
      ["notes.md:", '"monalisa", the person\'s account name', "--public"],
    ],
    // docs/listing-share.md: "whatever the registry refuses, by the registry's own code".
    [
      "a preview picture the registry refuses",
      { "preview-dark.png": pngOf(320, 200) },
      ["preview-dark.png", "320 pixels wide"],
    ],
  ])("%s", async (_what, files, words) => {
    const folder = panel(files);
    for (const answer of [await share.check({ folder, meantPublic: [] }), await draft(folder)]) {
      expect(answer.refused).toBe("refused");
      for (const word of words) expect(answer.text).toContain(word);
      expect(answer.text).not.toContain(PLANTED);
    }
    expect(asks()).toEqual([]);
    expect(hub.asked).toBe(0);
  });

  it("a name the app knows in the item's id or the repository's name, which no file repeats", async () => {
    const folder = join(root, "made", "monalisa");
    renameSync(panel(), folder);
    for (const answer of [
      await share.check({ folder, meantPublic: [] }),
      await draft(folder),
      await draft(panel(), [], "monalisa"),
    ])
      expect(answer.text).toContain('"monalisa", the person\'s account name');
    expect(asks()).toEqual([]);
    expect(hub.asked).toBe(0);
  });

  it("never lets a key through, however it is named", async () => {
    const answer = await draft(panel({ "notes.md": `key ${PLANTED}\n` }), [PLANTED]);
    expect(answer.refused).toBe("refused");
  });

  it("a missing GitHub sign-in, saying how the card offers it", async () => {
    signedIn = false;
    const answer = await draft(panel());
    expect(answer.refused).toBe("refused");
    expect(answer.text).toContain('{"kind":"open","target":"projects","sign_in":"github.com"}');
    expect(asks()).toEqual([]);
  });
});

describe("the share card and its click", () => {
  it("shows the listing and every file whole, and what the person meant to be public", async () => {
    const notes = "made by monalisa\n<script>alert(1)</script>\n";
    const answer = await draft(panel({ "NOTES.md": notes }), ["monalisa"]);
    expect(answer.data?.meantPublic).toEqual(["monalisa"]);
    const [ask] = asks();
    if (!ask || !("share" in ask) || !ask.share) throw new Error("nothing was kept");
    const strip = await shareStrip(ask.share);
    expect(strip).toContain("made by monalisa\n&lt;script&gt;alert(1)&lt;/script&gt;\n");
    expect(strip).toContain("MIT License\n\nCopyright octocat\n");
    // The page's order: the listing and the project's copy, then the files.
    const order = [
      m.listingStripListing(),
      m.listingStripFork({ project: REGISTRY }),
      m.listingStripFiles(),
      m.listingStripMeantPublic(),
    ].map((words) => strip.indexOf(words));
    expect(order).not.toContain(-1);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    for (const path of ["LICENSE", "NOTES.md", "manifest.json", "panel.tsx"])
      expect(strip).toContain(`data-inf-share-file="${path}"`);
    expect(strip).toContain("octocat/tokyo-clock");
    expect(strip).toContain("&quot;description&quot;: &quot;The time in Tokyo.&quot;");
    expect(strip).toContain('name="inf-share-agreement" value="accept" required');
    expect(strip).toContain("Version 1");
    expect(hub.asked).toBe(0);
  });

  it("is refused once a file no longer holds the bytes that would be published", async () => {
    await draft(panel());
    const [ask] = asks();
    if (!ask || !("share" in ask) || !ask.share) throw new Error("nothing was kept");
    appendFileSync(join(ask.share.dir, "files", "tokyo-clock", "LICENSE"), "more\n");
    await expect(shareStrip(ask.share)).rejects.toThrow("LICENSE changed since it was drafted");
  });

  it("publishes on the click and follows the listing until it is live", async () => {
    const { data } = await draft(panel());
    expect((await share.status({})).data?.state).toBe("not sent");
    const sent = await click(data?.ask);
    expect(sent).toMatchObject({ ok: true, call: "share tokyo-clock 1.0.0" });
    expect((await share.status({})).data?.state).toBe("waiting");
    hub.accept(100);
    expect(await share.status({})).toMatchObject({
      data: { state: "listed", url: `https://github.com/${REGISTRY}/pull/100` },
    });
    expect((await click(data?.ask)).ok).toBe(false);
    expect(hub.pulls).toHaveLength(1);
  });

  it("says what the review refused, as words from outside", async () => {
    const { data } = await draft(panel());
    await click(data?.ask);
    hub.refuse(100, "Its panel reads more than its listing says.");
    const answer = await share.status({});
    expect(answer.data?.state).toBe("closed");
    expect(String(answer.data?.registrySaid)).toContain("reads more than its listing says");
  });

  it("finishes a share that stopped after the click, with no new click", async () => {
    const { data } = await draft(panel());
    expect((await share.finish()).refused).toBe("refused");
    hub.stop = { at: 2, when: "after" };
    const sent = await click(data?.ask);
    expect(sent.outcome).toMatchObject({ kind: "unknown", why: "the connection dropped" });
    hub.stop = undefined;
    expect((await share.status({})).data?.state).toBe("stopped");
    expect((await share.finish()).data?.published).toBe(true);
    expect(hub.pulls).toHaveLength(1);
    expect(hub.comments.map((said) => said.body)).toEqual([SENTENCE]);
    expect((await share.finish()).refused).toBe("refused");
  });

  it("stays stopped, never unsent, when finishing it cannot even read GitHub", async () => {
    const { data } = await draft(panel());
    hub.stop = { at: 0, when: "after" };
    await click(data?.ask);
    hub.stop = undefined;
    hub.readsLeft = 0;
    expect((await share.finish()).text).toContain("stopped partway");
    expect((await share.status({})).data?.state).toBe("stopped");
    hub.readsLeft = Number.POSITIVE_INFINITY;
    expect((await share.finish()).data?.published).toBe(true);
  });

  it("counts a pushed file as sent, though nothing else was", async () => {
    hub.make(`${AUTHOR.login}/tools`, AUTHOR);
    hub.commit(`${AUTHOR.login}/tools`, "main", { "README.md": "my tools\n" });
    const { data } = await draft(panel(), [], "tools");
    // The account, the agreement and the repository answer; the pull requests read after the push does not.
    hub.readsLeft = 3;
    const sent = await click(data?.ask);
    expect(Object.keys(hub.files(`${AUTHOR.login}/tools`, "main"))).toContain(
      "tokyo-clock/manifest.json",
    );
    expect(sent.outcome?.kind).toBe("unknown");
  });

  it("keeps no copy of what it refused", async () => {
    await draft(panel({ "notes.md": `key ${PLANTED}\n` }));
    expect(readdirSync(join(root, "share"))).toEqual([]);
  });
});

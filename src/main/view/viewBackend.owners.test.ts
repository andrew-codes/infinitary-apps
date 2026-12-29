import type { HomeLinkOptions, HomeLinkState } from "@core/devices/homeLink";
import { JoinedHome } from "@core/devices/joinedHome";
import type { UpdateChecker } from "@core/update/updateChecker";
import { type CoreInvokeChannel, PROTOCOL_VERSION } from "@shared/ipc";
import {
  DEFAULT_AMBIENT_STYLE,
  DEFAULT_SHELL_PREFERENCES,
  type ShellPreferences,
} from "@shared/preferences";
import { afterEach, expect, it, vi } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ViewBackend } from "./viewBackend";

const views: ViewBackend[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.dispose();
});

const notUsed = (action: keyof UpdateChecker) => () => {
  throw new Error(`The update checker's ${action} is not used by this test.`);
};

const unusedUpdates: UpdateChecker = {
  getStatus: notUsed("getStatus"),
  checkNow: notUsed("checkNow"),
  setChannel: notUsed("setChannel"),
  openReleasePage: notUsed("openReleasePage"),
  install: notUsed("install"),
  later: notUsed("later"),
};

type Answer = (channel: string, args: unknown[]) => unknown;

/** This Mac's window joined to MacBook Pro, whose link answers with `answer` and lists `changes`. */
function windowOfPro(
  answer: Answer,
  {
    changes = () => [],
    ...more
  }: { changes?: () => HomeLinkState["homeChanges"] } & Partial<
    ConstructorParameters<typeof ViewBackend>[0]
  > = {},
) {
  const asked: { channel: string; args: unknown[] }[] = [];
  let link: HomeLinkOptions | undefined;
  const opened: string[] = [];
  const view = new ViewBackend({
    joined: new JoinedHome(scratchDir("view-owners-")),
    record: {
      version: 1,
      grant: {
        at: "127.0.0.1:1",
        homeKey: "unused",
        deviceId: "view",
        kind: "view",
        key: "unused",
        cert: "unused",
      },
      name: "MacBook Pro",
      joinedAt: 1,
    },
    broadcast: () => {},
    notifications: { supported: () => false, focused: () => true, show: () => {} },
    onThisMac: () => {},
    onRemoved: () => {},
    openPage: async (url) => {
      opened.push(url);
    },
    updates: unusedUpdates,
    link: (options) => {
      link = options;
      return {
        start: () => {},
        state: () => ({
          contact: "in-reach",
          access: "full",
          homeVersion: PROTOCOL_VERSION,
          homeChanges: changes(),
          name: null,
          takesWork: null,
          onHomeMac: null,
          heardAt: null,
          removed: false,
        }),
        invoke: async (channel, args) => {
          asked.push({ channel, args: args as unknown[] });
          return answer(channel, args as unknown[]);
        },
        leave: async () => true,
        close: () => {},
      };
    },
    ...more,
  });
  views.push(view);
  return {
    view,
    asked,
    opened,
    push: (channel: string, payload: unknown, replayed = false) =>
      link?.onPush?.(channel, payload, replayed),
    welcome: (catchUp: "replay" | "reload") => link?.onCaughtUp?.(catchUp),
    signInReturn: () => {
      const mac = view.thisMac();
      return mac.role === "view" ? mac.signInReturn : undefined;
    },
  };
}

const MB = 1024 * 1024;

// docs/view.md, "What this app is": the pictures and project fonts it has shown are kept in
// memory for the run, up to 64 MB, by their name.
it("asks the first mate's computer once for a picture and a project font it keeps, and each time for a recording's or a code library's piece", async () => {
  const bytes = Buffer.from([137, 80, 78, 71]);
  const { view, asked } = windowOfPro((channel) =>
    channel === "inf:cards:media" || channel === "inf:cards:library"
      ? { data: bytes.toString("base64"), size: 9_000_000 }
      : { contentType: "image/png", data: bytes.toString("base64") },
  );
  for (let time = 0; time < 2; time++) {
    expect(Buffer.from(await view.pictures.picture("report.png"))).toEqual(bytes);
    expect(Buffer.from(await view.pictures.typeface("brand.woff2"))).toEqual(bytes);
    const piece = await view.pictures.recordingPiece("demo.mp4", 4_000_000, 4);
    expect({ ...piece, data: Buffer.from(piece.data) }).toEqual({ data: bytes, size: 9_000_000 });
    const code = await view.pictures.libraryPiece("tracker.js", 1_048_576, 4);
    expect({ ...code, data: Buffer.from(code.data) }).toEqual({ data: bytes, size: 9_000_000 });
  }
  expect(asked).toEqual([
    { channel: "inf:cards:picture", args: ["report.png"] },
    { channel: "inf:cards:typeface", args: ["brand.woff2"] },
    { channel: "inf:cards:media", args: ["demo.mp4", 4_000_000, 4] },
    { channel: "inf:cards:library", args: ["tracker.js", 1_048_576, 4] },
    { channel: "inf:cards:media", args: ["demo.mp4", 4_000_000, 4] },
    { channel: "inf:cards:library", args: ["tracker.js", 1_048_576, 4] },
  ]);
});

// docs/view.md, the same 64 MB: the oldest goes first, and one larger than all of it is never kept.
it("lets the oldest pictures go past 64 MB, and keeps none that is larger", async () => {
  const sizes: Record<string, number> = { "whole.png": 65 * MB };
  const { view, asked } = windowOfPro((_channel, [name]) => ({
    contentType: "image/png",
    data: Buffer.alloc(sizes[String(name)] ?? 24 * MB).toString("base64"),
  }));
  const askedAgain = async (name: string) => {
    const before = asked.length;
    await view.pictures.picture(name);
    return asked.length > before;
  };
  for (const name of ["first.png", "second.png", "third.png"]) await view.pictures.picture(name);
  expect(await askedAgain("second.png")).toBe(false);
  expect(await askedAgain("third.png")).toBe(false);
  expect(await askedAgain("whole.png")).toBe(true);
  expect(await askedAgain("whole.png")).toBe(true);
  expect(await askedAgain("third.png")).toBe(false);
  expect(await askedAgain("first.png")).toBe(true);
});

// docs/view.md, "Several first mates": a link going to the background lets go of the pictures it
// kept, and only the shown first mate's pages open here.
it("lets its pictures go and opens no page while the window shows another first mate", async () => {
  const { view, asked, opened, push, signInReturn } = windowOfPro(() => ({
    contentType: "image/png",
    data: "iVBORw==",
  }));
  const port = await claimedPort();
  await view.pictures.picture("report.png");
  view.showing(false);
  push("inf:app:open-page", { url: "https://auth.openai.com/oauth/authorize?client_id=app" });
  push("inf:app:sign-in-page", { url: "https://accounts.google.com/o", id: "return-1", port });
  expect(signInReturn()).toBeUndefined();
  view.showing(true);
  await view.pictures.picture("report.png");
  expect(asked.filter(({ channel }) => channel === "inf:cards:picture")).toHaveLength(2);
  expect(opened).toEqual([]);
});

// docs/view.md, "A sign-in that returns to the first mate's computer".
const GOOGLE = "https://accounts.google.com/o/oauth2/v2/auth?client_id=app";

it("answers a browser whose return the first mate's computer did not take with what to do in Settings", async () => {
  const pro = windowOfPro((channel) => {
    if (channel === "inf:integrations:sign-in-return")
      throw new Error("MacBook Pro <is> out of reach.");
    return {};
  });
  const port = await claimedPort();
  pro.push("inf:app:sign-in-page", { url: GOOGLE, id: "return-1", port });
  await vi.waitFor(() => expect(pro.opened).toEqual([GOOGLE]));
  expect(pro.signInReturn()).toEqual({ id: "return-1", caught: true });

  const posted = await fetch(`http://127.0.0.1:${port}/?code=a`, { method: "POST" });
  expect(posted.status).toBe(405);
  expect(pro.asked).toEqual([]);

  const back = await fetch(`http://127.0.0.1:${port}/?state=s1&code=a`);
  expect(back.status).toBe(502);
  const page = await back.text();
  expect(page).toContain("MacBook Pro &#60;is&#62; out of reach.");
  expect(page).toContain("copy this page's address and paste it in Settings, Integrations");
  expect(pro.asked).toEqual([
    {
      channel: "inf:integrations:sign-in-return",
      args: [{ id: "return-1", address: "/?state=s1&code=a" }],
    },
  ]);
  // Settings asks for the address now, and the wait there goes on.
  expect(pro.signInReturn()).toEqual({ id: "return-1", caught: false });
});

it("waits for the newest sign-in's return alone, until that one ends", async () => {
  const pro = windowOfPro(() => ({ status: 200, page: "Signed in to Google." }));
  const [first, second] = [await claimedPort(), await claimedPort()];
  pro.push("inf:app:sign-in-page", { url: `${GOOGLE}&n=1`, id: "return-1", port: first });
  await vi.waitFor(() => expect(pro.opened).toHaveLength(1));
  pro.push("inf:app:sign-in-page", { url: `${GOOGLE}&n=2`, id: "return-2", port: second });
  await vi.waitFor(() => expect(pro.opened).toHaveLength(2));
  await expect(fetch(`http://127.0.0.1:${first}/?code=a`)).rejects.toThrow();
  pro.push("inf:app:sign-in-ended", { id: "return-1" });
  expect(pro.signInReturn()).toEqual({ id: "return-2", caught: true });
  pro.push("inf:app:sign-in-ended", { id: "return-2" });
  expect(pro.signInReturn()).toBeUndefined();
  await expect(fetch(`http://127.0.0.1:${second}/?code=a`)).rejects.toThrow();
});

it("keeps waiting for a sign-in's return through a replay, and stops at a reconnect that reads everything again or as the view closes", async () => {
  const pro = windowOfPro(() => ({ status: 200, page: "Signed in to Google." }));
  const port = await claimedPort();
  const page = { url: GOOGLE, id: "return-1", port };
  pro.push("inf:app:sign-in-page", page);
  await vi.waitFor(() => expect(pro.opened).toHaveLength(1));
  pro.welcome("replay");
  // A page a welcome sends again is old news.
  pro.push("inf:app:sign-in-page", { ...page, id: "return-0" }, true);
  expect(pro.signInReturn()).toEqual({ id: "return-1", caught: true });
  pro.welcome("reload");
  expect(pro.signInReturn()).toBeUndefined();
  await expect(fetch(`http://127.0.0.1:${port}/?code=a`)).rejects.toThrow();

  pro.push("inf:app:sign-in-page", { ...page, id: "return-2" });
  await vi.waitFor(() => expect(pro.opened).toHaveLength(2));
  pro.view.dispose();
  await expect(fetch(`http://127.0.0.1:${port}/?code=a`)).rejects.toThrow();
  pro.push("inf:app:sign-in-page", { ...page, id: "return-3" });
  expect(pro.signInReturn()).toBeUndefined();
  expect(pro.opened).toHaveLength(2);
});

// Each request below is in the contract change it names: a view of a home that does not list the
// change refuses it itself, saying what to update, and sends the home nothing.
it.each<{
  what: string;
  channel: CoreInvokeChannel;
  /** What the home lists beside the change, for a request that needs an earlier one too. */
  lists?: string[];
  change: string;
  args: unknown[];
  plain?: unknown[];
  says: string;
}>([
  {
    what: "a link that chooses what a computer can do",
    channel: "inf:devices:invite",
    change: "device-add-abilities",
    args: [{ kind: "mac", abilities: { control: true, work: false } }],
    plain: [{ kind: "mac" }],
    says: "Update Infinitary on MacBook Pro before choosing what a computer can do as you add it.",
  },
  {
    what: "an add over SSH that chooses what a computer can do",
    channel: "inf:devices:add",
    change: "device-add-abilities",
    args: ["studio", { abilities: { control: false, work: true } }],
    plain: ["studio", {}],
    says: "Update Infinitary on MacBook Pro before choosing what a computer can do as you add it.",
  },
  {
    what: "a check for new models",
    channel: "inf:models:check",
    change: "model-check",
    args: ["acct-claude"],
    says: "Update Infinitary on MacBook Pro before checking for new models here.",
  },
  {
    // docs/model-lists.md, "Checking one account now".
    what: "a check for new models naming a computer that runs work",
    channel: "inf:models:check",
    lists: ["model-check"],
    change: "model-check-on-computers",
    args: ["acct-claude", "studio"],
    plain: ["acct-claude"],
    says: "Update Infinitary on MacBook Pro before checking for new models here.",
  },
  {
    what: "a file from the Crewmate tab",
    channel: "inf:task:steer",
    change: "crewmate-tab-files",
    args: ["t1", "", { files: [{ name: "notes.md", text: "# Notes" }] }],
    plain: ["t1", "Carry on", {}],
    says: "before pictures or files go from the Crewmate tab.",
  },
  {
    // docs/composer.md, "Files": only a home that takes a whole set reads a line longer than one frame.
    what: "a Crewmate tab line longer than one frame of the link",
    channel: "inf:task:steer",
    change: "message-picture-sets",
    args: ["t1", "a".repeat(64 * MB), {}],
    plain: ["t1", "Carry on", {}],
    says: "This message is too large to send to",
  },
])("refuses $what for an older home before sending it", async (row) => {
  let changes: HomeLinkState["homeChanges"] = row.lists ?? [];
  const { view, asked } = windowOfPro(() => ({ ok: true }), { changes: () => changes });
  const send = (args: unknown[]) => view.dispatch(row.channel, args);
  await expect(send(row.args)).rejects.toThrow(row.says);
  expect(asked).toEqual([]);
  if (row.plain) {
    await send(row.plain);
    expect(asked).toEqual([{ channel: row.channel, args: row.plain }]);
  }
  asked.length = 0;
  changes = [...(row.lists ?? []), row.change];
  await send(row.args);
  expect(asked).toEqual([{ channel: row.channel, args: row.args }]);
});

// docs/view.md, "Your own styles and themes": until this computer's own list joined the one there,
// taking that list's answer would drop what is kept only here, so Remove waits for the join.
it("removes nothing while its own list cannot join the first mate's, and says that computer is out of reach", async () => {
  const joined = new JoinedHome(scratchDir("view-owners-look-"));
  const appearance: ShellPreferences["appearance"] = {
    ...DEFAULT_SHELL_PREFERENCES.appearance,
    ambientStyle: DEFAULT_AMBIENT_STYLE,
    ambientOwnStyles: [
      {
        id: "own-rain",
        name: "Rain",
        words: "Lo-fi beats with soft rain",
        like: "deep-drift",
        bpm: 72,
      },
    ],
  };
  joined.setLook({ appearance, layout: DEFAULT_SHELL_PREFERENCES.layout });
  const { view, asked } = windowOfPro(
    () => {
      throw new Error("Out of reach.");
    },
    { joined, changes: () => ["shared-own-list"] },
  );
  await expect(
    view.dispatch("inf:settings:own-list:remove", [{ kind: "style", id: "own-rain" }]),
  ).rejects.toThrow("MacBook Pro is out of reach. Try again once it is back.");
  expect(asked.map(({ channel }) => channel)).toEqual(["inf:settings:own-list:join"]);
  expect(view.look.ownList().styles.map(({ id }) => id)).toEqual(["own-rain"]);
});

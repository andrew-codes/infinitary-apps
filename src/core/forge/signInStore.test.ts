/**
 * What the sign-in store keeps between asks (INF-17272: one ask of which
 * sign-in serves each project listed the folder 26 times and read 52 files
 * on the main thread). An unchanged sign-in is answered without listing or
 * reading, a change by anyone shows on the next ask, and no value that signs
 * in stays in memory.
 */
import * as fs from "node:fs";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { inspect } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { ForgeSignInRecord } from "./signInStore";

vi.mock("node:fs", { spy: true });

// The test setup loads these modules before the mock above, so they are loaded again here.
vi.resetModules();
const { ForgeSignInStore, ForgeSignIns, SIGN_IN_FILE } = await import("./signIns");

type Store = InstanceType<typeof ForgeSignInStore>;

const HOST = "github.com";
const OTHER = "gitlab.com";
const OCTO: ForgeSignInRecord = {
  token: "value-token",
  refreshToken: "value-refresh",
  user: "1",
  login: "octo",
  scopes: ["repo"],
  createdAt: 5,
};

/** Longer than a step of any test disk's clock, so a change after `settle` moves the file's times. */
const SETTLED_MS = 50;

function signedIn() {
  const root = join(scratchDir("infinitary-forges-"), "forges");
  new ForgeSignInStore(root).write(HOST, OCTO);
  return {
    root,
    file: join(root, HOST, SIGN_IN_FILE),
    store: new ForgeSignInStore(root, SETTLED_MS),
  };
}

/** The folders listed and files read under `root` while `ask` ran. */
function readsBy(root: string, ask: () => void): number {
  const calls = () =>
    [...vi.mocked(fs.readdirSync).mock.calls, ...vi.mocked(fs.readFileSync).mock.calls].filter(
      ([path]) => String(path).startsWith(root),
    ).length;
  const before = calls();
  ask();
  return calls() - before;
}

/** Everything the store says without a value: what the project rule reads. */
function said(store: Store) {
  return {
    facts: Object.fromEntries(store.keys().map((key) => [key, store.facts(key)])),
    accounts: [...store.accounts(HOST), ...store.accounts(OTHER)],
  };
}

/** Asks until the store answers from what it kept. */
async function settle(root: string, store: Store) {
  await vi.waitFor(() => expect(readsBy(root, () => said(store))).toBe(0));
}

describe("an unchanged sign-in", () => {
  it("answers which sign-in serves each project without listing or reading", async () => {
    const { root, store } = signedIn();
    const signIns = new ForgeSignIns({
      store,
      providers: [{ host: HOST, name: "GitHub", whoAmI: async () => ({ state: "rejected" }) }],
      projectsOn: () => 0,
      push: () => {},
    });
    await settle(root, store);
    const reads = readsBy(root, () => {
      for (let project = 0; project < 29; project++)
        expect(signIns.keyServing({ host: HOST, account: "1" })).toBe(HOST);
      expect(signIns.signInOn(HOST)).toEqual({ name: "GitHub", login: "octo", state: "unknown" });
      expect(signIns.routedGitHosts(signIns.gitHosts())).toEqual([HOST]);
    });
    expect(reads).toBe(0);
  });

  it("keeps none of the values it signs in with", async () => {
    const { root, store } = signedIn();
    const kept = { user: "2", login: "lab", scopes: [], createdAt: 6, token: "" };
    new ForgeSignInStore(root).write(OTHER, {
      ...kept,
      secret: "value-reference",
      sealed: "value-seal",
    });
    await settle(root, store);
    const held = inspect(store, { depth: Infinity, showHidden: true });
    expect(held).toContain("octo");
    expect(held).toContain("lab");
    expect(held).not.toContain("value-");
    expect(store.read(HOST)).toEqual(OCTO);
  });
});

describe("a changed sign-in shows on the next ask", () => {
  const byAnotherStore = (root: string) => new ForgeSignInStore(root);
  const changes: Record<string, (at: { root: string; file: string }) => void> = {
    "added by another store": ({ root }) => byAnotherStore(root).write(OTHER, OCTO),
    "a second account added on its host": ({ root }) =>
      byAnotherStore(root).write(`${HOST}+0011223344556677`, { ...OCTO, user: "2" }),
    "replaced by another store": ({ root }) =>
      byAnotherStore(root).replace(HOST, { ...OCTO, user: "2" }),
    "edited in place to the same length": ({ file }) =>
      writeFileSync(file, readFileSync(file, "utf8").replace("octo", "otto")),
    "edited in place and given back its old times": ({ file }) => {
      const { atime, mtime } = statSync(file);
      writeFileSync(file, readFileSync(file, "utf8").replace("octo", "otto"));
      utimesSync(file, atime, mtime);
    },
    "removed by another store": ({ root }) => byAnotherStore(root).remove(HOST),
    "its file alone removed": ({ file }) => rmSync(file),
    garbled: ({ file }) => writeFileSync(file, "{"),
    "its folder moved away": ({ root }) => renameSync(join(root, HOST), join(root, "..", "gone")),
    "the whole folder replaced": ({ root }) => {
      const restored = join(root, "..", "restored");
      new ForgeSignInStore(restored).write(HOST, { ...OCTO, user: "2" });
      renameSync(root, join(root, "..", "before"));
      renameSync(restored, root);
    },
    "the whole folder removed": ({ root }) => rmSync(root, { recursive: true }),
  };

  it.each(Object.entries(changes))("%s", async (_name, change) => {
    const { root, file, store } = signedIn();
    await settle(root, store);
    const before = said(store);
    change({ root, file });
    const after = said(store);
    expect(after).not.toEqual(before);
    expect(after).toEqual(said(byAnotherStore(root)));
  });

  // Windows has no owner read permission to take away, and root reads a file without one.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "made unreadable, and readable again",
    async () => {
      const { root, file, store } = signedIn();
      await settle(root, store);
      const before = said(store);
      chmodSync(file, 0);
      expect(store.facts(HOST)).toBe("unreadable");
      expect(store.accounts(HOST)).toEqual([{ key: HOST, host: HOST, createdAt: 0 }]);
      chmodSync(file, 0o600);
      expect(said(store)).toEqual(before);
    },
  );

  it("again and again within one step of the disk's clock", () => {
    const { root, file } = signedIn();
    const store = new ForgeSignInStore(root);
    const logins = Array.from({ length: 200 }, (_, turn) => (turn % 2 ? "octo" : "otto"));
    const answers = logins.map((login) => {
      writeFileSync(file, JSON.stringify({ ...OCTO, login }));
      return store.readable(HOST)?.login;
    });
    expect(answers).toEqual(logins);
  });

  it("a file that could not be read for a moment reads on the next ask", async () => {
    const { root, file, store } = signedIn();
    await settle(root, store);
    // Its times move, so the next ask reads it, and that one read fails.
    utimesSync(file, 1, 1);
    vi.mocked(fs.readFileSync).mockImplementationOnce(() => {
      throw Object.assign(new Error("too many open files"), { code: "EMFILE" });
    });
    expect(store.facts(HOST)).toBe("unreadable");
    expect(store.readable(HOST)?.login).toBe("octo");
  });
});

it("lists a folder made after the first ask", () => {
  const root = join(scratchDir("infinitary-forges-"), "forges");
  const store = new ForgeSignInStore(root);
  expect(store.keys()).toEqual([]);
  mkdirSync(join(root, HOST), { recursive: true });
  expect(store.keys()).toEqual([HOST]);
  expect(store.facts(HOST)).toBeUndefined();
});

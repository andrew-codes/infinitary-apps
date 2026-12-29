import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { accountCommitNames, projectCommitNames } from "./commitAs";
import { commitIdentityRevision } from "./signInStore";
import { type ForgeServer, ForgeSignInStore, ForgeSignIns, type ForgeWhoAmI } from "./signIns";

// Intent: several accounts on one code host (docs/forge.md, "Several
// accounts on one host"). A project's commits carry the Commits as of the
// project's own account, on the home and on a computer that runs work, and
// with none saved, that account's private commit address (the approved
// plan: "the task's own sign-in's private address"), never another's.
const HOST = "github.corp.example";
const PERSONAL = {
  user: "583231",
  token: "ghp_key_for_personal_0123456789",
  address: { name: "Octo Personal", email: "583231+octo@users.noreply.github.corp.example" },
};
const WORK = {
  user: "7310442",
  token: "ghp_key_for_work_0123456789ab",
  address: { name: "Octo at Work", email: "7310442+octo-work@users.noreply.github.corp.example" },
};
const PERSONAL_NAME = { name: "Octo Personal", email: "583231+octo@users.noreply.github.com" };
const WORK_NAME = { name: "Octo at Work", email: "octo@work.example" };

const server: ForgeServer = {
  kind: "github",
  name: "GitHub Enterprise",
  gitUser: "x-access-token",
  signIn: (host) => ({
    host,
    name: host,
    server: { kind: "github", name: "GitHub Enterprise" },
    whoAmI: async (token) => {
      const account = [PERSONAL, WORK].find((each) => each.token === token);
      return {
        state: "ok",
        login: `login-${account?.user}`,
        status: 200,
        scopes: ["repo"],
        ...(account ? { user: account.user, address: account.address } : {}),
      } as ForgeWhoAmI;
    },
  }),
};

async function twoAccounts(named = true) {
  const store = new ForgeSignInStore(join(scratchDir("infinitary-commit-as-"), "forges"));
  const signIns = new ForgeSignIns({
    store,
    providers: [],
    servers: [server],
    projectsOn: () => 0,
    push: () => {},
    now: () => 1_000,
  });
  for (const [account, identity] of [
    [PERSONAL, PERSONAL_NAME],
    [WORK, WORK_NAME],
  ] as const) {
    await signIns.signInWithKey({ kind: "github", address: HOST, key: account.token });
    const key = signIns.keyOfUser(HOST, account.user);
    const record = key ? store.read(key) : undefined;
    if (!key || !record || record === "unreadable")
      throw new Error(`no sign-in for ${account.user}`);
    if (named) signIns.setCommitIdentity(key, identity, commitIdentityRevision(record));
  }
  return { store, signIns };
}

describe("the Commits as on a project's commits", () => {
  it("is the project's own account's on the home, for either of two accounts on its host", async () => {
    const { signIns } = await twoAccounts();
    const onWork = projectCommitNames(signIns, { host: { name: HOST }, forgeAccount: WORK.user });
    const onPersonal = projectCommitNames(signIns, {
      host: { name: HOST },
      forgeAccount: PERSONAL.user,
    });
    expect(onWork(HOST).commitsAs).toEqual(WORK_NAME);
    expect(onPersonal(HOST).commitsAs).toEqual(PERSONAL_NAME);
  });

  it("is the task's account's on a computer that runs work, for either of two accounts", async () => {
    const { store } = await twoAccounts();
    expect(accountCommitNames(store, WORK.user)(HOST).commitsAs).toEqual(WORK_NAME);
    expect(accountCommitNames(store, PERSONAL.user)(HOST).commitsAs).toEqual(PERSONAL_NAME);
  });
});

describe("the private commit address on a project's commits", () => {
  it("is the project's own account's on the home, for either of two accounts on its host", async () => {
    const { signIns } = await twoAccounts(false);
    const on = (account: string) =>
      projectCommitNames(signIns, { host: { name: HOST }, forgeAccount: account })(HOST);
    expect(on(WORK.user)).toEqual({ commitsAs: null, account: WORK.address });
    expect(on(PERSONAL.user)).toEqual({ commitsAs: null, account: PERSONAL.address });
  });

  it("is the task's account's on a computer that runs work, for either of two accounts", async () => {
    const { store } = await twoAccounts(false);
    expect(accountCommitNames(store, WORK.user)(HOST)).toEqual({
      commitsAs: null,
      account: WORK.address,
    });
    expect(accountCommitNames(store, PERSONAL.user)(HOST)).toEqual({
      commitsAs: null,
      account: PERSONAL.address,
    });
  });
});

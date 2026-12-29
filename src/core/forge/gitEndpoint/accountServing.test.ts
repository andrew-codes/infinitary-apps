import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { type ForgeServer, ForgeSignInStore, ForgeSignIns, type ForgeWhoAmI } from "../signIns";
import { signInServing } from "./openGitRoute";

/*
 * The rule (the task's brief, docs/forge.md "Several accounts on one host"):
 * a project's request is sent with that project's account or not sent.
 * A project's account is the one it records, else the one it used before
 * its host held a second account: while the host holds one account that
 * one serves it, and none while it holds none.
 *
 * Bounded check: every sequence of up to five steps - sign in one of three
 * accounts, sign one out, add a project - run through the app's own sign-in
 * service, which stamps the projects as accounts come and go, and after
 * every step each project's request resolved by the git endpoint, against
 * the account the rule above names, worked out from the steps alone.
 */
const HOST = "github.corp.example";
const USERS = ["583231", "9919", "1000001"] as const;
const keyOf = (user: string) => `ghp_key_for_${user}_0123456789`;
const userOfKey = (token: string) => USERS.find((user) => keyOf(user) === token);

type Step = { kind: "in" | "out"; user: string } | { kind: "project" };
const STEPS: Step[] = [
  ...USERS.flatMap((user) => [
    { kind: "in" as const, user },
    { kind: "out" as const, user },
  ]),
  { kind: "project" },
];

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const shorter of sequences(length - 1)) for (const step of STEPS) yield [...shorter, step];
}

const server: ForgeServer = {
  kind: "github",
  name: "GitHub Enterprise",
  gitUser: "x-access-token",
  signIn: (host) => ({
    host,
    name: host,
    server: { kind: "github", name: "GitHub Enterprise" },
    whoAmI: async (token) => {
      const user = userOfKey(token);
      return {
        state: "ok",
        login: `login-${user}`,
        status: 200,
        scopes: ["repo"],
        ...(user ? { user } : {}),
      } as ForgeWhoAmI;
    },
  }),
};

/** The app's side: its sign-ins, and projects that record an account only when the service stamps one or Add project picks one. */
function app() {
  const projects: { account?: string }[] = [];
  const signIns = new ForgeSignIns({
    store: new ForgeSignInStore(join(scratchDir("infinitary-account-serving-"), "forges")),
    providers: [],
    servers: [server],
    projectsOn: () => 0,
    push: () => {},
    now: () => 1_000,
    onAccountAdded: (_host, account) => {
      for (const project of projects) project.account ??= account;
    },
    onAccountRemoved: (_host, account) => {
      for (const project of projects) project.account ??= account;
    },
    recordsNoAccount: () => projects.some((project) => !project.account),
  });
  return { projects, signIns };
}

describe("the account serving a project's request", () => {
  it("is the project's own account or none, after every sequence of up to five sign-ins, sign-outs and added projects", async () => {
    let cases = 0;
    for (let length = 1; length <= 5; length++)
      for (const steps of sequences(length)) {
        const { projects, signIns } = app();
        // The rule's side, from the steps alone: who is signed in, in order, and each project's own account.
        let held: string[] = [];
        const own: (string | undefined)[] = [];
        for (const step of steps) {
          if (step.kind === "in") {
            if (held.includes(step.user)) continue;
            // A second account arriving fixes every project's account as the one serving it now.
            if (held.length === 1) for (let i = 0; i < own.length; i++) own[i] ??= held[0];
            held = [...held, step.user];
            await signIns.signInWithKey({ kind: "github", address: HOST, key: keyOf(step.user) });
          } else if (step.kind === "out") {
            const key = signIns.keyOfUser(HOST, step.user);
            if (!key) continue;
            held = held.filter((user) => user !== step.user);
            signIns.signOut(key);
          } else {
            // Add project records the account it picks while the host holds two or more.
            const picked = held.length >= 2 ? held[0] : undefined;
            own.push(picked);
            projects.push(picked ? { account: picked } : {});
          }
          for (const [index, project] of projects.entries()) {
            cases++;
            const mine = own[index];
            // Its own account while signed in, else nothing: never another account.
            const expected = mine
              ? held.find((user) => user === mine)
              : held.length === 1
                ? held[0]
                : undefined;
            const signIn = await signInServing(
              signIns,
              () => ({ account: project.account }),
              { kind: "task", taskId: "t" } as never,
              HOST,
              "octo/field-notes",
            );
            const sentWith = signIn?.key ? signIns.userOf(signIn.key) : undefined;
            expect(sentWith, JSON.stringify({ steps, project: index })).toBe(expected);
          }
        }
      }
    expect(cases).toBeGreaterThan(20_000);
  }, 120_000);
});

/**
 * Outside issue #1731, on a computer that runs work: a project uses one of
 * that computer's GitHub accounts for everything (docs/forge.md, "Several
 * accounts on one host"), so its git and its question about the organization
 * go out with the same one.
 *
 * The real helper joined to a home over its connection, real git through the
 * computer's own git endpoint, and a stand-in GitHub that answers each
 * account's token as GitHub does (`projectAccess.bounded.test.ts`).
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { furtherSignInKey } from "@shared/forgeAccounts";
import type { ProjectBlock } from "@shared/projectBlocks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { gitToken, hostedRepository } from "../../../tests/e2e/forgeStandIns";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { type GitHttpHost, startGitHttpHost } from "../../../tests/helpers/gitHttpHost";
import { joined } from "../../../tests/helpers/helperSignIns";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ForgeSignInStore } from "../forge";
import { AutomaticPlacement } from "../placed/automaticPlacement";

vi.setConfig({ testTimeout: 15_000 });
// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const HELPER = join(__dirname, "../../../resources/git-credential-infinitary");
const ORIGIN = "https://github.com/acme/ledger.git";
const PERSONAL = { user: "9001", token: "gho_standin_personal", login: "octo-home" };
const WORK = { user: "9002", token: "gho_standin_work", login: "octo-work" };
const ACME: ProjectBlock = {
  kind: "not-approved",
  host: "github.com",
  organization: "acme",
  page: "https://github.com/settings/connections/applications/Ov23li7sdJT3pjNDf3E7",
};

let host: GitHttpHost;
/** The tokens acme's restriction stops. */
const stopped = new Set<string>();

beforeEach(async () => {
  const root = scratchDir("infinitary-project-account-host-");
  hostedRepository(root, "acme/ledger");
  host = await startGitHttpHost((authorization) => gitToken(authorization) !== undefined);
  host.setRoot(root);
  host.hides((_path, authorization) => stopped.has(gitToken(authorization) ?? ""));
  vi.stubEnv("INFINITARY_GIT_UPSTREAM_URL", host.origin);
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    const token = new Headers(init?.headers).get("authorization")?.replace(/^Bearer /, "") ?? "";
    const json = (status: number, value: unknown) => Response.json(value, { status });
    const account = [PERSONAL, WORK].find((each) => each.token === token);
    if (pathname === "/user" && account)
      return json(200, { id: Number(account.user), login: account.login });
    if (pathname === "/repos/acme/ledger")
      return stopped.has(token)
        ? json(404, { message: "Not Found" })
        : json(200, { full_name: "acme/ledger" });
    if (pathname === "/user/memberships/orgs/acme" && stopped.has(token))
      return json(403, {
        message:
          "Although you appear to have the correct authorization credentials, the `acme` organization has enabled OAuth App access restrictions, meaning that data access to third-parties is limited. For more information on these restrictions, including how to enable this app, visit https://docs.github.com/articles/restricting-access-to-your-organization-s-data/",
      });
    return json(404, { message: "Not Found" });
  });
});

afterEach(async () => {
  stopped.clear();
  await host.close();
});

/** A computer signed in to both accounts, the personal one first. */
async function twoAccounts() {
  const world = await joined({ gitHelper: HELPER });
  const store = new ForgeSignInStore(join(world.dataDir, "forges"));
  for (const [key, account, createdAt] of [
    ["github.com", PERSONAL, 1_000],
    [furtherSignInKey("github.com", "3f9a1c07be52d864"), WORK, 2_000],
  ] as const)
    store.write(key, { ...account, scopes: ["repo", "workflow"], createdAt });
  // The home's own recheck of a held task, over the real connection.
  let at = 0;
  const placement = new AutomaticPlacement({
    work: world.work,
    tasks: { placement: { pendingPlacements: () => [] } },
    resources: { onSample: () => () => {} },
    selectors: () => computerSelectors(() => null),
    catalog: () => [],
    // Each read is long after the last, so none is answered from the one before.
    now: () => (at += 60_000),
  } as unknown as ConstructorParameters<typeof AutomaticPlacement>[0]);
  const clone = async (account: string) => {
    const [task, orderId] = [randomUUID(), randomUUID()];
    return world.work.ask(world.deviceId, "inf:working-copy:prepare", [
      { task, orderId, project: { origin: ORIGIN, account } },
    ]);
  };
  return {
    world,
    clone,
    reads: (account: string) => placement.projectReading(world.deviceId, ORIGIN, account),
  };
}

const BLOCKED = { reads: "blocked", block: ACME };

it("names the organization that stops the project's own account, in its placement answer and its clone's refusal", async () => {
  stopped.add(WORK.token);
  const { world, clone, reads } = await twoAccounts();
  expect(await reads(WORK.user)).toEqual(BLOCKED);
  // docs/helper.md, "Loaded only with work": it was asked, never given work.
  expect(world.conversationLoads()).toBe(0);
  expect(await clone(WORK.user)).toMatchObject({ refused: "preparation-failed", block: ACME });
  // The first account opens the project, which frees nothing the project's own account waits for.
  expect(await reads(PERSONAL.user)).toEqual({ reads: "opens" });

  await world.restartComputer();
  expect(await reads(WORK.user)).toEqual(BLOCKED);
  stopped.clear();
  expect(await reads(WORK.user)).toEqual({ reads: "opens" });
  expect(await clone(WORK.user)).toMatchObject({ cloned: true });
});

it("opens a project its own account can open while the computer's first account is stopped", async () => {
  stopped.add(PERSONAL.token);
  const { clone, reads } = await twoAccounts();
  expect(await reads(WORK.user)).toEqual({ reads: "opens" });
  expect(await clone(WORK.user)).toMatchObject({ cloned: true });
});

import { join, resolve } from "node:path";
import type { IntegrationKind } from "@shared/integrations";
import { describe, expect, it } from "vitest";
import { integrationKeys } from "../../../tests/helpers/integrationKeys";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import type { IntegrationBinding } from "./binding";
import { INFINITARY_COMMAND } from "./commandWords";
import {
  discordIntegration,
  forgeHostIntegration,
  githubIntegration,
  googleIntegration,
  googleSetup,
  INBOX_ID,
  Inbox,
  mcpIntegration,
  panelOffersIntegration,
  standInIntegration,
} from "./index";

/**
 * The repo rule of INF-14501's approved plan, part 1: a new integration
 * takes several accounts, and a kind holds one connection only for a reason
 * its binding declares (docs/integrations.md, "Several accounts").
 *
 * Every kind's binding is built here as the composition root builds it
 * (`homeIntegrations.ts`), from a record keyed by every `IntegrationKind`, so
 * a new kind does not compile until its binding is added and held to the rule.
 */

const unreached = async (): Promise<string> => {
  throw new Error("no binding is called in this test");
};

const signIns = {
  stateOf: () => undefined,
  loginOf: () => null,
  checkNow: async () => {},
  signOut: () => {},
  view: () => ({ signIns: [] }),
  presentHosts: () => [],
};

const gateway = {
  read: unreached,
  write: unreached,
  readAsSeat: unreached,
  writeAsSeat: unreached,
};

function registered(): Record<IntegrationKind, IntegrationBinding> {
  const root = scratchDir("infinitary-binding-accounts-");
  const forgeHost = (kind: "gitlab" | "github-enterprise" | "bitbucket") =>
    forgeHostIntegration(kind, {
      signIns: signIns as never,
      gateway: () => gateway,
    });
  return {
    github: githubIntegration({ signIns, gateway }),
    gitlab: forgeHost("gitlab"),
    "github-enterprise": forgeHost("github-enterprise"),
    bitbucket: forgeHost("bitbucket"),
    google: googleIntegration({
      root: join(root, "integrations"),
      keys: integrationKeys().keys,
      ...googleSetup({ packaged: true }),
      open: async () => {},
      now: Date.now,
      changed: () => {},
    }),
    discord: discordIntegration({
      root: join(root, "integrations"),
      keys: integrationKeys().keys,
      now: Date.now,
      changed: () => {},
      version: "0.0.0-test",
    }),
    mcp: mcpIntegration({
      root: join(root, "integrations"),
      env: () => hostEnv(),
      belowUi: (file, args) => ({ file, args: [...args] }),
      cwd: () => root,
      version: "0.0.0-test",
      changed: () => {},
    }),
    inbox: new Inbox({
      dir: join(root, "integrations", INBOX_ID),
      dataDir: root,
      command: join(resolve(__dirname, "../../../resources/axi-bin"), INFINITARY_COMMAND),
      defaultDataDir: join(root, "elsewhere"),
      linkDir: join(root, "bin"),
    }).binding(),
    panel: panelOffersIntegration({ panels: () => undefined }),
    "stand-in": standInIntegration({ dir: join(root, "stand-in") }),
  };
}

/** What the rule refuses in one binding, or nothing when it holds. */
function refusal(binding: IntegrationBinding): string | undefined {
  if (binding.identity && !binding.one && !binding.identity.several)
    return `${binding.kind} keeps a fixed identity, which holds one connection, without declaring why`;
  if (binding.one && binding.one.why.trim() === "")
    return `${binding.kind} holds one connection without a reason`;
  return undefined;
}

describe("every integration takes several accounts unless its binding says why not", () => {
  it("passes every registered binding", () => {
    const bindings = Object.values(registered());
    expect(bindings.map(refusal).filter(Boolean)).toEqual([]);
  });

  it("names the kinds that hold one connection", () => {
    const held = Object.values(registered())
      .filter((binding) => binding.one)
      .map((binding) => binding.kind);
    // Only the inbox and the stand-in hold one for good (the approved plan's part 1);
    // Google's and GitHub's accounts each got a sign-in of their own in its parts 2 and 3.
    expect(held.sort()).toEqual(["inbox", "stand-in"]);
  });
});

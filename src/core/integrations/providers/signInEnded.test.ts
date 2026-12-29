import type { ServerResponse } from "node:http";
import { NOTICE_ACCEPTED } from "@shared/integrations";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STAND_IN_ACCOUNT } from "../../../../tests/helpers/googleStandIn";
import { googleWorld } from "../../../../tests/helpers/googleWorld";
import { integrationKeys } from "../../../../tests/helpers/integrationKeys";
import { serveSignInNotes } from "../../../../tests/helpers/mcpSignInStandIn";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { hostEnv } from "../../hostEnv";
import { atUtilityQos } from "../../utilityQos";
import { GOOGLE_SCOPES, IntegrationSettingsStore, IntegrationsService } from "../index";
import { mcpIntegration } from "./mcp/mcpIntegration";
import { McpSignInStore } from "./mcp/store";

// This file is not about the utility-QoS clamp, so what the product spawns
// runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../../utilityQos", async (importOriginal) =>
  (await import("../../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const run of cleanup.splice(0).reverse()) await run();
});

/**
 * Its wait ends - Cancel, another sign-in, or the 15-minute limit - just as
 * the browser comes back: the moment the sign-in's lasting key reaches
 * Secrets, `end` ends its wait, and only then is the key kept.
 */
function endWaitAtKeep(secrets: ReturnType<typeof integrationKeys>, end: () => void) {
  const keep = secrets.keys.keepHidden.bind(secrets.keys);
  vi.spyOn(secrets.keys, "keepHidden").mockImplementationOnce((input) => {
    end();
    return keep(input);
  });
}

async function mcpWorld(options: Parameters<typeof integrationKeys>[0] = {}) {
  const root = scratchDir("mcp-sign-in-ended-");
  const secrets = integrationKeys(options);
  const standIn = await serveSignInNotes("modern");
  let service: IntegrationsService | undefined;
  const binding = mcpIntegration({
    root,
    env: () => hostEnv(),
    belowUi: (file, args) => atUtilityQos(file, args),
    cwd: () => root,
    version: "0.0.0-test",
    changed: () => service?.changed(),
    keys: secrets.keys,
    open: async (page) => {
      void standIn.browse(page);
    },
  });
  const integrations = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(root),
  });
  service = integrations;
  cleanup.push(
    () => standIn.close(),
    () => integrations.dispose(),
  );
  const add = () => integrations.add("mcp", { name: "Notes", runs: standIn.url }, true);
  return { root, integrations, secrets, standIn, add };
}

/**
 * One sign-in is left for the server: the one its saved record names, whose
 * lasting key is the one Secrets keeps.
 */
async function expectOneSignInKept(world: Awaited<ReturnType<typeof mcpWorld>>) {
  const saved = new McpSignInStore(world.root).read() ?? [];
  expect(saved).toHaveLength(1);
  expect((await world.secrets.entries()).map((entry) => entry.ref)).toEqual([saved[0]?.key]);
}

/**
 * INF-8837 problem 2's review: the time limit, like Cancel, only aborted the
 * wait, so a sign-in whose browser came back just before it ended could
 * still be saved after it. A sign-in whose wait ended is never saved: an
 * MCP server's is checked before it is saved, and Google's account is read
 * under the wait's own signal.
 */
describe("a sign-in whose wait ends as its browser comes back", () => {
  it("adds no MCP server and keeps no key", async () => {
    const world = await mcpWorld();
    endWaitAtKeep(world.secrets, () => world.integrations.cancelSignIn());
    await expect(world.add()).rejects.toThrow(/^The sign-in was cancelled\.$/);
    expect(world.integrations.view().integrations).toEqual([]);
    expect(await world.secrets.entries()).toEqual([]);
    expect(world.standIn.lasting.size).toBe(0);
  });

  // The order the written spec of these waits found without the check
  // (SignInWaits, EndedNeverSaves): A's browser comes back, B's sign-in
  // starts and ends A's wait, then A would save.
  it("adds no MCP server whose wait another server's sign-in ended", async () => {
    const world = await mcpWorld();
    let other: Promise<unknown> | undefined;
    endWaitAtKeep(world.secrets, () => {
      other = world.integrations.add("mcp", { name: "Studio", runs: world.standIn.url }, true);
    });
    await expect(world.add()).rejects.toThrow(/^The sign-in was cancelled\.$/);
    await other;
    expect(world.integrations.view().integrations.map((row) => row.name)).toEqual(["Studio"]);
    expect((await world.secrets.entries()).map((entry) => entry.label)).toEqual(["Studio sign-in"]);
    expect(world.standIn.lasting.size).toBe(1);
  });

  // INF-16725: Studio's key saved between the moment the ended sign-in's
  // revoke is prepared and the moment it starts once dropped that revoke,
  // so the ended sign-in's lasting key stayed valid at the service.
  it("revokes the ended sign-in's key when the other sign-in keeps its own meanwhile", async () => {
    let revokePrepared: () => void = () => {};
    const prepared = new Promise<void>((resolve) => {
      revokePrepared = resolve;
    });
    let studioKept: () => void = () => {};
    const kept = new Promise<void>((resolve) => {
      studioKept = resolve;
    });
    const world = await mcpWorld({
      beforeUse: () => {
        revokePrepared();
        return kept;
      },
    });
    const keep = world.secrets.keys.keepHidden.bind(world.secrets.keys);
    let other: Promise<unknown> | undefined;
    let ended: string | undefined;
    vi.spyOn(world.secrets.keys, "keepHidden")
      .mockImplementationOnce((input) => {
        [ended] = world.standIn.lasting;
        other = world.integrations.add("mcp", { name: "Studio", runs: world.standIn.url }, true);
        return keep(input);
      })
      .mockImplementationOnce(async (input) => {
        await prepared;
        const ref = await keep(input);
        studioKept();
        return ref;
      });
    await expect(world.add()).rejects.toThrow(/^The sign-in was cancelled\.$/);
    await other;
    expect(ended).toBeDefined();
    expect(world.standIn.revoked).toContain(ended);
    expect(world.standIn.lasting.size).toBe(1);
    expect(world.standIn.lasting).not.toContain(ended);
    await expectOneSignInKept(world);
  });

  it("leaves an MCP server's earlier sign-in in place when it signs in again", async () => {
    const world = await mcpWorld();
    await world.add();
    const [earlier] = await world.secrets.entries();
    const lasting = [...world.standIn.lasting];
    endWaitAtKeep(world.secrets, () => world.integrations.cancelSignIn());
    await expect(world.integrations.signInAgain("mcp-notes")).rejects.toThrow(
      /^The sign-in was cancelled\.$/,
    );
    expect((await world.secrets.entries()).map((entry) => entry.ref)).toEqual([earlier?.ref]);
    expect([...world.standIn.lasting]).toEqual(lasting);
  });

  // Sign in again pressed twice: the second press ends the first's wait,
  // and the first comes back from the browser only once the second has
  // kept its key, which holds the server's pending sign-in by then.
  it("keeps the later of two Sign in again presses, and forgets the earlier", async () => {
    const world = await mcpWorld();
    await world.add();
    const keep = world.secrets.keys.keepHidden.bind(world.secrets.keys);
    let later: Promise<unknown> | undefined;
    let laterKept: () => void = () => {};
    const laterHasKept = new Promise<void>((resolve) => {
      laterKept = resolve;
    });
    vi.spyOn(world.secrets.keys, "keepHidden")
      .mockImplementationOnce(async (input) => {
        // Kept before the second press starts: two keeps under one label at
        // once can share a reference in Secrets (INF-8876).
        const ref = await keep(input);
        later = world.integrations.signInAgain("mcp-notes");
        await laterHasKept;
        return ref;
      })
      .mockImplementationOnce(async (input) => {
        const ref = await keep(input);
        setImmediate(laterKept);
        return ref;
      });
    await expect(world.integrations.signInAgain("mcp-notes")).rejects.toThrow(
      /^The sign-in was cancelled\.$/,
    );
    await later;
    await expectOneSignInKept(world);
  });

  // The other order: the first press's sign-in came back and holds the
  // server's pending sign-in, but its server is slow to answer it; the
  // second press signs in meanwhile, then the first's connection fails.
  it("keeps the later press's sign-in when the earlier one's server answers it late", async () => {
    const world = await mcpWorld();
    await world.add();
    const keep = world.secrets.keys.keepHidden.bind(world.secrets.keys);
    let later: Promise<unknown> | undefined;
    let held: ServerResponse | undefined;
    vi.spyOn(world.secrets.keys, "keepHidden")
      .mockImplementationOnce(async (input) => {
        const ref = await keep(input);
        world.standIn.hold = (bearer, reply) => {
          if (!bearer) return false;
          world.standIn.hold = undefined;
          held = reply;
          later = world.integrations.signInAgain("mcp-notes");
          return true;
        };
        return ref;
      })
      .mockImplementationOnce(async (input) => {
        const ref = await keep(input);
        setImmediate(() => held?.writeHead(503).end());
        return ref;
      });
    await expect(world.integrations.signInAgain("mcp-notes")).rejects.toThrow(
      /^The sign-in was cancelled\.$/,
    );
    await later;
    await expectOneSignInKept(world);
  });

  // The first press's look at what the server asks, made before any key is
  // sent, answers only once the second press has signed in.
  it("keeps the later press's key when the earlier one's first look answers late", async () => {
    const world = await mcpWorld();
    await world.add();
    let later: Promise<unknown> | undefined;
    let held: ServerResponse | undefined;
    world.standIn.hold = (bearer, reply) => {
      if (bearer) return false;
      world.standIn.hold = undefined;
      held = reply;
      later = world.integrations.signInAgain("mcp-notes");
      return true;
    };
    const earlier = world.integrations.signInAgain("mcp-notes");
    await expect.poll(() => later).toBeDefined();
    await later;
    const issued = world.standIn.access.size;
    held?.writeHead(503).end();
    await expect(earlier).rejects.toThrow(/^The sign-in was cancelled\.$/);
    // The later sign-in's access key still serves: nothing is renewed.
    await world.integrations.check("mcp-notes");
    expect(world.standIn.access.size).toBe(issued);
    await expectOneSignInKept(world);
  });

  it("keeps no Google sign-in and no key", async () => {
    const world = await googleWorld(cleanup);
    endWaitAtKeep(world.keys, () => world.integrations.cancelSignIn());
    await expect(world.integrations.signIn("google", NOTICE_ACCEPTED)).rejects.toThrow(
      /^The sign-in was cancelled\.$/,
    );
    expect(world.integrations.view().integrations).toEqual([]);
    expect(await world.keys.entries()).toEqual([]);
    expect(world.google.issued()).toEqual([]);
  });
});

/**
 * INF-8844's review: a Google sign-in whose wait ended told Google to forget
 * what it granted and forgot the sign-in it would have replaced, and one
 * ending while the earlier sign-in was let go could still be saved. The
 * earlier sign-in stays, as it was, and the ended one is not saved.
 */
describe("a Google sign-in whose wait ends while an earlier one stands", () => {
  const ANOTHER = "ada.park.studio@gmail.com";

  async function signedIn() {
    const world = await googleWorld(cleanup);
    await world.integrations.signIn("google", NOTICE_ACCEPTED);
    const kept = (await world.keys.entries()).map((entry) => entry.ref);
    world.google.knobs.account = ANOTHER;
    return { world, kept };
  }

  async function expectEarlierStands(
    world: Awaited<ReturnType<typeof signedIn>>["world"],
    kept: string[],
  ) {
    await expect(world.integrations.signIn("google", NOTICE_ACCEPTED)).rejects.toThrow(
      /^The sign-in was cancelled\.$/,
    );
    expect(world.integrations.view().integrations).toMatchObject([
      { id: "google", account: STAND_IN_ACCOUNT },
    ]);
    expect((await world.keys.entries()).map((entry) => entry.ref)).toEqual(kept);
    expect(world.google.revoked).toEqual([]);
  }

  it("keeps the earlier sign-in when the wait ends before Gmail says whose account it is", async () => {
    const { world, kept } = await signedIn();
    endWaitAtKeep(world.keys, () => world.integrations.cancelSignIn());
    await expectEarlierStands(world, kept);
  });

  it("keeps the earlier sign-in when the wait ends as the earlier one is let go", async () => {
    const { world, kept } = await signedIn();
    // A refused service leaves the earlier sign-in a follow-up on the clock,
    // which letting it go cancels: the wait ends at that moment, after
    // Gmail answered whose account the new sign-in is. Only the same account
    // lets the earlier sign-in go; another account is offered as a row of
    // its own (INF-14501's approved plan, part 2).
    world.google.knobs.account = STAND_IN_ACCOUNT;
    world.google.knobs.off.add("calendar");
    await world.integrations.check("google");
    const splice = world.timers.splice.bind(world.timers);
    vi.spyOn(world.timers, "splice").mockImplementationOnce((...args) => {
      world.integrations.cancelSignIn();
      return splice(...args);
    });
    const profiles = () => world.google.seen.filter((seen) => seen.path === "/profile").length;
    const before = profiles();
    await expectEarlierStands(world, kept);
    expect(profiles()).toBe(before + 1);
  });

  // The same account signs in again, so both sign-ins stand on one grant,
  // which Google's revoke ends whole; Google granted too little, so the new
  // sign-in fails, which leaves no sign-in once it is final.
  function failsOnSharedGrant(world: Awaited<ReturnType<typeof signedIn>>["world"]) {
    world.google.knobs.account = STAND_IN_ACCOUNT;
    world.google.knobs.consent.grant = GOOGLE_SCOPES.filter((scope) => !scope.includes("gmail"));
  }

  it("keeps the earlier sign-in working when the wait ends before the failure is final", async () => {
    const { world, kept } = await signedIn();
    failsOnSharedGrant(world);
    endWaitAtKeep(world.keys, () => world.integrations.cancelSignIn());
    await expectEarlierStands(world, kept);
    await world.integrations.check("google");
    expect(world.integrations.view().integrations).toMatchObject([
      { id: "google", account: STAND_IN_ACCOUNT, health: "ok" },
    ]);
  });

  it("says the failure, never that the wait ended, once the failure took the wait", async () => {
    const { world } = await signedIn();
    failsOnSharedGrant(world);
    // The wait ends while Google forgets the grant, past the point the
    // failure was final.
    world.google.knobs.onRevoke = () => world.integrations.cancelSignIn();
    await expect(world.integrations.signIn("google", NOTICE_ACCEPTED)).rejects.toThrow(
      /^Google did not grant the Gmail permission\./,
    );
    expect(world.integrations.view().signingIn).toBeUndefined();
    expect(world.google.revoked).toHaveLength(1);
  });
});

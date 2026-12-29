import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { HERE } from "@shared/deviceNames";
import { deviceForgeGateRef } from "@shared/deviceSetup";
import type { DeviceView } from "@shared/devices";
import { forgeSignInCardId } from "@shared/forges";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { AUTOMATIC_COMPUTER, PLACEMENT_FACTS_ORDER } from "@shared/placement";
import type { ProjectBlock } from "@shared/projectBlocks";
import {
  RESOURCE_ORDER,
  RESOURCE_READ_TIMEOUT_MS,
  type ResourceObservation,
} from "@shared/resources";
import type { ComputerSignIns } from "@shared/signIns";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import {
  type LoadClock,
  requestDeadlinesOnLoadClock,
  unitLoadClock,
} from "../../../tests/helpers/budgets";
import { fakeCrewmate, intentOf, setup } from "../../../tests/helpers/crewHarness";
import { tickedLoadClock } from "../../../tests/helpers/loadClock";
import {
  orderPolicyOnlyRoute,
  preparePolicyOnlyRoute,
} from "../../../tests/helpers/policyOnlyRouting";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type GitRouteHandle, openGitRoute } from "../forge/gitEndpoint/openGitRoute";
import { captureLoginPath } from "../hostEnv";
import { AutomaticPlacement } from "../placed/automaticPlacement";
import { ComputerResourceFeed } from "../placed/computerResourceFeed";
import { ComputerResources } from "../placed/computerResources";
import type { CrewMachines } from "../placed/crewMachines";
import type { WorkDevices } from "../placed/workDevices";
import { thisDeviceSystem } from "../platform";
import type { RoutePreview, Router } from "../routing/router";

vi.setConfig({ testTimeout: 30_000 });
// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * INF-9012, from a user's report: on a fresh install with no GitHub sign-in,
 * a task for a private GitHub project on Automatic, a new project's default,
 * waited with "Waiting for a computer that can take this task. This
 * computer: project access could not be checked." and no card, until the
 * first mate was asked. Automatic reads project access with `git ls-remote`,
 * which GitHub refuses for want of a sign-in, and read that refusal as
 * unknown; only a start's own fetch, which Automatic never reached, held the
 * task on the sign-in and raised its card.
 *
 * Real git asks a local HTTPS host that refuses an anonymous read the way
 * GitHub does, a 401 with a Basic challenge, under the app's own git route
 * with no sign-in on file. The host is 127.0.0.1, known as a GitHub server
 * on the person's own network, standing where github.com stands.
 */

const HELPER = join(__dirname, "../../../resources/git-credential-infinitary");
const HOST = "127.0.0.1";

let tls: { key: string; cert: string };
let server: Server | undefined;
let route: GitRouteHandle | undefined;
let nativeDeadlines: (() => void) | undefined;

beforeAll(async () => {
  const dir = scratchDir("infinitary-signin-wait-tls-");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      join(dir, "key.pem"),
      "-out",
      join(dir, "cert.pem"),
      "-days",
      "1",
      "-subj",
      `/CN=${HOST}`,
    ],
    { stdio: "ignore" },
  );
  tls = {
    key: readFileSync(join(dir, "key.pem"), "utf8"),
    cert: readFileSync(join(dir, "cert.pem"), "utf8"),
  };
  // The app asks the login shell once at startup, never during a start.
  await captureLoginPath();
});

afterEach(async () => {
  nativeDeadlines?.();
  nativeDeadlines = undefined;
  route?.close();
  route = undefined;
  vi.unstubAllEnvs();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

/**
 * A GitHub server that asks every reader to sign in, as GitHub asks of a
 * private repository, answering its first reader only after `firstAnswerMs`.
 * With `hides`, it answers 404, as GitHub answers a sign-in for a private
 * project of an organization that has not approved the app.
 */
async function signInHost(firstAnswerMs = 0, hides = false): Promise<number> {
  let asked = 0;
  server = createServer(tls, (_req, res) => {
    const refuse = () => {
      if (hides) res.writeHead(404);
      else res.writeHead(401, { "WWW-Authenticate": 'Basic realm="GitHub"' });
      res.end();
    };
    if (asked++ === 0 && firstAnswerMs > 0) setTimeout(refuse, firstAnswerMs);
    else refuse();
  });
  const listening = server;
  await new Promise<void>((resolve) => listening.listen(0, HOST, () => resolve()));
  return (listening.address() as AddressInfo).port;
}

function reading(sequence: number): ResourceObservation {
  return {
    epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
    sequence,
    status: "sampled",
    sampleMs: 250,
    cpu: { logicalCpus: 10, idleFraction: 0.77 },
    memory: {
      totalBytes: 24 * 1024 ** 3,
      freeBytes: 8 * 1024 ** 3,
      purgeableBytes: 0,
      fileBackedBytes: 0,
    },
  };
}

const opus: RoutePreview = {
  result: {
    choice: { provider: "anthropic-claude", id: "claude-opus-5-5" },
    bucket: "high",
    rule: "R1a",
  },
  reasons: [],
  preferenceRank: 0,
  requiresReasoningWait: false,
};

function ledgerDir(origin: string): string {
  const dir = scratchDir("infinitary-signin-wait-ledger-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", dir, ...args], {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Lab",
        GIT_AUTHOR_EMAIL: "lab@localhost",
        GIT_COMMITTER_NAME: "Lab",
        GIT_COMMITTER_EMAIL: "lab@localhost",
      },
    });
  git("init", "--initial-branch=main");
  git("commit", "--allow-empty", "-m", "start");
  git("remote", "add", "origin", origin);
  return dir;
}

/** The Mac mini, paired to run work. */
const macMini: DeviceView = {
  id: "mac-mini",
  kind: "work",
  name: "Mac mini",
  pairedAt: Date.parse("2026-10-01T09:00:00Z"),
};

/** The Mac mini's own sign-ins, as it lists them for its home: Claude, serving Opus there. */
const signedInThere: ComputerSignIns = {
  providers: [],
  accounts: [
    {
      id: "acct_claude_there",
      providerId: "anthropic-claude",
      kind: "subscription_oauth",
      label: "Claude",
      enabled: true,
      connected: true,
      pinned: false,
      createdAt: Date.parse("2026-10-01T09:05:00Z"),
    },
  ],
  quota: null,
  served: [
    {
      accountId: "acct_claude_there",
      models: [{ provider: "anthropic-claude", id: "claude-opus-5-5" }],
    },
  ],
};

/**
 * Commissions a task for a project on Automatic whose origin is the local
 * host asking for a sign-in, with no sign-in on file, and lets it settle.
 * With `paired`, the Mac mini runs work too: it runs the system the project
 * declares, which this computer does not, and answers that the host refused
 * its own read for want of its own sign-in.
 *
 * The placement read's own limits count on `clock`, this worker's load clock
 * unless a case gives its own, as a request to a stand-in server does
 * (docs/test-cohorts.md, "Budgets"); `firstAnswerMs` is how long the host
 * takes to answer the read. With `block`, the host hides the project and
 * names that organization when its API is asked.
 */
async function commission(
  paired: boolean,
  {
    clock = unitLoadClock(),
    firstAnswerMs = 0,
    block,
  }: { clock?: LoadClock; firstAnswerMs?: number; block?: ProjectBlock } = {},
) {
  nativeDeadlines = requestDeadlinesOnLoadClock(clock);
  const port = await signInHost(firstAnswerMs, !!block);
  const origin = `https://${HOST}:${port}/acme/ledger.git`;
  const home = scratchDir("infinitary-signin-wait-home-");
  // git reads none of this computer's own settings, and trusts the stand-in host's certificate.
  vi.stubEnv("HOME", home);
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("GIT_SSL_NO_VERIFY", "1");
  // A fresh install: the app's git route, and no sign-in on file for the
  // host, whose own credential helpers are set aside all the same.
  route = await openGitRoute({
    dir: scratchDir("infinitary-signin-wait-git-"),
    helper: HELPER,
    signIns: {
      gitSignIn: async () => undefined,
      routedGitHosts: () => [],
      noteGit: () => {},
      rejected: () => {},
      // One sign-in on each host, kept under the host's own name.
      keyServing: ({ host: on }) => on,
      keyOn: (on) => on,
    },
    resetHosts: () => [`${HOST}:${port}`],
    packaged: true,
  });
  const here = thisDeviceSystem().system;
  const there = here === "linux" ? "macos" : "linux";
  let placement: AutomaticPlacement | undefined;
  const ctx = setup(fakeCrewmate(), {
    realWorkspace: true,
    automatic: {
      choose: (...args: Parameters<AutomaticPlacement["choose"]>) =>
        (placement as AutomaticPlacement).choose(...args),
    },
    ...(paired
      ? {
          machines: {
            computers: () => [],
            nameOf: () => macMini.name,
            placeOf: () => ({ label: macMini.name, where: "on Mac mini", who: macMini.name }),
          } as unknown as CrewMachines,
        }
      : {}),
  });
  let sequence = 0;
  // The Mac mini's answer as its own read gives it: the host refused its
  // ls-remote for want of the Mac mini's own sign-in there.
  const answerThere = {
    system: there,
    chip: thisDeviceSystem().chip,
    physicalComputerId: "b".repeat(64),
    tools: { git: "available" },
    projectAccess: "unavailable",
    ...(block ? { projectBlock: block } : { projectSignIn: HOST }),
    signIns: signedInThere,
  };
  const work = {
    onWorkDevice: () => () => {},
    inReach: (id: string) => paired && id === macMini.id,
    version: () => (paired ? { contract: PROTOCOL_VERSION } : undefined),
    ask: async (id: string, order: string) => {
      if (!paired || id !== macMini.id) throw new Error(`${id} is not paired.`);
      if (order === RESOURCE_ORDER) return reading(++sequence);
      if (order === PLACEMENT_FACTS_ORDER) return answerThere;
      throw new Error(`The Mac mini takes no ${order} here.`);
    },
  } as unknown as WorkDevices;
  const resources = new ComputerResources({
    local: { read: async () => reading(++sequence) },
    work,
  });
  const feed = new ComputerResourceFeed({
    resources,
    computers: () => [
      { computerId: null, label: HERE.This },
      ...(paired ? [{ computerId: macMini.id, label: macMini.name }] : []),
    ],
    onComputers: () => () => {},
    onContact: () => () => {},
    emit: () => {},
  });
  placement = new AutomaticPlacement({
    selectors: () => computerSelectors(() => null),
    tasks: ctx.tasks,
    resources: feed,
    work,
    devices: () => (paired ? [macMini] : []),
    router: {
      prepare: preparePolicyOnlyRoute,
      inOrder: orderPolicyOnlyRoute,
      preview: () => opus,
      commit: (_taskId: string, preview: RoutePreview) => preview.result,
    } as unknown as Router,
    repo: (id) => ctx.repos.get(id),
    catalog: () => [],
    running: () => false,
    home: () => thisDeviceSystem(),
    forgeSignIns: () => [],
    knownForgeHosts: () => [{ host: HOST, kind: "github" }],
    projectReading: async () => (block ? { reads: "blocked", block } : { reads: "hidden" }),
  });
  try {
    const { repo } = await ctx.repos.setup({
      kind: "adopt",
      path: ledgerDir(origin),
      name: "ledger",
    });
    expect(ctx.repos.get(repo.id)?.runsOn).toBe(AUTOMATIC_COMPUTER);
    if (paired) ctx.repos.configure(repo.id, { placementRequirements: { systems: [there] } });
    const { taskId, started } = await ctx.supervisor.intake.commission({
      title: "Fix the ledger footer",
      intent: intentOf("fix the ledger footer"),
      repoId: repo.id,
    });
    await started;
    const dispose = () => {
      placement.dispose();
      feed.dispose();
    };
    return { ...ctx, taskId, dispose };
  } catch (caught) {
    placement.dispose();
    feed.dispose();
    throw caught;
  }
}

describe("an Automatic task for a project whose host asks for a sign-in this computer lacks", () => {
  it("waits on that sign-in and raises its card at once", async () => {
    const { tasks, cards, taskId, dispose } = await commission(false);
    try {
      await vi.waitFor(() =>
        expect(tasks.get(taskId)?.gate).toMatchObject({
          kind: "captain",
          ref: `forge-sign-in:${HOST}`,
        }),
      );
      expect(tasks.get(taskId)?.status).toBe("open");
      await vi.waitFor(() =>
        expect(cards().map((card) => card.id)).toContain(forgeSignInCardId(HOST)),
      );
      // Held on the sign-in, the ready sweep no longer compares it again.
      expect(tasks.graph.listReady().map((ready) => ready.id)).not.toContain(taskId);
    } finally {
      dispose();
    }
  });

  /**
   * INF-9188: on a Mac loaded by other runs, the case above failed 5 times
   * in 115. The read's git ran past Automatic's 5 s limit on the wall clock,
   * project access read unknown, and no sign-in wait came. Here other work
   * holds the run through the whole read: its clock counts none of it, and
   * the host answers only after that limit has passed on the wall clock.
   */
  it("waits on that sign-in when the run is held past the read's own limit", async () => {
    // Never ticked: a clock that counts at most two ticks of any wait.
    const held = tickedLoadClock(
      () => performance.now(),
      () => 1,
    );
    // Past the read's limit, and well inside the age its facts may have when
    // the start commits to a computer (`PLACEMENT_FACT_MAX_AGE_MS`), which
    // the wall clock still counts.
    const firstAnswerMs = RESOURCE_READ_TIMEOUT_MS + 500;
    const { tasks, cards, taskId, dispose } = await commission(false, {
      clock: held,
      firstAnswerMs,
    });
    try {
      await vi.waitFor(() =>
        expect(tasks.get(taskId)?.gate).toMatchObject({
          kind: "captain",
          ref: `forge-sign-in:${HOST}`,
        }),
      );
      await vi.waitFor(() =>
        expect(cards().map((card) => card.id)).toContain(forgeSignInCardId(HOST)),
      );
    } finally {
      dispose();
    }
  });

  // Outside issue #1731: the host hid the project, Automatic read that as unknown, and the task
  // waited without end on "project access could not be checked".
  it("waits on the organization that hides the project, with a card that names it", async () => {
    const { tasks, cards, taskId, dispose } = await commission(false, {
      block: {
        kind: "not-approved",
        host: HOST,
        organization: "acme",
        page: `https://${HOST}/settings/connections/applications/Ov23li7sdJT3pjNDf3E7`,
      },
    });
    try {
      await vi.waitFor(() =>
        expect(tasks.get(taskId)?.gate).toMatchObject({
          kind: "captain",
          ref: `forge-org:${HOST}/acme`,
        }),
      );
      await vi.waitFor(() =>
        expect(cards().map((card) => card.title)).toContain(
          `acme has not approved Infinitary on ${HOST}`,
        ),
      );
    } finally {
      dispose();
    }
  });

  it("waits on the organization that stops the paired computer's own sign-in, never asking for a sign-in", async () => {
    const { tasks, cards, taskId, dispose } = await commission(true, {
      block: {
        kind: "not-approved",
        host: HOST,
        organization: "acme",
        page: `https://${HOST}/settings/connections/applications/Ov23li7sdJT3pjNDf3E7`,
      },
    });
    try {
      await vi.waitFor(() =>
        expect(tasks.get(taskId)?.gate?.ref).toBe(`forge-org:${HOST}/acme@${macMini.id}`),
      );
      const card = await vi.waitFor(() => {
        const found = cards().find(({ title }) => title.startsWith("acme has not approved"));
        if (!found) throw new Error("no card yet");
        return found;
      });
      expect(card.meta).toBe(macMini.name);
      expect(card.actions.map(({ effect }) => effect)).toEqual([
        {
          kind: "open",
          target: "projects",
          forgeSignInOn: { deviceId: macMini.id, host: HOST },
        },
      ]);
      expect(cards().map(({ id }) => id)).not.toContain(forgeSignInCardId(HOST, macMini.id));
    } finally {
      dispose();
    }
  });

  it("waits on the paired computer's own sign-in when only that computer runs the project's system", async () => {
    const { tasks, cards, taskId, dispose } = await commission(true);
    try {
      await vi.waitFor(() =>
        expect(tasks.get(taskId)?.gate).toMatchObject({
          kind: "captain",
          ref: deviceForgeGateRef(HOST, macMini.id),
        }),
      );
      expect(tasks.get(taskId)?.status).toBe("open");
      await vi.waitFor(() =>
        expect(cards().map((card) => card.id)).toContain(forgeSignInCardId(HOST, macMini.id)),
      );
      // Never this computer's own card: the Mac mini signs in for itself.
      expect(cards().map((card) => card.id)).not.toContain(forgeSignInCardId(HOST));
    } finally {
      dispose();
    }
  });
});

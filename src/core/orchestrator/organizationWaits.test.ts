/**
 * Outside issues #679 and #1731: a task for a project of a GitHub
 * organization that has not approved the app could not start and never said
 * why. It waits as a missing sign-in's does: one card names the
 * organization, and the task starts by itself once GitHub opens the project
 * (docs/forge.md, "An organization that blocks the app").
 *
 * The real supervisor through the crew harness; what GitHub answers is the
 * typed reading its own test owns (`projectAccess.bounded.test.ts`).
 */
import { furtherSignInKey } from "@shared/forgeAccounts";
import type { ProjectBlock } from "@shared/projectBlocks";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { ProjectReading } from "../forge/forge";
import { OrganizationBlocksError } from "../workspace/forgeAuth";
import { seedProject } from "../workspace/seedProject";

fakeCrewTimersEachTest();

const NOT_APPROVED: ProjectBlock = {
  kind: "not-approved",
  host: "github.com",
  organization: "acme",
  page: "https://github.com/settings/connections/applications/Ov23li7sdJT3pjNDf3E7",
};
const ssoAt = (request: string): ProjectBlock => ({
  kind: "sso",
  host: "github.com",
  organization: "acme",
  page: `https://github.com/orgs/acme/sso?authorization_request=${request}`,
});

type Harness = ReturnType<typeof setup>;

/** The app's key for the second account signed in on this computer. */
const SECOND_KEY = furtherSignInKey("github.com", "3f9a1c07be52d864");

const crew = () => {
  const projectReading = vi.fn<() => Promise<ProjectReading>>(async () => ({
    reads: "blocked",
    block: NOT_APPROVED,
  }));
  const ctx = setup(fakeCrewmate(), {
    projectReading,
    forgeAccountOf: (_host, user) => (user === "9002" ? { key: SECOND_KEY } : {}),
  });
  seedProject(ctx.db, {
    id: "ledger",
    name: "ledger",
    path: scratchDir("infinitary-organization-waits-"),
    origin: "https://github.com/acme/ledger.git",
  });
  return { ctx, projectReading };
};

async function held(ctx: Harness, title: string, block = NOT_APPROVED): Promise<string> {
  const { taskId } = await ctx.supervisor.intake.commission({
    title,
    intent: intentOf(title),
    repoId: "ledger",
    startAfter: { at: Date.now() - 1 },
  });
  vi.mocked(ctx.workspace.createTaskWorktree).mockRejectedValueOnce(
    new OrganizationBlocksError(block),
  );
  await ctx.supervisor.starts.dispatchQueuedTask(taskId);
  await tick();
  return taskId;
}

const cards = (ctx: Harness) =>
  ctx.supervisor.cards.snapshot().filter((card) => card.id.startsWith("card-forge-org-"));

/** The watchdog's ticks, over two minutes and a little more. */
async function recheck(ctx: Harness) {
  await vi.advanceTimersByTimeAsync(2 * 60_000 + 1);
  ctx.supervisor.organizationWaits.tick();
  await tick();
  await tick();
}

describe("a task an organization keeps from starting", () => {
  it("waits on one card that names the organization, its page and the way to GitHub CLI", async () => {
    const { ctx } = crew();
    const first = await held(ctx, "Fix the footer");
    const second = await held(ctx, "Fix the header");
    for (const id of [first, second])
      expect(ctx.tasks.get(id)).toMatchObject({
        status: "open",
        gate: { kind: "captain", ref: "forge-org:github.com/acme" },
      });
    const [card, ...others] = cards(ctx);
    expect(others).toEqual([]);
    expect(card?.title).toBe("acme has not approved Infinitary on GitHub");
    expect(card?.body).toContain(`href="${NOT_APPROVED.page}"`);
    expect(card?.actions.map((action) => action.effect)).toEqual([
      { kind: "open", target: "projects", signIn: "github.com" },
    ]);
  });

  // docs/forge.md, "Several accounts on one host": one account for everything.
  it("opens the sign-in of the project's own account, not the first one on GitHub", async () => {
    const { ctx } = crew();
    ctx.repos.knowForgeAccounts(() => ["9001", "9002"]);
    ctx.repos.configure("ledger", { forgeAccount: "9002" });
    const id = await held(ctx, "Fix the footer");
    expect(cards(ctx)[0]?.actions.map((action) => action.effect)).toEqual([
      { kind: "open", target: "projects", signIn: SECOND_KEY },
    ]);
    // A computer that runs work keeps its own keys, so its card names the account's number.
    ctx.supervisor.organizationWaits.hold(id, "dev-mini", NOT_APPROVED);
    await tick();
    expect(cards(ctx).flatMap((card) => card.actions.map((action) => action.effect))).toEqual([
      {
        kind: "open",
        target: "projects",
        forgeSignInOn: { deviceId: "dev-mini", host: "github.com", account: "9002" },
      },
    ]);
  });

  it("starts by itself once GitHub opens the project, and its card comes down", async () => {
    const { ctx, projectReading } = crew();
    const id = await held(ctx, "Fix the footer");
    await recheck(ctx);
    projectReading.mockResolvedValue({ reads: "unknown" });
    await recheck(ctx);
    expect(ctx.tasks.get(id)?.gate?.ref).toBe("forge-org:github.com/acme");
    expect(cards(ctx)).toHaveLength(1);

    projectReading.mockResolvedValue({ reads: "opens" });
    await recheck(ctx);
    expect(ctx.tasks.get(id)).toMatchObject({ status: "active" });
    expect(cards(ctx)).toEqual([]);
  });

  it("takes its card down once the only task that waits is dropped", async () => {
    const { ctx } = crew();
    const id = await held(ctx, "Fix the footer");
    expect(cards(ctx)).toHaveLength(1);
    ctx.supervisor.intake.dropTask(ctx.tasks.get(id)?.key ?? id, { reason: "not needed" });
    await tick();
    expect(cards(ctx)).toEqual([]);
  });

  // GitHub's single sign-on address works for an hour.
  it("renews a single sign-on page before it stops working, with no button beside it", async () => {
    const { ctx, projectReading } = crew();
    await held(ctx, "Fix the footer", ssoAt("first"));
    projectReading.mockResolvedValue({ reads: "blocked", block: ssoAt("second") });
    await recheck(ctx);
    expect(cards(ctx)[0]?.body).toContain("authorization_request=first");
    expect(cards(ctx)[0]?.actions).toEqual([]);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    await recheck(ctx);
    expect(cards(ctx)[0]?.body).toContain("authorization_request=second");
  });
});

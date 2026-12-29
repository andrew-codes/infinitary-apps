/**
 * The home's wiring where projects live (`startHomeForges`) between a
 * Bitbucket sign-in and the crew (docs/forge.md, "Bitbucket sign-in and
 * projects"). INF-5192: a task whose start git refused on bitbucket.org
 * waits behind that sign-in, and a new token the person makes lets the same
 * task start, through the home's own sign-ins, cards and supervisor. Only
 * Bitbucket's API is a stand-in, answering as bitbucket.org does.
 */
import type { HostCapabilities } from "@core/host";
import { forgeSignInCardId } from "@shared/forges";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";
import { SettingsStore } from "../storage/settingsStore";
import { forgeAuthRequired } from "../workspace/forgeAuth";
import { accountOpening, startHomeForges } from "./homeForges";

fakeCrewTimersEachTest();

const HOST = "bitbucket.org";
const API = "https://api.bitbucket.test/2.0";
const ORIGIN = "https://bitbucket.org/field-team/field-notes.git";
const FIRST_KEY = "ATATT3xFfGF0disposable_first-key=0A1B2C3D";
const NEW_KEY = "ATATT3xFfGF0disposable_new-key=4E5F6A7B";
const GIT_REFUSED = `remote: You may not have access to this repository or it no longer exists in this workspace.\nfatal: Authentication failed for '${ORIGIN}/'`;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("a Bitbucket sign-in at the home", () => {
  it("holds a start git refused on bitbucket.org behind its sign-in, and starts the same task once a new token replaces the kept one", async () => {
    // Bitbucket's /user answers every token it still accepts; git on the
    // project refused the first one (a token missing a repository scope).
    const accepted = new Set([FIRST_KEY]);
    vi.stubEnv("INFINITARY_BITBUCKET_API_URL", API);
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const token = new Headers(init?.headers).get("Authorization")?.replace(/^Bearer /, "");
        if (String(input) !== `${API}/user` || !token || !accepted.has(token))
          return Response.json(
            { type: "error", error: { message: "Token is invalid" } },
            {
              status: 401,
            },
          );
        return Response.json({ type: "user", nickname: "octo", display_name: "Octo Cat" });
      }),
    );
    const ctx = setup(fakeCrewmate());
    const { supervisor, tasks, workspace, cards, sessions } = ctx;
    const forges = startHomeForges({
      host: {
        app: { packaged: false, appDir: ctx.paths.fleetDir, resourcesDir: ctx.paths.fleetDir },
      } as unknown as Pick<HostCapabilities, "app">,
      paths: ctx.paths,
      repos: ctx.repos,
      push: () => {},
    });
    forges.attachCrew({
      supervisor,
      tasks,
      broadcastEvent: () => {},
      settings: new SettingsStore(ctx.db),
    });
    expect(
      await forges.signIns.signInWithKey({ kind: "bitbucket", address: HOST, key: FIRST_KEY }),
    ).toEqual({ ok: true, host: HOST });

    // The start's clone is refused: the home's classifier, with the hosts the
    // sign-ins know, names bitbucket.org, and the task waits behind it.
    const refused = forgeAuthRequired(
      ORIGIN,
      Object.assign(new Error("git clone failed"), { stderr: GIT_REFUSED }),
      forges.signIns.knownHosts(),
    );
    expect(refused).toMatchObject({ host: HOST, place: "Bitbucket" });
    vi.mocked(workspace.createTaskWorktree).mockRejectedValueOnce(refused);
    const { taskId } = await supervisor.intake.commission({
      title: "Field notes",
      intent: intentOf("update the field notes"),
      startAfter: { at: Date.now() - 1 },
    });
    await supervisor.starts.dispatchQueuedTask(taskId);
    expect(tasks.get(taskId)).toMatchObject({
      status: "open",
      gate: { kind: "captain", ref: `forge-sign-in:${HOST}` },
    });
    await vi.waitFor(() =>
      expect(cards().some((card) => card.id === forgeSignInCardId(HOST))).toBe(true),
    );
    expect(sessions.open).not.toHaveBeenCalled();

    // The person makes a new token and keeps it over the first, which /user
    // still accepted: the sign-in stays ok, the card comes down and the same
    // task starts.
    accepted.add(NEW_KEY);
    expect(
      await forges.signIns.signInWithKey({ kind: "bitbucket", address: HOST, key: NEW_KEY }),
    ).toEqual({ ok: true, host: HOST });
    expect(forges.signIns.stateOf(HOST)).toBe("ok");
    await vi.waitFor(() => expect(tasks.get(taskId)?.status).toBe("active"));
    expect(tasks.get(taskId)?.gate).toBeNull();
    expect(tasks.timeline(taskId).map((event) => event.text)).toEqual(
      expect.arrayContaining([expect.stringContaining("the Bitbucket sign-in is ready")]),
    );
    expect(cards().some((card) => card.id === forgeSignInCardId(HOST))).toBe(false);
    expect(sessions.open).toHaveBeenCalledTimes(1);
    expect(await forges.signIns.token(HOST)).toBe(NEW_KEY);
  });
});

// INF-18500's approved plan, part logs-once: the home keeps a finished job's log "by sign-in".
// A host's first account is always kept under the host's name, so the key alone would hand one
// account's kept logs to the next.
describe("the stamp a project's kept answers are held under", () => {
  it("stays through later reads, and changes when another account signs in on the host", async () => {
    const accounts: Record<string, string> = {
      [FIRST_KEY]: "{7c1f2a3e-0001-4b7e-9d43-1f0f2b9a7c11}",
      [NEW_KEY]: "{7c1f2a3e-0002-4b7e-9d43-1f0f2b9a7c11}",
    };
    vi.stubEnv("INFINITARY_BITBUCKET_API_URL", API);
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (_input, init) => {
        const token = new Headers(init?.headers).get("Authorization")?.replace(/^Bearer /, "");
        return Response.json({ type: "user", nickname: "octo", uuid: accounts[token ?? ""] });
      }),
    );
    const ctx = setup(fakeCrewmate());
    const forges = startHomeForges({
      host: {
        app: { packaged: false, appDir: ctx.paths.fleetDir, resourcesDir: ctx.paths.fleetDir },
      } as unknown as Pick<HostCapabilities, "app">,
      paths: ctx.paths,
      repos: ctx.repos,
      push: () => {},
    });
    const project = {
      path: "/unused",
      origin: ORIGIN,
      host: { kind: "bitbucket", name: HOST },
    } as Parameters<typeof forges.forgeFor>[0];
    const stamp = () => forges.forgeFor(project).signInStamp?.();
    expect(stamp()).toBeUndefined();
    await forges.signIns.signInWithKey({ kind: "bitbucket", address: HOST, key: FIRST_KEY });
    const first = stamp();
    expect(first).toContain(accounts[FIRST_KEY]);
    expect(stamp()).toBe(first);
    forges.signIns.signOut(HOST);
    expect(stamp()).toBeUndefined();
    await forges.signIns.signInWithKey({ kind: "bitbucket", address: HOST, key: NEW_KEY });
    expect(stamp()).toContain(accounts[NEW_KEY]);
  });
});

// The task's Add project rule (docs/forge.md, "Several accounts on one host"):
// no account opens it, ask to sign in; one does, use it; several do, use the
// only one that can push, else ask.
describe("the account a pasted project is added with", () => {
  const personal = { user: "583231", login: "octo" };
  const work = { user: "7310442", login: "octo-work" };
  it("is none when no account opens it", () => {
    expect(accountOpening([])).toEqual({ kind: "none" });
  });
  it("is the one account that opens it, even one that cannot push", () => {
    expect(accountOpening([{ ...work, canPush: false }])).toEqual({
      kind: "use",
      account: "7310442",
    });
  });
  it("is the only one of several that can push", () => {
    expect(
      accountOpening([
        { ...personal, canPush: false },
        { ...work, canPush: true },
      ]),
    ).toEqual({ kind: "use", account: "7310442" });
  });
  it("asks when several can push, or none of several can", () => {
    const both = { kind: "choose", accounts: [personal, work] };
    expect(
      accountOpening([
        { ...personal, canPush: true },
        { ...work, canPush: true },
      ]),
    ).toEqual(both);
    expect(accountOpening([{ ...personal, canPush: false }, { ...work }])).toEqual(both);
  });
});

// Several accounts on one host (docs/forge.md): a read that failed for another reason than not finding the
// project says nothing about that account, so Add project neither picks the other account nor
// says none can open it.
describe("the account a pasted project is added with, read from the host", () => {
  const SECOND_KEY = "ATATT3xFfGF0disposable_second-key=8C9D0E1F";
  const users: Record<string, { nickname: string; uuid: string }> = {
    [FIRST_KEY]: { nickname: "octo", uuid: "{5f1c2a3b-0000-4000-8000-000000000001}" },
    [SECOND_KEY]: { nickname: "octo-work", uuid: "{5f1c2a3b-0000-4000-8000-000000000002}" },
  };
  async function twoAccounts(secondRead: number) {
    vi.stubEnv("INFINITARY_BITBUCKET_API_URL", API);
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const token = new Headers(init?.headers).get("Authorization")?.replace(/^Bearer /, "");
        const user = token ? users[token] : undefined;
        if (!user) return Response.json({ type: "error" }, { status: 401 });
        if (String(input) === `${API}/user`) return Response.json({ type: "user", ...user });
        if (String(input).startsWith(`${API}/repositories/field-team/field-notes`))
          return token === FIRST_KEY
            ? Response.json({ full_name: "field-team/field-notes", is_private: true })
            : Response.json({ type: "error" }, { status: secondRead });
        return Response.json({ type: "error" }, { status: 404 });
      }),
    );
    const ctx = setup(fakeCrewmate());
    const forges = startHomeForges({
      host: {
        app: { packaged: false, appDir: ctx.paths.fleetDir, resourcesDir: ctx.paths.fleetDir },
      } as unknown as Pick<HostCapabilities, "app">,
      paths: ctx.paths,
      repos: ctx.repos,
      push: () => {},
    });
    for (const key of [FIRST_KEY, SECOND_KEY])
      expect(await forges.signIns.signInWithKey({ kind: "bitbucket", address: HOST, key })).toEqual(
        { ok: true, host: HOST },
      );
    return forges;
  }
  it("is unknown when the other account's read failed", async () => {
    const forges = await twoAccounts(500);
    expect(await forges.accountToAdd(ORIGIN)).toEqual({ kind: "unknown", host: HOST });
  });
  it("is the account that can open it when the host refuses the other account the project", async () => {
    const forges = await twoAccounts(403);
    expect(await forges.accountToAdd(ORIGIN)).toEqual({
      kind: "use",
      account: users[FIRST_KEY]?.uuid,
    });
  });
  it("is the account that can open it when the other's read found nothing", async () => {
    const forges = await twoAccounts(404);
    expect(await forges.accountToAdd(ORIGIN)).toEqual({
      kind: "use",
      account: users[FIRST_KEY]?.uuid,
    });
  });
});

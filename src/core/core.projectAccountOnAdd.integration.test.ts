import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { afterEach, expect, test, vi } from "vitest";
import { fakeHost } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { startCore } from "./index";
import { git } from "./workspace/git";

vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Several accounts on one host (docs/forge.md, "Several accounts on one host"): a folder
 * adopted onto a host with two accounts, or a project whose address moves onto one, takes its
 * account by the Add project rule, and the person's Account choice decides when the rule leaves
 * both. Through the dispatcher, with Bitbucket's API stood in to open both projects for both
 * accounts; Bitbucket's project read carries no push permission, so neither reads as able to push.
 */
const HOST = "bitbucket.org";
const API = "https://api.bitbucket.test/2.0";
const FIRST_KEY = "ATATT3xFfGF0disposable_first-key=0A1B2C3D";
const SECOND_KEY = "ATATT3xFfGF0disposable_second-key=8C9D0E1F";
const USERS: Record<string, { nickname: string; uuid: string }> = {
  [FIRST_KEY]: { nickname: "octo", uuid: "{5f1c2a3b-0000-4000-8000-000000000001}" },
  [SECOND_KEY]: { nickname: "octo-work", uuid: "{5f1c2a3b-0000-4000-8000-000000000002}" },
};
const SHARED = ["field-team/field-notes", "field-team/handbook"];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("an adopted folder and a moved address take the account the person chose when both could serve it", async () => {
  const home = scratchDir("infinitary-project-account-on-add-");
  vi.stubEnv("HOME", home);
  vi.stubEnv("CFFIXED_USER_HOME", home);
  vi.stubEnv("INFINITARY_CLAUDE_CLI", "/nonexistent-test-claude");
  vi.stubEnv("PI_OFFLINE", "1");
  vi.stubEnv("INFINITARY_BITBUCKET_API_URL", API);
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (!url.startsWith(API)) return Response.json({}, { status: 404 });
      const token = new Headers(init?.headers).get("Authorization")?.replace(/^Bearer /, "");
      const user = token ? USERS[token] : undefined;
      if (!user) return Response.json({ type: "error" }, { status: 401 });
      if (url === `${API}/user`) return Response.json({ type: "user", ...user });
      const shared = SHARED.find((name) => url.startsWith(`${API}/repositories/${name}`));
      if (shared) return Response.json({ full_name: shared, is_private: true });
      return Response.json({ type: "error" }, { status: 404 });
    }),
  );
  const core = await startCore(fakeHost(home).host);
  try {
    for (const key of [FIRST_KEY, SECOND_KEY])
      expect(
        await core.services.forges.signInWithKey({ kind: "bitbucket", address: HOST, key }),
      ).toEqual({ ok: true, host: HOST });
    const asked = m.settingsAddProjectChooseAccount({ accounts: "octo, octo-work" });
    const second = USERS[SECOND_KEY]?.uuid;
    const first = USERS[FIRST_KEY]?.uuid;

    // A folder whose git names a project both accounts can open, neither able to push.
    const folder = join(scratchDir("infinitary-adopted-"), "field-notes");
    mkdirSync(folder, { recursive: true });
    await git(folder, ["init", "--quiet", "--initial-branch=main"]);
    await git(folder, ["remote", "add", "origin", `https://${HOST}/field-team/field-notes.git`]);
    await expect(
      core.dispatch("inf:repos:setup", [{ kind: "adopt", path: folder }, undefined]),
    ).rejects.toThrow(asked);
    expect(core.services.repos.list().map((repo) => repo.path)).not.toContain(folder);
    const adopted = await core.dispatch("inf:repos:setup", [
      { kind: "adopt", path: folder, accountChoice: second },
      undefined,
    ]);
    expect(adopted.created).toBe(true);
    expect(core.services.repos.get(adopted.repo.id)?.forgeAccount).toBe(second);

    // A project kept on this computer moves its address onto the same host.
    const notes = await core.dispatch("inf:repos:setup", [
      { kind: "init", name: "handbook" },
      undefined,
    ]);
    const moved = `https://${HOST}/field-team/handbook.git`;
    // The configure step accepts only the address the folder's git already names.
    await git(notes.repo.path, ["remote", "add", "origin", moved]);
    await expect(
      core.dispatch("inf:repos:configure", [notes.repo.id, { origin: moved }]),
    ).rejects.toThrow(asked);
    expect(core.services.repos.get(notes.repo.id)?.origin).toBeNull();
    await core.dispatch("inf:repos:configure", [
      notes.repo.id,
      { origin: moved, forgeAccount: first },
    ]);
    expect(core.services.repos.get(notes.repo.id)?.origin).toBe(moved);
    expect(core.services.repos.get(notes.repo.id)?.forgeAccount).toBe(first);
  } finally {
    await core.dispose();
    await core.services.workspace.poolSettled();
    await core.services.workspace.deletionsSettled();
  }
}, 60_000);

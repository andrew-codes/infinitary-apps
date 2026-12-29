import { SECRETS_WORDS } from "@shared/secrets";
import { afterEach, describe, expect, it } from "vitest";
import { openEnvironmentHere } from "../../../tests/helpers/containersHere";
import { saveEarlierAllow } from "../../../tests/helpers/earlierDecision";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { TaskEnvironments } from "../environments/taskEnvironments";
import { configureGitRoute } from "../hostEnv";
import { SECRET_REQUEST_LIFETIME_MS } from "./requests";
import {
  ask,
  DEVICE,
  enrolled,
  fixture,
  type ScriptFolder,
  scriptFolder,
  signRows,
} from "./settingsTestKit";

/**
 * Intent: INF-18983's goal, part `secret-runs-inside` of INF-18770's approved
 * plan: "In a cloud sandbox it reaches the provider's machine, so the use's
 * card names the provider, and no saved decision covers such a run: not
 * Always allowed, not Allow for this task and not a saved exact-run Allow",
 * and its check, "the same run through a stand-in cloud driver asks on a card
 * naming the provider although a saved yes exists". The app has no cloud
 * driver yet, so the stand-in is the container driver answering that its
 * environments are on a provider's machines; Secrets, its cards and the
 * task's environment are the real owners, and each program is a real /bin/sh
 * run on this computer.
 *
 * Integration budget (docs/test-cohorts.md): each case starts about 60 short
 * /bin/sh programs.
 */
const BUDGET = { timeout: 30_000 };
const PROVIDER = "Stand-in Cloud";
const TASK = "report-task";
const SIGNER = "approving-mac";

const opened: TaskEnvironments[] = [];
afterEach(() => {
  for (const one of opened.splice(0)) one.dispose();
  configureGitRoute(undefined);
});

async function environmentsAt(provider: string | null) {
  const environments = await openEnvironmentHere(scratchDir("secrets-cloud-"), TASK, provider);
  opened.push(environments);
  return environments;
}

async function world(provider: string | null) {
  const environments = await environmentsAt(provider);
  const f = fixture({ environmentOf: (task) => environments.insideOf(task) });
  await f.put("release-key");
  return { f, w: await scriptFolder() };
}

const run = (f: ReturnType<typeof fixture>, w: ScriptFolder, id: string) =>
  ask(f, w, TASK, id, ["/bin/sh", w.script, "report"]);

const useCard = (f: ReturnType<typeof fixture>, request: string) =>
  f
    .up()
    .find(
      (card) => card.actions.some(({ id }) => id.endsWith(request)) || card.id.includes(request),
    );

/** Each lasting yes a person can have given before, saved the way the app saves it. */
const YESES = {
  "Always allowed": async (f: ReturnType<typeof fixture>) => {
    const authority = f.owner().authority();
    const proposal =
      authority && f.owner().proposeAuthority({ ...authority, alwaysAllowed: ["release-key"] });
    if (!proposal) throw new Error("No proposal.");
    const until = Date.now() + SECRET_REQUEST_LIFETIME_MS;
    const proof = await f.owner().confirmAuthority(proposal.digest, until, "Set to Always allowed");
    expect(await f.owner().saveAuthority(proposal.authority, proof)).toBe("stored");
  },
  "a saved exact-run Allow": async (f: ReturnType<typeof fixture>, w: ScriptFolder) => {
    const first = await run(f, w, "first");
    await saveEarlierAllow(f.owner(), first.request);
    await f.settings.commandFor({ task: TASK }).cancel(first.request);
  },
};

describe.skipIf(process.platform === "win32")("a protected run on a provider's machine", () => {
  it.each(Object.entries(YESES))(
    "asks on a card naming the provider although %s covers the same run in a local container",
    BUDGET,
    async (_, save) => {
      const local = await world(null);
      await save(local.f, local.w);
      const covered = await run(local.f, local.w, "local");
      await local.f.ended(covered.request);
      expect(await local.w.ran()).toEqual(["report"]);

      const cloud = await world(PROVIDER);
      await save(cloud.f, cloud.w);
      const check = await cloud.f.settings.commandFor({ task: TASK }).check({
        cwd: cloud.w.cwd,
        argv: ["/bin/sh", cloud.w.script, "report"],
        env: { KEY: "release-key" },
      });
      expect(check).toMatchObject({ decision: "ask" });
      const asked = await run(cloud.f, cloud.w, "cloud");
      expect(asked.state).toBe("waiting");
      expect(await cloud.w.ran()).toEqual([]);
      const card = useCard(cloud.f, asked.request);
      expect(card?.body).toContain(PROVIDER);
      await cloud.f.click(SECRETS_WORDS.once, card);
      await cloud.f.ended(asked.request);
      expect(await cloud.f.state(asked.request)).toBe("completed");
      expect(await cloud.w.ran()).toEqual(["report"]);
      expect((await run(cloud.f, cloud.w, "again")).state).toBe("waiting");
    },
  );

  it(
    "offers no lasting yes on its card, where the same run in a local container does",
    BUDGET,
    async () => {
      const labels = async (provider: string | null) => {
        const { f, w } = await world(provider);
        const { request } = await run(f, w, "first");
        return useCard(f, request)?.actions.map(({ label }) => label);
      };
      const lasting = [SECRETS_WORDS.task, SECRETS_WORDS.always];
      expect(await labels(null)).toEqual(expect.arrayContaining(lasting));
      const cloud = (await labels(PROVIDER)) ?? [];
      expect(cloud).toContain(SECRETS_WORDS.once);
      expect(cloud.filter((label) => lasting.includes(label))).toEqual([]);
    },
  );

  it(
    "names the provider in its own row of a card it shares, which then offers no lasting yes",
    BUDGET,
    async () => {
      const local = await environmentsAt(null);
      const cloud = await environmentsAt(PROVIDER);
      const f = fixture({
        environmentOf: (task) => (task === "cloud-task" ? cloud : local).insideOf(TASK),
      });
      await f.put("release-key");
      const w = await scriptFolder();
      const asked = async (task: string) =>
        (await ask(f, w, task, task, ["/bin/sh", w.script, task])).request;
      const [here, there] = [await asked("local-task"), await asked("cloud-task")];
      const [card, ...others] = f.up();
      expect(others).toEqual([]);
      const row = (request: string) =>
        card?.body?.split("data-secret-row=").find((one) => one.startsWith(`"${request}"`));
      expect(row(there)).toContain(PROVIDER);
      expect(row(here)).toContain("Docker");
      expect(row(here)).not.toContain(PROVIDER);
      expect(card?.actions.map(({ label }) => label).sort()).toEqual(
        [SECRETS_WORDS.once, SECRETS_WORDS.deny].sort(),
      );
    },
  );

  // docs/secrets.md, "In a task's environment": "a signed Always allow for it is refused".
  it.each([
    { where: "a local container", provider: null, passes: true },
    { where: "a machine at a provider", provider: PROVIDER, passes: false },
  ])(
    "decides a signed Always allow for a run in $where, which passes: $passes",
    BUDGET,
    async ({ provider, passes }) => {
      const { f, w } = await world(provider);
      const key = await enrolled(f);
      // Only a device that belongs to the deciding computer signs a lasting yes.
      const authority = f.owner().authority();
      const proposal =
        authority &&
        f.owner().proposeAuthority({
          ...authority,
          devices: authority.devices.map((device) => ({ ...device, paired: SIGNER })),
        });
      if (!proposal) throw new Error("No proposal.");
      const until = Date.now() + SECRET_REQUEST_LIFETIME_MS;
      const proof = await f.owner().confirmAuthority(proposal.digest, until, "Pair the device");
      expect(await f.owner().saveAuthority(proposal.authority, proof)).toBe("stored");

      const { request } = await run(f, w, "signed");
      const signed = await signRows(f, key, [request], undefined, "always");
      const { digest = "" } = signed.approvals.waiting.find((one) => one.request === request) ?? {};
      const { generation, signature, uses } = signed.input("", []);
      const checked = await f
        .owner()
        .confirmRemoteUses(
          { device: DEVICE, generation, signature, uses, kind: "always" },
          [{ request, digest }],
          SIGNER,
        );
      expect(checked?.refs).toEqual(passes ? ["release-key"] : undefined);
      expect(f.owner().authority()?.alwaysAllowed ?? []).toEqual([]);
      expect(await f.state(request)).toBe("waiting");
    },
  );
});

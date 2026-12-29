import { readFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { secretName } from "@shared/secretNames";
import { SECRET_QUESTION_WORDS, SECRETS_WORDS } from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { earlierAllow } from "../../../tests/helpers/earlierDecision";
import { fixture, INPUT } from "../../../tests/helpers/settingsHome";
import { SECRET_REQUEST_LIFETIME_MS } from "./requests";

// Intent: INF-15946's plan, part 1, from the captain's ask for "a setting that
// makes a secret never ask the user for approval (always allow for any usage
// from within infinitary). this is often useful for non-critical api keys
// that's well protected by usage caps etc on the provider side". Each kept
// secret is at Asks you or Always allowed; Always allowed is turned on in
// Settings or with Add secret under fresh confirmation, outranks an Ask,
// lets a run start where it is with no card, is named in the crew's answers
// and the history, and stops applying while the administrator's policy turns
// it off. Custody and confirmation are disposable stand-ins; `/bin/sh` and the
// scripts are real.

const REF = "usage-report";
const KEY = { ...INPUT, ref: REF, label: "Usage report key", environment: "" };

/** A folder with a script that writes where it was started from, so a run in place shows. */
async function folder(f: ReturnType<typeof fixture>) {
  const cwd = await realpath(f.dir);
  const script = join(cwd, "report.sh");
  const out = join(cwd, "ran");
  await writeFile(script, `test -n "$TOKEN" && echo "$0" >> "${out}"\n`);
  const use = (id: string) => ({
    id,
    reason: "Send this week's usage report",
    cwd,
    argv: ["/bin/sh", script],
    env: { TOKEN: REF },
  });
  return {
    cwd,
    script,
    use,
    ran: async () => (await readFile(out, "utf8").catch(() => "")).split("\n").filter(Boolean),
  };
}

async function completed(f: ReturnType<typeof fixture>, request: string) {
  await vi.waitFor(async () =>
    expect((await f.settings.view()).history.find((one) => one.request === request)?.state).toBe(
      "completed",
    ),
  );
}

/** Presses Always allowed on the secret's row and answers its question with Always allow. */
async function turnOn(f: ReturnType<typeof fixture>, ref = REF) {
  await f.settings.action({ kind: "always-on", ref });
  return f.answer(SECRETS_WORDS.always);
}

/** Saves an Ask on the secret for every run, under the disposable confirmation. */
async function saveAsk(f: ReturnType<typeof fixture>) {
  const owner = await f.owner();
  const authority = owner.authority();
  if (!authority) throw new Error("No authority.");
  const proposal = owner.proposeAuthority({
    rules: [...authority.rules, { id: "ask-report", effect: "ask", secret: REF }],
    devices: authority.devices,
  });
  if (!proposal) throw new Error("No proposal.");
  const proof = await owner.confirmAuthority(
    proposal.digest,
    Date.now() + SECRET_REQUEST_LIFETIME_MS,
    "Save the Ask",
  );
  expect(await owner.saveAuthority(proposal.authority, proof)).toBe("stored");
}

describe("a secret set to Always allowed", () => {
  it("is turned on from its row under fresh confirmation, then any run uses it in place with no card, and the crew hears why", async () => {
    const f = fixture();
    await f.settings.put(KEY);
    const w = await folder(f);
    const command = f.settings.commandFor({ task: "deploy-task" });
    expect(
      await command.check({ cwd: w.cwd, argv: [...w.use("x").argv], env: w.use("x").env }),
    ).toMatchObject({ decision: "ask" });

    const before = f.confirms();
    const on = await turnOn(f);
    expect(f.confirms()).toBe(before + 1);
    expect(on.alwaysAllowed).toEqual([REF]);
    expect(on.rules).toEqual([]);
    expect(on.message).toBe(m.settingsSecretsAlwaysOnSaved({ name: secretName(on.entries, REF) }));

    const check = await command.check({
      cwd: w.cwd,
      argv: [...w.use("x").argv],
      env: w.use("x").env,
    });
    expect(check).toMatchObject({ decision: "allow", allowedBy: "setting" });
    expect(check).not.toHaveProperty("privateCopy");
    const cards = f.cards.length;
    const answer = await command.inject(w.use("report-1"));
    expect(answer).toMatchObject({ allowedBy: "setting" });
    expect(answer).not.toHaveProperty("privateCopy");
    await completed(f, answer.request);
    expect(f.cards).toHaveLength(cards);
    expect(f.confirms()).toBe(before + 1);
    // It started where it is: the script's own path, never a private copy's.
    expect(await w.ran()).toEqual([w.script]);
    expect((await f.settings.view()).history.at(-1)).toMatchObject({
      request: answer.request,
      bySetting: true,
    });
  });

  // Intent: INF-17677's candidate 21, which the captain took with its cost
  // named, "You read the risk of Always allowed after pressing it, in the
  // confirmation": the page no longer warns under Asks you, so the row's
  // question states the whole risk before the system confirms.
  it("states the risk on its row before anything is confirmed or saved, and Not now leaves it at Asks you", async () => {
    const f = fixture();
    await f.settings.put(KEY);
    const before = f.confirms();
    const asked = await f.settings.action({ kind: "always-on", ref: REF });
    expect(asked.question?.about).toEqual({ kind: "always", ref: REF });
    expect(asked.question?.title).toBe(
      "Set Usage report key to Always allowed, so any program the crew runs can use it without asking you.",
    );
    expect(asked.question?.lines).toContain(
      "Any program your crew runs can use this key, on any of your computers, with no card. What receives it can keep or send it. Choose this only for a key with a spending cap at its provider.",
    );
    expect(asked.alwaysAllowed ?? []).toEqual([]);

    const kept = await f.answer(SECRETS_WORDS.deny);
    expect(kept.question).toBeNull();
    expect(kept.alwaysAllowed ?? []).toEqual([]);
    expect(f.confirms()).toBe(before);
  });

  it("saves nothing when the administrator's policy turns it off while its question waits", async () => {
    const f = fixture();
    await f.settings.put(KEY);
    const before = f.confirms();
    await f.settings.action({ kind: "always-on", ref: REF });
    f.policy(true);
    const refused = await f.answer(SECRETS_WORDS.always);
    expect(refused.message).toBe(m.settingsSecretsAlwaysPolicyOff());
    expect(f.confirms()).toBe(before);
    f.policy(false);
    expect((await f.settings.view()).alwaysAllowed ?? []).toEqual([]);
  });

  // The served rule and the crew's answer say "every key is Always allowed":
  // a run whose other key only a decision saved earlier covers is no such run.
  it("is not named as why a run is allowed when another key it names is allowed only by a decision saved earlier", async () => {
    const f = fixture();
    await f.settings.put(KEY);
    await f.settings.put({ ...KEY, ref: "map-key", label: "Map key" });
    const w = await folder(f);
    const both = (id: string) => ({ ...w.use(id), env: { TOKEN: REF, MAP: "map-key" } });
    const command = f.settings.commandFor({ task: "deploy-task" });
    const first = await command.inject(both("report-1"));
    expect(first.state).toBe("waiting");
    const save = earlierAllow(await f.owner(), first.request);
    await f.click(SECRETS_WORDS.once);
    await completed(f, first.request);
    await save();
    await turnOn(f);
    expect((await f.settings.view()).alwaysAllowed).toEqual([REF]);

    const { cwd, argv, env } = both("check");
    const check = await command.check({ cwd, argv: [...argv], env });
    expect(check).toMatchObject({ decision: "allow" });
    expect(check).not.toHaveProperty("allowedBy");
    const cards = f.cards.length;
    const answer = await command.inject(both("report-2"));
    expect(answer).not.toHaveProperty("allowedBy");
    await completed(f, answer.request);
    expect(f.cards).toHaveLength(cards);
    expect((await f.settings.view()).history.at(-1)).toMatchObject({ request: answer.request });
    expect((await f.settings.view()).history.at(-1)).not.toHaveProperty("bySetting");
  });

  it("lets a service use that names it run with no card, marked as allowed by the setting in Use history", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    await turnOn(f, INPUT.ref);
    const cards = f.cards.length;
    const used = await f.request("calendar-read");
    expect(used.state).not.toBe("waiting");
    await completed(f, used.request);
    expect(f.cards).toHaveLength(cards);
    expect(f.sent).toHaveLength(1);
    expect(
      (await f.settings.view()).history.find((one) => one.request === used.request),
    ).toMatchObject({ bySetting: true });
  });

  it("stays at Asks you when the confirmation to turn it on fails", async () => {
    const f = fixture();
    await f.settings.put(KEY);
    f.confirmation(false);
    const view = await turnOn(f);
    expect(view.alwaysAllowed ?? []).toEqual([]);
    const w = await folder(f);
    expect((await f.settings.commandFor({ task: "deploy-task" }).inject(w.use("r"))).state).toBe(
      "waiting",
    );
  });

  it("outranks and drops a saved Ask on that secret when the card's Always allow sets it", async () => {
    const f = fixture();
    await f.settings.put(KEY);
    await saveAsk(f);
    const w = await folder(f);
    const command = f.settings.commandFor({ task: "deploy-task" });
    const first = await command.inject(w.use("report-1"));
    expect(first.state).toBe("waiting");
    await f.click(SECRETS_WORDS.always);
    await completed(f, first.request);
    const view = await f.settings.view();
    expect(view.rules).toEqual([]);
    expect(view.alwaysAllowed).toEqual([REF]);
  });

  it("starts a newly added secret at Always allowed when Add secret asks for it, and at Asks you when its confirmation fails", async () => {
    const f = fixture();
    const added = await f.settings.put({ ...KEY, alwaysAllowed: true });
    expect(added.alwaysAllowed).toEqual([REF]);
    expect(added.saved).toMatchObject({ ref: REF, version: 1 });

    f.confirmation(false);
    const refused = await f.settings.put({
      ...KEY,
      ref: "search-key",
      label: "Search key",
      alwaysAllowed: true,
    });
    expect(refused.entries.map((entry) => entry.ref)).toContain("search-key");
    expect(refused.alwaysAllowed).toEqual([REF]);
    expect(refused.message).toBe(m.settingsSecretsSavedStillAsks());
  });

  it("keeps the setting on Replace and drops it on Forget, and a secret added again by name asks", async () => {
    const f = fixture();
    await f.settings.put(KEY);
    await turnOn(f);
    const [entry] = (await f.settings.view()).entries;
    if (!entry) throw new Error("No row.");
    const replaced = await f.settings.put({
      ...KEY,
      value: "invented-usage-token-2",
      expectedVersion: entry.version,
      expectedRevision: entry.revision,
    });
    expect(replaced.alwaysAllowed).toEqual([REF]);

    await f.settings.action({ kind: "forget", ref: REF });
    const forgotten = await f.answer(SECRET_QUESTION_WORDS.forget);
    expect(forgotten.entries).toEqual([]);
    expect(forgotten.alwaysAllowed ?? []).toEqual([]);
    // Added again by the same name, it gets a reference of its own and asks.
    const { ref: _forgotten, ...byName } = KEY;
    const again = await f.settings.put(byName);
    const [fresh] = again.entries;
    expect(fresh?.ref).not.toBe(REF);
    expect(again.alwaysAllowed ?? []).toEqual([]);
  });

  it("stops applying while the administrator's policy turns it off, and applies again once the policy is lifted", async () => {
    const f = fixture();
    await f.settings.put(KEY);
    await turnOn(f);
    const w = await folder(f);
    const command = f.settings.commandFor({ task: "deploy-task" });

    f.policy(true);
    const locked = await f.settings.view();
    expect(locked.alwaysOff).toBe(true);
    const asks = await command.inject(w.use("report-locked"));
    expect(asks.state).toBe("waiting");
    // The card offers no Always allow while the policy holds.
    expect(f.cards.at(-1)?.actions.map((action) => action.label)).not.toContain(
      SECRETS_WORDS.always,
    );
    const refused = await f.settings.action({ kind: "always-on", ref: REF });
    expect(refused.message).toBe(m.settingsSecretsAlwaysPolicyOff());
    await f.click(SECRETS_WORDS.deny);

    f.policy(false);
    const runs = await command.inject(w.use("report-lifted"));
    expect(runs).toMatchObject({ allowedBy: "setting" });
    await completed(f, runs.request);
  });

  // docs/secrets.md, "Always allowed": the policy takes Always allow off the
  // Secrets card, one that several waiting runs share included.
  it("is not offered on a card several runs share while the administrator's policy turns it off", async () => {
    const f = fixture();
    await f.settings.put(KEY);
    const w = await folder(f);
    f.policy(true);
    await f.settings.commandFor({ task: "task-a" }).inject(w.use("report-a"));
    await f.settings.commandFor({ task: "task-b" }).inject(w.use("report-b"));
    const shared = f.cards.at(-1);
    expect(shared?.title).toBe("Give secrets to 2 programs?");
    expect(shared?.actions.map((action) => action.label)).toEqual([
      SECRETS_WORDS.once,
      SECRETS_WORDS.deny,
      SECRETS_WORDS.eachTask,
    ]);
  });
});

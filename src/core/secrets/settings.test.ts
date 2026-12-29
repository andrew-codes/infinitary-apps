import { realpathSync } from "node:fs";
import { cp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { secretName } from "@shared/secretNames";
import {
  decisionWords,
  SAVED_DECISION_WORDS,
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_QUESTION_WORDS,
  SECRETS_RECOVERY_WORDS,
  SECRETS_WORDS,
  secretApprovalsSchema,
  secretsViewSchema,
} from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import { saveEarlierAllow } from "../../../tests/helpers/earlierDecision";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  fixture,
  INPUT,
  type Raised,
  TASK_TITLES,
  TOKEN,
} from "../../../tests/helpers/settingsHome";
import { asAView } from "../askedFromAView";
import { PAIRED_SECRET_COPY } from "./fromAWindow";
import { SHORT_READ_USES } from "./readAccess";
import type { RecoveryFiles } from "./recoveryArchive";
import { SECRET_REQUEST_LIFETIME_MS } from "./requests";
import { SecretsSettings } from "./settings";

// A `/bin/sh` script runs the real file behind /bin/sh (dash on Debian and
// Ubuntu), and the card names the program that runs.
const SH = basename(realpathSync("/bin/sh"));

// Intent: INF-1109's trusted Settings controls and INF-30's selections: secure
// entry, metadata-only views, exact-use/rule confirmation, global discovery
// (the captain on INF-1109: "remove the discovery link concept altogether. it
// should just be global discovery"), bounded reads, End access and history
// kept until the captain deletes it.
// Native custody/authentication are explicit stand-ins; this proves controller
// behavior, never a platform store or a person's live system confirmation.

/**
 * A Settings controller whose recovery backup is kept in memory and restored
 * from there, and a calendar use by a task, approved once.
 */
function withBackups() {
  const f = fixture();
  let backup: RecoveryFiles | undefined;
  const settings = f.make(true, {
    chooseSave: async () => async (files) => {
      backup = { archive: Buffer.from(files.archive), key: Buffer.from(files.key) };
      return "saved";
    },
    chooseRestore: async () => {
      if (!backup) throw new Error("No fixture backup.");
      return { archive: Buffer.from(backup.archive), key: Buffer.from(backup.key) };
    },
  });
  const use = async (id: string, task: string) => {
    const asked = await settings.broker(
      { id, reason: "Read my next planning meeting", broker: "calendar", input: {} },
      task,
    );
    await f.click(SECRETS_WORDS.once, f.cards.at(-1), settings);
    await settings.takeBrokerResult(asked.request);
    return asked.request;
  };
  /** Use history as the controller lists it: request, when asked, and whether recovered. */
  const listed = async () =>
    (await settings.view()).history.map(({ request, requestedAt, recoveredFrom }) => [
      request,
      requestedAt,
      !!recoveredFrom,
    ]);
  return { f, settings, use, listed };
}

describe("trusted Secrets settings", () => {
  it("a delayed refresh cannot bring deleted history back into the current view", async () => {
    // INF-1109: the displayed result of an explicit deletion must stay deleted.
    const f = fixture();
    await f.settings.put(INPUT);
    const receipt = await f.request("before-history-deletion");
    await f.click(SECRETS_WORDS.once);
    await f.settings.takeBrokerResult(receipt.request);
    await f.settings.action({ kind: "delete-history" });
    let release!: () => void;
    let began!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      began = resolve;
    });
    const read = f.custody.read;
    let once = true;
    f.custody.read = async (slot) => {
      const observed = await read(slot);
      if (once && slot === "root") {
        once = false;
        began();
        await held;
      }
      return observed;
    };
    const earlier = f.settings.view();
    await started;
    try {
      await f.answer(SECRET_QUESTION_WORDS.deleteHistory);
      const current = await f.settings.view();
      expect(current.history).toEqual([]);
      release();
      const late = await earlier;
      expect(late.history).toEqual(current.history);
      expect(late.message).toBe(current.message);
    } finally {
      release();
      await earlier;
    }
  });

  it("an earlier metadata refresh cannot replace the restored home's view", async () => {
    // INF-1109 recovery: queued views must not republish the retired owner.
    const f = fixture();
    let backup: RecoveryFiles | undefined;
    const settings = f.make(true, {
      chooseSave: async () => async (files) => {
        backup = { archive: Buffer.from(files.archive), key: Buffer.from(files.key) };
        return "saved";
      },
      chooseRestore: async () => {
        if (!backup) throw new Error("No fixture archive.");
        return { archive: Buffer.from(backup.archive), key: Buffer.from(backup.key) };
      },
    });
    await settings.put(INPUT);
    await settings.action({ kind: "backup-recovery" });
    let release!: () => void;
    let began!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      began = resolve;
    });
    const read = f.custody.read;
    let once = true;
    f.custody.read = async (slot) => {
      const observed = await read(slot);
      if (once && slot === "root") {
        once = false;
        began();
        await held;
      }
      return observed;
    };
    const earlier = settings.view();
    await started;
    const restored = await settings.action({ kind: "restore-recovery" });
    release();
    const latest = await earlier;
    expect(restored.message).toBe(SECRETS_RECOVERY_WORDS.restore.restored);
    expect(latest.home).toBe(restored.home);
    expect(latest.entries).toEqual(restored.entries);
    expect(latest.message).toBe(restored.message);
  });

  it("saves and restores through private file choices, retires earlier offers and clears selected buffers", async () => {
    const f = fixture();
    let backup: RecoveryFiles | undefined;
    let selected: RecoveryFiles | undefined;
    const settings = f.make(true, {
      chooseSave: async () => async (files) => {
        backup = { archive: Buffer.from(files.archive), key: Buffer.from(files.key) };
        return "saved";
      },
      chooseRestore: async () => {
        if (!backup) throw new Error("No fixture backup.");
        selected = { archive: Buffer.from(backup.archive), key: Buffer.from(backup.key) };
        return selected;
      },
    });
    await settings.put(INPUT);
    const original = await settings.view();
    expect(original.recoveryAvailable).toBe(true);
    expect((await settings.action({ kind: "backup-recovery" })).message).toBe(
      SECRETS_RECOVERY_WORDS.save.saved,
    );
    const oldQuestion = (await settings.action({ kind: "forget", ref: INPUT.ref })).question;
    const restored = await settings.action({ kind: "restore-recovery" });
    expect(restored.message).toBe(SECRETS_RECOVERY_WORDS.restore.restored);
    expect(restored.home).not.toBe(original.home);
    expect(restored.entries[0]?.label).toBe(INPUT.label);
    expect(restored.entries[0]?.revision).not.toBe(original.entries[0]?.revision);
    expect(secretsViewSchema.safeParse(restored).success).toBe(true);
    expect(JSON.stringify(restored)).not.toContain(TOKEN);
    expect(selected?.archive.every((byte) => byte === 0)).toBe(true);
    expect(selected?.key.every((byte) => byte === 0)).toBe(true);
    expect(restored.question).toBeNull();
    await f.answer(SECRET_QUESTION_WORDS.forget, oldQuestion, settings);
    expect((await settings.view()).entries).toHaveLength(1);
  });

  // docs/secrets.md, "Asking in place": each window has its own open question,
  // and a pass from before a restore does nothing.
  it("a restore drops the question a window on another computer had open", async () => {
    const { f, settings } = withBackups();
    const fromAir = <T>(work: () => T): T => asAView(work, { view: "paired-macbook-air" });
    await settings.put(INPUT);
    await settings.action({ kind: "backup-recovery" });
    const open = (await fromAir(() => settings.action({ kind: "forget", ref: INPUT.ref })))
      .question;
    expect(open?.confirm.label).toBe(SECRET_QUESTION_WORDS.forget);
    await settings.action({ kind: "restore-recovery" });
    expect((await fromAir(() => settings.view())).question).toBeNull();
    const late = await fromAir(() => f.answer(SECRET_QUESTION_WORDS.forget, open, settings));
    // A pass left live would run on the replaced home and say the secret was not forgotten.
    expect(late.message).toBeNull();
    expect(late.entries.map((entry) => entry.ref)).toEqual([INPUT.ref]);
  });

  // docs/secrets.md, "Asking to keep a secret": a waiting ask comes back with
  // new passes, and a restore changes only what its card says of a replaced secret.
  it("a waiting ask to keep a secret stays up through a restore, drawn again with a new pass", async () => {
    const { f, settings } = withBackups();
    await settings.put(INPUT);
    await settings.action({ kind: "backup-recovery" });
    await settings.askToKeep("task-a", {
      id: "checkout",
      reason: "Charge the test card in the checkout tests",
      secrets: [{ name: "Stripe test key", place: "Test" }],
    });
    const asked = f.cards.at(-1);
    if (!asked) throw new Error("The ask raised no card.");
    await settings.action({ kind: "restore-recovery" });
    await vi.waitFor(() => expect(f.cards.at(-1)).not.toBe(asked));
    const again = f.cards.at(-1);
    expect(again?.id).toBe(asked.id);
    expect(f.withdrawn).not.toContain(asked.id);
    expect(again?.actions.map((action) => action.label)).toEqual(
      asked.actions.map((action) => action.label),
    );
    const passes = new Set(asked.actions.map((action) => action.id));
    expect(again?.actions.some((action) => passes.has(action.id))).toBe(false);
  });

  it("cancelled file selection changes neither entries nor native authority", async () => {
    const f = fixture();
    const settings = f.make(true, {
      chooseSave: async () => undefined,
      chooseRestore: async () => undefined,
    });
    await settings.put(INPUT);
    const original = await settings.view();
    expect((await settings.action({ kind: "backup-recovery" })).message).toBe(
      SECRETS_RECOVERY_WORDS.cancelled,
    );
    const cancelled = await settings.action({ kind: "restore-recovery" });
    expect(cancelled.message).toBe(SECRETS_RECOVERY_WORDS.cancelled);
    expect(cancelled.entries).toEqual(original.entries);
    expect(cancelled.home).toBe(original.home);
  });

  // Outside issue #2132: beside a command the pickers are the window's, so with no window,
  // or one from before it could show them, Settings says so rather than "No recovery files selected".
  it("says to open the window when no picker could open, and changes nothing", async () => {
    const f = fixture();
    const settings = f.make(true, {
      chooseSave: async () => "no-window",
      chooseRestore: async () => "old-window",
    });
    await settings.put(INPUT);
    const original = await settings.view();
    expect((await settings.action({ kind: "backup-recovery" })).message).toBe(
      m.secretsRecoveryNoWindow(),
    );
    const restore = await settings.action({ kind: "restore-recovery" });
    expect(restore.message).toBe(m.secretsRecoveryOldWindow());
    expect(restore.entries).toEqual(original.entries);
    expect(restore.home).toBe(original.home);
  });

  it("Start over turns a removed data folder's leftover custody into an empty list the captain can add to", async () => {
    // INF-3865: a data folder removed while custody kept its items opened as
    // tampered, with only a restore from recovery files. Starting over asks the
    // system once, says what happened and reopens; a usable store asks nothing.
    const f = fixture();
    await f.settings.put(INPUT);
    await rm(f.dir, { recursive: true });
    const settings = f.make();
    expect((await settings.view()).availability).toBe("tampered");
    const asked = f.confirms();

    f.confirmation(false);
    const refused = await settings.action({ kind: "start-over" });
    expect(refused.message).toBe(SECRETS_RECOVERY_WORDS.startOver.refused);
    expect(refused.availability).toBe("tampered");
    f.confirmation(true);
    const started = await settings.action({ kind: "start-over" });
    expect(started.message).toBe(SECRETS_RECOVERY_WORDS.startOver.started);
    expect(started.availability).toBe("available");
    expect(started.entries).toEqual([]);
    expect(started.rules).toEqual([]);
    expect(secretsViewSchema.safeParse(started).success).toBe(true);
    expect(f.confirms()).toBe(asked + 2);

    expect((await settings.action({ kind: "start-over" })).message).toBe(
      SECRETS_RECOVERY_WORDS.startOver.unneeded,
    );
    expect(f.confirms()).toBe(asked + 2);
    expect((await settings.put(INPUT)).entries.map((entry) => entry.label)).toEqual([INPUT.label]);
  });

  it("where storage needs recovery and nothing can confirm the person, Restore and Start over answer so and ask nothing", async () => {
    // INF-10063, from outside issue #451: on a Linux home polkit cannot ask, both
    // asked the system for a certain no and answered "Confirmation was not accepted".
    const f = fixture();
    await f.settings.put(INPUT);
    await rm(f.dir, { recursive: true });
    let chosen = 0;
    const settings = f.make(true, {
      chooseSave: async () => undefined,
      chooseRestore: async () => {
        chosen += 1;
        return undefined;
      },
    });
    f.canConfirm(false);
    const needing = await settings.view();
    expect(needing.availability).toBe("tampered");
    expect(needing.allows).toBe("nowhere");
    const asked = f.confirms();

    const restore = await settings.action({ kind: "restore-recovery" });
    expect(restore.message).toBe(SECRETS_RECOVERY_WORDS.cannotConfirmRefused);
    expect(chosen).toBe(0);
    const startOver = await settings.action({ kind: "start-over" });
    expect(startOver.message).toBe(SECRETS_RECOVERY_WORDS.cannotConfirmRefused);
    expect(startOver.availability).toBe("tampered");
    expect(f.confirms()).toBe(asked);

    // Once this computer can confirm again, Start over works as before.
    f.canConfirm(true);
    const started = await settings.action({ kind: "start-over" });
    expect(started.message).toBe(SECRETS_RECOVERY_WORDS.startOver.started);
    expect(f.confirms()).toBe(asked + 1);
  });

  it("a data folder that comes back while Settings is open is used, never started over", async () => {
    // INF-3865's careful review: the controller kept the owner that opened
    // without its records, so Start over acted on that old tampered reading and
    // replaced custody the returned folder could still read.
    const f = fixture();
    await f.settings.put(INPUT);
    const kept = join(scratchDir("secrets-kept-folder-"), "secrets");
    await cp(f.dir, kept, { recursive: true });
    await rm(f.dir, { recursive: true });
    const settings = f.make();
    expect((await settings.view()).availability).toBe("tampered");
    await rm(f.dir, { recursive: true, force: true });
    await cp(kept, f.dir, { recursive: true });
    const asked = f.confirms();

    const answer = await settings.action({ kind: "start-over" });
    expect(answer.message).toBe(SECRETS_RECOVERY_WORDS.startOver.unneeded);
    expect(answer.availability).toBe("available");
    expect(answer.entries.map((entry) => entry.label)).toEqual([INPUT.label]);
    expect(f.confirms()).toBe(asked);
  });

  it("a core consumer can register after storage opens, but cannot replace a registered adapter", async () => {
    // INF-1109 supplies INF-785's consumer seam without moving its protocol or renewer.
    const f = fixture();
    const controller = f.make(false);
    await controller.put(INPUT);
    controller.registerBroker(f.broker);
    expect(() => controller.registerBroker(f.broker)).toThrow("Duplicate secret broker.");
    const requested = await controller.broker({
      id: "registered-read",
      reason: "Read my next meeting",
      broker: "calendar",
      input: { calendar: "primary" },
    });
    expect(requested.state).toBe("waiting");
    expect((await controller.view()).uses[0]?.shortReadEligible).toBe(true);
    expect(f.sent).toEqual([]);
  });

  it("production without a protected owner stays off and accepts no value or approval", async () => {
    const cards: Raised[] = [];
    const settings = new SecretsSettings({
      raise: (card) => {
        cards.push(card);
      },
      withdraw: () => {},
      changed: () => {},
    });
    // INF-1690's accepted answer: such a build offers no Secrets tab at all.
    expect(settings.shown()).toBe(false);
    expect(await settings.view()).toMatchObject({
      availability: "not-enabled",
      entries: [],
      uses: [],
    });
    expect(await settings.put(INPUT)).toMatchObject({
      availability: "not-enabled",
      message: SECRETS_WORDS.disabled,
    });
    await settings.decide("invented-offer");
    expect(cards).toEqual([]);
  });

  it("secure entry seals the value and returns versioned metadata without disclosing it", async () => {
    const f = fixture();
    expect(f.settings.shown()).toBe(true);
    expect((await f.settings.view()).availability).toBe("uninitialized");
    const view = await f.settings.put(INPUT);
    expect(secretsViewSchema.safeParse(view).success).toBe(true);
    expect(view.entries).toEqual([
      {
        ref: INPUT.ref,
        label: INPUT.label,
        version: 1,
        revision: expect.any(String),
        updatedAt: 1000,
        environment: INPUT.environment,
        lastRequest: null,
      },
    ]);
    expect(view.saved).toEqual({ ref: INPUT.ref, version: 1 });
    expect((await f.make().view()).entries).toEqual(view.entries);
    expect((await f.make().view()).saved).toBeUndefined();
    const records = await readdir(join(f.dir, "values"));
    const sealed = await readFile(join(f.dir, "values", records[0] as string), "utf8");
    expect(JSON.stringify(view) + sealed + JSON.stringify(f.cards)).not.toContain(TOKEN);
    expect(sealed).not.toContain(Buffer.from(TOKEN).toString("base64"));
    expect(f.confirms()).toBe(0);
    expect(f.custody.writes).toContain("root");
  });

  it("every crewmate's command lists the same catalog, which names no value and grants no use", async () => {
    // The captain on INF-1109: "it should just be global discovery". Listing is
    // metadata only; each use still needs this computer's exact approval.
    const f = fixture();
    await f.settings.put(INPUT);
    await f.settings.put({
      ...INPUT,
      ref: "staging-deploy",
      label: "Staging deploy token",
      environment: "Staging",
    });
    await f.settings.put({ ...INPUT, ref: "notes", label: "Notes key", environment: "" });
    // A record sealed without the agent-facing mark stays out of the catalog and cannot be used.
    await (await f.owner()).putSecret("internal-root", "Internal", Buffer.from("not-for-crew"));
    // The environment label is context beside a name, never a filter.
    const catalog = [
      { ref: INPUT.ref, label: INPUT.label, version: "1", environment: "Personal" },
      { ref: "notes", label: "Notes key", version: "1" },
      {
        ref: "staging-deploy",
        label: "Staging deploy token",
        version: "1",
        environment: "Staging",
      },
    ];
    const local = f.settings.commandFor({ task: "task-a" });
    const otherProject = f.settings.commandFor({ task: "task-b" });
    const repoless = f.settings.commandFor({ task: "" });
    expect(await local.list()).toEqual(catalog);
    expect(await otherProject.list()).toEqual(catalog);
    expect(await repoless.list()).toEqual(catalog);
    expect(JSON.stringify(await local.list())).not.toContain(TOKEN);

    const cwd = await realpath(f.dir);
    const script = join(cwd, "check-planning.sh");
    await writeFile(script, 'test -n "$SERVICE_TOKEN"\n');
    const use = (ref: string) => ({
      id: `use-${ref}`,
      reason: "Check the listed key",
      cwd,
      argv: ["/bin/sh", script],
      env: { SERVICE_TOKEN: ref },
    });
    const listed = await otherProject.inject(use(INPUT.ref));
    expect(listed.state).toBe("waiting");
    // INF-7339's plan: a program's run names the program, and the task stays in the line above.
    expect(f.cards.at(-1)?.title).toBe(SECRET_APPROVAL_CARD_WORDS.titleProgram([INPUT.label], SH));
    expect(f.cards.at(-1)?.meta).toBe(TASK_TITLES["task-b"]);
    expect(f.confirms()).toBe(0);
    expect((await otherProject.inject(use("internal-root"))).state).toBe("unavailable");
    await otherProject.cancel(listed.request);
  });

  it("names each requested secret as its use prepared it, so two of one name stay apart", async () => {
    // The captain on INF-1109: "right now it's not even clear what secrets are
    // being requested". Each one carries the name, environment, reference and
    // version of the record the use prepared, never a later replacement's.
    const f = fixture();
    await f.settings.put({
      ...INPUT,
      ref: "github-token",
      label: "GitHub token",
      environment: "Staging",
    });
    await f.settings.put({
      ...INPUT,
      ref: "github-token-2",
      label: "GitHub token",
      environment: "Production",
    });
    const cwd = await realpath(f.dir);
    const script = join(cwd, "publish.sh");
    await writeFile(script, 'test -n "$STAGING_TOKEN" && test -n "$PRODUCTION_TOKEN"\n');
    const receipt = await f.settings.commandFor({ task: "release-task" }).inject({
      id: "publish",
      reason: "Publish the release to both environments",
      cwd,
      argv: ["/bin/sh", script],
      env: { STAGING_TOKEN: "github-token", PRODUCTION_TOKEN: "github-token-2" },
    });
    expect(receipt.state).toBe("waiting");
    const requested = [
      { ref: "github-token", label: "GitHub token", version: 1, environment: "Staging" },
      { ref: "github-token-2", label: "GitHub token", version: 1, environment: "Production" },
    ];
    const use = (await f.settings.view()).uses.find((one) => one.request === receipt.request);
    expect(use?.secrets).toEqual(requested);
    const approvals = secretApprovalsSchema.parse(await f.settings.approvals("a-phone"));
    // The phone also reads the name the card gives each, so both name them alike.
    expect(approvals.waiting.find((one) => one.request === receipt.request)?.secrets).toEqual(
      requested.map((one) => ({ ...one, name: secretName(requested, one.ref) })),
    );
    expect(JSON.stringify([use, approvals])).not.toContain(TOKEN);

    // A replacement under a new environment label does not rename the prepared use.
    const production = (await f.settings.view()).entries.find(
      (one) => one.ref === "github-token-2",
    );
    await f.settings.put({
      ...INPUT,
      ref: "github-token-2",
      label: "GitHub token",
      value: `${TOKEN}-replaced`,
      expectedVersion: 1,
      expectedRevision: production?.revision ?? null,
      environment: "Retired",
    });
    const after = await f.settings.view();
    expect(after.entries.find((one) => one.ref === "github-token-2")?.environment).toBe("Retired");
    expect(after.uses.find((one) => one.request === receipt.request)?.secrets).toEqual(requested);
    expect(
      (await f.settings.approvals("a-phone")).waiting.find((one) => one.request === receipt.request)
        ?.secrets,
    ).toEqual(requested.map((one) => ({ ...one, name: secretName(requested, one.ref) })));
  });

  it("adds a secret with no reference under a stable one made from its name", async () => {
    // INF-1109's revision: adding a value never asks the captain to invent a reference.
    const f = fixture();
    const { ref: _ref, ...unnamed } = INPUT;
    const first = await f.settings.put({ ...unnamed, label: "GitHub token (work)" });
    expect(first.message).toBe(SECRETS_WORDS.saved);
    expect(first.saved).toEqual({ ref: "github-token-work", version: 1 });
    const second = await f.settings.put({ ...unnamed, label: "GitHub token (work)" });
    expect(second.saved).toEqual({ ref: "github-token-work-2", version: 1 });
    expect(second.entries.map((entry) => [entry.ref, entry.label])).toEqual([
      ["github-token-work", "GitHub token (work)"],
      ["github-token-work-2", "GitHub token (work)"],
    ]);
    expect((await f.settings.put({ ...unnamed, label: "密钥" })).saved?.ref).toBe("secret");
    const long = await f.settings.put({ ...unnamed, label: `Ünïcode ${"x".repeat(90)}` });
    expect(long.saved?.ref).toMatch(/^unicode-x+$/);
    expect(long.saved?.ref.length).toBeLessThanOrEqual(64);

    // A rule kept for a forgotten secret never comes to name a new one.
    const owner = await f.owner();
    const proposal = owner.proposeAuthority({
      rules: [
        { id: "kept", effect: "allow", secret: "planning-calendar", operation: "a".repeat(64) },
      ],
      devices: [],
    });
    if (!proposal) throw new Error("No rule proposal.");
    const proof = await owner.confirmAuthority(proposal.digest, 1_000_000, "Save the kept rule.");
    expect(await owner.saveAuthority(proposal.authority, proof)).toBe("stored");
    const after = await f.settings.put({ ...unnamed, label: "Planning calendar" });
    expect(after.saved?.ref).toBe("planning-calendar-2");

    // A replacement names its own entry; without one nothing is written.
    const entry = after.entries.find((one) => one.ref === "planning-calendar-2");
    if (!entry) throw new Error("No entry to replace.");
    const refused = await f.settings.put({
      ...unnamed,
      value: "replacement",
      expectedVersion: entry.version,
      expectedRevision: entry.revision,
    });
    expect(refused.message).toBe(SECRETS_WORDS.unavailable);
    expect(refused.saved).toBeUndefined();
    expect(refused.entries).toEqual(after.entries);
    expect(JSON.stringify([first, second, after, refused])).not.toContain(TOKEN);
  });

  it("two replacements of one displayed version cannot silently overwrite each other", async () => {
    const f = fixture();
    const original = (await f.settings.put(INPUT)).entries[0];
    if (!original) throw new Error("No entry to replace.");
    const edit = {
      ...INPUT,
      expectedVersion: original.version,
      expectedRevision: original.revision,
    };
    const versions = await Promise.all([
      f.settings.put({ ...edit, value: "replacement-one" }),
      f.settings.put({ ...edit, value: "replacement-two" }),
    ]);
    expect(versions.every((view) => view.entries[0]?.version === 2)).toBe(true);
    expect((await f.settings.view()).entries[0]?.version).toBe(2);
    expect((await f.settings.put(INPUT)).message).toBe(SECRETS_WORDS.stale);
  });

  it("a replacement form cannot overwrite a removed and re-added entry with the same version", async () => {
    // INF-1109 recovery/secure entry: a displayed version is not an entry's identity.
    const f = fixture();
    const original = (await f.settings.put(INPUT)).entries[0];
    if (!original) throw new Error("No entry to replace.");
    const staleForm = {
      ...INPUT,
      expectedVersion: original.version,
      expectedRevision: original.revision,
      value: "stale replacement",
    };
    await f.settings.action({ kind: "forget", ref: INPUT.ref });
    await f.answer(SECRET_QUESTION_WORDS.forget);
    const recreated = await f.settings.put({ ...INPUT, label: "New planning credential" });
    expect(recreated.entries[0]?.version).toBe(original.version);
    const refused = await f.settings.put(staleForm);
    expect(refused.message).toBe(SECRETS_WORDS.stale);
    expect(refused.entries).toEqual(recreated.entries);
    await f.request("after-stale-replacement");
    await f.click(SECRETS_WORDS.once);
    expect(f.sent).toEqual([`Bearer ${TOKEN}`]);
  });

  // Intent: the captain's ask (INF-4090, direction A): "let's plan for the
  // confirmation flow to happen in the settings page right where the forget
  // flow already is". Forget asks on its row with no card, and only the
  // one-time pass the host made for that question, spent once from the
  // Settings page, forgets.
  it("Forget asks on its Settings row, never a card, and only that question's pass forgets, once", async () => {
    const f = fixture();
    const saved = (await f.settings.put(INPUT)).entries[0];
    if (!saved) throw new Error("No entry to forget.");
    const asked = (await f.settings.action({ kind: "forget", ref: INPUT.ref })).question;
    expect(f.cards).toEqual([]);
    expect(asked).toMatchObject({
      about: { kind: "forget", ref: INPUT.ref },
      title: SECRET_QUESTION_WORDS.forgetTitle(INPUT.label),
      lines: SECRET_QUESTION_WORDS.forgetLines(),
      confirm: { label: SECRET_QUESTION_WORDS.forget },
      keep: { label: SECRET_QUESTION_WORDS.keepSecret },
    });
    if (!asked) throw new Error("Forget asked nothing.");
    expect((await f.settings.view()).offeredCard).toBeNull();

    // A made-up pass, and the question's own pass sent as card chrome, do nothing.
    await f.settings.action({ kind: "answer", pass: "made-up" });
    await f.settings.decide(asked.confirm.pass);
    expect((await f.settings.view()).entries).toHaveLength(1);
    expect((await f.settings.view()).question).toEqual(asked);

    const kept = await f.answer(SECRET_QUESTION_WORDS.keepSecret);
    expect(kept.question).toBeNull();
    expect(kept.entries).toEqual([saved]);
    await f.settings.action({ kind: "answer", pass: asked.confirm.pass });
    expect((await f.settings.view()).entries).toEqual([saved]);

    // Another Secrets action drops an open question, and its pass with it.
    const dropped = (await f.settings.action({ kind: "forget", ref: INPUT.ref })).question;
    await f.settings.action({ kind: "delete-history" });
    expect((await f.settings.view()).question?.about).toEqual({ kind: "history" });
    await f.answer(SECRET_QUESTION_WORDS.forget, dropped);
    expect((await f.settings.view()).entries).toEqual([saved]);

    const again = (await f.settings.action({ kind: "forget", ref: INPUT.ref })).question;
    const forgotten = await f.answer(SECRET_QUESTION_WORDS.forget, again);
    expect(forgotten.entries).toEqual([]);
    expect(forgotten.question).toBeNull();
    expect(forgotten.message).toBe(SECRET_QUESTION_WORDS.forgotten);
    const replaced = await f.settings.put(INPUT);
    await f.answer(SECRET_QUESTION_WORDS.forget, again);
    expect((await f.settings.view()).entries).toEqual(replaced.entries);
    expect(f.cards).toEqual([]);
    expect(f.confirms()).toBe(0);

    // The window carries card offers too: an approval card's offer sent as a Settings answer
    // spends nothing, asks nothing and leaves the card and its use waiting.
    const receipt = await f.request("card-offer-as-answer");
    const card = f.cards.at(-1);
    const offer = card?.actions.find((action) => action.label === SECRETS_WORDS.once)?.effect;
    if (offer?.kind !== "host" || !offer.arg) throw new Error("No approval card offer.");
    f.confirmation(true);
    await f.settings.action({ kind: "answer", pass: offer.arg });
    expect(f.confirms()).toBe(0);
    expect(f.sent).toEqual([]);
    expect(f.cards).toEqual([card]);
    expect(f.ended).toEqual([]);
    expect(
      (await f.settings.view()).uses.find((use) => use.request === receipt.request)?.state,
    ).toBe("waiting");
  });

  // docs/secrets.md, "Asking in place": one question is open at a time in each
  // window, and starting another drops it and its passes. Here the first
  // question goes up while the second action still reads the list.
  it("a question another one replaced answers nothing, even when both actions were on their way at once", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    await f.settings.put({ ...INPUT, ref: "deploy", label: "Deploy key" });
    const owner = await f.owner();
    const read = owner.metadata.bind(owner);
    const listed = deferred<void>();
    const reading = vi.spyOn(owner, "metadata").mockImplementationOnce(async () => {
      await listed.promise;
      return read();
    });
    const slower = f.settings.action({ kind: "forget", ref: "deploy" });
    await vi.waitFor(() => expect(reading).toHaveBeenCalledOnce());
    const replaced = (await f.settings.action({ kind: "forget", ref: INPUT.ref })).question;
    expect(replaced?.about).toEqual({ kind: "forget", ref: INPUT.ref });
    listed.resolve();
    const open = (await slower).question;
    expect(open?.about).toEqual({ kind: "forget", ref: "deploy" });
    const after = await f.answer(SECRET_QUESTION_WORDS.forget, replaced);
    expect(after.entries.map((entry) => entry.ref).sort()).toEqual([INPUT.ref, "deploy"]);
    expect(after.question).toEqual(open);
  });

  // docs/secrets.md, "Asking in place": the controller spends the pass once and
  // runs that answer; one that breaks off must not read as done.
  it("an answer that breaks off says its storage could not be opened and leaves the secret", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    vi.spyOn(await f.owner(), "forgetSecret").mockRejectedValueOnce(new Error("Broke off."));
    await f.settings.action({ kind: "forget", ref: INPUT.ref });
    const after = await f.answer(SECRET_QUESTION_WORDS.forget);
    expect(after.message).toBe(SECRETS_WORDS.unavailable);
    expect(after.entries.map((entry) => entry.ref)).toEqual([INPUT.ref]);
  });

  it("a Forget offer cannot delete a different entry that reused its displayed version", async () => {
    // INF-1109's trusted deletion must keep the exact entry the person reviewed.
    const f = fixture();
    await f.settings.put(INPUT);
    const asked = (await f.settings.action({ kind: "forget", ref: INPUT.ref })).question;
    await (await f.owner()).forgetSecret(INPUT.ref);
    const recreated = await f.settings.put({ ...INPUT, label: "New planning credential" });
    await f.answer(SECRET_QUESTION_WORDS.forget, asked);
    expect((await f.settings.view()).entries).toEqual(recreated.entries);
  });

  // INF-4096's accepted plan: an app sign-in stays listed, kept for its service, with no
  // Replace, Forget or saved decision; a decision naming it stops applying and showing,
  // and the next decision the captain confirms leaves it out of the record.
  it("keeps an app sign-in out of Replace, Forget and saved decisions, and drops its decision at the next confirmed save", async () => {
    const f = fixture();
    const kept = await f.settings.keepHidden({
      label: "Google sign-in",
      value: Buffer.from("1//invented-google-refresh"),
    });
    if (!kept) throw new Error("No kept sign-in.");
    await f.settings.put(INPUT);
    const owner = await f.owner();
    const earlier = [
      { id: "renewals", effect: "allow" as const, secret: kept, operation: "a".repeat(64) },
      { id: "calendar", effect: "never" as const, secret: INPUT.ref },
    ];
    const proposal = owner.proposeAuthority({ rules: earlier, devices: [] });
    if (!proposal) throw new Error("No rule proposal.");
    const proof = await owner.confirmAuthority(proposal.digest, 1_000_000, "Save earlier rules.");
    expect(await owner.saveAuthority(proposal.authority, proof)).toBe("stored");

    const view = await f.settings.view();
    expect(view.entries.map((entry) => [entry.ref, entry.kept])).toEqual([
      [INPUT.ref, undefined],
      [kept, true],
    ]);
    expect(view.rules.map((rule) => rule.id)).toEqual(["calendar"]);

    const sign = view.entries.find((entry) => entry.ref === kept);
    if (!sign) throw new Error("No kept row.");
    const replaced = await f.settings.put({
      ...INPUT,
      ref: kept,
      expectedVersion: sign.version,
      expectedRevision: sign.revision,
    });
    expect(replaced.saved).toBeUndefined();
    expect(replaced.entries.find((entry) => entry.ref === kept)?.version).toBe(sign.version);
    const cards = f.cards.length;
    await f.settings.action({ kind: "forget", ref: kept });
    expect(f.cards).toHaveLength(cards);
    const after = await f.settings.view();
    expect(after.question).toBeNull();
    expect(after.entries.map((entry) => entry.ref)).toContain(kept);

    await f.settings.action({ kind: "save-rules", rules: [] });
    await f.answer(SAVED_DECISION_WORDS.removeConfirm);
    expect(owner.authority()?.rules).toEqual([]);
  });

  it("reopens the waiting use from Settings without invalidating its live buttons", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const receipt = await f.request("review-waiting-use");
    expect(receipt.state).toBe("waiting");
    const offer = f.cards.at(-1);
    expect(offer).toBeDefined();
    for (let review = 0; review < 2; review++) {
      const view = await f.settings.action({ kind: "review-use", request: receipt.request });
      expect(view.offeredCard).toBe(offer?.id);
      expect(f.cards.at(-1)?.actions).toEqual(offer?.actions);
    }
    expect(f.confirms()).toBe(0);
    expect(f.sent).toEqual([]);
    await Promise.all([f.click(SECRETS_WORDS.once, offer), f.click(SECRETS_WORDS.once, offer)]);
    expect(f.confirms()).toBe(1);
    expect(f.sent).toEqual([`Bearer ${TOKEN}`]);
    expect((await f.settings.view()).uses[0]?.state).toBe("completed");
  });

  // docs/secrets.md, "Saved decisions": only a use card an earlier run left on
  // the stack comes down as Secrets starts, since its passes ended with that run.
  it("taking down an earlier run's use cards leaves one this run raised, whose buttons still work", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const receipt = await f.request("raised-by-this-run");
    const earlier = "card-secrets-use-raised-by-an-earlier-run";
    f.settings.endEarlierCards([`card-secrets-use-${receipt.request}`, earlier]);
    expect(f.withdrawn).toEqual([earlier]);
    await f.click(SECRETS_WORDS.once);
    expect(f.sent).toEqual([`Bearer ${TOKEN}`]);
  });

  // docs/secrets.md, "Trusted controller": Review request brings forward the
  // card of a use that still waits; one that ended has no card to bring.
  it("Review request raises no card for a use that no longer waits", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const receipt = await f.request("review-after-cancel");
    await f.settings.action({ kind: "cancel-use", request: receipt.request });
    const raised = f.cards.length;
    const view = await f.settings.action({ kind: "review-use", request: receipt.request });
    expect(view.offeredCard).toBeNull();
    expect(f.cards).toHaveLength(raised);
  });

  // docs/secrets.md, "Remote decisions": an Allow pressed in a window on another
  // computer is signed there with that computer's own key and never reaches the
  // home as a press; its Not now needs no key.
  it("a press from a window on another computer allows nothing and spends nothing, and its Not now refuses", async () => {
    const f = fixture();
    const fromAir = <T>(work: () => T): T => asAView(work, { view: "paired-macbook-air" });
    await f.settings.put(INPUT);
    const allowed = await f.request("pressed-elsewhere", "task-a");
    const first = f.cards.at(-1);
    await fromAir(() => f.click(SECRETS_WORDS.once, first));
    expect(f.confirms()).toBe(0);
    expect(f.sent).toEqual([]);
    await f.click(SECRETS_WORDS.once, first);
    expect(f.confirms()).toBe(1);
    expect(f.sent).toEqual([`Bearer ${TOKEN}`]);
    const refused = await f.request("refused-elsewhere", "task-a");
    await fromAir(() => f.click(SECRETS_WORDS.deny, f.cards.at(-1)));
    expect(f.ended.map(({ receipt }) => [receipt.request, receipt.state])).toEqual([
      [allowed.request, "completed"],
      [refused.request, "denied"],
    ]);
    expect(f.confirms()).toBe(1);
  });

  // INF-6265 piece 1: the use card for a task's ask names that task and is
  // answered by its crewmate; a use with no task has no one to answer it.
  it("heads a task's use card with the task, for its crewmate to answer, and a taskless one as before", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    await f.request("asked-by-a-task", "task-a");
    expect(f.cards.at(-1)).toMatchObject({
      taskId: "task-a",
      meta: TASK_TITLES["task-a"],
      answeredBy: "crewmate",
    });
    await f.request("asked-by-no-task");
    expect(f.cards.at(-1)?.answeredBy).toBeUndefined();
  });

  it("does not reopen a use during confirmation and keeps the new choices if confirmation is refused", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const receipt = await f.request("review-during-confirmation");
    expect(receipt.state).toBe("waiting");
    const review = () => f.settings.action({ kind: "review-use", request: receipt.request });
    const first = f.cards.at(-1);
    if (!first) throw new Error("No approval card was raised.");
    const started = deferred<void>();
    const confirmation = deferred<boolean>();
    f.confirmation(() => {
      started.resolve();
      return confirmation.promise;
    });
    const approving = f.click(SECRETS_WORDS.once, first);
    await Promise.race([started.promise, approving]);
    try {
      expect(f.confirms()).toBe(1);
      const count = f.cards.length;
      // While a press is answered its card stays up with only Not now, so Review brings it forward.
      expect((await review()).offeredCard).toBe(first.id);
      expect(f.cards).toHaveLength(count);
    } finally {
      confirmation.resolve(false);
      await approving;
    }
    expect(f.sent).toEqual([]);
    expect((await f.settings.view()).uses[0]?.state).toBe("waiting");
    const reoffered = f.cards.at(-1);
    expect(reoffered?.id).toBe(first.id);
    expect(reoffered?.actions).not.toEqual(first.actions);
    expect((await review()).offeredCard).toBe(first.id);
    expect(f.cards.at(-1)?.actions).toEqual(reoffered?.actions);

    f.confirmation(true);
    await f.click(SECRETS_WORDS.once, first);
    expect(f.confirms()).toBe(1);
    expect(f.sent).toEqual([]);
    await f.click(SECRETS_WORDS.once, reoffered);
    expect(f.confirms()).toBe(2);
    expect(f.sent).toEqual([`Bearer ${TOKEN}`]);
    expect((await f.settings.view()).uses[0]?.state).toBe("completed");
  });

  it("only the exact host offer plus fresh confirmation sends a brokered request, with no raw result in views", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const receipt = await f.request("planning-read");
    expect(receipt.state).toBe("waiting");
    expect(f.sent).toEqual([]);
    expect(f.cards.at(-1)?.body).toContain("www.googleapis.com");
    expect(f.cards.at(-1)?.body).not.toContain(TOKEN);
    await f.settings.decide("forged-allow");
    expect(f.confirms()).toBe(0);
    f.confirmation(false);
    await f.click(SECRETS_WORDS.once);
    expect(f.sent).toEqual([]);
    expect((await f.settings.view()).uses[0]?.state).toBe("waiting");
    await f.settings.action({ kind: "review-use", request: receipt.request });
    f.confirmation(true);
    const offer = f.cards.at(-1);
    await Promise.all([f.click(SECRETS_WORDS.once, offer), f.click(SECRETS_WORDS.once, offer)]);
    expect(f.sent).toEqual([`Bearer ${TOKEN}`]);
    expect((await f.settings.view()).uses[0]?.state).toBe("completed");
    const response = await f.settings.takeBrokerResult(receipt.request);
    expect(await (response as Response).json()).toEqual({ items: [{ summary: "Planning" }] });
    expect(await f.settings.takeBrokerResult(receipt.request)).toBeUndefined();
    const exposed = JSON.stringify(await f.settings.view()) + (await f.settings.exportHistory());
    expect(exposed).not.toContain(TOKEN);
    expect(exposed).not.toContain('"summary":"Planning"');
  });

  it("a service's use keeps a card of its own beside the crew's shared card", async () => {
    // INF-10968's plan, part 1: crew uses that wait together share one card; a
    // use no task asked for keeps its own card and its own end.
    const f = fixture();
    await f.settings.put(INPUT);
    const cwd = await realpath(f.dir);
    const crew = (task: string) =>
      f.settings.commandFor({ task }).inject({
        id: "planning-check",
        reason: "Check the approved planning key",
        cwd,
        argv: ["/bin/sh", "-c", "exit 0"],
        env: { SERVICE_TOKEN: "calendar" },
      });
    const a = await crew("task-a");
    const service = await f.request("planning-read");
    const b = await crew("task-b");
    const up = new Set(f.cards.map((card) => card.id).filter((id) => !f.withdrawn.includes(id)));
    expect([...up].sort()).toEqual(
      [`card-secrets-use-${a.request}`, `card-secrets-use-${service.request}`].sort(),
    );
    expect(f.cards.at(-1)?.body).toContain(TASK_TITLES["task-b"]);
    expect(b.state).toBe("waiting");
  });

  // docs/secrets.md, "A waiting ask": a new ask revises the same task's row only
  // for the same program, and a service's use is no program run.
  it("a task's program run leaves the same task's waiting service use as it was", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const service = await f.request("planning-read", "task-a");
    const run = await f.settings.commandFor({ task: "task-a" }).inject({
      id: "planning-check",
      reason: "Check the approved planning key",
      cwd: await realpath(f.dir),
      argv: ["/bin/sh", "-c", "exit 0"],
      env: { SERVICE_TOKEN: INPUT.ref },
    });
    expect(run.state).toBe("waiting");
    expect(f.withdrawn).toEqual([]);
    expect(f.ended).toEqual([]);
    expect(f.cards.map((card) => card.id)).toEqual([
      `card-secrets-use-${service.request}`,
      `card-secrets-use-${run.request}`,
    ]);
  });

  it("keeps bounded access visible and ends it without a new confirmation", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    await f.request("bounded-read");
    await f.click(SECRETS_WORDS.short);
    const permission = (await f.settings.view()).reads[0];
    expect(permission?.remaining).toBe(SHORT_READ_USES - 1);
    if (!permission) throw new Error("No bounded read permission.");
    await f.settings.action({ kind: "end-read", id: permission.id });
    expect((await f.settings.view()).reads).toEqual([]);
    expect((await f.request("after-end")).state).toBe("waiting");
    expect(f.confirms()).toBe(1);
  });

  it("namespaces command intent IDs by task without making the task a grant", async () => {
    // INF-30 retains task-scoped idempotency; INF-1093 gives task labels no secret authority.
    const f = fixture();
    await f.settings.put(INPUT);
    const cwd = await realpath(f.dir);
    const script = join(cwd, "check-planning.sh");
    await writeFile(script, 'test -n "$SERVICE_TOKEN"\n');
    const input = {
      id: "planning-check",
      reason: "Check the approved planning key",
      cwd,
      argv: ["/bin/sh", script],
      env: { SERVICE_TOKEN: "calendar" },
    };
    const a = f.settings.commandFor({ task: "task-a" });
    const b = f.settings.commandFor({ task: "task-b" });
    const first = await a.inject(input);
    const second = await b.inject({ ...input, reason: "Check for another planning task" });
    expect(first.state).toBe("waiting");
    expect(second.state).toBe("waiting");
    expect(second.request).not.toBe(first.request);
    expect(await a.inject(input)).toEqual(first);
    await expect(a.inject({ ...input, reason: "A different request" })).rejects.toThrow(
      "different operation",
    );
    await expect(a.inject({ ...input, id: "" })).rejects.toThrow("Invalid injection request");
    expect(f.confirms()).toBe(0);
    expect(f.ended).toEqual([]);
    await a.cancel(first.request);
    await b.cancel(second.request);
  });

  it("names the task that last used each secret, across a restart", async () => {
    // INF-1690 piece 1 (the captain's direction B): each row on the Secrets
    // page says which task used the secret and when.
    const f = fixture();
    await f.settings.put(INPUT);
    expect((await f.settings.view()).entries[0]).toMatchObject({ lastRequest: null });
    expect((await f.settings.view()).entries[0]).not.toHaveProperty("lastTask");
    const cwd = await realpath(f.dir);
    const script = join(cwd, "check-planning.sh");
    await writeFile(script, 'test -n "$SERVICE_TOKEN"\n');
    const check = async (task: string) => {
      const asked = await f.settings.commandFor({ task }).inject({
        id: `planning-check-${task}`,
        reason: "Check the approved planning key",
        cwd,
        argv: ["/bin/sh", script],
        env: { SERVICE_TOKEN: "calendar" },
      });
      expect(asked.state).toBe("waiting");
      await f.click(SECRETS_WORDS.once);
      await vi.waitFor(async () =>
        expect(
          (await f.settings.view()).uses.find((one) => one.request === asked.request)?.state,
        ).toBe("completed"),
      );
    };
    const brokered = async (id: string, task?: string) => {
      const asked = await f.request(id, task);
      await f.click(SECRETS_WORDS.once);
      await f.settings.takeBrokerResult(asked.request);
    };
    await check("task-a");
    expect((await f.settings.view()).entries[0]).toMatchObject({
      lastRequest: 1000,
      lastTask: TASK_TITLES["task-a"],
    });
    // The history keeps the asking task, so a reopened home still names it.
    expect((await f.make().view()).entries[0]?.lastTask).toBe(TASK_TITLES["task-a"]);
    f.advance(1000);
    await brokered("brokered-for-b", "task-b");
    expect((await f.settings.view()).entries[0]).toMatchObject({
      lastRequest: 2000,
      lastTask: TASK_TITLES["task-b"],
    });
    // A use no task made, or one by a task the home no longer knows, names only when.
    f.advance(1000);
    await brokered("brokered-without-task");
    expect((await f.settings.view()).entries[0]).toMatchObject({ lastRequest: 3000 });
    expect((await f.settings.view()).entries[0]).not.toHaveProperty("lastTask");
    f.advance(1000);
    await check("task-gone");
    expect((await f.settings.view()).entries[0]).toMatchObject({ lastRequest: 4000 });
    expect((await f.settings.view()).entries[0]).not.toHaveProperty("lastTask");
  });

  it("says a secret was used only by a use that ran: a request refused, cancelled or waiting leaves the row as it was", async () => {
    // INF-13473's finding on a Windows PC: a task asked, Not now was pressed
    // and nothing ran, yet the row read "Used today by" that task. The row
    // names the newest use that gave the secret out; Use history keeps every
    // request with how it ended (docs/secrets.md, "Trusted controller").
    const f = fixture();
    await f.settings.put(INPUT);
    const row = async () => (await f.settings.view()).entries[0];

    const refused = await f.request("planning-refused", "task-a");
    expect((await row())?.lastRequest).toBeNull();
    await f.click(SECRETS_WORDS.deny);
    expect(await row()).toMatchObject({ lastRequest: null });
    expect(await row()).not.toHaveProperty("lastTask");

    f.advance(1000);
    const ran = await f.request("planning-ran", "task-b");
    await f.click(SECRETS_WORDS.once);
    await f.settings.takeBrokerResult(ran.request);
    expect(await row()).toMatchObject({ lastRequest: 2000, lastTask: TASK_TITLES["task-b"] });

    f.advance(1000);
    const refusedLater = await f.request("planning-refused-later", "task-a");
    await f.click(SECRETS_WORDS.deny);
    f.advance(1000);
    const cwd = await realpath(f.dir);
    const script = join(cwd, "check-planning.sh");
    await writeFile(script, 'test -n "$SERVICE_TOKEN"\n');
    const command = f.settings.commandFor({ task: "task-a" });
    const cancelled = await command.inject({
      id: "planning-cancelled",
      reason: "Check the approved planning key",
      cwd,
      argv: ["/bin/sh", script],
      env: { SERVICE_TOKEN: "calendar" },
    });
    expect(await row()).toMatchObject({ lastRequest: 2000, lastTask: TASK_TITLES["task-b"] });
    await command.cancel(cancelled.request);
    expect(await row()).toMatchObject({ lastRequest: 2000, lastTask: TASK_TITLES["task-b"] });
    // A reopened home reads the same use; a service's use names no task there.
    expect((await f.make().view()).entries[0]).toMatchObject({ lastRequest: 2000 });

    expect(
      (await f.settings.view()).history.map(({ request, state }) => ({ request, state })),
    ).toEqual([
      { request: refused.request, state: "denied" },
      { request: ran.request, state: "completed" },
      { request: refusedLater.request, state: "denied" },
      { request: cancelled.request, state: "cancelled" },
    ]);
  });

  it("after a restore on the same computer, lists each use once, newest last, and the row names the newest", async () => {
    // INF-14396: a backup carries this home's history, and a restore here
    // keeps the local journal and each secret's reference. The row read the
    // last listed use, and history listed the backup's copies after the live
    // ones, so a use that ran after the restore lost to an older recovered
    // copy (docs/secrets.md, "Trusted controller").
    // INF-14407: Use history listed each earlier use twice, the recovered
    // copy last, which the page shows first; it lists each use once, by the
    // request it was asked under, in date order (docs/secrets.md, "History").
    const { f, settings, use, listed } = withBackups();
    const row = async () => (await settings.view()).entries[0];
    await settings.put(INPUT);
    const earlier = await use("planning-before-backup", "task-a");
    expect(await row()).toMatchObject({ lastRequest: 1000, lastTask: TASK_TITLES["task-a"] });
    expect((await settings.action({ kind: "backup-recovery" })).message).toBe(
      SECRETS_RECOVERY_WORDS.save.saved,
    );
    f.advance(1000);
    expect((await settings.action({ kind: "restore-recovery" })).message).toBe(
      SECRETS_RECOVERY_WORDS.restore.restored,
    );
    // The backup's copy is the use this home's journal holds: listed once, as this home's own.
    expect(await listed()).toEqual([[earlier, 1000, false]]);
    expect(await row()).toMatchObject({ lastRequest: 1000, lastTask: TASK_TITLES["task-a"] });

    f.advance(1000);
    const later = await use("planning-after-restore", "task-b");
    expect(await row()).toMatchObject({ lastRequest: 3000, lastTask: TASK_TITLES["task-b"] });
    expect(await listed()).toEqual([
      [earlier, 1000, false],
      [later, 3000, false],
    ]);
  });

  it("after a restore of a backup whose uses this home deleted, lists the recovered use among its own by date", async () => {
    // INF-14407: history listed recovered uses after this home's own
    // whatever their dates, so the page showed an older recovered use above
    // a newer one. A recovered use the home no longer holds stays, labeled
    // recovered, in date order (docs/secrets.md, "History").
    const { f, settings, use, listed } = withBackups();
    await settings.put(INPUT);
    const earlier = await use("planning-before-backup", "task-a");
    expect((await settings.action({ kind: "backup-recovery" })).message).toBe(
      SECRETS_RECOVERY_WORDS.save.saved,
    );
    await f.answer(
      SECRET_QUESTION_WORDS.deleteHistory,
      (await settings.action({ kind: "delete-history" })).question,
      settings,
    );
    expect(await listed()).toEqual([]);
    f.advance(1000);
    expect((await settings.action({ kind: "restore-recovery" })).message).toBe(
      SECRETS_RECOVERY_WORDS.restore.restored,
    );
    f.advance(1000);
    const later = await use("planning-after-restore", "task-b");
    expect(await listed()).toEqual([
      [expect.stringMatching(new RegExp(`^recovered:.+:${earlier}$`)), 1000, true],
      [later, 3000, false],
    ]);
  });

  it("delivers one terminal receipt to each waiting requester, never the broker's value or result", async () => {
    // INF-30: an Ask releases the command channel and the outcome resumes its task through the inbox.
    const f = fixture();
    await f.settings.put(INPUT);
    const receipt = await f.request("shared-planning-read", "task-a");
    await f.request("shared-planning-read", "task-b");
    expect(f.ended).toEqual([]);
    f.confirmation(false);
    await f.click(SECRETS_WORDS.once);
    expect(f.ended).toEqual([]);
    f.confirmation(true);
    await f.click(SECRETS_WORDS.once);
    expect(f.ended).toEqual([
      { task: "task-a", receipt: { request: receipt.request, state: "completed" } },
      { task: "task-b", receipt: { request: receipt.request, state: "completed" } },
    ]);
    expect(f.withdrawn).toContain(`card-secrets-use-${receipt.request}`);
    expect(f.settings.commandFor({ task: "task-a" }).receipts()).toHaveLength(1);
    await f.request("shared-planning-read", "task-a");
    expect(f.ended).toHaveLength(2);
    expect(f.sent).toHaveLength(1);
  });

  it("withdraws a cancelled use and refuses its old offer without waking the cancelling caller", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const receipt = await f.request("cancel-planning-read", "task-a");
    const offer = f.cards.at(-1);
    const command = f.settings.commandFor({ task: "task-a" });
    expect((await command.cancel(receipt.request))?.state).toBe("cancelled");
    expect(f.ended).toEqual([]);
    expect(f.withdrawn).toContain(`card-secrets-use-${receipt.request}`);
    await f.click(SECRETS_WORDS.once, offer);
    expect(f.confirms()).toBe(0);
    expect(f.sent).toEqual([]);
    // A pass left live would answer that the request is gone; the late press leaves the line as the save left it.
    expect((await f.settings.view()).message).toBe(SECRETS_WORDS.saved);
  });

  it("clears a refused confirmation notice when the reoffered card completes the use", async () => {
    // INF-1109 app capture: the request completed but Settings still said it was waiting.
    const f = fixture();
    await f.settings.put(INPUT);
    await f.request("reoffered-use");
    f.confirmation(false);
    await f.click(SECRETS_WORDS.once);
    expect((await f.settings.view()).message).not.toBeNull();
    f.confirmation(true);
    await f.click(SECRETS_WORDS.once);
    const view = await f.settings.view();
    expect(view.uses[0]?.state).toBe("completed");
    expect(view.message).toBeNull();
    expect(view.offeredCard).toBeNull();
  });

  // docs/secrets.md, "Saved decisions": Only this time is drawn last, where the
  // footer draws a card's one default answer.
  it("a use card's one default answer is Only this time", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    await f.request("default-answer");
    const defaults = f.cards.at(-1)?.actions.filter((action) => action.default);
    expect(defaults?.map((action) => action.label)).toEqual([SECRETS_WORDS.once]);
  });

  // docs/secrets.md, "A waiting ask": a window reads which use a card is from the
  // approvals' `card` field, so it must hear of a use once its card is up.
  it("tells the windows of a waiting use after its card is drawn", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    await f.request("told-with-its-card");
    expect(f.cards).toHaveLength(1);
    expect(f.toldOfCards()).toBe(1);
  });

  // docs/secrets.md, "From a window on another computer": a window reads the
  // page again when it hears of a change, and every window shows the status.
  it("tells the windows once a question is answered, Keep included", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    await f.settings.action({ kind: "forget", ref: INPUT.ref });
    const changes = f.changes();
    await f.answer(SECRET_QUESTION_WORDS.keepSecret);
    expect(f.changes()).toBeGreaterThan(changes);
  });

  // docs/secrets.md, "Trusted controller": a failed or unavailable
  // confirmation's status stays the body's first line.
  it("a one-use card comes back after a refused confirmation with a line that says so", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    await f.request("refused-confirmation");
    const first = f.cards.at(-1);
    expect(first?.body).not.toContain(SECRET_APPROVAL_CARD_WORDS.unconfirmed);
    f.confirmation(false);
    await f.click(SECRETS_WORDS.once);
    const again = f.cards.at(-1);
    expect(again?.id).toBe(first?.id);
    expect(again?.body).toContain(SECRET_APPROVAL_CARD_WORDS.unconfirmed);
  });

  // Intent: INF-1690's accepted plan, "Only from the approval card": Settings
  // can remove a saved decision but never add or change one, whatever it sends.
  it("adds no decision from Settings: only a removal is offered, and nothing else is saved", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    const rules = [
      {
        id: "no-calendar",
        effect: "never" as const,
        secret: "calendar",
        note: "Keep this account private",
      },
    ];
    const cards = f.cards.length;
    const view = await f.settings.action({ kind: "save-rules", rules });
    expect(view.message).toBe(SAVED_DECISION_WORDS.onlyRemove);
    expect(f.cards).toHaveLength(cards);
    expect(view.rules).toEqual([]);
    expect(f.confirms()).toBe(0);
    expect((await f.request("forbidden-read")).state).toBe("waiting");
    expect(f.sent).toEqual([]);
  });

  // Intent: INF-1690's accepted plan, the captain's answer on how a saved
  // decision is made: "Only from the approval card: Always allow this run [...].
  // The page lists saved decisions with Remove and has no editor." INF-4088
  // removed the other half, Don't allow and stop asking.
  async function deployRun(f: ReturnType<typeof fixture>) {
    await f.settings.put({
      ...INPUT,
      ref: "website-staging",
      label: "Website deployment",
      environment: "Staging",
    });
    const cwd = await realpath(f.dir);
    const script = join(cwd, "deploy.sh");
    await writeFile(script, 'test -n "$DEPLOY_TOKEN"\n');
    const command = f.settings.commandFor({ task: "deploy-task" });
    const run = (id: string, args: string[] = []) =>
      command.inject({
        id,
        reason: "Deploy the website to staging and check it",
        cwd,
        argv: ["/bin/sh", script, ...args],
        env: { DEPLOY_TOKEN: "website-staging" },
      });
    return { run, cwd };
  }
  const STAGING = SECRET_APPROVAL_CARD_WORDS.titleProgram(["Website deployment"], SH);

  // Intent: INF-15946's plan, part 1, from the captain's ask for "a setting
  // that makes a secret never ask the user for approval (always allow for any
  // usage from within infinitary)": the card's Always allow runs the shown use
  // and sets its secret to Always allowed under the card's one confirmation,
  // saving no exact-run decision, so any later run uses it with no card until
  // it is switched off on its row; decisions saved before keep their Remove.
  it("Always allow runs the shown use now and sets its secret to Always allowed, under one confirmation", async () => {
    const f = fixture();
    const { run, cwd } = await deployRun(f);
    const first = await run("deploy-1", ["--staging"]);
    expect(first.state).toBe("waiting");
    const card = f.cards.at(-1);
    expect(card?.title).toBe(STAGING);
    // INF-4087's answer 5: refusal first. The default comes first here and the
    // footer draws it last, so the card reads Not now, Always allow, Allow for
    // this task, Only this time (INF-7339's plan, piece 4).
    expect(card?.actions.map((action) => action.label)).toEqual([
      SECRETS_WORDS.once,
      SECRETS_WORDS.deny,
      SECRETS_WORDS.always,
      SECRETS_WORDS.task,
    ]);
    expect(card?.actions.map((action) => action.variant)).toEqual([
      "primary",
      "ghost",
      "ghost",
      "ghost",
    ]);
    expect(card?.body).toContain(SECRET_APPROVAL_CARD_WORDS.reason("Deploy the site"));
    expect(card?.body).toContain(SECRET_APPROVAL_CARD_WORDS.always);
    // The checked program's own path (the captain's review answer), not the request's word.
    const run1 = `${await realpath("/bin/sh")} deploy.sh --staging`;
    expect(card?.body).toContain(run1);
    expect(card?.body).toContain(cwd);

    const before = f.confirms();
    await f.click(SECRETS_WORDS.always);
    expect(f.confirms()).toBe(before + 1);
    await vi.waitFor(async () =>
      expect(
        (await f.settings.view()).uses.find((one) => one.request === first.request)?.state,
      ).toBe("completed"),
    );
    const view = await f.settings.view();
    expect(view.message).toBe(SECRET_APPROVAL_CARD_WORDS.allowed);
    expect(view.rules).toEqual([]);
    expect(view.alwaysAllowed).toEqual(["website-staging"]);

    // The same run and a different one both run with no card and no confirmation.
    const cards = f.cards.length;
    for (const [id, args] of [
      ["deploy-2", ["--staging"]],
      ["deploy-3", ["--production"]],
    ] as const) {
      const again = await run(id, [...args]);
      await vi.waitFor(async () =>
        expect(
          (await f.settings.view()).uses.find((one) => one.request === again.request)?.state,
        ).toBe("completed"),
      );
      expect((await f.settings.view()).history.at(-1)).toMatchObject({
        request: again.request,
        bySetting: true,
      });
    }
    expect(f.cards).toHaveLength(cards);
    expect(f.confirms()).toBe(before + 1);

    // Switching it off asks on its row first; Keep changes nothing, and the answer confirms.
    const name = secretName(view.entries, "website-staging");
    const asked = (await f.settings.action({ kind: "always-off", ref: "website-staging" }))
      .question;
    expect(asked?.about).toEqual({ kind: "always", ref: "website-staging" });
    expect(asked?.title).toBe(m.settingsSecretsAlwaysOffTitle({ name }));
    expect(asked?.keep.label).toBe(m.settingsSecretsAlwaysOffKeep());
    await f.answer(m.settingsSecretsAlwaysOffKeep());
    expect((await f.settings.view()).alwaysAllowed).toEqual(["website-staging"]);
    expect(f.confirms()).toBe(before + 1);
    await f.settings.action({ kind: "always-off", ref: "website-staging" });
    const off = await f.answer(m.settingsSecretsAlwaysOffAnswer());
    expect(f.confirms()).toBe(before + 2);
    expect(off.alwaysAllowed ?? []).toEqual([]);
    expect(off.message).toBe(m.settingsSecretsAlwaysOffSaved({ name }));
    const asks = await run("deploy-4", ["--staging"]);
    expect(asks.state).toBe("waiting");

    // A decision an earlier build saved for this run keeps its Remove; its
    // question says what it removes, in the page's sentence, naming the run.
    await saveEarlierAllow(await f.owner(), asks.request, run1);
    const shown = await f.settings.view();
    const saved = shown.rules[0];
    if (!saved) throw new Error("No earlier decision saved");
    const removing = (await f.settings.action({ kind: "save-rules", rules: [] })).question;
    expect(removing?.about).toEqual({ kind: "rule", rule: saved.id });
    expect(removing?.title).toBe(SAVED_DECISION_WORDS.removeTitle);
    expect(removing?.lines).toContain(
      decisionWords(saved, secretName(shown.entries, saved.secret)),
    );
    expect(removing?.lines[0]).toContain(`to ${run1}.`);
    await f.answer(SAVED_DECISION_WORDS.removeConfirm);
    expect((await f.settings.view()).rules).toEqual([]);
    expect((await run("deploy-5", ["--staging"])).state).toBe("waiting");
  });

  // Review of INF-1690 piece 2: the decision was saved only after the run ended,
  // by when its confirmation could have expired. A run that outlasts it keeps
  // the setting (INF-15946's plan, part 1: Always allow sets it).
  it("Always allow sets the secret once the run starts, however long the run takes", async () => {
    const f = fixture();
    const { cwd } = await deployRun(f);
    const release = join(cwd, "release");
    const script = join(cwd, "long.sh");
    await writeFile(script, `while [ ! -e "${release}" ]; do sleep 0.05; done\n`);
    // The script loops until the release exists, so write it whatever happened.
    try {
      const long = await f.settings.commandFor({ task: "deploy-task" }).inject({
        id: "deploy-long",
        reason: "Deploy the website to staging and wait for it",
        cwd,
        argv: ["/bin/sh", script],
        env: { DEPLOY_TOKEN: "website-staging" },
      });
      await f.click(SECRETS_WORDS.always);
      const running = await f.settings.view();
      expect(running.uses.find((one) => one.request === long.request)?.state).toBe("executing");
      expect(running.message).toBe(SECRET_APPROVAL_CARD_WORDS.allowed);
      expect(running.alwaysAllowed).toEqual(["website-staging"]);
      f.advance(SECRET_REQUEST_LIFETIME_MS * 2);
      await writeFile(release, "");
      await vi.waitFor(async () =>
        expect(
          (await f.settings.view()).uses.find((one) => one.request === long.request)?.state,
        ).toBe("completed"),
      );
      expect((await f.settings.view()).alwaysAllowed).toEqual(["website-staging"]);
    } finally {
      await writeFile(release, "");
    }
  });

  it("Always allow sets nothing and runs nothing when confirmation fails", async () => {
    const f = fixture();
    const { run } = await deployRun(f);
    const first = await run("deploy-1", ["--staging"]);
    f.confirmation(false);
    await f.click(SECRETS_WORDS.always);
    const view = await f.settings.view();
    expect(view.uses.find((one) => one.request === first.request)?.state).toBe("waiting");
    expect(view.rules).toEqual([]);
    expect(view.alwaysAllowed ?? []).toEqual([]);
    // The same card comes back, saying nothing was accepted.
    expect(f.cards.at(-1)?.title).toBe(STAGING);
  });

  // Intent: INF-4088's accepted plan, the captain: the "Stop asking" card after
  // Don't allow "is totally unnecessary". Don't allow only refuses this use.
  it("Don't allow ends the use, raises no other card and saves nothing, so the next run asks again", async () => {
    const f = fixture();
    const { run } = await deployRun(f);
    const first = await run("deploy-1", ["--staging"]);
    const before = f.confirms();
    await f.click(SECRETS_WORDS.deny);
    expect(f.confirms()).toBe(before);
    const view = await f.settings.view();
    expect(view.uses.find((one) => one.request === first.request)?.state).toBe("denied");
    expect(view.rules).toEqual([]);
    const cards = f.cards.length;
    expect(f.cards.at(-1)?.title).toBe(STAGING);
    expect((await run("deploy-2", ["--staging"])).state).toBe("waiting");
    expect(f.cards).toHaveLength(cards + 1);
    expect(f.cards.at(-1)?.title).toBe(STAGING);
  });

  // Intent: INF-4088's accepted plan, the captain's answer on Never decisions a
  // computer already saved: "Keep them. Each keeps refusing its secret, and
  // Settings → Secrets lists it with Remove."
  it("a Never decision saved earlier still refuses its secret, and Settings removes it with Remove", async () => {
    const f = fixture();
    const { run } = await deployRun(f);
    const owner = await f.owner();
    const proposal = owner.proposeAuthority({
      rules: [{ id: "never-staging", effect: "never", secret: "website-staging" }],
      devices: owner.authority()?.devices ?? [],
    });
    if (!proposal) throw new Error("no authority");
    const proof = await owner.confirmAuthority(proposal.digest, 1000 + 300_000, "Save rule");
    expect(await owner.saveAuthority(proposal.authority, proof)).toBe("stored");

    const shown = await f.settings.view();
    expect(shown.rules).toMatchObject([{ effect: "never", secret: "website-staging" }]);
    const cards = f.cards.length;
    expect((await run("deploy-1", ["--production"])).state).toBe("denied");
    expect(f.cards).toHaveLength(cards);

    const saved = shown.rules[0];
    if (!saved) throw new Error("no saved decision");
    const removing = (await f.settings.action({ kind: "save-rules", rules: [] })).question;
    expect(f.cards).toHaveLength(cards);
    expect(removing?.title).toBe(SAVED_DECISION_WORDS.removeTitle);
    expect(removing?.lines).toContain(
      decisionWords(saved, secretName(shown.entries, saved.secret)),
    );
    await f.answer(SAVED_DECISION_WORDS.removeConfirm, removing);
    expect((await f.settings.view()).rules).toEqual([]);
    expect((await run("deploy-2", ["--production"])).state).toBe("waiting");
  });

  it("keeps lock state honest and does not save a replacement into locked custody", async () => {
    const f = fixture();
    const original = (await f.settings.put(INPUT)).entries[0];
    if (!original) throw new Error("No entry to replace.");
    f.custody.state = "locked";
    const view = await f.settings.put({
      ...INPUT,
      expectedVersion: original.version,
      expectedRevision: original.revision,
      value: "must-not-replace",
    });
    expect(view.availability).toBe("locked");
    expect(view.entries[0]?.version).toBe(1);
    expect(view.message).toBe(SECRETS_WORDS.unavailable);
    f.custody.state = "open";
    expect((await f.settings.view()).availability).toBe("available");
  });

  // Intent: outside request #1637 - Secrets opened while the store was locked,
  // as after a restart with automatic login, reads its secrets once the store
  // is unlocked elsewhere, with no Unlock, window start or Secrets change between.
  it("reads a store that opened locked again once it is unlocked elsewhere", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    f.custody.state = "locked";
    const restarted = f.make();
    expect((await restarted.view()).availability).toBe("locked");
    expect((await restarted.view()).availability).toBe("locked");
    f.custody.state = "open";
    const view = await restarted.view();
    expect(view.availability).toBe("available");
    expect(view.entries.map((entry) => entry.label)).toEqual([INPUT.label]);
  });

  // Intent: outside request #1637, from the review of its fix: on a computer
  // with no screen whose keyring is unlocked over SSH after a restart, the
  // crew's commands, an app service's uses and the other Secrets readers read
  // the store again once it is unlocked elsewhere, with no Settings read
  // between. Each reader is the first to open the restarted controller's
  // store, so no other reader's opening stands in for its own.
  describe("a reader that opened a locked store reads it again once it is unlocked elsewhere", () => {
    /** A real script's run that reads the kept secret, and the kept secret's row. */
    async function work(f: ReturnType<typeof fixture>) {
      const cwd = await realpath(f.dir);
      const script = join(cwd, "check-planning.sh");
      await writeFile(script, 'test -n "$SERVICE_TOKEN"\n');
      const [kept] = (await f.settings.view()).entries;
      if (!kept) throw new Error("Secrets kept no secret.");
      return {
        f,
        run: { cwd, argv: ["/bin/sh", script], env: { SERVICE_TOKEN: INPUT.ref } },
        row: { ref: kept.ref, version: kept.version, revision: kept.revision },
      };
    }
    type Work = Awaited<ReturnType<typeof work>>;
    type Reading = (settings: SecretsSettings, w: Work) => Promise<void>;
    const crew = (settings: SecretsSettings) => settings.commandFor({ task: "task-a" });
    const use = (id: string) => ({
      id,
      reason: "Read my next planning meeting",
      broker: "calendar",
      input: {},
    });
    const fromAMac = (settings: SecretsSettings, w: Work) =>
      asAView(() => settings.pairedCopy(w.row), {
        view: "paired-mac",
        changes: [PAIRED_SECRET_COPY],
      });
    const READERS: [string, { locked: Reading; unlocked: Reading }][] = [
      [
        "the crew's list",
        {
          locked: async (s) => expect(await crew(s).list()).toEqual([]),
          unlocked: async (s) =>
            expect((await crew(s).list()).map((one) => one.label)).toEqual([INPUT.label]),
        },
      ],
      [
        "the crew's check",
        {
          locked: async (s, w) =>
            expect(await crew(s).check(w.run)).toEqual({ problem: "unavailable" }),
          unlocked: async (s, w) =>
            expect(await crew(s).check(w.run)).toMatchObject({ decision: "ask" }),
        },
      ],
      [
        "the crew's inject",
        {
          locked: async (s, w) =>
            expect(
              (await crew(s).inject({ ...w.run, id: "before", reason: "Check the planning key" }))
                .state,
            ).toBe("unavailable"),
          unlocked: async (s, w) =>
            expect(
              (await crew(s).inject({ ...w.run, id: "after", reason: "Check the planning key" }))
                .state,
            ).toBe("waiting"),
        },
      ],
      [
        "an app service's broker",
        {
          locked: async (s) => expect((await s.broker(use("before"))).state).toBe("unavailable"),
          unlocked: async (s) => expect((await s.broker(use("after"))).state).toBe("waiting"),
        },
      ],
      [
        "an app service's use",
        {
          locked: async (s) =>
            expect(await s.use(use("before"))).toEqual({ state: "unavailable", why: "locked" }),
          unlocked: async (s, w) => {
            const raised = w.f.cards.length;
            const using = s.use(use("after"));
            await vi.waitFor(() => expect(w.f.cards).toHaveLength(raised + 1));
            await w.f.click(SECRETS_WORDS.once, w.f.cards.at(-1), s);
            expect(await using).toMatchObject({ state: "completed" });
          },
        },
      ],
      [
        "a rehearsal of a run",
        {
          locked: async (s, w) => expect(await s.rehearse(w.run)).toBeNull(),
          unlocked: async (s, w) =>
            expect(await s.rehearse(w.run)).toMatchObject({ effect: "ask" }),
        },
      ],
      [
        "exporting the history",
        {
          locked: async (s) => expect(await s.exportHistory()).toBeUndefined(),
          unlocked: async (s) => expect(await s.exportHistory()).toBeTypeOf("string"),
        },
      ],
      [
        "a paired Mac's copy",
        {
          locked: async (s, w) => expect(await fromAMac(s, w)).toEqual({ state: "unavailable" }),
          // An open store refuses a copy to a Mac it holds no approving key for.
          unlocked: async (s, w) => expect(await fromAMac(s, w)).toEqual({ state: "refused" }),
        },
      ],
    ];
    it.each(READERS)("%s", async (_name, reader) => {
      const f = fixture();
      await f.settings.put(INPUT);
      const w = await work(f);
      f.custody.state = "locked";
      const restarted = f.make();
      await reader.locked(restarted, w);
      f.custody.state = "open";
      await reader.unlocked(restarted, w);
    });
  });

  // INF-17628: a connection told "locked, or a key is no longer there" when
  // neither was so. An app service's use says which: a secret no longer kept
  // reads as gone, never as a lock.
  it("says an app service's use found its secret gone, apart from a lock", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    await (await f.owner()).forgetSecret(INPUT.ref);
    expect(
      await f.settings.use({
        id: "after-forget",
        reason: "Read my next planning meeting",
        broker: "calendar",
        input: {},
      }),
    ).toEqual({ state: "unavailable", why: "gone" });
  });

  it("leaves history until an explicit delete and makes old approval cards inert after restart", async () => {
    const f = fixture();
    await f.settings.put(INPUT);
    await f.request("waiting-at-quit");
    const previousCard = f.cards.at(-1);
    const reopened = f.make();
    let view = await reopened.view();
    expect(view.history[0]?.state).toBe("invalidated");
    expect(view.historyBytes).toBeGreaterThan(0);
    await f.click(SECRETS_WORDS.once, previousCard, reopened);
    expect(f.sent).toEqual([]);
    expect(f.confirms()).toBe(0);
    const exported = await reopened.exportHistory();
    expect(exported).toContain("waiting-at-quit");
    await reopened.action({ kind: "delete-history" });
    expect((await reopened.view()).history).toHaveLength(1);
    await f.answer(SECRET_QUESTION_WORDS.deleteHistory, undefined, reopened);
    view = await reopened.view();
    expect(view.history).toEqual([]);
  });
});

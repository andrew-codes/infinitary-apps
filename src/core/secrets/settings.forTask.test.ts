import { realpathSync } from "node:fs";
import { chmod, copyFile, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Card } from "@shared/cards";
import { SECRET_APPROVAL_CARD_WORDS, SECRETS_WORDS } from "@shared/secrets";
import { describe, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { asAView } from "../askedFromAView";
import type { SecretChangeElsewhere } from "./fromAWindow";
import { ProtectedSecrets } from "./protected";
import type { RecoveryFiles } from "./recoveryArchive";
import { SECRET_REQUEST_LIFETIME_MS } from "./requests";
import { SecretsSettings } from "./settings";

// A `/bin/sh` script runs the real file behind /bin/sh (dash on Debian and
// Ubuntu), and Settings names the program whose card granted an allowance.
const SH = basename(realpathSync("/bin/sh"));
// Another real program than /bin/sh on macOS and on Debian and Ubuntu.
const BASH = "/bin/bash";

// Intent: INF-7339's approved plan, piece 4, with the captain's answers: a
// Secrets ask waits for the captain instead of ending after five minutes; a
// new ask from the same task for the same secret revises the waiting card in
// place; Allow for this task, held until the task closes, the secret is
// replaced or the person ends it in Settings, never for a secret set to ask
// every time, runs the script in place so its imports work. Since INF-17050,
// the captain's choice after a restart asked again for the same secret, it
// is saved on disk and holds through restarts. Since INF-15946's approved plan, part 2, which the captain
// asked for, it lets any program in that task use the secrets it allowed,
// not only the program that first ran. Custody and confirmation are
// disposable stand-ins; every program is a real one this computer runs.

type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;

const TASK = "release-task";
const OTHER = "other-task";

function fixture() {
  const custody = disposableCustody();
  const dir = scratchDir("secrets-for-task-");
  const cards: Raised[] = [];
  const withdrawn: string[] = [];
  const reasons = new Map<string, string | undefined>();
  const closed: string[] = [];
  const closes: { task: string; at: number }[] = [];
  const elsewhere: SecretChangeElsewhere[] = [];
  let now = 1000;
  let confirms = 0;
  let changes = 0;
  let duringConfirm: (() => Promise<void>) | undefined;
  let backup: RecoveryFiles | undefined;
  const make = () =>
    new SecretsSettings({
      recovery: {
        chooseSave: async () => async (files) => {
          backup = { archive: Buffer.from(files.archive), key: Buffer.from(files.key) };
          return "saved";
        },
        chooseRestore: async () => {
          if (!backup) throw new Error("No fixture archive.");
          return { archive: Buffer.from(backup.archive), key: Buffer.from(backup.key) };
        },
      },
      open: (initialize) =>
        ProtectedSecrets.open({
          dir,
          custody,
          initialize,
          environment: () => ({}),
          now: () => now,
          authentication: {
            available: async () => true,
            confirm: async () => {
              confirms += 1;
              const during = duringConfirm;
              duringConfirm = undefined;
              await during?.();
              return true;
            },
          },
        }),
      raise: (card) => {
        cards.push(card);
      },
      withdraw: (id, reason) => {
        withdrawn.push(id);
        reasons.set(id, reason);
      },
      changed: () => {
        changes += 1;
      },
      changedElsewhere: (change) => {
        elsewhere.push(change);
      },
      taskOpen: (task) => !closed.includes(task),
      taskClosedSince: (task, since) =>
        closes.some((close) => close.task === task && close.at >= since),
      taskTitle: (task) => (task === TASK ? "Upload the release build" : task),
      now: () => now,
    });
  let settings = make();
  const put = (ref: string, version = 0, revision: string | null = null) =>
    settings.put({
      ref,
      label: ref === "release-key" ? "Release key" : "Other key",
      value: `invented-${ref}-${version}`,
      expectedVersion: version,
      expectedRevision: revision,
      environment: "",
    });
  const click = async (label: string, card = cards.at(-1)) => {
    const effect = card?.actions.find((action) => action.label === label)?.effect;
    if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
      throw new Error(`No trusted action labelled ${label}.`);
    await settings.decide(effect.arg);
  };
  const state = async (request: string) =>
    (await settings.view()).uses.find((use) => use.request === request)?.state ??
    (await settings.view()).history.find((item) => item.request === request)?.state;
  const settled = (request: string) =>
    vi.waitFor(async () => expect(["completed", "failed"]).toContain(await state(request)));
  return {
    custody,
    savedTaskUses: join(dir, "task-uses.json"),
    /** Closes the task in the record and opens it again, as a container that gets a new part is. */
    closeAndReopen: (task: string) => {
      closes.push({ task, at: now });
    },
    get settings() {
      return settings;
    },
    restart: () => {
      settings = make();
    },
    cards,
    withdrawn,
    reasons,
    closed,
    elsewhere,
    put,
    click,
    state,
    settled,
    confirms: () => confirms,
    changes: () => changes,
    /** Runs once while the next confirmation prompt is up, as the captain's other window would. */
    whileConfirming: (act: () => Promise<void>) => {
      duringConfirm = act;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

/** A working folder with a script that loads a file beside it and leaves a mark when it ran. */
async function work() {
  const cwd = await realpath(scratchDir("secrets-for-task-work-"));
  await mkdir(join(cwd, "lib"));
  await writeFile(join(cwd, "lib", "helpers.sh"), "LOADED=yes\n");
  const script = (name: string) => join(cwd, name);
  const ran = join(cwd, "ran");
  // An exact run is copied before it runs (docs/secrets.md), so only a run in place finds lib/.
  await writeFile(script("upload.sh"), `test -n "$KEY" && echo "$*" >> "${ran}"\n`);
  await writeFile(
    script("check.sh"),
    `. "$(dirname "$0")/lib/helpers.sh"\ntest "$LOADED" = yes && test -n "$KEY" && echo "$*" >> "${ran}"\n`,
  );
  return {
    cwd,
    script,
    ran: async () => (await readFile(ran, "utf8").catch(() => "")).trim().split("\n"),
  };
}

function run(
  f: ReturnType<typeof fixture>,
  w: Awaited<ReturnType<typeof work>>,
  id: string,
  argv: string[],
  options: { task?: string; ref?: string; env?: Record<string, string> } = {},
) {
  return f.settings.commandFor({ task: options.task ?? TASK }).inject({
    id,
    reason: "Upload the signed build for review",
    cwd: w.cwd,
    argv,
    env: options.env ?? { KEY: options.ref ?? "release-key" },
  });
}

describe("a Secrets ask that waits for the captain", () => {
  it("can still be approved long after five minutes, and runs when no fact changed", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const asked = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh"), "--beta"]);
    expect(asked.state).toBe("waiting");
    f.advance(SECRET_REQUEST_LIFETIME_MS * 4);
    expect(await f.state(asked.request)).toBe("waiting");
    await f.click(SECRETS_WORDS.once);
    await f.settled(asked.request);
    expect(await f.state(asked.request)).toBe("completed");
  });

  it("runs nothing when the secret it would get was replaced while it waited, and the card says so", async () => {
    const f = fixture();
    const saved = await f.put("release-key");
    const w = await work();
    const asked = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh"), "--beta"]);
    const card = f.cards.at(-1);
    f.advance(SECRET_REQUEST_LIFETIME_MS * 4);
    const entry = saved.entries.find((one) => one.ref === "release-key");
    await f.put("release-key", entry?.version, entry?.revision);
    await f.click(SECRETS_WORDS.once, card);
    expect(await f.state(asked.request)).toBe("invalidated");
    // No fingerprint or password is asked for a run that cannot start.
    expect(f.confirms()).toBe(0);
    expect(f.reasons.get(card?.id ?? "")).toBe(SECRET_APPROVAL_CARD_WORDS.changed);
    expect(await w.ran()).toEqual([""]);
  });

  it("still runs after another secret is written or a decision for another secret is saved while it waited", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const asked = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh"), "--beta"]);
    const card = f.cards.at(-1);
    f.advance(SECRET_REQUEST_LIFETIME_MS * 4);
    // A sign-in renewing its token writes a secret of its own; the captain saves a rule for another one.
    await f.put("other-key");
    const owner = await f.settings.ready();
    if (!owner) throw new Error("Secrets did not open.");
    const proposal = owner.protected.proposeAuthority({
      rules: [{ id: "never-other", effect: "never", secret: "other-key" }],
      devices: owner.protected.authority()?.devices ?? [],
    });
    if (!proposal) throw new Error("No proposal.");
    const proof = await owner.protected.confirmAuthority(
      proposal.digest,
      SECRET_REQUEST_LIFETIME_MS * 10,
      "Save the Never rule",
    );
    expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");
    await f.click(SECRETS_WORDS.once, card);
    await f.settled(asked.request);
    expect(await f.state(asked.request)).toBe("completed");
    expect(await w.ran()).toEqual(["--beta"]);
  });

  it("a new ask from the same task for the same secret revises the waiting card in place", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const first = await run(f, w, "upload-1", ["/bin/sh", w.script("upload.sh"), "--beta"]);
    const card = f.cards.at(-1)?.id;
    const second = await run(f, w, "upload-2", ["/bin/sh", w.script("upload.sh"), "--final"]);
    expect(f.cards.at(-1)?.id).toBe(card);
    expect(f.cards.at(-1)?.body).toContain("--final");
    expect(await f.state(first.request)).toBe("cancelled");
    expect(f.withdrawn).not.toContain(card);
    // Another task's ask for the same secret joins that card as a row of its
    // own and revises nothing (INF-10968's plan, part 1).
    const third = await run(f, w, "upload-3", ["/bin/sh", w.script("upload.sh"), "--other"], {
      task: OTHER,
    });
    expect(f.cards.at(-1)?.id).toBe(card);
    expect(await f.state(second.request)).toBe("waiting");
    await f.click(SECRETS_WORDS.once, f.cards.at(-1));
    await f.settled(second.request);
    await f.settled(third.request);
    expect((await w.ran()).sort()).toEqual(["--final", "--other"]);
  });

  it("a card revised in place leaves when a recovery restore replaces protected storage", async () => {
    const f = fixture();
    await f.put("release-key");
    await f.settings.action({ kind: "backup-recovery" });
    const w = await work();
    await run(f, w, "upload-1", ["/bin/sh", w.script("upload.sh"), "--beta"]);
    const card = f.cards.at(-1)?.id;
    await run(f, w, "upload-2", ["/bin/sh", w.script("upload.sh"), "--final"]);
    expect(f.cards.at(-1)?.id).toBe(card);
    // The restore ends every waiting use first (`pauseForRecovery`), and that end takes the card down.
    await f.settings.action({ kind: "restore-recovery" });
    expect(f.withdrawn).toContain(card);
  });
});

describe("Allow for this task", () => {
  it("lets any program use the secret again in that task, with other arguments, another script or another program, in place", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const first = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh"), "--beta"]);
    expect(f.cards.at(-1)?.actions.map((action) => action.label)).toContain(SECRETS_WORDS.task);
    await f.click(SECRETS_WORDS.task);
    expect(f.confirms()).toBe(1);
    await f.settled(first.request);
    const cards = f.cards.length;
    const again = await run(f, w, "check", ["/bin/sh", w.script("check.sh"), "--other", "args"]);
    await f.settled(again.request);
    expect(await f.state(again.request)).toBe("completed");
    expect(basename(realpathSync(BASH))).not.toBe(SH);
    const other = await run(f, w, "bash", [BASH, w.script("check.sh"), "--bash"]);
    await f.settled(other.request);
    expect(await f.state(other.request)).toBe("completed");
    expect(f.cards).toHaveLength(cards);
    expect(f.confirms()).toBe(1);
    // Each script found the file beside it, so each ran where it is.
    expect(await w.ran()).toEqual(["--beta", "--other args", "--bash"]);
    const history = (await f.settings.view()).history;
    expect(history.find((item) => item.request === again.request)?.forTask).toBe(true);
    expect(history.find((item) => item.request === other.request)?.forTask).toBe(true);
    expect((await f.settings.view()).allowances).toMatchObject([
      { program: SH, secrets: ["release-key"], task: "Upload the release build" },
    ]);
  });

  // INF-15946 part 2: each run still passes every saved rule first, so a rule
  // saved after the press wins over the task's allowance on this computer.
  it("meets every saved rule first: an Ask saved later raises a card, a Never refuses", async () => {
    for (const effect of ["ask", "never"] as const) {
      const f = fixture();
      await f.put("release-key");
      const w = await work();
      const first = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh"), "--beta"]);
      await f.click(SECRETS_WORDS.task);
      await f.settled(first.request);
      const owner = await f.settings.ready();
      if (!owner) throw new Error("Secrets did not open.");
      const proposal = owner.protected.proposeAuthority({
        rules: [{ id: `${effect}-release`, effect, secret: "release-key" }],
        devices: owner.protected.authority()?.devices ?? [],
      });
      if (!proposal) throw new Error("No proposal.");
      const proof = await owner.protected.confirmAuthority(
        proposal.digest,
        SECRET_REQUEST_LIFETIME_MS * 10,
        `Save the ${effect} rule`,
      );
      expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");
      const cards = f.cards.length;
      const after = await run(f, w, "after-rule", ["/bin/sh", w.script("check.sh"), "--after"]);
      expect(after.state).toBe(effect === "ask" ? "waiting" : "denied");
      expect(f.cards.length).toBe(effect === "ask" ? cards + 1 : cards);
      expect(await w.ran()).toEqual(["--beta"]);
    }
  });

  // Intent: INF-7917's approved plan, part 1, the captain's choice "Allow
  // for this task in place, and native programs where they are": the run on
  // the card starts where it is too, so a script that loads a file beside it
  // works the first time, and the check says so before the card.
  it("runs the card's own run where it is once Allow for this task is pressed, and the check says it will", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const argv = ["/bin/sh", w.script("check.sh"), "--first"];
    expect(
      await f.settings
        .commandFor({ task: TASK })
        .check({ cwd: w.cwd, argv, env: { KEY: "release-key" } }),
    ).toMatchObject({ decision: "ask", copies: ["files"], firstInPlace: true });
    const first = await run(f, w, "check", argv);
    await f.click(SECRETS_WORDS.task);
    await f.settled(first.request);
    expect(await f.state(first.request)).toBe("completed");
    expect(await w.ran()).toEqual(["--first"]);
  });

  // Intent: the same plan's threat model: the run started in place is the one
  // the card showed, so a script changed after the card starts nothing.
  it("starts nothing when the script changed between its card and Allow for this task", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const first = await run(f, w, "check", ["/bin/sh", w.script("check.sh"), "--first"]);
    await writeFile(w.script("check.sh"), `echo changed >> "${join(w.cwd, "ran")}"\n`);
    await f.click(SECRETS_WORDS.task);
    expect(await f.state(first.request)).toBe("invalidated");
    expect(await w.ran()).toEqual([""]);
  });

  // Intent: the same plan's choice "native programs where they are": a
  // native program outside any project runs where it is, and its card still
  // offers Always allow, whose line since INF-15946's plan, part 1, reaches
  // any program from any task.
  it.runIf(process.platform !== "win32")(
    "offers Always allow on the card of a native program outside a project",
    async () => {
      const f = fixture();
      await f.put("release-key");
      const w = await work();
      const tool = join(w.cwd, "tool");
      await copyFile("/usr/bin/true", tool);
      await chmod(tool, 0o755);
      const asked = await run(f, w, "native", [tool, "--release"]);
      expect(asked.state).toBe("waiting");
      const body = f.cards.at(-1)?.body ?? "";
      expect(body).toContain(SECRET_APPROVAL_CARD_WORDS.always);
    },
  );

  // Intent: the check says the first run starts in place only when its card
  // offers Allow for this task, which a run a saved Ask rule matches lacks.
  it("says nothing of a first run in place when a saved Ask rule matches the run", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const owner = await f.settings.ready();
    if (!owner) throw new Error("Secrets did not open.");
    const proposal = owner.protected.proposeAuthority({
      rules: [{ id: "ask-release", effect: "ask", secret: "release-key" }],
      devices: owner.protected.authority()?.devices ?? [],
    });
    if (!proposal) throw new Error("No proposal.");
    const proof = await owner.protected.confirmAuthority(
      proposal.digest,
      Date.now() + SECRET_REQUEST_LIFETIME_MS,
      "Save the Ask rule",
    );
    expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");
    const check = await f.settings
      .commandFor({ task: TASK })
      .check({ cwd: w.cwd, argv: ["/bin/sh", w.script("check.sh")], env: { KEY: "release-key" } });
    expect(check).toMatchObject({ decision: "ask", copies: ["files"] });
    expect(check).not.toHaveProperty("firstInPlace");
  });

  it("asks again for another secret or another task, but not for another program", async () => {
    const f = fixture();
    await f.put("release-key");
    await f.put("other-key");
    const w = await work();
    await f.click(
      SECRETS_WORDS.task,
      await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]).then(() => f.cards.at(-1)),
    );
    const program = await run(f, w, "env", ["/usr/bin/env", "true"]);
    await f.settled(program.request);
    expect(await f.state(program.request)).toBe("completed");
    const secret = await run(f, w, "other", ["/bin/sh", w.script("upload.sh")], {
      ref: "other-key",
    });
    expect(secret.state).toBe("waiting");
    const task = await run(f, w, "elsewhere", ["/bin/sh", w.script("upload.sh")], { task: OTHER });
    expect(task.state).toBe("waiting");
  });

  // Review finding precheck-parity-home: the pre-check says what inject will do.
  it("makes the crew's pre-check answer allow for a run it covers, and ask for anything else", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const check = (argv: string[], task = TASK) =>
      f.settings.commandFor({ task }).check({ cwd: w.cwd, argv, env: { KEY: "release-key" } });
    expect(await check(["/bin/sh", w.script("check.sh")])).toMatchObject({ decision: "ask" });
    await f.click(
      SECRETS_WORDS.task,
      await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]).then(() => f.cards.at(-1)),
    );
    expect(await check(["/bin/sh", w.script("check.sh"), "--other"])).toMatchObject({
      decision: "allow",
    });
    expect(await check(["/bin/sh", w.script("check.sh")], OTHER)).toMatchObject({
      decision: "ask",
    });
    expect(await check(["/usr/bin/env", "true"])).toMatchObject({
      decision: "allow",
      allowedBy: "task",
    });
  });

  // Intent: INF-15946's approved plan, part 2: a run is covered when every
  // secret it names is covered for its task, so a run using one of two
  // allowed secrets runs too, one adding a secret the task was not allowed
  // asks, and a replaced secret leaves the other one covered.
  it("covers a run naming fewer of its secrets, asks for one naming another, and a replaced secret leaves the rest", async () => {
    const f = fixture();
    await f.put("release-key");
    const saved = await f.put("other-key");
    await f.put("third-key");
    const w = await work();
    const both = { KEY: "release-key", OTHER: "other-key" };
    const first = await run(f, w, "both", ["/bin/sh", w.script("upload.sh"), "--both"], {
      env: both,
    });
    await f.click(SECRETS_WORDS.task);
    await f.settled(first.request);
    const cards = f.cards.length;
    const one = await run(f, w, "one", [BASH, w.script("check.sh"), "--one"]);
    await f.settled(one.request);
    expect(await f.state(one.request)).toBe("completed");
    expect(f.cards).toHaveLength(cards);
    const more = await run(f, w, "more", ["/bin/sh", w.script("upload.sh")], {
      env: { KEY: "release-key", THIRD: "third-key" },
    });
    expect(more.state).toBe("waiting");
    const entry = saved.entries.find((secret) => secret.ref === "other-key");
    await f.put("other-key", entry?.version, entry?.revision);
    const left = await run(f, w, "left", [BASH, w.script("check.sh"), "--left"]);
    await f.settled(left.request);
    expect(await f.state(left.request)).toBe("completed");
    expect(
      (await run(f, w, "replaced", ["/bin/sh", w.script("upload.sh")], { env: both })).state,
    ).toBe("waiting");
    expect(await w.ran()).toEqual(["--both", "--one", "--left"]);
    expect(f.confirms()).toBe(1);
  });

  // INF-17050: "Keep the yes through restarts, saved on disk until the task closes".
  it("holds through app restarts for its task and secret alone, and Settings still lists it", async () => {
    const f = fixture();
    await f.put("release-key");
    await f.put("other-key");
    const w = await work();
    const first = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh"), "--beta"]);
    await f.click(SECRETS_WORDS.task);
    await f.settled(first.request);
    const listed = (await f.settings.view()).allowances;
    const cards = f.cards.length;
    for (const start of ["second", "third"]) {
      f.restart();
      const again = await run(f, w, start, [BASH, w.script("check.sh"), `--${start}`]);
      await f.settled(again.request);
      expect(await f.state(again.request)).toBe("completed");
    }
    expect(await w.ran()).toEqual(["--beta", "--second", "--third"]);
    expect(f.cards).toHaveLength(cards);
    expect(f.confirms()).toBe(1);
    expect(listed).toHaveLength(1);
    expect((await f.settings.view()).allowances).toEqual(listed);
    const otherTask = await run(f, w, "task", ["/bin/sh", w.script("check.sh")], { task: OTHER });
    expect(otherTask.state).toBe("waiting");
    const otherSecret = await run(f, w, "secret", ["/bin/sh", w.script("check.sh")], {
      ref: "other-key",
    });
    expect(otherSecret.state).toBe("waiting");
  });

  it("ends when its task closes, the secret is replaced or Settings ends it, and stays ended after a restart", async () => {
    const f = fixture();
    const w = await work();
    const allow = async (id: string) => {
      const asked = await run(f, w, id, ["/bin/sh", w.script("upload.sh")]);
      await f.click(SECRETS_WORDS.task);
      await f.settled(asked.request);
    };
    const asks = async (id: string) => {
      expect((await run(f, w, id, ["/bin/sh", w.script("check.sh")])).state).toBe("waiting");
      f.restart();
      expect((await run(f, w, `${id}-restart`, ["/bin/sh", w.script("check.sh")])).state).toBe(
        "waiting",
      );
    };
    const saved = await f.put("release-key");

    await allow("before-close");
    f.closed.push(TASK);
    await f.settings.taskClosed(TASK);
    f.closed.length = 0;
    await asks("after-close");

    await allow("before-replace");
    const entry = saved.entries.find((one) => one.ref === "release-key");
    await f.put("release-key", entry?.version, entry?.revision);
    await asks("after-replace");

    await allow("before-end");
    const [kept] = (await f.settings.view()).allowances ?? [];
    await f.settings.action({ kind: "end-allowance", id: kept?.id ?? "" });
    await asks("after-end");
  });

  it("ends for a task that closed while Infinitary was not running or Secrets were locked, even once it is open again", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const allow = async (id: string) => {
      const asked = await run(f, w, id, ["/bin/sh", w.script("upload.sh")]);
      await f.click(SECRETS_WORDS.task);
      await f.settled(asked.request);
    };
    const asks = async (id: string) =>
      expect((await run(f, w, id, ["/bin/sh", w.script("check.sh")])).state).toBe("waiting");

    await allow("before-quit");
    f.closed.push(TASK);
    f.restart();
    await f.settings.resumeUses();
    f.closed.length = 0;
    await asks("after-quit");

    // A close while Secrets are locked is remembered however often Infinitary restarts before they open.
    for (const restarts of [0, 1]) {
      await allow(`before-lock-${restarts}`);
      f.advance(1);
      f.restart();
      f.custody.state = "locked";
      await f.settings.resumeUses();
      f.closeAndReopen(TASK);
      await f.settings.taskClosed(TASK);
      if (restarts) {
        f.restart();
        await f.settings.resumeUses();
      }
      f.custody.state = "open";
      await asks(`after-lock-${restarts}`);
      f.advance(1);
    }
  });

  // The captain's card said "It still ends when you press End access in Settings", so an end that may not last says so.
  it("ends at once and says so when End access could not be saved, and pressing it again saves it", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const asked = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]);
    await f.click(SECRETS_WORDS.task);
    await f.settled(asked.request);
    const end = async () => {
      const [kept] = (await f.settings.view()).allowances ?? [];
      return f.settings.action({ kind: "end-allowance", id: kept?.id ?? "" });
    };
    const file = await readFile(f.savedTaskUses);
    // A folder in the file's place refuses the rename that saves it.
    await rm(f.savedTaskUses);
    await mkdir(join(f.savedTaskUses, "blocked"), { recursive: true });
    f.custody.state = "locked";
    const unsaved = await end();
    expect(unsaved.message).toBe(
      "Access ended, but that could not be saved. It may come back when Infinitary restarts. If it does, end it again.",
    );
    expect(unsaved.allowances ?? []).toEqual([]);
    f.custody.state = "open";
    expect((await run(f, w, "ended", ["/bin/sh", w.script("check.sh")])).state).toBe("waiting");

    await rm(f.savedTaskUses, { recursive: true });
    await writeFile(f.savedTaskUses, file);
    f.restart();
    expect((await f.settings.view()).allowances).toHaveLength(1);
    expect((await end()).message ?? null).toBeNull();
    f.restart();
    expect((await f.settings.view()).allowances ?? []).toEqual([]);
  });

  // Custody's digest alone decides whether an end lasts (docs/secrets.md, "Allow for this task").
  it("stays ended after a restart, with no warning, when End access could not write the file alone", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const asked = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]);
    await f.click(SECRETS_WORDS.task);
    await f.settled(asked.request);
    const file = await readFile(f.savedTaskUses);
    await rm(f.savedTaskUses);
    await mkdir(join(f.savedTaskUses, "blocked"), { recursive: true });
    const [kept] = (await f.settings.view()).allowances ?? [];
    const ended = await f.settings.action({ kind: "end-allowance", id: kept?.id ?? "" });
    expect(ended.message ?? null).toBeNull();
    expect(ended.allowances ?? []).toEqual([]);

    // The disk still holds the file from before the end.
    await rm(f.savedTaskUses, { recursive: true });
    await writeFile(f.savedTaskUses, file);
    f.restart();
    expect((await f.settings.view()).allowances ?? []).toEqual([]);
    expect((await run(f, w, "again", ["/bin/sh", w.script("check.sh")])).state).toBe("waiting");
  });

  // docs/secrets.md: any program of this user can write the file, so an edited one covers nothing.
  it("covers nothing after a restart when another program edited the saved file", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const asked = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]);
    await f.click(SECRETS_WORDS.task);
    await f.settled(asked.request);
    const file = await readFile(f.savedTaskUses, "utf8");
    expect(file).toContain(TASK);
    await writeFile(f.savedTaskUses, file.replaceAll(TASK, OTHER));
    f.restart();
    for (const task of [TASK, OTHER])
      expect(
        (await run(f, w, `edited-${task}`, ["/bin/sh", w.script("check.sh")], { task })).state,
      ).toBe("waiting");
    expect((await f.settings.view()).allowances ?? []).toEqual([]);
  });

  // INF-7970's plan, part 1 (docs/secrets.md, "From a window on another computer"): End access
  // on a task's allowance pressed in a window on another computer ends it with one feed line.
  it("ends an allowance from a window on another computer with one feed line naming its secret", async () => {
    const f = fixture();
    const w = await work();
    await f.put("release-key");
    const asked = await run(f, w, "before-end", ["/bin/sh", w.script("upload.sh")]);
    await f.click(SECRETS_WORDS.task);
    await f.settled(asked.request);
    const [kept] = (await f.settings.view()).allowances ?? [];
    await asAView(() => f.settings.action({ kind: "end-allowance", id: kept?.id ?? "" }), {
      view: "paired-macbook-air",
    });
    expect((await f.settings.view()).allowances ?? []).toEqual([]);
    expect(f.elsewhere).toEqual([
      { window: "paired-macbook-air", kind: "ended", secret: "Release key" },
    ]);
  });

  it("lasts when another secret is written, such as a sign-in renewing its token", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const first = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]);
    await f.click(SECRETS_WORDS.task);
    await f.settled(first.request);
    await f.put("other-key");
    const cards = f.cards.length;
    const again = await run(f, w, "check", ["/bin/sh", w.script("check.sh")]);
    await f.settled(again.request);
    expect(await f.state(again.request)).toBe("completed");
    expect(f.cards).toHaveLength(cards);
  });

  // Review G1: a secret removed and added again keeps version 1, so the yes binds the record's revision too.
  it("is not granted when its secret is removed and added again while the confirmation is up", async () => {
    const f = fixture();
    const saved = await f.put("release-key");
    const w = await work();
    const first = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]);
    const shown = saved.entries.find((one) => one.ref === "release-key");
    f.whileConfirming(async () => {
      const owner = await f.settings.ready();
      expect(
        await owner?.protected.forgetSecret("release-key", shown?.version, shown?.revision),
      ).toBe(true);
      const added = await f.put("release-key");
      expect(added.entries.find((one) => one.ref === "release-key")?.version).toBe(shown?.version);
    });
    await f.click(SECRETS_WORDS.task);
    expect(f.confirms()).toBe(1);
    expect(await f.state(first.request)).not.toBe("completed");
    expect((await f.settings.view()).allowances ?? []).toEqual([]);
    const again = await run(f, w, "check", ["/bin/sh", w.script("check.sh")]);
    expect(again.state).toBe("waiting");
    expect(await w.ran()).toEqual([""]);
  });

  it("a closed task's waiting ask ends with it", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const asked = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]);
    f.closed.push(TASK);
    await f.settings.taskClosed(TASK);
    expect(await f.state(asked.request)).toBe("cancelled");
  });

  // Secrets' change signal means something in Secrets changed, and its readers act on each one.
  it("a closed task signals a change only when its close ended an allowance", async () => {
    const f = fixture();
    await f.put("release-key");
    const w = await work();
    const asked = await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")]);
    await f.click(SECRETS_WORDS.task);
    await f.settled(asked.request);
    const before = f.changes();
    f.closed.push(OTHER);
    await f.settings.taskClosed(OTHER);
    expect(f.changes()).toBe(before);
    f.closed.push(TASK);
    await f.settings.taskClosed(TASK);
    expect((await f.settings.view()).allowances ?? []).toEqual([]);
    expect(f.changes()).toBe(before + 1);
  });

  it("is not offered for a secret set to ask every time", async () => {
    const f = fixture();
    await f.put("release-key");
    const owner = await f.settings.ready();
    if (!owner) throw new Error("Secrets did not open.");
    const authority = owner.protected.authority();
    const proposal = owner.protected.proposeAuthority({
      rules: [{ id: "ask-release", effect: "ask", secret: "release-key" }],
      devices: authority?.devices ?? [],
    });
    if (!proposal) throw new Error("No proposal.");
    const proof = await owner.protected.confirmAuthority(
      proposal.digest,
      SECRET_REQUEST_LIFETIME_MS * 10,
      "Save the Ask rule",
    );
    expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");
    const w = await work();
    expect((await run(f, w, "upload", ["/bin/sh", w.script("upload.sh")])).state).toBe("waiting");
    const labels = f.cards.at(-1)?.actions.map((action) => action.label);
    expect(labels).toContain(SECRETS_WORDS.once);
    expect(labels).not.toContain(SECRETS_WORDS.task);
  });
});

import { realpathSync } from "node:fs";
import { chmod, copyFile, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Card } from "@shared/cards";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_CHECKED_WORDS,
  SECRETS_WORDS,
  type SecretEntryInput,
} from "@shared/secrets";
import { placedSecretTakeAnswerSchema, placedSecretUseAnswerSchema } from "@shared/workSecrets";
import { describe, expect, it, vi } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CONTRACT_CHANGES, listsChange } from "../connection/contractChanges";
import { SecretUsesThere } from "../helper/secretUses";
import { usesForComputer } from "../orchestrator/crewToolHooks";
import { canonical, sha256 } from "./custody";
import { ProtectedSecrets } from "./protected";
import type { RecipientFacts } from "./recipient";
import { SECRET_REQUEST_LIFETIME_MS, type UseComputer } from "./requests";
import { SecretsSettings } from "./settings";

// Intent: INF-10598's approved plan, part 1, for the outside request #532
// (asked again and again for the same secret while one task runs, on a Mac
// and a Linux computer that run work): Allow for this task covers a task's
// later runs with the same secrets on the computer that runs work it was
// pressed for, with no card, passing every saved rule first and running in
// place so the files beside a script load; another secret, task or computer
// and a closed task each ask; and a computer without the contract change
// keeps today's card. Since INF-17050, the captain's choice, it holds through
// the home's restarts. Since INF-15946's approved plan, part 2,
// which the captain asked for, any program in the task is covered, not only
// the program that first ran. The home's
// Secrets and the work computer's command are the real owners, joined by the
// work requests they would send; custody and the home's confirmation are
// stand-ins, and each program is a real /bin/sh run.
//
// Integration budget (docs/test-cohorts.md): each case starts at most four
// /bin/sh programs through the recipient.
const BUDGET = { timeout: 15_000 };
const TOKEN = "ghp_invented-task-yes-token";
const SH = basename(realpathSync("/bin/sh"));
const secret = (ref: string, label: string, version = 0, revision: string | null = null) =>
  ({
    ref,
    label,
    value: `${TOKEN}-${ref}-${version}`,
    expectedVersion: version,
    expectedRevision: revision,
    environment: "Production",
  }) satisfies SecretEntryInput;
type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;
const BUILD_MAC: UseComputer = { id: "work-mac-1", label: "Build Mac" };
const LINUX_BOX: UseComputer = { id: "work-linux-1", label: "Linux box" };
/** A computer on a build without `secret-task-yes-elsewhere`. */
const OLDER_MAC: UseComputer = { id: "work-mac-2", label: "Older Mac" };
const OLDER = new Set([OLDER_MAC.id]);
const TASK = "deploy-task";
const OTHER_TASK = "other-task";

function home() {
  const custody = disposableCustody();
  const dir = scratchDir("secrets-task-yes-home-");
  const cards: Raised[] = [];
  let confirms = 0;
  const make = () =>
    new SecretsSettings({
      open: (initialize) =>
        ProtectedSecrets.open({
          dir,
          custody,
          initialize,
          environment: () => ({}),
          authentication: {
            available: async () => true,
            confirm: async () => {
              confirms += 1;
              return true;
            },
          },
        }),
      raise: (card) => {
        cards.push(card);
      },
      withdraw: () => {},
      changed: () => {},
      taskTitle: (task) => (task === TASK ? "Deploy the site" : task),
    });
  let settings = make();
  const click = async (label: string, card = cards.at(-1)) => {
    const effect = card?.actions.find((action) => action.label === label)?.effect;
    if (effect?.kind !== "host" || effect.op !== "secrets-decision" || !effect.arg)
      throw new Error(`No trusted action labelled ${label}.`);
    await settings.decide(effect.arg);
  };
  const state = async (request: string) => {
    const view = await settings.view();
    return (
      view.uses.find((use) => use.request === request)?.state ??
      view.history.find((item) => item.request === request)?.state
    );
  };
  return {
    get settings() {
      return settings;
    },
    /** A new process on the same data folder, as after the app restarts. */
    restart: () => {
      settings = make();
    },
    cards,
    click,
    state,
    confirms: () => confirms,
    settled: (request: string) =>
      vi.waitFor(async () => expect(await state(request)).toBe("completed"), BUDGET),
  };
}

type Home = ReturnType<typeof home>;

/**
 * A computer that runs work's Secrets command for a task, reaching the home
 * only by the work requests: the home's uses as that computer's listed
 * changes shape them (`usesForComputer`), each answer parsed as that
 * computer parses it.
 */
function workComputer(
  h: Home,
  computer: UseComputer,
  task = TASK,
  options: {
    /** Lists no `secret-task-yes-elsewhere`, as a computer on an older build. */
    older?: boolean;
    /** Lists no `secret-run-files`, as a computer on an older build. */
    withoutRunFiles?: boolean;
    /** Lists no `secret-first-run-in-place`, as a computer on an older build. */
    withoutFirstInPlace?: boolean;
    /** Lists no `secret-use-failure`, as a computer on an older build. */
    withoutFailure?: boolean;
    /** Lists no `secret-always-allowed`, as a computer on an older build. */
    withoutAlwaysAllowed?: boolean;
    /** Lists no `secret-task-any-program`, as a computer on an older build. */
    withoutTaskAnyProgram?: boolean;
    /** False where the home lists no `secret-use-failure`, so it refuses a typed reason. */
    homeReadsFailure?: boolean;
    /** Each take answer as it crosses the work route, before that computer parses it. */
    taken?: unknown[];
    /** False where the home lists no `secret-run-files`, so it refuses a count. */
    homeReadsRunFiles?: boolean;
    /** Each result this computer reports, as it crosses the work route. */
    asked?: unknown[];
    /** Each answer as it crosses the work route, before that computer parses it. */
    answers?: unknown[];
    /** Runs between the home's in-place answer and that computer reading it. */
    beforeInPlace?: () => Promise<void>;
  } = {},
) {
  const context = { task, computer };
  let calls = 0;
  const older = options.older ?? OLDER.has(computer.id);
  const listed = CONTRACT_CHANGES.names.filter(
    (name) =>
      (!older || name !== "secret-task-yes-elsewhere") &&
      (!options.withoutRunFiles || name !== "secret-run-files") &&
      (!options.withoutFirstInPlace || name !== "secret-first-run-in-place") &&
      (!options.withoutFailure || name !== "secret-use-failure") &&
      (!options.withoutAlwaysAllowed || name !== "secret-always-allowed") &&
      (!options.withoutTaskAnyProgram || name !== "secret-task-any-program"),
  );
  const uses = usesForComputer(
    {
      use: (placed, input) => h.settings.elsewhere({ task, computer: placed }, input),
      take: (placed, request, call) => h.settings.take({ task, computer: placed }, request, call),
    },
    computer.id,
    { listsChange: (_machine, change) => listsChange(listed, change) },
  );
  return new SecretUsesThere({
    home: {
      list: async () => [],
      use: async (input) => {
        options.asked?.push(structuredClone(input));
        const answer = await uses.use(computer, structuredClone(input));
        options.answers?.push(structuredClone(answer));
        if (answer && typeof answer === "object" && "inPlace" in answer)
          await options.beforeInPlace?.();
        return placedSecretUseAnswerSchema.parse(answer);
      },
      take: async (request) => {
        calls += 1;
        const answer = await uses.take(context.computer, request, `take-${calls}`);
        options.taken?.push(structuredClone(answer));
        return placedSecretTakeAnswerSchema.parse(answer);
      },
    },
    runsDir: scratchDir("secrets-task-yes-runs-"),
    environment: () => ({ PATH: "/usr/bin:/bin" }),
    ...(options.homeReadsRunFiles === false ? {} : { takesFilesRemoved: () => true }),
    takesCheckedAgain: () => true,
    takesFailure: () => options.homeReadsFailure !== false,
  });
}

/**
 * The task's folder there: one script that needs nothing beside it, and one
 * that loads a file beside it, which only a run in place finds, since an
 * exact run starts from a private copy (docs/secrets.md, "The recipient").
 */
async function folder() {
  const cwd = await realpath(scratchDir("secrets-task-yes-task-"));
  await mkdir(join(cwd, "lib"));
  await writeFile(join(cwd, "lib", "helpers.sh"), "LOADED=yes\n");
  const ran = join(cwd, "ran");
  await writeFile(join(cwd, "upload.sh"), `test -n "$KEY" && echo "upload $*" >> '${ran}'\n`);
  await writeFile(
    join(cwd, "check.sh"),
    `. "$(dirname "$0")/lib/helpers.sh"\ntest "$LOADED" = yes && test -n "$KEY" && echo "check $*" >> '${ran}'\n`,
  );
  return {
    cwd,
    ran: async () => (await readFile(ran, "utf8").catch(() => "")).split("\n").filter(Boolean),
    use: (id: string, argv: string[], ref = "deploy-key") => ({
      id,
      reason: "Deploy the site",
      cwd,
      argv: argv.map((arg) => (arg.endsWith(".sh") ? join(cwd, arg) : arg)),
      env: { KEY: ref },
    }),
  };
}

/** Allow for this task on the first run's card, and that run settled. */
async function allowForTask(
  h: Home,
  there: SecretUsesThere,
  f: Awaited<ReturnType<typeof folder>>,
  id = "first",
) {
  const asked = await there.inject(f.use(id, ["/bin/sh", "upload.sh", "--beta"]));
  expect(asked.state).toBe("waiting");
  await h.click(SECRETS_WORDS.task);
  await h.settled(asked.request);
  return asked;
}

describe("Allow for this task on a computer that runs work", () => {
  it(
    "covers that task's later runs of any program there with no card, in place, and names the computer",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const there = workComputer(h, BUILD_MAC);
      const f = await folder();

      const asked = await there.inject(f.use("first", ["/bin/sh", "upload.sh", "--beta"]));
      expect(asked.state).toBe("waiting");
      const card = h.cards.at(-1);
      expect(card?.actions.map((action) => action.label)).toContain(SECRETS_WORDS.task);
      // The line beside the button says the yes covers that computer only.
      expect(card?.body).toContain(SECRET_APPROVAL_CARD_WORDS.taskOn(false, BUILD_MAC.label));
      await h.click(SECRETS_WORDS.task);
      expect(h.confirms()).toBe(1);
      await h.settled(asked.request);

      const cards = h.cards.length;
      // Another program than the card's: /bin/bash, not the program behind /bin/sh.
      expect(basename(realpathSync("/bin/bash"))).not.toBe(SH);
      const again = await there.inject(f.use("again", ["/bin/bash", "check.sh", "--other"]));
      await h.settled(again.request);
      expect(h.cards).toHaveLength(cards);
      expect(h.confirms()).toBe(1);
      // check.sh found the file beside it, so it ran where it is.
      expect(await f.ran()).toEqual(["upload --beta", "check --other"]);
      const view = await h.settings.view();
      expect(view.history.find((item) => item.request === again.request)).toMatchObject({
        forTask: true,
        computer: BUILD_MAC.label,
      });
      expect(view.allowances).toMatchObject([
        { program: SH, secrets: ["deploy-key"], task: "Deploy the site", computer: "Build Mac" },
      ]);
    },
  );

  // Intent: INF-7917's approved plan, part 1, the captain's choice "Allow for
  // this task in place, and native programs where they are": the run on the
  // card starts where it is there too, so a script that loads a file beside
  // it works the first time; a computer without the change never hears of it
  // and starts that run from its private copies.
  it(
    "starts the card's own run where it is there, and an older computer from its copies",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const f = await folder();
      const taken: unknown[] = [];
      const there = workComputer(h, BUILD_MAC, TASK, { taken });
      const { cwd, argv, env } = f.use("first", ["/bin/sh", "check.sh", "--first"]);
      expect(await there.check({ cwd, argv, env })).toMatchObject({
        decision: "ask",
        copies: ["files"],
        firstInPlace: true,
      });
      const asked = await there.inject(f.use("first", ["/bin/sh", "check.sh", "--first"]));
      await h.click(SECRETS_WORDS.task);
      await h.settled(asked.request);
      expect(taken).toMatchObject([{ inPlace: true }]);
      expect(await f.ran()).toEqual(["check --first"]);

      const olderTaken: unknown[] = [];
      const older = workComputer(h, LINUX_BOX, TASK, {
        withoutFirstInPlace: true,
        taken: olderTaken,
      });
      expect(await older.check({ cwd, argv, env })).not.toHaveProperty("firstInPlace");
      const old = await older.inject(f.use("older", ["/bin/sh", "check.sh", "--older"]));
      await h.click(SECRETS_WORDS.task);
      await h.settled(old.request);
      // From its copy check.sh finds no lib/ beside it; bash then exits 1, dash 2.
      expect((await older.status(old.request))?.exitCode).toBeGreaterThan(0);
      expect(olderTaken).toHaveLength(1);
      expect(olderTaken[0]).not.toHaveProperty("inPlace");
      expect(await f.ran()).toEqual(["check --first"]);
    },
  );

  // Intent: the captain's answer on the review of INF-15946's part 2, "Make it
  // count there too, in this change": the covered run's check there names the
  // task's allowance, as it does on the first mate's computer, so the crew
  // there needs no card of its own; a computer without the change hears a
  // plain allow.
  it(
    "is answered allow by the task's allowance in the crew's pre-check there for a covered run, and ask otherwise",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const there = workComputer(h, BUILD_MAC);
      const f = await folder();
      const { cwd, argv, env } = f.use("check", ["/bin/sh", "check.sh"]);
      const asked = await there.check({ cwd, argv, env });
      expect(asked).toMatchObject({ decision: "ask" });
      expect(asked).not.toHaveProperty("allowedBy");
      await allowForTask(h, there, f);
      expect(await there.check({ cwd, argv, env })).toMatchObject({
        decision: "allow",
        allowedBy: "task",
      });
      const other = f.use("env", ["/usr/bin/env", "true"]);
      expect(await there.check({ cwd, argv: other.argv, env })).toMatchObject({
        decision: "allow",
        allowedBy: "task",
      });
      const elsewhere = workComputer(h, BUILD_MAC, OTHER_TASK);
      expect(await elsewhere.check({ cwd, argv, env })).toMatchObject({ decision: "ask" });

      const older = workComputer(h, BUILD_MAC, TASK, { withoutTaskAnyProgram: true });
      const plain = await older.check({ cwd, argv, env });
      expect(plain).toMatchObject({ decision: "allow" });
      expect(plain).not.toHaveProperty("allowedBy");
    },
  );

  it(
    "asks again for another secret, task or computer, and for a run here, but not for another program",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      await h.settings.put(secret("other-key", "Other key"));
      const there = workComputer(h, BUILD_MAC);
      const f = await folder();
      await allowForTask(h, there, f);

      const waits = async (command: SecretUsesThere, use: ReturnType<typeof f.use>) =>
        expect((await command.inject(use)).state).toBe("waiting");
      const program = await there.inject(f.use("program", ["/usr/bin/env", "true"]));
      await h.settled(program.request);
      expect(await h.state(program.request)).toBe("completed");
      await waits(there, f.use("secret", ["/bin/sh", "upload.sh"], "other-key"));
      await waits(workComputer(h, BUILD_MAC, OTHER_TASK), f.use("task", ["/bin/sh", "upload.sh"]));
      await waits(workComputer(h, LINUX_BOX), f.use("computer", ["/bin/sh", "upload.sh"]));
      // The same task's run on the first mate's computer is not covered by a yes given there.
      const here = await h.settings
        .commandFor({ task: TASK })
        .inject(f.use("here", ["/bin/sh", "upload.sh"]));
      expect(here.state).toBe("waiting");
      expect(await f.ran()).toEqual(["upload --beta"]);
    },
  );

  it("ends when its task closes, then asks again", BUDGET, async () => {
    const h = home();
    await h.settings.put(secret("deploy-key", "Deploy key"));
    const f = await folder();
    await allowForTask(h, workComputer(h, BUILD_MAC), f);
    await h.settings.taskClosed(TASK);
    expect(
      (await workComputer(h, BUILD_MAC).inject(f.use("after-close", ["/bin/sh", "check.sh"])))
        .state,
    ).toBe("waiting");
  });

  it("holds through the home's restart, on that computer alone", BUDGET, async () => {
    const h = home();
    await h.settings.put(secret("deploy-key", "Deploy key"));
    const f = await folder();
    await allowForTask(h, workComputer(h, BUILD_MAC), f);
    h.restart();
    const again = await workComputer(h, BUILD_MAC).inject(
      f.use("after-restart", ["/bin/sh", "check.sh"]),
    );
    await h.settled(again.request);
    expect(await h.state(again.request)).toBe("completed");
    const other = await workComputer(h, LINUX_BOX).inject(
      f.use("other-computer", ["/bin/sh", "check.sh"]),
    );
    expect(other.state).toBe("waiting");
    const here = await h.settings
      .commandFor({ task: TASK })
      .inject(f.use("here", ["/bin/sh", "check.sh"]));
    expect(here.state).toBe("waiting");
  });

  it("meets every saved rule first: a Never saved later refuses the run", BUDGET, async () => {
    const h = home();
    await h.settings.put(secret("deploy-key", "Deploy key"));
    const there = workComputer(h, BUILD_MAC);
    const f = await folder();
    await allowForTask(h, there, f);
    const owner = await h.settings.ready();
    if (!owner) throw new Error("Secrets did not open.");
    const proposal = owner.protected.proposeAuthority({
      rules: [{ id: "never-deploy", effect: "never", secret: "deploy-key" }],
      devices: owner.protected.authority()?.devices ?? [],
    });
    if (!proposal) throw new Error("No proposal.");
    const proof = await owner.protected.confirmAuthority(
      proposal.digest,
      Date.now() + SECRET_REQUEST_LIFETIME_MS,
      "Save the Never rule",
    );
    expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");
    const refused = await there.inject(f.use("after-never", ["/bin/sh", "check.sh"]));
    expect(refused.state).toBe("denied");
    expect(await f.ran()).toEqual(["upload --beta"]);
  });

  it("meets every saved rule first: an Ask saved later raises a card again", BUDGET, async () => {
    const h = home();
    await h.settings.put(secret("deploy-key", "Deploy key"));
    const there = workComputer(h, BUILD_MAC);
    const f = await folder();
    await allowForTask(h, there, f);
    const owner = await h.settings.ready();
    if (!owner) throw new Error("Secrets did not open.");
    const proposal = owner.protected.proposeAuthority({
      rules: [{ id: "ask-deploy", effect: "ask", secret: "deploy-key" }],
      devices: owner.protected.authority()?.devices ?? [],
    });
    if (!proposal) throw new Error("No proposal.");
    const proof = await owner.protected.confirmAuthority(
      proposal.digest,
      Date.now() + SECRET_REQUEST_LIFETIME_MS,
      "Save the Ask rule",
    );
    expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");
    const cards = h.cards.length;
    const asked = await there.inject(f.use("after-ask", ["/bin/sh", "check.sh"]));
    expect(asked.state).toBe("waiting");
    expect(h.cards.length).toBeGreaterThan(cards);
    expect(h.cards.at(-1)?.actions.map((action) => action.label)).not.toContain(SECRETS_WORDS.task);
    expect(await f.ran()).toEqual(["upload --beta"]);
  });

  // Review finding in-place-facts-guard-untested: the run that starts is the one the home covered.
  it(
    "starts nothing when a file the run binds changes between the home's answer and the start",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const f = await folder();
      await allowForTask(h, workComputer(h, BUILD_MAC), f);
      const there = workComputer(h, BUILD_MAC, TASK, {
        beforeInPlace: () =>
          writeFile(join(f.cwd, "check.sh"), `echo "rewritten $*" >> '${join(f.cwd, "ran")}'\n`),
      });
      const changed = await there.inject(f.use("rewritten", ["/bin/sh", "check.sh"]));
      // A run that ends changed is recorded as invalidated, as for any fact that changed.
      await vi.waitFor(async () => expect(await h.state(changed.request)).toBe("invalidated"), {
        timeout: 10_000,
      });
      expect(await f.ran()).toEqual(["upload --beta"]);
    },
  );

  it(
    "covers the program at the same path there with other content too, as it binds no program",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const f = await folder();
      // A native program the task's own folder holds, so its own content is what changes:
      // `true`, then a copy of this Node, since macOS kills a copy of almost every other system
      // program; `true` ignores the code and Node exits 3, so the exit code shows which one ran.
      const program = join(f.cwd, "tool");
      await copyFile(realpathSync("/usr/bin/true"), program);
      await chmod(program, 0o755);
      const there = workComputer(h, BUILD_MAC);
      const code = ["-e", "process.exit(3)"];
      const asked = await there.inject(f.use("first", [program, ...code]));
      await h.click(SECRETS_WORDS.task);
      await h.settled(asked.request);
      expect(
        await there.check({ cwd: f.cwd, argv: [program], env: { KEY: "deploy-key" } }),
      ).toMatchObject({ decision: "allow" });
      // A new file, not one rewritten in place, which macOS would kill for its cached signature.
      await rm(program);
      await copyFile(process.execPath, program);
      await chmod(program, 0o755);
      const cards = h.cards.length;
      const other = await there.inject(f.use("other-content", [program, ...code]));
      await h.settled(other.request);
      expect((await there.status(other.request))?.exitCode).toBe(3);
      expect(h.cards).toHaveLength(cards);
      expect(h.confirms()).toBe(1);
    },
  );

  it(
    "keeps today's card for a computer without the change: no Allow for this task",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const f = await folder();
      const answers: unknown[] = [];
      const asked = await workComputer(h, OLDER_MAC, TASK, { answers }).inject(
        f.use("older", ["/bin/sh", "upload.sh"]),
      );
      expect(asked.state).toBe("waiting");
      const labels = h.cards.at(-1)?.actions.map((action) => action.label);
      expect(labels).toContain(SECRETS_WORDS.once);
      expect(labels).toContain(SECRETS_WORDS.always);
      expect(labels).not.toContain(SECRETS_WORDS.task);
      expect(answers.length).toBeGreaterThan(0);
      for (const answer of answers) expect(answer).not.toHaveProperty("inPlace");
    },
  );

  it(
    "is not used for a computer that later runs a build without the change, whose answers carry no in-place run",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const f = await folder();
      await allowForTask(h, workComputer(h, BUILD_MAC), f);
      const answers: unknown[] = [];
      const older = workComputer(h, BUILD_MAC, TASK, { older: true, answers });
      expect((await older.inject(f.use("downgraded", ["/bin/sh", "check.sh"]))).state).toBe(
        "waiting",
      );
      expect(answers.length).toBeGreaterThan(0);
      for (const answer of answers) expect(answer).not.toHaveProperty("inPlace");
      expect(await f.ran()).toEqual(["upload --beta"]);
    },
  );

  // Intent: INF-13729's finding 3, which the captain chose to build: the
  // answers say where a run's files go and the receipt counts the removed
  // ones, for a task on a computer that runs work too; and neither side sends
  // the other a field its build refuses (`secret-run-files.md`), over every
  // pair of builds.
  for (const computerReads of [true, false])
    for (const homeReads of [true, false])
      it(
        `${computerReads && homeReads ? "counts the files a run there left" : "sends no count"} with ${computerReads ? "a current" : "an older"} computer and ${homeReads ? "a current" : "an older"} home`,
        BUDGET,
        async () => {
          const h = home();
          await h.settings.put(secret("deploy-key", "Deploy key"));
          const asked: unknown[] = [];
          const answers: unknown[] = [];
          const there = workComputer(h, BUILD_MAC, TASK, {
            withoutRunFiles: !computerReads,
            homeReadsRunFiles: homeReads,
            asked,
            answers,
          });
          const f = await folder();
          await writeFile(join(f.cwd, "stills.sh"), 'echo one > "$(dirname "$0")/still.png"\n');
          const run = f.use("stills", ["/bin/sh", "stills.sh"]);
          const { cwd, argv, env } = run;
          expect(await there.check({ cwd, argv, env })).toMatchObject({
            decision: "ask",
            privateCopy: true,
          });
          const first = await there.inject(run);
          expect(first).toMatchObject({ state: "waiting", privateCopy: true });
          // Only this time runs it from its private copy; Allow for this task
          // would start it where it is (INF-7917's plan, part 1).
          await h.click(SECRETS_WORDS.once);
          await h.settled(first.request);
          const counted = computerReads && homeReads;
          const receipt = await there.status(first.request);
          expect(receipt).toEqual({
            request: first.request,
            state: "completed",
            exitCode: 0,
            ...(counted ? { filesRemoved: 1 } : {}),
          });
          expect(JSON.stringify(asked).includes("filesRemoved")).toBe(homeReads);
          expect(JSON.stringify(answers).includes("filesRemoved")).toBe(counted);

          const allowed = await there.inject({ ...run, id: "allowed" });
          await h.click(SECRETS_WORDS.task);
          await h.settled(allowed.request);
          // The allowance now covers the run, which starts in place.
          const covered = await there.check({ cwd, argv, env });
          expect(covered).toMatchObject({ decision: "allow" });
          expect("privateCopy" in covered).toBe(!computerReads);
          expect(await there.inject({ ...run, id: "in-place" })).not.toHaveProperty("privateCopy");
        },
      );

  // Intent: INF-7917's approved plan, part 2: a failed run there carries its
  // typed reason to the home's receipt and Use history, and neither side
  // sends the other a field its build refuses (`secret-use-failure.md`),
  // over every pair of builds. Only this time runs check.sh from a private
  // copy, without the helper beside it (#505).
  for (const computerReads of [true, false])
    for (const homeReads of [true, false])
      it(
        `${computerReads && homeReads ? "carries a failed run's reason" : "sends no reason"} with ${computerReads ? "a current" : "an older"} computer and ${homeReads ? "a current" : "an older"} home`,
        BUDGET,
        async () => {
          const h = home();
          await h.settings.put(secret("deploy-key", "Deploy key"));
          const asked: unknown[] = [];
          const answers: unknown[] = [];
          const there = workComputer(h, BUILD_MAC, TASK, {
            withoutFailure: !computerReads,
            homeReadsFailure: homeReads,
            asked,
            answers,
          });
          const f = await folder();
          const first = await there.inject(f.use("check", ["/bin/sh", "check.sh"]));
          expect(first.state).toBe("waiting");
          await h.click(SECRETS_WORDS.once);
          await h.settled(first.request);
          const carried = computerReads && homeReads;
          const receipt = await there.status(first.request);
          expect(receipt).toMatchObject({ request: first.request, state: "completed" });
          expect(receipt?.exitCode).not.toBe(0);
          expect(receipt?.failure).toEqual(carried ? { reason: "missing-beside" } : undefined);
          expect(JSON.stringify(asked).includes("failure")).toBe(homeReads);
          expect(JSON.stringify(answers).includes("failure")).toBe(carried);
          const history = (await h.settings.view()).history;
          expect(history.find((item) => item.request === first.request)?.failure).toEqual(
            homeReads ? { reason: "missing-beside" } : undefined,
          );
          expect(await f.ran()).toEqual([]);
        },
      );

  // A native program the person could change ran from a private copy before
  // INF-14684 (the captain's choice: native programs run where they are). A
  // Never saved for that run there names its earlier key, which the computer
  // keeps meeting by naming the program it now runs in place.
  it.runIf(process.platform !== "win32")(
    "meets a Never saved when the native program there ran from a copy",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const asked: unknown[] = [];
      const there = workComputer(h, BUILD_MAC, TASK, { asked });
      const f = await folder();
      const tool = join(f.cwd, "tool");
      await copyFile("/usr/bin/true", tool);
      await chmod(tool, 0o755);
      const owner = await h.settings.ready();
      if (!owner) throw new Error("Secrets did not open.");

      const first = await there.inject(f.use("first", [tool, "--release"]));
      expect(first.state).toBe("waiting");
      const sent = asked.at(-1) as { facts: RecipientFacts; checkedAgain?: string[] };
      expect(sent.checkedAgain).toEqual([sent.facts.executable.path]);
      expect(sent.facts.executable.copied).toBe(false);
      const earlier = sha256(
        canonical({
          computer: BUILD_MAC.id,
          facts: { ...sent.facts, executable: { ...sent.facts.executable, copied: true } },
        }),
      );
      const proposal = owner.protected.proposeAuthority({
        rules: [{ id: "never-copied", effect: "never", secret: "deploy-key", operation: earlier }],
        devices: owner.protected.authority()?.devices ?? [],
      });
      if (!proposal) throw new Error("No proposal.");
      const proof = await owner.protected.confirmAuthority(
        proposal.digest,
        Date.now() + SECRET_REQUEST_LIFETIME_MS,
        "Save the Never rule",
      );
      expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");

      const refused = await there.inject(f.use("after-never", [tool, "--release"]));
      expect(refused.state).toBe("denied");
    },
  );

  // Intent: the plan's choice "native programs where they are": the card of a
  // native program there outside a project says it runs where it is; since
  // INF-15946's plan, part 1, its Always allow line is the one that reaches
  // any program on any of the person's computers.
  it.runIf(process.platform !== "win32")(
    "says it runs where it is, and offers Always allow, on the card of a native program there outside a project",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const there = workComputer(h, BUILD_MAC);
      const f = await folder();
      const tool = join(f.cwd, "tool");
      await copyFile("/usr/bin/true", tool);
      await chmod(tool, 0o755);
      const asked = await there.inject(f.use("native", [tool, "--release"]));
      expect(asked.state).toBe("waiting");
      const body = h.cards.at(-1)?.body ?? "";
      expect(body).toContain(SECRET_APPROVAL_CARD_WORDS.always);
      expect(body).toContain(SECRET_CHECKED_WORDS.inPlaceWindows);
    },
  );

  // Intent: the check there says the first run starts in place only when the
  // home's card offers Allow for this task, which a saved Ask rule's lacks.
  it(
    "says nothing of a first run in place there when a saved Ask rule matches the run",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const there = workComputer(h, BUILD_MAC);
      const f = await folder();
      const owner = await h.settings.ready();
      if (!owner) throw new Error("Secrets did not open.");
      const proposal = owner.protected.proposeAuthority({
        rules: [{ id: "ask-deploy", effect: "ask", secret: "deploy-key" }],
        devices: owner.protected.authority()?.devices ?? [],
      });
      if (!proposal) throw new Error("No proposal.");
      const proof = await owner.protected.confirmAuthority(
        proposal.digest,
        Date.now() + SECRET_REQUEST_LIFETIME_MS,
        "Save the Ask rule",
      );
      expect(await owner.protected.saveAuthority(proposal.authority, proof)).toBe("stored");
      const { cwd, argv, env } = f.use("check", ["/bin/sh", "check.sh"]);
      const check = await there.check({ cwd, argv, env });
      expect(check).toMatchObject({ decision: "ask", copies: ["files"] });
      expect(check).not.toHaveProperty("firstInPlace");
    },
  );

  // Intent: main's words for a file nothing the person runs can change stay
  // on a run there; only a changeable file run in place is checked again.
  it("says nothing the person runs can change /bin/sh on a run there", BUDGET, async () => {
    const h = home();
    await h.settings.put(secret("deploy-key", "Deploy key"));
    const there = workComputer(h, BUILD_MAC);
    const f = await folder();
    const asked = await there.inject(f.use("shell", ["/bin/sh", "upload.sh"]));
    expect(asked.state).toBe("waiting");
    const body = h.cards.at(-1)?.body ?? "";
    expect(body).toContain(SECRET_CHECKED_WORDS.inPlace);
    expect(body).not.toContain(SECRET_CHECKED_WORDS.inPlaceWindows);
  });
});

// Intent: INF-15946's plan, part 1, the captain's ask that a secret "never ask
// the user for approval (always allow for any usage from within infinitary)":
// a run on a computer that runs work naming only Always allowed secrets runs
// there in place with no card, its crew is told the setting allowed it, and
// Use history says so; a computer on an older build hears a plain allow.
describe("A secret set to Always allowed, used on a computer that runs work", () => {
  it(
    "runs there in place with no card, and the crew there hears the setting allowed it",
    BUDGET,
    async () => {
      const h = home();
      await h.settings.put(secret("deploy-key", "Deploy key"));
      const asked = await h.settings.action({ kind: "always-on", ref: "deploy-key" });
      if (!asked.question) throw new Error("No question on the secret's row.");
      await h.settings.action({ kind: "answer", pass: asked.question.confirm.pass });
      const there = workComputer(h, BUILD_MAC);
      const f = await folder();
      const run = f.use("check", ["/bin/sh", "check.sh", "--always"]);

      expect(await there.check({ cwd: run.cwd, argv: [...run.argv], env: run.env })).toMatchObject({
        decision: "allow",
        allowedBy: "setting",
      });
      const cards = h.cards.length;
      const answer = await there.inject(run);
      expect(answer).toMatchObject({ allowedBy: "setting" });
      expect(answer).not.toHaveProperty("privateCopy");
      await h.settled(answer.request);
      expect(h.cards).toHaveLength(cards);
      // check.sh found the file beside it, so it ran where it is.
      expect(await f.ran()).toEqual(["check --always"]);
      expect(
        (await h.settings.view()).history.find((item) => item.request === answer.request),
      ).toMatchObject({ bySetting: true, computer: BUILD_MAC.label });

      const older = workComputer(h, LINUX_BOX, TASK, { withoutAlwaysAllowed: true });
      const check = await older.check({ cwd: run.cwd, argv: [...run.argv], env: run.env });
      expect(check).toMatchObject({ decision: "allow" });
      expect(check).not.toHaveProperty("allowedBy");
      const plain = await older.inject(f.use("older", ["/bin/sh", "upload.sh", "--older"]));
      expect(plain).not.toHaveProperty("allowedBy");
      await h.settled(plain.request);
    },
  );
});

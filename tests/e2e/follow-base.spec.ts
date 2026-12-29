import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import batchesManifest from "../../resources/runbooks/batches/panel/manifest.json" with {
  type: "json",
};
import { LEFT_OUT_WORDS } from "../../src/core/batches/combine";
import { DELIVERY_WORDS } from "../../src/core/orchestrator/deliveryWakes";
import { candidateHead } from "../../src/core/orchestrator/mergeAuthorization";
import { openDatabase } from "../../src/core/storage/db";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import { EMPTY_BATCH_RECORD } from "../../src/shared/batches";
import { scratchDir } from "../helpers/scratchDirs";
import { panelBody } from "./frames";
import { hostRepo, seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { launchApp, SHORT_TICK } from "./launch";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { hideRecord, openRecord, recordBar, recordBarButton, recordCard } from "./rails";
import { readSavedData } from "./savedData";
import {
  BRING_FIRST_UP_TO_DATE,
  CHAIN,
  CHANGE_FIRST_WORK,
  type ChainPart,
  CLOSED_REPORT,
  CLOSED_UNDER,
  chainTask,
  chainTitle,
  closedSteer,
  FOLLOWED,
  followBase,
  followBasePrompt,
  MOVED_BETWEEN,
  movedSteer,
} from "./scenarios/followBase";
import { ownBatchFitted } from "./scenarios/ownBatch";
import { completionAction, showCard } from "./stack";
import { pressKey } from "./windowKeys";

const PASSED = [{ name: "unit-tests", status: "completed", conclusion: "success" }];
const RUNNING = [{ name: "unit-tests", status: "in_progress", conclusion: null }];

/** Stands for the closed work's title in the closed dependency's steer. */
const TITLE = "\u0000title\u0000";
const DROPPED_SAMPLE = DELIVERY_WORDS["dependency-closed"](
  {
    kind: "dependency-closed",
    dependency: { key: "", title: TITLE },
    closed: "dropped",
    wait: "blocks",
  },
  {},
);
/** The closed dependency's steer for dropped work it waited on, after its name, from their owner. */
const DROPPED_WAIT = DROPPED_SAMPLE.slice(DROPPED_SAMPLE.indexOf(`${TITLE}"`) + TITLE.length + 1);

const ORIGIN = "https://github.com/o/meterlab.git";

type Chain = Awaited<ReturnType<typeof startChain>>;

/**
 * A disposable GitHub serving a project on batched pull requests, the app
 * launched on it, and the first mate's start of the chain: the first part
 * started and the second and third filed behind it.
 */
async function startChain(prefix: string, paused: boolean) {
  const userDataDir = scratchDir(prefix);
  const { repoDir } = seedRepo(userDataDir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repoDir, ...args], { stdio: "pipe" })
      .toString()
      .trim();
  const github = await startGitHubStub();
  const hosted = hostRepo(github, repoDir, ORIGIN);
  github.setChecks(PASSED);
  github.setOpenedChecks(RUNNING);
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: ORIGIN,
    runsOn: null,
    delivery: "queue-pr",
    rigor: "quick",
  });
  if (paused)
    new RepoRegistry(db, userDataDir).recordBatch("repo-meterlab", {
      ...EMPTY_BATCH_RECORD,
      paused: { at: Date.now() },
    });
  seedHostedOrigins(db, userDataDir);
  db.close();

  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [followBase],
    userDataDir,
    env: { ...github.env, ...SHORT_TICK },
  });
  try {
    const { page } = launched;
    const cardTitles = async () =>
      (await page.evaluate(() => window.infinitary.cards.list())).map((card) => card.title);
    const idOf = async (part: ChainPart) => {
      const title = chainTask("meterlab", part);
      return (
        (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
          (task) => task.title === title,
        )?.id ?? ""
      );
    };
    const saved = (id: string) =>
      readSavedData(userDataDir, (savedDb) => new TaskStore(savedDb).get(id));
    const builtOn = (id: string) => saved(id)?.shape?.built_on?.head;
    const batch = () =>
      readSavedData(
        userDataDir,
        (savedDb) => new RepoRegistry(savedDb, userDataDir).get("repo-meterlab")?.batch,
      );
    /** The newest version the captain's kept approval of a part covers. */
    const approvedAt = (id: string) => {
      const approval = saved(id)?.delivery?.mergeAuthorization;
      return approval ? candidateHead(approval) : undefined;
    };
    const approve = async (part: ChainPart) => {
      const title = chainTitle(part);
      await showCard(page, title);
      await pressKey(await completionAction(page, title), "Enter");
      await expect.poll(cardTitles, { timeout: 20_000 }).not.toContain(title);
    };
    const bodies = () => launched.mockProvider?.requestBodies() ?? [];
    /**
     * How many times the most complete request carries these words, as a
     * request's JSON writes them: a steer heard twice shows twice.
     */
    const heard = (words: string) => {
      const written = JSON.stringify(words).slice(1, -1);
      return Math.max(0, ...bodies().map((body) => body.split(written).length - 1));
    };
    const moved = (underId: string, under: ChainPart, from: string, to: string) => {
      const base = saved(underId);
      return movedSteer(
        {
          key: base?.key || (base?.id ?? ""),
          title: chainTask("meterlab", under),
          branch: base?.delivery?.mergeAuthorization?.target.branch ?? "",
        },
        from,
        to,
      );
    };

    const input = promptInput(page);
    await input.fill(followBasePrompt("meterlab"));
    await input.press("Enter");
    await expect.poll(cardTitles, { timeout: 120_000 }).toContain(chainTitle("first"));
    await expect.poll(() => idOf("third"), { timeout: 60_000 }).not.toBe("");
    const first = await idOf("first");
    const second = await idOf("second");
    const third = await idOf("third");
    return {
      launched,
      github,
      git,
      hosted,
      repoDir,
      page,
      cardTitles,
      saved,
      builtOn,
      batch,
      approvedAt,
      approve,
      heard,
      moved,
      first,
      second,
      third,
    };
  } catch (caught) {
    await launched.close();
    await github.close();
    throw caught;
  }
}

/**
 * A failed section keeps what the batch's carry of a part reads, beside its trace: the
 * scratch record goes when the app closes, and the app's logs name neither.
 */
function keepCarryFacts(chain: Chain): void {
  const parts = CHAIN.map((part) => {
    const record = chain.saved(chain[part]);
    return {
      part,
      task: chain[part],
      builtOn: record?.shape?.built_on,
      headSha: record?.delivery?.headSha,
      unpushed: record?.delivery?.unpushed,
      mergeAuthorization: record?.delivery?.mergeAuthorization,
    };
  });
  writeFileSync(
    test.info().outputPath("carry-facts.json"),
    JSON.stringify({ batch: chain.batch(), parts }, null, 2),
  );
}

/** The captain's Resume on the Batches panel, which forms the batch a paused line waits for. */
async function resumeBatches(page: Chain["page"]): Promise<void> {
  const panel = page.locator('[data-side-panel="batches-panel"]');
  if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
    await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
  await pressKey(
    panelBody(page, "batches-panel").locator('[data-batches-stop="resume:repo-meterlab"]'),
    "Enter",
  );
}

async function onChain(prefix: string, section: (chain: Chain) => Promise<void>, paused = false) {
  const chain = await startChain(prefix, paused);
  try {
    await section(chain);
  } catch (caught) {
    keepCarryFacts(chain);
    throw caught;
  } finally {
    await chain.launched.close();
    await chain.github.close();
  }
}

/**
 * INF-5269's plan, part 3, the captain's "Approve and build": a part that
 * started on the approved version of the part under it follows that part.
 * When the parent changes its work, the part hears once how to replay only its own commits.
 * A verified pure rebase can carry an approved child without that instruction. Under
 * the captain's kept approval, its repair onto that newer version is
 * accepted with only its own paths compared, and the approval stays. Without
 * an approval, a merge card at a version that does not hold the newer
 * version is refused in the batch line's words, and the card at the
 * replayed version goes up and moves its recorded base. The parts still
 * merge in order, each as one commit of its own difference.
 * The batches stay paused until the parts are repaired, so each repair is of a
 * version waiting in line: one a running batch carries waits for that batch
 * (docs/forge.md, "A repair while its batch runs").
 *
 * Real git supplies the crewmates' commits, rebases and the app's own
 * combine and push; a disposable GitHub serves a project on batched pull
 * requests, each pushed branch's passing check and the batch pull requests
 * the app opens, and records each merge, moving the project's default
 * branch as GitHub does. The crewmates' moves are scripted
 * (`scenarios/followBase.ts`); the first part's move starts from the
 * journey's own words in its Crewmate tab, after the journey moves the
 * default branch. One journey: each section needs the one before it.
 * Completion signals are the host's own records: the tasks' recorded
 * bases and approvals, the steers in the crewmates' requests, the merges and
 * the default branch's commits. Requires desktop Electron and local git; no
 * real sign-in or shared pull request.
 */
test("a chained part follows the newer approved version of the part under it", async () => {
  test.setTimeout(8 * 60_000);
  await onChain(
    "infinitary-follow-base-",
    async (chain) => {
      const {
        github,
        git,
        hosted,
        repoDir,
        page,
        cardTitles,
        saved,
        builtOn,
        approvedAt,
        approve,
        heard,
        moved,
        first,
        second,
        third,
      } = chain;
      await approve("first");
      const firstApproved = approvedAt(first) ?? "";
      await expect.poll(() => builtOn(second), { timeout: 60_000 }).toBe(firstApproved);
      await expect.poll(cardTitles, { timeout: 120_000 }).toContain(chainTitle("second"));
      await approve("second");
      const secondApproved = approvedAt(second) ?? "";
      await expect.poll(() => builtOn(third), { timeout: 60_000 }).toBe(secondApproved);
      await expect.poll(cardTitles, { timeout: 120_000 }).toContain(chainTitle("third"));
      const thirdOffered = git("rev-parse", `refs/heads/${saved(third)?.branch}`);
      expect(heard(MOVED_BETWEEN)).toBe(0);
      expect(github.merges()).toEqual([]);

      writeFileSync(join(repoDir, "dial.txt"), "dial\n");
      git("add", "dial.txt");
      git("commit", "-m", "chore: add the dial");
      git("push", "--quiet", "origin", "main");
      await page.evaluate(([id, words]) => window.infinitary.task.steer(id, words), [
        first,
        `${BRING_FIRST_UP_TO_DATE}, ${CHANGE_FIRST_WORK}`,
      ] as const);
      await expect.poll(() => approvedAt(first), { timeout: 120_000 }).not.toBe(firstApproved);
      const firstRepaired = approvedAt(first) ?? "";
      expect(git("rev-parse", `${firstRepaired}~1`)).toBe(git("rev-parse", "main"));

      expect(git("show", `${firstRepaired}:first.txt`)).toBe("first, updated");
      // told-newer and repair-accepts: the second part hears once, replays, and its repair is accepted.
      await expect
        .poll(() => heard(moved(first, "first", firstApproved, firstRepaired)), {
          timeout: 120_000,
        })
        .toBe(1);
      await expect.poll(() => approvedAt(second), { timeout: 120_000 }).not.toBe(secondApproved);
      const secondRepaired = approvedAt(second) ?? "";
      expect(saved(second)?.delivery?.mergeAuthorization?.approvedHead).toBe(secondApproved);
      await expect.poll(() => builtOn(second), { timeout: 30_000 }).toBe(firstRepaired);
      expect(git("rev-parse", `${secondRepaired}~1`)).toBe(firstRepaired);
      expect(git("show", "--name-only", "--format=", secondRepaired)).toBe("second.txt");

      // told-newer and stale-card-refused: the third part hears once; its card at the old version is refused.
      await expect
        .poll(() => heard(moved(second, "second", secondApproved, secondRepaired)), {
          timeout: 120_000,
        })
        .toBe(1);
      await expect
        .poll(() => heard(LEFT_OUT_WORDS.behindBase(secondRepaired)), { timeout: 120_000 })
        .toBe(1);
      await expect.poll(() => heard(FOLLOWED("third")), { timeout: 120_000 }).toBeGreaterThan(0);
      expect(git("rev-parse", `refs/heads/${saved(third)?.branch}`)).not.toBe(thirdOffered);
      expect(builtOn(third)).toBe(secondRepaired);
      expect(await cardTitles()).toContain(chainTitle("third"));
      await approve("third");
      // Each part heard each move exactly once, after every sweep so far.
      expect(heard(moved(first, "first", firstApproved, firstRepaired))).toBe(1);
      expect(heard(moved(second, "second", secondApproved, secondRepaired))).toBe(1);

      await resumeBatches(page);
      github.setOpenedChecks(PASSED);
      for (const pull of github.pulls())
        if (!pull.merged && !pull.closed) github.setPullChecks(pull.number, PASSED);
      await expect
        .poll(() => [first, second, third].map((id) => saved(id)?.closedReason ?? null), {
          timeout: 180_000,
        })
        .toEqual(["merged", "merged", "merged"]);
      expect(hosted("log", "--format=%s", "-4", "main").split("\n")).toEqual([
        chainTitle("third"),
        chainTitle("second"),
        chainTitle("first"),
        "chore: add the dial",
      ]);
      expect(hosted("show", "--name-only", "--format=", "main")).toBe("third.txt");
      expect(hosted("show", "--name-only", "--format=", "main~1")).toBe("second.txt");
      expect(hosted("show", "--name-only", "--format=", "main~2")).toBe("first.txt");
    },
    true,
  );
});

// Intent: the approved host-apply plan carries an unchanged child and its original approval through a pure parent rebase.
test("three approved parts merge without rewriting the child on a pure parent rebase", async () => {
  test.setTimeout(8 * 60_000);
  await onChain(
    "infinitary-approved-stack-",
    async (chain) => {
      const {
        page,
        git,
        hosted,
        repoDir,
        approve,
        approvedAt,
        cardTitles,
        first,
        second,
        third,
        builtOn,
        saved,
        heard,
        github,
        batch,
      } = chain;
      for (const part of ["first", "second", "third"] as const) {
        await expect.poll(cardTitles, { timeout: 120_000 }).toContain(chainTitle(part));
        await approve(part);
        await expect
          .poll(() => batch()?.line.map((c) => c.taskId), { timeout: 60_000 })
          .toContain(chain[part]);
      }
      const old = approvedAt(first),
        child = approvedAt(second),
        top = approvedAt(third);
      const permission = saved(second)?.delivery?.mergeAuthorization?.id;
      writeFileSync(join(repoDir, "dial.txt"), "dial\n");
      git("add", "dial.txt");
      git("commit", "-m", "chore: add the dial");
      git("push", "--quiet", "origin", "main");
      await page.evaluate(([id, text]) => window.infinitary.task.steer(id, text), [
        first,
        BRING_FIRST_UP_TO_DATE,
      ] as const);
      await expect.poll(() => approvedAt(first), { timeout: 120_000 }).not.toBe(old);
      const repaired = approvedAt(first);
      await expect
        .poll(() => batch()?.line.find((c) => c.taskId === first)?.head, { timeout: 120_000 })
        .toBe(repaired);
      await expect
        .poll(() => ownBatchFitted(batch()), { timeout: 120_000 })
        .toEqual([chainTitle("first"), chainTitle("second"), chainTitle("third")]);
      await resumeBatches(page);
      await expect
        .poll(() => batch()?.open?.members.map((c) => c.head), { timeout: 120_000 })
        .toEqual([approvedAt(first), child, top]);
      const joined = batch()!.open!;
      expect(joined.members[1]?.appliedParent).toBe(approvedAt(first));
      expect(git("show", "--name-only", "--format=", joined.members[1]!.commit)).toBe("second.txt");
      expect(git("show", `${joined.head}:dial.txt`)).toBe("dial");
      expect(builtOn(second)).toBe(old);
      expect(saved(second)?.delivery?.mergeAuthorization?.id).toBe(permission);
      expect(heard(MOVED_BETWEEN)).toBe(0);
      expect(github.merges()).toEqual([]);
      github.setOpenedChecks(PASSED);
      for (const pull of github.pulls()) github.setPullChecks(pull.number, PASSED);
      await expect
        .poll(() => [first, second, third].map((id) => saved(id)?.closedReason), {
          timeout: 180_000,
        })
        .toEqual(["merged", "merged", "merged"]);
      expect(hosted("log", "--format=%s", "-4", "main").split("\n")).toEqual([
        chainTitle("third"),
        chainTitle("second"),
        chainTitle("first"),
        "chore: add the dial",
      ]);
      expect(heard(MOVED_BETWEEN)).toBe(0);
    },
    true,
  );
});

/**
 * INF-5269's plan, part 3: a part that started on the approved version of
 * the part under it is told once when that part closes without merging.
 * The captain drops the first part from its record while its approved
 * change waits in the batch line; the second part, building on that
 * approved version, hears the closed-unmerged steer once, naming the first
 * part and the version it builds on, instead of the closed dependency's
 * steer, and reports. Completion signals are the host's records: the first
 * part's close, the steers in the crewmate's requests and its report.
 */
test("a chained part is told once when the part under it closes without merging", async () => {
  test.setTimeout(6 * 60_000);
  await onChain("infinitary-follow-base-closed-", async (chain) => {
    const { page, cardTitles, saved, builtOn, approvedAt, approve, heard, first, second } = chain;
    await approve("first");
    const firstApproved = approvedAt(first) ?? "";
    await expect.poll(() => builtOn(second), { timeout: 60_000 }).toBe(firstApproved);
    await expect.poll(cardTitles, { timeout: 120_000 }).toContain(chainTitle("second"));
    const told = closedSteer(
      {
        key: saved(first)?.key || first,
        title: chainTask("meterlab", "first"),
        head: firstApproved,
      },
      "dropped",
    );
    expect(heard(told)).toBe(0);

    // told-closed: the captain drops the first part from its record.
    await openRecord(page, saved(first)?.key ?? "", first);
    await recordBarButton(page, "end").click();
    await expect(recordBar(page)).toHaveAttribute("data-record-footer", "confirm");
    await recordBarButton(page, "next").click();
    await expect.poll(() => saved(first)?.status, { timeout: 30_000 }).toBe("dropped");
    if ((await recordCard(page).count()) > 0) {
      await hideRecord(page).click();
      await expect(recordCard(page)).toHaveCount(0);
    }
    await expect
      .poll(() => heard(CLOSED_REPORT("second")), { timeout: 120_000 })
      .toBeGreaterThan(0);
    expect(heard(told)).toBe(1);
    expect(heard(CLOSED_UNDER)).toBe(1);
    // Instead of, never beside, the closed dependency's steer.
    expect(DROPPED_WAIT).not.toBe("");
    expect(heard(DROPPED_WAIT)).toBe(0);
  });
});

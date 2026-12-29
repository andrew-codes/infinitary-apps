import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Card } from "@shared/cards";
import { englishOf, said } from "@shared/i18n/said";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeHost, waitFor } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../tests/helpers/taskDelivery";
import { type Core, startCore } from "./index";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { seedTask } from "./tasks/seedTask";
import { git } from "./workspace/git";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Outside reports #1231 and #1776: with a merge card open on a change that
 * adds or edits a file under `.infinitary/`, every start failed with
 * "Cannot access 'scheduler' before initialization", because restoring the
 * card drew its project-files line (docs/project-files.md, "On a merge
 * card") before the core had made the scheduler that names the rules.
 */
describe("a merge card on a change to the project's own files, open at a restart", () => {
  let core: Core | undefined;
  let userDataDir: string;

  afterEach(async () => {
    await core?.dispose();
    core = undefined;
    await catalogRefreshesSettled();
    rmSync(userDataDir, { recursive: true, force: true });
  });

  it("starts, and the restored card says what merging does to each rule by its name (#1231, #1776)", async () => {
    userDataDir = scratchDir("infinitary-core-project-files-card-");
    process.env.PI_OFFLINE = "1";
    const earlier = await startCore(fakeHost(userDataDir).host);
    core = earlier;
    const { repo } = await earlier.services.repos.setup({ kind: "init", name: "harbour" });
    const commit = async (files: Record<string, string>, message: string) => {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(repo.path, path)), { recursive: true });
        writeFileSync(join(repo.path, path), text);
      }
      await git(repo.path, ["add", "-A"]);
      await git(repo.path, [
        "-c",
        "user.name=Harbour",
        "-c",
        "user.email=harbour@localhost",
        "commit",
        "--quiet",
        "-m",
        message,
      ]);
    };
    // The default branch declares the nightly rule, which the app reads in turned off.
    await commit(
      {
        ".infinitary/rules/nightly.json": JSON.stringify({
          name: "Nightly sweep",
          when: { kind: "every", minutes: 1440 },
        }),
        ".infinitary/rules/nightly.md": "Sweep the docs for broken links.",
      },
      "Add the nightly rule",
    );
    await earlier.services.projectFiles.read(repo.id, { fetch: false });
    expect(earlier.services.scheduler.fileRules(repo.id).map((rule) => rule.name)).toEqual([
      "Nightly sweep",
    ]);
    // The task's change adds the triage rule and rewrites the nightly rule's prompt.
    const defaultBranch = await git(repo.path, ["branch", "--show-current"]);
    await git(repo.path, ["switch", "--quiet", "-c", "inf/triage-rule"]);
    await commit(
      {
        ".infinitary/rules/triage.json": JSON.stringify({
          name: "Triage",
          when: { kind: "every", minutes: 60 },
        }),
        ".infinitary/rules/triage.md": "Label each new issue.",
        ".infinitary/rules/nightly.md": "Sweep the docs and the site for broken links.",
      },
      "Add the triage rule",
    );
    const head = await git(repo.path, ["rev-parse", "HEAD"]);
    await git(repo.path, ["switch", "--quiet", defaultBranch]);
    seedTask(earlier.services.tasks, {
      id: "t-triage",
      title: "Add the triage rule",
      status: "idle",
      repoId: repo.id,
      repoDir: repo.path,
      branch: "inf/triage-rule",
    });
    seedDelivery(earlier.services.tasks, "t-triage", { mode: "queue-pr", headSha: head });
    earlier.services.supervisor.cards.hostCards.raiseHostCard({
      id: "card-merge-triage",
      taskId: "t-triage",
      title: "Add the triage rule",
      meta: "the app",
      body: '<p>The triage rule is ready to merge.</p><div class="inf-facts" data-facts></div>',
      actions: [
        {
          id: "merge",
          label: "Merge",
          variant: "primary",
          effect: { kind: "merge", after: "close" },
        },
      ],
    });
    const filesLine = (cards: readonly Card[]) => {
      const body = cards.find((card) => card.id === "card-merge-triage")?.body ?? "";
      const line = body.match(/<div class="inf-foot-files" data-project-files>(.*?)<\/div>/)?.[1];
      return [...(line ?? "").matchAll(/<p [^>]*>([^<]*)<\/p>/g)].map((each) => each[1]);
    };
    const shown = () => earlier.services.supervisor.cards.snapshot();
    // The app reads what the change does under .infinitary/ from git and draws it on the card.
    await waitFor(() => filesLine(shown()).length === 2, 30_000);
    await earlier.dispose();
    core = undefined;
    await catalogRefreshesSettled();

    const next = await startCore(fakeHost(userDataDir).host);
    core = next;
    expect(filesLine(await next.dispatch("inf:cards:list", []))).toEqual([
      englishOf(said("projectFilesMergePrompt", { rule: "Nightly sweep" })),
      englishOf(said("projectFilesMergeAdd", { rule: "triage" })),
    ]);
  }, 60_000);
});

/**
 * INF-14675's approved plan, parts 1 and 2, and INF-8221's: the card that adds
 * a folder, and the one that moves its repository to another project, say what
 * the folder's own `.infinitary/` files bring. Each card's own tests hold its
 * words over counts they are handed; this holds that the booted core counts a
 * real folder's files for both.
 */
describe("a folder whose own files bring a rule, a runbook and a panel", () => {
  let core: Core | undefined;
  let userDataDir: string;

  afterEach(async () => {
    await core?.dispose();
    core = undefined;
    await catalogRefreshesSettled();
    rmSync(userDataDir, { recursive: true, force: true });
  });

  it("is counted on the card that adds it and on the card that moves it to another project", async () => {
    userDataDir = scratchDir("infinitary-core-project-files-count-");
    process.env.PI_OFFLINE = "1";
    core = await startCore(fakeHost(userDataDir).host);
    const { repos, projectFiles, projectSetups, projectChanges, supervisor } = core.services;
    const folder = scratchDir("infinitary-core-tide-tables-");
    const files: Record<string, string> = {
      "README.md": "# Tide tables\n",
      ".infinitary/rules/nightly.json": JSON.stringify({
        name: "Nightly sweep",
        when: { kind: "every", minutes: 1440 },
      }),
      ".infinitary/rules/nightly.md": "Sweep the docs for broken links.",
      ".infinitary/runbooks/release/runbook.json": JSON.stringify({
        id: "release",
        name: "Release",
        description: "How a release of the tide tables goes out.",
        firstmate: "firstmate.md",
        firstmateWhen: "Before planning a release.",
      }),
      ".infinitary/runbooks/release/firstmate.md": "Plan each release with its notes first.\n",
      ".infinitary/panels/deploys/manifest.json": JSON.stringify({
        title: "Deploys",
        placement: { x: "left", y: "top" },
        size: "content",
        reads: ["tasks"],
      }),
      ".infinitary/panels/deploys/panel.tsx":
        "export default function Panel() {\n  return <p>Deploys</p>;\n}\n",
    };
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    }
    await git(folder, ["init", "--quiet", "--initial-branch=main"]);
    await git(folder, ["add", "-A"]);
    await git(folder, [
      "-c",
      "user.name=Harbour",
      "-c",
      "user.email=harbour@localhost",
      "commit",
      "--quiet",
      "-m",
      "Start the tide tables",
    ]);
    const missing = (cardId: string | undefined, lines: string[]) => {
      const card = supervisor.cards.snapshot().find((each) => each.id === cardId);
      const body = (card?.body ?? "").replaceAll("&#39;", "'");
      return lines.filter((line) => !body.includes(`>${line}<`));
    };

    const setup = await projectSetups.propose({ kind: "adopt", path: folder, name: "tide-tables" });
    expect(
      missing(setup.cardId, [
        "Its files bring 1 runbook, which arrives off; Settings, Runbooks turns it on.",
        "Its files bring 1 panel, which arrives off; Settings, Panels turns it on.",
      ]),
    ).toEqual([]);

    const { repo } = await repos.setup({ kind: "adopt", path: folder, name: "tide-tables" });
    const { repo: sea } = await repos.setup({ kind: "init", name: "sea" });
    await projectFiles.read(repo.id, { fetch: false });
    const project = repos.projectOf(sea.id);
    if (!project) throw new Error("The sea repository has no project.");
    await projectChanges.request(
      "project-move",
      { repoIds: [repo.id], project: project.key },
      { kind: "firstmate", wake: "other" },
    );
    expect(
      missing(`card-project-change-project-move-${project.id}`, [
        "1 automation from the moving repositories' files moves to sea turned off; turn it on again there.",
        "1 runbook from the moving repositories' files arrives in sea off; add it again there to use it.",
        "1 panel from the moving repositories' files arrives in sea off; add it again there to show it.",
      ]),
    ).toEqual([]);
  }, 60_000);
});

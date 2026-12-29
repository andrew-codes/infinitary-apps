import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterAll, describe, expect, it } from "vitest";
import { selectProbes } from "../scripts/affected-probes.ts";
import { CONTRACTS_PATH } from "../scripts/generate-personal-env.ts";
import { MAC_UNIT_FILES } from "../scripts/mac-unit-tests.ts";
import {
  type FileReport,
  ledgerFromReports,
  readLedger,
  serializeLedger,
  WIDE_READER,
} from "../scripts/read-ledger.ts";
import { REACH_TIMINGS_FILE, SHARD_TIMINGS_FILE } from "../scripts/shard-balance.ts";
import { unitFiles } from "../scripts/unit-files.ts";
import { directUnitReach, TWO_HOP_IMPORTER_CAP } from "../scripts/unit-reach.ts";
import { PNPM_LOCKFILE } from "../scripts/unit-reach-links.ts";
import { selectLinuxReach } from "../scripts/unit-repeats.ts";

// INF-2394 measure 3: exercise the actual consumers that motivated local
// direct reach, without a synthetic graph or a transitive dependency sweep.
const root = resolve(import.meta.dirname, "..");
describe("local direct unit reach", () => {
  // The committed ledger is rebuilt daily from what every test read, so a pin of what imports
  // alone select passes this empty one, or a day's new read would change its answer.
  const noReads = ledgerFromReports([], undefined, () => true, unitFiles(root));

  it("selects relative, aliased, and capped two-hop imports but not unrelated or hub two-hop readers", () => {
    const readers = [
      "tests/generate-self-source.test.ts",
      "tests/phone-order.test.ts",
      "tests/unit-repeats.test.ts",
    ];
    expect(directUnitReach(["src/shared/ipc.ts"], readers, root, "", noReads)).toEqual([
      "tests/generate-self-source.test.ts",
    ]);
    // The phone order test reads the contract's version from its own file, so an edit there selects it.
    expect(directUnitReach(["src/shared/protocolVersion.ts"], readers, root, "", noReads)).toEqual([
      "tests/phone-order.test.ts",
    ]);
    // INF-9437: unit-repeats.test imports unit-reach (under TWO_HOP_IMPORTER_CAP test importers), which imports
    // read-ledger; the test must not import read-ledger itself, or this passes with two-hop reach broken.
    expect(
      directUnitReach(
        ["scripts/read-ledger.ts"],
        ["tests/unit-repeats.test.ts"],
        root,
        "",
        noReads,
      ),
    ).toEqual(["tests/unit-repeats.test.ts"]);
    // A middle module with more than TWO_HOP_IMPORTER_CAP test importers (src/core/storage/db.ts)
    // does not select arbitrary two-hop importers that have no explicit contract row.
    expect(TWO_HOP_IMPORTER_CAP).toBe(25);
    expect(
      directUnitReach(
        ["src/core/storage/migrations.ts"],
        ["src/core/storage/cardStore.test.ts"],
        root,
        "",
        noReads,
      ),
    ).toEqual([]);
  });

  it("resolves the renderer UI alias for its direct panel consumers", () => {
    expect(
      directUnitReach(
        ["src/renderer/src/design/index.ts"],
        ["src/panels/now/boardMoves.test.ts"],
        root,
      ),
    ).toEqual(["src/panels/now/boardMoves.test.ts"]);
  });

  it("selects workflow readers by literal path, not just module imports", () => {
    const readers = [
      "tests/unit-repeats-workflow.test.ts",
      "tests/release-workflows-main-check.test.ts",
      "tests/phone-order.test.ts",
      "src/shared/actions.test.ts",
    ];
    // phone-order.test.ts reads every workflow's job names through
    // tests/helpers/ciJobNames.ts, a declared reader since INF-7820's audit.
    expect(directUnitReach([".github/workflows/ci.yml"], readers, root)).toEqual([
      "tests/phone-order.test.ts",
      "tests/release-workflows-main-check.test.ts",
      "tests/unit-repeats-workflow.test.ts",
    ]);
    expect(directUnitReach(["unrelated/ci.yml"], readers, root)).toEqual([]);
  });

  it("selects joined paths and workflow template directory readers", () => {
    expect(
      directUnitReach(
        ["packaging/old-cask-switch.json"],
        ["tests/release-workflows-resolve.test.ts"],
        root,
      ),
    ).toEqual(["tests/release-workflows-resolve.test.ts"]);
    expect(
      directUnitReach(
        [".github/workflows/republish-casks.yml"],
        ["tests/release-workflows-pr-checks.test.ts"],
        root,
      ),
    ).toEqual(["tests/release-workflows-pr-checks.test.ts"]);
  });

  // INF-2426: b4c11e3fd and 61ba81374 edited the testing runbook's text and
  // broke the crewmate budget and the guidance contract on main, because the
  // runbook text is imported by piResources.ts, never by a test.
  // INF-1988 moves Testing to Markdown; Care remains a real imported JSON fixture.
  it("selects the tests that read a runbook's text through the module importing it", () => {
    const readers = [
      "tests/crewmate-fixed-context.test.ts",
      "src/core/pi/firstmateSession.instructions.contract.test.ts",
      // seat.ts imports piResources.ts: an importer of the importer stays out.
      "src/core/orchestrator/seat.test.ts",
    ];
    expect(directUnitReach(["resources/runbooks/care/default.json"], readers, root)).toEqual([
      "src/core/pi/firstmateSession.instructions.contract.test.ts",
      "tests/crewmate-fixed-context.test.ts",
    ]);
    expect(
      directUnitReach(
        ["resources/runbooks/naming/runbook.json"],
        ["tests/naming-replacement.test.ts", "src/core/workspace/naming.test.ts", ...readers],
        root,
      ),
    ).toEqual(["tests/naming-replacement.test.ts"]);
  });

  // INF-2925's audit, the captain's fix-1: "Widen the pull request's unit
  // selection one step for served text, so a runbook or generated-fallback
  // change runs the budget and prompt tests." PR 1166 changed exactly these
  // files; its pull request selected only tests/release-notes.test.ts, and
  // its 41 tokens over the crew budget first failed in the swept batch.
  it("selects the budget and prompt tests for a runbook and generated-fallback change", () => {
    const changed = [
      "docs/runbooks.md",
      "release-notes/changes/repairs-stop-on-evidence.json",
      "resources/runbooks/delivery/crew.md",
      "src/core/pi/firstmateSession.instructions.contract.test.ts",
      "src/core/runbooks/fallback.generated.ts",
      "src/core/runbooks/runbooks.test.ts",
    ];
    const readers = [
      "tests/crewmate-fixed-context.test.ts",
      "tests/firstmate-fixed-context.test.ts",
      "tests/served-boundary.test.ts",
      // seat.ts imports piResources.ts: an importer of the importer stays out.
      "src/core/orchestrator/seat.test.ts",
    ];
    expect(directUnitReach(changed, readers, root)).toEqual([
      "tests/crewmate-fixed-context.test.ts",
      "tests/firstmate-fixed-context.test.ts",
      "tests/served-boundary.test.ts",
    ]);
    // A runbook the app loads from its folder reaches the tests that name
    // the folder, never ones that only name the resources folder above it.
    expect(
      directUnitReach(
        ["resources/runbooks/care/guide.md"],
        [
          "src/core/runbooks/runbooks.test.ts",
          "tests/eval-host-runbooks.test.ts",
          "src/shared/resources.test.ts",
        ],
        root,
      ),
    ).toEqual(["src/core/runbooks/runbooks.test.ts", "tests/eval-host-runbooks.test.ts"]);
  });

  // INF-3262's accepted repair: these real indirect contracts failed late;
  // declare only their owners, without selecting arbitrary transitive readers.
  it("selects the six audited contracts only for their declared indirect owners", () => {
    const inventories = ["src/shared/actions.test.ts", "src/shared/ipc.test.ts"];
    const migrations = [
      "src/core/storage/decisionMigrations.test.ts",
      "src/core/storage/inboxMigrations.test.ts",
      "src/core/storage/retireKeepOpen.test.ts",
    ];
    const policy = ["src/core/orchestrator/settleService.boundary.test.ts"];
    const readers = [...inventories, ...migrations, ...policy];
    expect(directUnitReach(["src/shared/channels/settings.ts"], readers, root)).toEqual(
      inventories,
    );
    expect(directUnitReach(["src/core/storage/migrations.ts"], readers, root)).toEqual(migrations);
    // Other migration tests directly import taskService; this pins only the
    // formerly missed policy consumer, not the existing direct readers.
    expect(directUnitReach(["src/core/tasks/taskService.ts"], policy, root)).toEqual(policy);
    expect(directUnitReach(["src/renderer/src/design/index.ts"], readers, root)).toEqual([]);
    // The channel folder is an explicit owner, including a deleted definition.
    expect(directUnitReach(["src/shared/channels/removed.ts"], readers, root)).toEqual(inventories);
    expect(
      directUnitReach(["src/shared/channels/settings.ts", ...inventories], readers, root),
    ).toEqual([]);
  });

  // The page's panel places table copies each channel's reach out of the contract, so a reach
  // change in a channel file must run the test that holds the table to it.
  it("selects the panel places test for a channel definition", () => {
    const places = "src/shared/panelChangePlace.test.ts";
    expect(directUnitReach(["src/shared/channels/settings.ts"], [places], root)).toEqual([places]);
    expect(directUnitReach(["src/shared/panelChanges.ts"], [places], root)).toEqual([places]);
    expect(directUnitReach(["src/shared/composer.ts"], [places], root)).toEqual([]);
  });

  // The accepted daily velocity audit asks inventory tests to name their
  // covered files, beyond the six explicit contract edges already installed.
  it.each([
    "src/shared/decisions.ts",
    "src/shared/preferences.ts",
    "src/shared/quota.ts",
    "src/shared/sharing.ts",
    "src/shared/update.ts",
  ])("routes the action inventory to the PR check for its declared schema %s", (schema) => {
    const inventory = "src/shared/actions.test.ts";
    expect(directUnitReach([schema], [inventory], root)).toEqual([inventory]);
    expect(selectLinuxReach([schema], root).run).toContain(inventory);
    expect(directUnitReach([schema, inventory], [inventory], root)).toEqual([]);
  });

  // A contracts edit without `pnpm generate:personal-env` passed its pull
  // request check and failed the merge batch: the freshness test reads the
  // contracts only through the generator's path, so it declares that read.
  it("routes the personal contracts' freshness test to the PR check when the contracts change", () => {
    const freshness = "src/core/personal/infinitaryEnv.test.ts";
    const contracts = relative(root, CONTRACTS_PATH);
    expect(directUnitReach([contracts], [freshness], root)).toEqual([freshness]);
    expect(selectLinuxReach([contracts], root).run).toContain(freshness);
    expect(directUnitReach(["src/shared/voice.ts"], [freshness], root)).toEqual([]);
    expect(directUnitReach([contracts, freshness], [freshness], root)).toEqual([]);
  });

  // INF-3545, INF-3614 and INF-3678: four changes passed their pull request
  // checks and failed the merge batch on a test that pins their output through
  // another module. Each change's own product files, as its pull request had them.
  it("routes the pins of a changed output to the PR check", () => {
    const contract = "src/shared/publishedContract.test.ts";
    const feed = "src/core/orchestrator/crewFacts.test.ts";
    const wakes = [
      "src/core/orchestrator/wakes.words.batches.test.ts",
      "src/core/orchestrator/wakes.words.cards.test.ts",
      "src/core/orchestrator/wakes.words.corrections.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.captain.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.checks.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.forge.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.jobs.test.ts",
      "src/core/orchestrator/wakes.words.crewmate.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.captain.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.idle.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.notices.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.outages.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.reports.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.starts.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.test.ts",
      "src/core/orchestrator/wakes.words.firstmate.turns.test.ts",
    ];
    const pins = [contract, feed, ...wakes];
    // PR 1408 widened the devices requests and regenerated the contract.
    const devices = ["docs/contract.json", "src/shared/channels/devices.ts"];
    expect(directUnitReach(devices, pins, root)).toEqual([contract]);
    expect(selectLinuxReach(devices, root).run).toContain(contract);
    // PR 1427 renamed the Starting feed line.
    expect(directUnitReach(["src/core/orchestrator/starts.ts"], pins, root)).toEqual([feed]);
    expect(selectLinuxReach(["src/core/orchestrator/starts.ts"], root).run).toContain(feed);
    // PR 1452 added a sentence to the review findings wake, and PR 1444
    // reworded the queue update offer in the notice wakes; wakes.ts itself
    // and its other word modules reach the same pins.
    for (const words of [
      "src/core/orchestrator/reportWakes.ts",
      "src/core/orchestrator/noticeWakes.ts",
      "src/core/orchestrator/wakes.ts",
      "src/core/orchestrator/captainWakes.ts",
    ]) {
      expect(directUnitReach([words], pins, root)).toEqual(wakes);
      expect(selectLinuxReach([words], root).run).toEqual(expect.arrayContaining(wakes));
    }
    expect(directUnitReach(["src/core/orchestrator/mainCheckWake.ts"], pins, root)).toEqual([]);
    expect(directUnitReach(["src/shared/voice.ts"], pins, root)).toEqual([]);
    // An edited pin keeps its own three rounds.
    expect(directUnitReach(["src/core/orchestrator/starts.ts", feed], pins, root)).toEqual([]);
  });

  // Two changes passed their pull request checks and failed the merge batch on
  // a Claude test that reaches them only through another file. Each change's
  // product files, as its pull request had them when the batch ran.
  it("routes the Claude session contract and classifier tests to the PR check for their indirect owners", () => {
    const contracts = [
      "src/core/claude/claudeSession.contract.integration.test.ts",
      "src/core/claude/claudeSession.contract.test.ts",
    ];
    const classifier = "src/core/claude/claudeClassifierSession.integration.test.ts";
    const readers = [classifier, ...contracts];
    // PR 1524 stamped the seat's prompt per backend; the contract tests read
    // the stamp through tests/helpers/sessionContract.ts.
    const seat = ["src/core/orchestrator/seat.ts", "src/core/pi/piResources.ts"];
    // The classifier test imports both modules directly, so it runs too.
    for (const owner of seat) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(contracts));
    }
    // PR 1589 gave the provider catalog an import that plain Node could not load.
    // Both integration tests must run even when their middle modules outgrow the two-hop cap.
    expect(directUnitReach(["src/shared/providers.ts"], readers, root)).toEqual([
      classifier,
      "src/core/claude/claudeSession.contract.integration.test.ts",
    ]);
    expect(selectLinuxReach(["src/shared/providers.ts"], root).run).toContain(classifier);
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
    expect(directUnitReach(["src/core/orchestrator/seatDigest.ts"], contracts, root)).toEqual([]);
    // An edited reader keeps its own three rounds.
    expect(directUnitReach([...seat, ...contracts], contracts, root)).toEqual([]);
  });

  // INF-17300's approved part: one file per entry, with no test losing a case,
  // so a change to one entry still selects the tests that load its folder.
  it.each([
    ["tests/firstmate-ledger/quit-rule.ts", ["tests/firstmate-fixed-context.test.ts"]],
    [
      "scripts/live-voice/calls/08-card-moves.ts",
      ["tests/live-voice-score.test.ts", "tests/live-voice-words.test.ts"],
    ],
    [
      "scripts/live-voice/cards/dark.ts",
      ["tests/live-voice-score.test.ts", "tests/live-voice-words.test.ts"],
    ],
  ])("routes a change to the listed entry %s to the tests that load it", (entry, readers) => {
    expect(directUnitReach([entry], readers, root)).toEqual(readers);
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // INF-6259's weekly audit, the captain's pick "Twelve reach links": twelve
  // changes passed their branch checks and failed the merge batch on a test
  // that reaches the changed file only through a helper or an import chain.
  // Each case is one change's product file, as it had it, and the tests it
  // broke.
  it.each([
    [
      "src/core/forge/forge.ts",
      [
        "src/core/orchestrator/changeCutover.test.ts",
        "src/core/orchestrator/changePublication.stories.test.ts",
        "src/core/orchestrator/mergeReviews.contributor.test.ts",
        "src/core/orchestrator/mergeReviews.skipRules.test.ts",
        "src/core/orchestrator/mergeReviews.test.ts",
      ],
    ],
    ["src/core/orchestrator/changePublication.ts", ["src/core/placed/placedWorkingCopies.test.ts"]],
    ["src/core/orchestrator/changeContext.ts", ["src/core/placed/placedWorkingCopies.test.ts"]],
    ["src/core/pi/taskTools.ts", ["tests/firstmate-fixed-context.test.ts"]],
    ["src/core/pi/forgeTools.ts", ["tests/crewmate-fixed-context.test.ts"]],
    ["src/core/tasks/workPresentation.ts", ["src/core/core.projects.test.ts"]],
    ["src/core/storage/cardStore.ts", ["src/core/storage/cardThreadMigrations.test.ts"]],
    ["src/core/storage/cardThreadRows.ts", ["src/core/storage/cardThreadMigrations.test.ts"]],
    ["src/core/placed/placedLedger.ts", ["src/core/placed/placedClaude.contract.test.ts"]],
    ["src/core/program/programRunner.ts", ["src/core/orchestrator/crewPrograms.test.ts"]],
    ["src/core/placed/placedCopies.ts", ["src/core/placed/placedCallbacks.test.ts"]],
    ["src/shared/holds.ts", ["src/core/orchestrator/wakes.words.crewmate.test.ts"]],
    ["src/core/forge/index.ts", ["tests/gitlabMergeReview.test.ts"]],
    ["src/core/placed/placedCopies.ts", ["src/core/placed/placedSignIns.test.ts"]],
    [
      "src/core/notifications.ts",
      ["src/core/core.projects.test.ts", "src/main/shell.beside.test.ts"],
    ],
  ])(
    "routes the readers a change to %s broke in the merge batch to the PR check",
    (owner, broke) => {
      expect(directUnitReach([owner], broke, root)).toEqual(broke);
      expect(directUnitReach(["src/shared/voice.ts"], broke, root)).toEqual([]);
      // An edited reader keeps its own three rounds.
      expect(directUnitReach([owner, ...broke], broke, root)).toEqual([]);
    },
  );

  // INF-7820's weekly audit, the captain's pick "Four reach rows": each case
  // is one late failure's changed file and the tests the merge batch failed
  // on, with the readers that hold the same assertion.
  const workflowReaders = [
    "tests/batch-pull.alpha.test.ts",
    "tests/batch-pull.confirm.test.ts",
    "tests/batch-pull.main.test.ts",
    "tests/batch-pull.test.ts",
    "tests/ci-job-names.test.ts",
    "tests/cut-stop.test.ts",
    "tests/installer-reuse.test.ts",
    "tests/journey-budget.test.ts",
    "tests/phone-order.test.ts",
    "tests/release-workflows-main-check.test.ts",
    "tests/release-workflows-verification.test.ts",
  ];
  const migrationReaders = [
    "src/core/storage/cardThreadMigrations.test.ts",
    "src/core/storage/settingsMigrations.test.ts",
  ];
  // The readers re-typed by the project filter batch repair, including the split card suite.
  const cardReplyReaders = [
    "src/core/orchestrator/cardActions.settle.test.ts",
    "src/core/orchestrator/cardActions.thread.test.ts",
    "src/core/orchestrator/cardAnnotations.test.ts",
    "src/core/orchestrator/idleLadder.test.ts",
    "src/core/orchestrator/starts.queued.test.ts",
  ];
  it.each([
    [".github/workflows/ci.yml", workflowReaders],
    [".github/workflows/release.yml", workflowReaders],
    ["src/core/storage/migrations.ts", migrationReaders],
    // INF-17172: a new migration is a file of its own, further from the same readers.
    ["src/core/storage/migration-steps/watch-read-yes.ts", migrationReaders],
    ["src/core/storage/queryIndexes.ts", migrationReaders],
    ["src/core/prompts/cardContract.ts", ["src/core/orchestrator/firstmateAgent.turns.test.ts"]],
    ["src/core/orchestrator/cardActions.ts", cardReplyReaders],
    ["src/core/orchestrator/crewSupervisorOptions.ts", cardReplyReaders],
    ["src/core/orchestrator/firstmateAgent.ts", cardReplyReaders],
    ["src/core/orchestrator/firstmateContext.ts", cardReplyReaders],
    ["src/core/orchestrator/projectFilter.ts", cardReplyReaders],
  ])("routes the readers a change to %s failed late to the PR check", (owner, broke) => {
    expect(directUnitReach([owner], broke, root)).toEqual(broke);
    expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(broke));
    expect(directUnitReach(["src/shared/voice.ts"], broke, root)).toEqual([]);
    // An edited reader keeps its own three rounds.
    expect(directUnitReach([owner, ...broke], broke, root)).toEqual([]);
  });

  // The workspace split keeps revision reads in reach through the service, home and helper.
  it("selects workspace review revision readers without selecting unrelated tests", () => {
    const readers = [
      "src/core/helper/workingCopies.test.ts",
      "src/core/orchestrator/reviews.version.test.ts",
      "src/core/workspace/workspaceService.test.ts",
    ];
    expect(
      directUnitReach(
        ["src/core/workspace/reviewRevision.ts"],
        [...readers, "src/core/storage/cardStore.test.ts"],
        root,
      ),
    ).toEqual(readers);
  });

  // The checkout split keeps real-Git refresh coverage even behind the workspace service hub.
  it("selects managed checkout refresh readers without selecting unrelated workspace tests", () => {
    const readers = [
      "src/core/orchestrator/inPlaceWork.folders.test.ts",
      "src/core/workspace/managedCheckoutRefresh.test.ts",
    ];
    expect(
      directUnitReach(
        ["src/core/workspace/managedCheckout.ts"],
        [...readers, "src/core/storage/cardStore.test.ts"],
        root,
      ),
    ).toEqual(readers);
  });

  // The card actions split keeps the automatic decisions that the crew harness drives in reach.
  it("selects the automatic decision tests for changes to their owner", () => {
    const readers = ["src/core/orchestrator/cardActions.automatic.test.ts"];
    expect(
      directUnitReach(["src/core/orchestrator/cardDecisionActions.ts"], readers, root),
    ).toEqual(readers);
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the owners the task service keeps behind its
  // own methods select the tests that drive them, which reach them only through that hub.
  it("keeps the task service's readers selected for the owners behind its methods", () => {
    const readers: Record<string, string[]> = {
      "src/core/tasks/recordCloses.ts": [
        "src/core/orchestrator/doneClose.test.ts",
        "src/core/orchestrator/taskDrop.test.ts",
        "src/core/tasks/recordConcerns.test.ts",
        "src/core/tasks/taskService.graph.test.ts",
        "src/core/tasks/taskService.stepDrop.test.ts",
        "src/core/tasks/taskService.test.ts",
      ],
      "src/core/tasks/crewFilings.ts": [
        "src/core/orchestrator/crewStarted.automation.test.ts",
        "src/core/tasks/taskProtocol.view.test.ts",
        "src/core/tasks/taskService.graph.test.ts",
        "src/core/tasks/taskService.test.ts",
      ],
      "src/core/tasks/taskCardClicks.ts": [
        "src/core/orchestrator/idleLadder.test.ts",
        "src/core/tasks/taskService.graph.test.ts",
      ],
    };
    for (const [owner, read] of Object.entries(readers)) {
      expect(directUnitReach([owner], read, root)).toEqual(read);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(read));
      expect(directUnitReach(["src/shared/voice.ts"], read, root)).toEqual([]);
    }
  });

  // docs/testing.md, "What a task branch requests": the answers at /pair and /firstmate, split
  // out of the connection, select the tests that post to them through startConnection.
  it("keeps the connection's readers selected for the answers behind its listener", () => {
    const readers: Record<string, string[]> = {
      "src/core/connection/pairRequest.ts": [
        "src/core/connection/connection.test.ts",
        "src/core/connection/localDoor.test.ts",
        "src/core/tailscale/admissionEquivalence.test.ts",
        "src/main/shell.test.ts",
      ],
      "src/core/connection/homeApp.ts": [
        "src/core/devices/computerUpdate.test.ts",
        "src/core/devices/computerUpdateDownload.test.ts",
        "src/core/devices/computerUpdateLimit.test.ts",
        "src/core/devices/computerUpdateTrial.test.ts",
        "src/core/devices/joinCommand.test.ts",
        "src/core/devices/packageConnectionUpdate.test.ts",
        "src/core/devices/packageKeptCopy.test.ts",
        "src/core/tailscale/admissionEquivalence.test.ts",
      ],
    };
    for (const [owner, read] of Object.entries(readers)) {
      expect(directUnitReach([owner], read, root)).toEqual(read);
      // The update and join probes go to the probe step; the rest run in the PR check.
      const { run, elsewhere } = selectLinuxReach([owner], root);
      expect([...run, ...elsewhere.map(({ file }) => file)]).toEqual(expect.arrayContaining(read));
      expect(directUnitReach(["src/shared/voice.ts"], read, root)).toEqual([]);
    }
  });

  // docs/testing.md, "What a task branch requests": the answer to a device's request, split out
  // of the connection, selects the tests that ask the home something through startConnection.
  it("keeps the tests that ask the home over a connection selected for its request answer", () => {
    const readers = [
      "src/core/antigravity/antigravityPlaced.integration.test.ts",
      "src/core/connection/connection.pacing.test.ts",
      "src/core/connection/connection.reach.test.ts",
      "src/core/connection/connection.test.ts",
      "src/core/connection/connection.work.test.ts",
      "src/core/connection/localDoor.test.ts",
      "src/core/connection/windowAsks.test.ts",
      "src/core/core.connection.phonePush.test.ts",
      "src/core/core.connection.test.ts",
      "src/core/core.contract.test.ts",
      "src/core/core.feedback.test.ts",
      "src/core/devices/computerRestart.test.ts",
      "src/core/devices/computerUpdate.test.ts",
      "src/core/devices/computerUpdateDownload.test.ts",
      "src/core/devices/computerUpdateLimit.test.ts",
      "src/core/devices/computerUpdateTrial.test.ts",
      "src/core/devices/dialTarget.test.ts",
      "src/core/devices/homeLink.reach.test.ts",
      "src/core/devices/homeLink.test.ts",
      "src/core/devices/packageConnectionUpdate.test.ts",
      "src/core/devices/packageKeptCopy.test.ts",
      "src/core/devices/packageWorkerUpdate.test.ts",
      "src/core/devices/relay.test.ts",
      "src/core/devices/windowsWorkCopy.test.ts",
      "src/core/helper/helper.test.ts",
      "src/core/helper/helperSsh.test.ts",
      "src/core/helper/policyReport.test.ts",
      "src/core/helper/sessionHost.idleLetGo.test.ts",
      "src/core/helper/sessionHost.test.ts",
      "src/core/helper/sessionHostAppCommands.test.ts",
      "src/core/helper/sessionHostCardFiles.test.ts",
      "src/core/helper/sessionHostDeadlines.test.ts",
      "src/core/helper/sessionHostImages.test.ts",
      "src/core/helper/sessionHostJobs.test.ts",
      "src/core/helper/sessionHostPersonal.test.ts",
      "src/core/helper/sessionHostPolicy.test.ts",
      "src/core/helper/sessionHostRestarts.test.ts",
      "src/core/helper/sessionHostUpdateSave.test.ts",
      "src/core/helper/sessionHostWebSearch.test.ts",
      "src/core/helper/signIns.forges.test.ts",
      "src/core/helper/signIns.test.ts",
      "src/core/helper/stoppingLink.test.ts",
      "src/core/helper/workRecordHeld.test.ts",
      "src/core/placed/managedBrowserOpen.integration.test.ts",
      "src/core/placed/placedAccounts.test.ts",
      "src/core/placed/placedActionReview.integration.test.ts",
      "src/core/placed/placedClaude.contract.test.ts",
      "src/core/placed/placedClaudeCost.integration.test.ts",
      "src/core/placed/placedComputers.test.ts",
      "src/core/placed/placedCutOff.test.ts",
      "src/core/placed/placedLostStarts.test.ts",
      "src/core/placed/placedModelLabel.test.ts",
      "src/core/placed/placedPi.contract.test.ts",
      "src/core/placed/placedReach.test.ts",
      "src/core/placed/placedRestartRecovery.test.ts",
      "src/core/placed/placedRunsOn.test.ts",
      "src/core/placed/placedSignIns.test.ts",
      "src/core/placed/placedUpdateSave.test.ts",
      "src/main/shell.signIn.test.ts",
    ];
    const owner = "src/core/connection/deviceRequest.ts";
    expect(directUnitReach([owner], readers, root)).toEqual(readers);
    // Probes and Mac-listed readers run elsewhere; the rest run in the PR check.
    const { run, elsewhere } = selectLinuxReach([owner], root);
    expect([...run, ...elsewhere.map(({ file }) => file)]).toEqual(expect.arrayContaining(readers));
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the tests that drive an update over the
  // connection reach its owner only through tests/helpers/computerUpdateWorld.ts and Computers.
  it("keeps the update tests selected for the update over the connection's owner", () => {
    const readers = [
      "src/core/devices/computerUpdateLimit.test.ts",
      "src/core/devices/packageConnectionUpdate.test.ts",
      "src/core/devices/packageKeptCopy.test.ts",
      "src/core/devices/packageWorkerUpdate.test.ts",
    ];
    const owner = "src/core/devices/computerConnectionUpdates.ts";
    expect(directUnitReach([owner], readers, root)).toEqual(readers);
    // Two of them are probes, which main's full check runs rather than the PR check's reader step.
    const reach = selectLinuxReach([owner], root);
    expect([...reach.run, ...reach.elsewhere.map(({ file }) => file)]).toEqual(
      expect.arrayContaining(readers),
    );
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the pack tests drive the record copy's
  // owner through tests/helpers/homeMoveHarness.ts and OutgoingHomeMove, three hops away.
  it("keeps the pack tests selected for the record copy's owner", () => {
    const readers = ["src/core/homeMove/packs.test.ts"];
    const owner = "src/core/homeMove/outgoingRecord.ts";
    expect(directUnitReach([owner], readers, root)).toEqual(readers);
    expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the record owners device pairing keeps behind
  // its own methods select the tests that drive them. These are readers the Linux reach step runs;
  // Mac-listed and probe readers such as sshConnections.test.ts run elsewhere by design.
  it("keeps the device pairing's readers selected for the record owners behind its methods", () => {
    const readers: Record<string, string[]> = {
      "src/core/devices/pairingSshRecords.ts": [
        "src/core/devices/computerRestart.test.ts",
        "src/core/devices/pairing.test.ts",
        "src/core/devices/pairingRecords.test.ts",
        "src/core/helper/helperSsh.test.ts",
        "src/core/placed/placedUpdateSave.test.ts",
      ],
      "src/core/devices/pairingSystems.ts": [
        "src/core/devices/pairing.test.ts",
        "src/core/devices/pairingAndroid.test.ts",
        "src/core/devices/pairingRecords.test.ts",
      ],
      "src/core/devices/pairingFarewells.ts": [
        "src/core/devices/pairing.test.ts",
        "src/core/devices/pairingRecords.test.ts",
        "src/core/helper/helper.test.ts",
      ],
      "src/core/devices/pairingWayBack.ts": [
        "src/core/devices/homeLink.test.ts",
        "src/core/devices/pairingNames.test.ts",
        "src/core/homeMove/homeMove.test.ts",
      ],
    };
    for (const [owner, read] of Object.entries(readers)) {
      expect(directUnitReach([owner], read, root)).toEqual(read);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(read));
      expect(directUnitReach(["src/shared/voice.ts"], read, root)).toEqual([]);
    }
  });

  // docs/testing.md, "What a task branch requests": src/shared/devices.ts re-exports both owners
  // and is a hub over TWO_HOP_IMPORTER_CAP, so a test naming an export through it, one parsing
  // it as it runs and a browser test whose window parses it reach the owner only by its row.
  it.each([
    {
      owner: "src/shared/homeAddresses.ts",
      readers: [
        "src/core/connection/addressCompatibility.test.ts",
        "src/core/devices/pairingAdded.test.ts",
        "tests/browser/devices-tab-links.test.tsx",
      ],
    },
    {
      owner: "src/shared/thisMac.ts",
      readers: [
        "src/core/placed/placedComputers.test.ts",
        "src/core/standby/stepDown.test.ts",
        "tests/browser/card-overlay-arm.test.tsx",
      ],
    },
  ])("keeps the readers of $owner selected through devices.ts", ({ owner, readers }) => {
    expect(directUnitReach([owner], readers, root)).toEqual(readers);
    const reach = selectLinuxReach([owner], root);
    expect([...reach.run, ...reach.elsewhere.map(({ file }) => file)]).toEqual(
      expect.arrayContaining(readers),
    );
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": src/shared/cards.ts re-exports what a card's
  // footer click carries from its owner and is a hub over TWO_HOP_IMPORTER_CAP, so a test naming
  // an answer export through it, one parsing answers as it runs and a browser test whose window
  // reads them reach the owner only by its row.
  it("keeps the readers of a card's answers selected through cards.ts", () => {
    const readers = [
      "src/core/orchestrator/answeredQuestion.test.ts",
      "src/core/orchestrator/cardActions.settle.test.ts",
      "src/core/orchestrator/cardActions.thread.test.ts",
      "src/core/orchestrator/cardEmit.test.ts",
      "tests/browser/card-drafts.test.tsx",
    ];
    expect(directUnitReach(["src/shared/cardAnswers.ts"], readers, root)).toEqual(readers);
    const reach = selectLinuxReach(["src/shared/cardAnswers.ts"], root);
    expect([...reach.run, ...reach.elsewhere.map(({ file }) => file)]).toEqual(
      expect.arrayContaining(readers),
    );
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": CardStore is a hub over TWO_HOP_IMPORTER_CAP,
  // so its thread and evidence owners select the tests that drive their tables through it by their
  // rows.
  it.each([
    [
      "src/core/storage/cardThreadStore.ts",
      [
        "src/core/orchestrator/cardThreads.test.ts",
        "src/core/orchestrator/firstmateAgent.turns.test.ts",
        "src/core/storage/cardOriginalMessages.test.ts",
        "src/core/storage/cardStore.test.ts",
        "src/core/storage/cardThreadMigrations.test.ts",
      ],
    ],
    [
      "src/core/storage/cardEvidenceStore.ts",
      [
        "src/core/orchestrator/cardCaptainInput.test.ts",
        "src/core/orchestrator/cardEvidence.quiet.test.ts",
        "src/core/orchestrator/cardEvidence.test.ts",
        "src/core/storage/cardStore.test.ts",
      ],
    ],
  ])("keeps the readers of %s selected through cardStore.ts", (owner, readers) => {
    expect(directUnitReach([owner], readers, root)).toEqual(readers);
    const reach = selectLinuxReach([owner], root);
    expect([...reach.run, ...reach.elsewhere.map(({ file }) => file)]).toEqual(
      expect.arrayContaining(readers),
    );
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": most shell tests reach the shell's owners
  // only through tests/helpers/viewShell.ts or besideShell.ts and Shell, three hops away.
  it("keeps the shell tests selected for the shell's owners", () => {
    const readers = [
      "src/main/shell.beside.restart.test.ts",
      "src/main/shell.beside.test.ts",
      "src/main/shell.besideKick.test.ts",
      "src/main/shell.besideStartHere.test.ts",
      "src/main/shell.besideStarting.test.ts",
      "src/main/shell.signIn.test.ts",
      "src/main/shell.test.ts",
    ];
    for (const owner of [
      "src/main/shellHome.ts",
      "src/main/shellJoin.ts",
      "src/main/shellOptions.ts",
    ]) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      // The sign-in case is a probe, which main's full check runs rather than the PR check's reader step.
      const { run, elsewhere } = selectLinuxReach([owner], root);
      expect([...run, ...elsewhere.map(({ file }) => file)]).toEqual(
        expect.arrayContaining(readers),
      );
    }
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // INF-17854's approved part "batch tests at real size" runs when batch code changes.
  it("selects the scale check for a batch module it runs a third import away", () => {
    for (const owner of ["turns", "combine", "line", "practice"])
      expect(
        directUnitReach([`src/core/batches/${owner}.ts`], ["tests/scale-check.test.ts"], root),
      ).toEqual(["tests/scale-check.test.ts"]);
  });

  it("keeps the task-move readers selected when eligibility moves to its owner", () => {
    const readers = [
      "src/core/orchestrator/taskMoves.computer.test.ts",
      "src/core/orchestrator/taskMoves.computerRecovery.test.ts",
      "src/core/orchestrator/taskMoves.computerUnavailable.test.ts",
      "src/core/orchestrator/taskMoves.test.ts",
    ];
    for (const owner of [
      "src/core/orchestrator/taskMoves.ts",
      "src/core/orchestrator/computerMoveEligibility.ts",
    ]) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    }
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // INF-17464 changed the refusal computerMoveSpent.test.ts compares whole, passed its branch
  // check without that test and failed it locally.
  it("selects the tests that read what a move offers or waits for when eligibility changes", () => {
    const readers = [
      "src/core/orchestrator/computerMoveSpent.test.ts",
      "src/core/orchestrator/taskMoves.hours.test.ts",
      "src/core/orchestrator/taskMoves.rehearsal.test.ts",
      "src/core/orchestrator/taskMoves.unfinished.test.ts",
      "src/core/placed/placedStuckStop.test.ts",
      "src/core/placed/placedWorkingCopies.moves.test.ts",
    ];
    const eligibility = "src/core/orchestrator/computerMoveEligibility.ts";
    expect(directUnitReach([eligibility], readers, root)).toEqual(readers);
    expect(selectLinuxReach([eligibility], root).run).toEqual(expect.arrayContaining(readers));
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // The Integrations settings split keeps the tab's existing readers selected for each owner.
  it("retains the Integrations settings readers when an extracted owner changes", () => {
    const read = directUnitReach(
      ["src/renderer/src/settings/IntegrationsTab.tsx"],
      unitFiles(root),
      root,
    ).filter((file) => file !== "tests/unit-reach.test.ts");
    expect(read).toContain("src/renderer/src/settings/SettingsScreen.test.tsx");
    for (const owner of [
      "src/renderer/src/settings/IntegrationActions.tsx",
      "src/renderer/src/settings/IntegrationInbox.tsx",
      "src/renderer/src/settings/IntegrationKeys.tsx",
      "src/renderer/src/settings/IntegrationSignInAsides.tsx",
    ]) {
      expect(directUnitReach([owner], read, root), owner).toEqual(read);
      const { run, elsewhere } = selectLinuxReach([owner], root);
      expect([...run, ...elsewhere.map(({ file }) => file)], owner).toEqual(
        expect.arrayContaining(read),
      );
    }
  });

  // docs/testing.md, "What a task branch requests": the work-mode update owner split out of
  // src/core/helper/run.ts keeps its update, restart and package tests selected through run.ts.
  it("keeps the work-mode update tests selected for runUpdates.ts", () => {
    const readers = [
      "src/core/devices/computerRestart.test.ts",
      "src/core/devices/computerUpdate.test.ts",
      "src/core/devices/computerUpdateDownload.test.ts",
      "src/core/devices/computerUpdateLimit.test.ts",
      "src/core/devices/computerUpdateTrial.test.ts",
      "src/core/devices/packageConnectionUpdate.test.ts",
      "src/core/devices/packageKeptCopy.test.ts",
      "src/core/devices/packageWorkerUpdate.test.ts",
    ];
    const owner = "src/core/helper/runUpdates.ts";
    expect(directUnitReach([owner], readers, root)).toEqual(readers);
    const { run, elsewhere } = selectLinuxReach([owner], root);
    expect([...run, ...elsewhere.map(({ file }) => file)]).toEqual(expect.arrayContaining(readers));
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the routing-again owner selects the tests that
  // route a task again off a model that left every level, which reach it only past the two-hop cap.
  it("selects the tests that route a task again when the routing-again owner changes", () => {
    const readers = [
      "src/core/orchestrator/crewSessions.leftModel.test.ts",
      "src/core/orchestrator/crewSessions.leftModelThere.test.ts",
      "src/core/orchestrator/crewSessions.useOnWait.test.ts",
      "src/core/placed/placedRestartRecovery.test.ts",
    ];
    const owner = "src/core/orchestrator/modelReroutes.ts";
    expect(directUnitReach([owner], readers, root)).toEqual(readers);
    expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // Splitting crewTurns.ts loses no test: what the split owners import still selects the tests
  // that reached it through crewTurns.ts (INF-17533's goal, "with no test or behavior lost").
  it("keeps the crew turns' readers selected for what the owners split out of it import", () => {
    const sorting = [
      "src/core/orchestrator/crewSteer.test.ts",
      "src/core/orchestrator/crewTurns.failures.test.ts",
      "src/core/orchestrator/crewWatch.quiet.test.ts",
      "src/core/placed/placedReach.test.ts",
    ];
    const commits = [
      "src/core/orchestrator/crewSteer.test.ts",
      "src/core/orchestrator/crewToolHooks.test.ts",
      "src/core/orchestrator/crewTurns.failures.test.ts",
      "src/core/orchestrator/crewWatch.quiet.test.ts",
      "src/core/orchestrator/idleLadder.served.test.ts",
      "src/core/placed/placedReach.test.ts",
    ];
    for (const [imported, readers] of [
      ["src/core/orchestrator/crewSupervisorOptions.ts", sorting],
      ["src/core/orchestrator/reportSort.ts", sorting],
      ["src/core/workspace/git.ts", commits],
    ] as const) {
      expect(directUnitReach([imported], readers, root)).toEqual(readers);
      expect(selectLinuxReach([imported], root).run).toEqual(expect.arrayContaining([...readers]));
    }
    expect(directUnitReach(["src/shared/voice.ts"], commits, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the completion card's checks gate was one
  // method of CrewmateCards, a hub, so every test that reached the hub reaches the gate's file.
  it("selects the tests that reach CrewmateCards when the completion card's checks gate changes", () => {
    const owner = "src/core/orchestrator/crewmateCardChecks.ts";
    // crewmateCards.test.ts is linked to the hub by name (INF-14947), not through the gate's file.
    const hub = directUnitReach(
      ["src/core/orchestrator/crewmateCards.ts"],
      unitFiles(root),
      root,
    ).filter((file) => file !== "src/core/orchestrator/crewmateCards.test.ts");
    const reach = directUnitReach([owner], unitFiles(root), root);
    const readers = [
      "src/core/orchestrator/cardActions.merge.test.ts",
      "src/core/orchestrator/externalMerge.test.ts",
      "src/core/orchestrator/holdRules.test.ts",
      "src/core/placed/placedAccounts.test.ts",
    ];
    expect(reach).toEqual(expect.arrayContaining(readers));
    expect(reach).toEqual(expect.arrayContaining(hub));
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // The split of mcpIntegration.test.ts keeps its key and sign-in cases
  // selected for every change that selected them in the one file: they reach
  // the binding through tests/helpers/mcpIntegrationHome.ts.
  it("keeps the MCP binding's key and sign-in readers selected for the binding and what it imports", () => {
    const readers = [
      "src/core/integrations/providers/mcp/mcpIntegration.keys.test.ts",
      "src/core/integrations/providers/mcp/mcpIntegration.signIn.test.ts",
    ];
    for (const owner of [
      "src/core/integrations/providers/mcp/mcpIntegration.ts",
      "src/core/integrations/providers/mcp/signIn.ts",
      "src/core/secrets/programBroker.ts",
    ]) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    }
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing/mcp-sign-ins.md: the MCP binding's sign-ins are in an owner only the binding imports,
  // and a module that owner imports and the binding does not still selects the tests that build it.
  it("keeps the tests that build the MCP binding selected for what only its sign-ins import", () => {
    const readers = [
      "src/core/integrations/groupRules.test.ts",
      "src/core/integrations/providers/mcp/loopbackPolicy.test.ts",
      "src/core/integrations/providers/mcp/mcpIntegration.keys.test.ts",
      "src/core/integrations/providers/mcp/mcpIntegration.signIn.test.ts",
      "src/core/integrations/providers/mcp/mcpIntegration.test.ts",
      "src/core/integrations/providers/mcp/mcpMedia.test.ts",
      "src/core/integrations/providers/mcp/readResource.test.ts",
      "src/core/integrations/providers/mcp/serverPolicy.test.ts",
      "src/core/integrations/providers/mcp/slack.test.ts",
      "src/core/integrations/providers/mcp/slackEvents.test.ts",
      "src/core/integrations/providers/mcp/x.test.ts",
      "src/core/integrations/providers/mcp/xEvents.test.ts",
      "src/core/integrations/providers/signInEnded.test.ts",
    ];
    for (const owner of [
      "src/core/integrations/providers/mcp/ownApp.ts",
      "src/core/secrets/httpBroker.ts",
    ]) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    }
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // These tests build the integration service through the folder's index.ts, a middle module
  // over the two-hop importer cap, so only their link in scripts/unit-reach-links.ts selects them.
  it("keeps the integration service's own tests selected for an edit to the service", () => {
    const readers = [
      "src/core/integrations/providers/signInEnded.test.ts",
      "src/core/integrations/service.reader.test.ts",
      "src/core/integrations/service.test.ts",
    ];
    const service = "src/core/integrations/service.ts";
    expect(directUnitReach([service], readers, root)).toEqual(readers);
    expect(selectLinuxReach([service], root).run).toEqual(expect.arrayContaining(readers));
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing/workspace-watch.md: the panels service's workspace watch is in an owner only the service
  // imports, and a module that owner imports and the service does not still selects the tests that start it.
  it("keeps the tests that start the panels service selected for what only its workspace watch imports", () => {
    const readers = [
      "src/core/personal/panelRemoval.test.ts",
      "src/core/personal/personalExtensions.lostEvent.test.ts",
      "src/core/personal/personalExtensions.presses.test.ts",
      "src/core/personal/personalExtensions.projectPanels.test.ts",
      "src/core/personal/personalExtensions.startAsk.test.ts",
      "src/core/personal/personalExtensions.stop.bounded.test.ts",
      "src/core/personal/personalExtensions.test.ts",
      "src/core/personal/personalExtensions.twoBuilds.test.ts",
      "src/core/personal/personalExtensionsKeptFiles.test.ts",
      "src/core/session/refusalSites.test.ts",
    ];
    const owner = "src/core/folderWatch.ts";
    expect(directUnitReach([owner], readers, root)).toEqual(readers);
    expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // The split of core.projects.test.ts keeps its project, panel and theme cases
  // selected for every action module that selected them in the one file: they
  // change settings through the started core's dispatcher, and only the
  // Intelligence catalog case, now in core.intelligence.test.ts, imports the
  // app action catalog itself.
  it("keeps the projects test selected for the action modules the app action catalog gathers", () => {
    const readers = ["src/core/core.projects.test.ts"];
    for (const owner of [
      "src/shared/panelActions.ts",
      "src/shared/themeActions.ts",
      "src/shared/appearanceActions.ts",
    ]) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    }
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "The split tasks": the size warning's split of liveValidation.test.ts moved
  // its check approval cases into liveValidation.approvals.test.ts and the keyboard check both
  // build on into a test helper, and loses no test a change to the validation code ran in the one
  // file, the tool words its refusals name included.
  it("keeps both halves of the live validation test selected for the validation code they run", () => {
    const readers = [
      "src/core/tasks/liveValidation.approvals.test.ts",
      "src/core/tasks/liveValidation.test.ts",
    ];
    for (const owner of [
      "src/core/tasks/liveValidation.ts",
      "src/shared/liveValidation.ts",
      "src/core/axi/appToolWords.ts",
      "tests/helpers/keyboardCloseValidation.ts",
    ]) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    }
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "The size check's warning line": the split of chromeEngine.integration.test.ts
  // moved its cases on the person's own browser and on Chrome's starts and profiles into files of
  // their own, and the site they all open into a test helper. No run loses a case: each file is
  // still chosen for the code its cases run, and is in the Mac lane, the unit lane of the full
  // check whose computers have a Chrome with windows.
  it("keeps the three Chrome engine probes chosen for the code they run, and in the Mac lane", () => {
    const readers = [
      "src/main/host/chrome/chromeEngine.integration.test.ts",
      "src/main/host/chrome/chromeEngine.ownBrowser.integration.test.ts",
      "src/main/host/chrome/chromeEngine.profiles.integration.test.ts",
    ];
    for (const owner of [
      "src/main/host/chrome/chromePage.ts",
      "src/main/host/pageProtocol.ts",
      "src/core/browser/connectionGuard.ts",
      "src/core/browser/addresses.ts",
      "src/shared/envSettings.ts",
      "tests/helpers/chromeEngineSite.ts",
    ])
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
    for (const owner of [
      "src/main/host/chrome/chromeEngine.ts",
      "tests/helpers/chromeEngineSite.ts",
    ])
      expect([...selectProbes([owner]).keys()]).toEqual(expect.arrayContaining(readers));
    expect(MAC_UNIT_FILES).toEqual(expect.arrayContaining(readers));
  });

  // docs/testing.md, "The split tasks": the size warning's split of mergeReviews.test.ts moved its
  // contributor cases and its merges past the branch rules into files of their own, and loses no
  // test a change to the merge review code they all run ran in the one file.
  it("keeps every part of the merge review test selected for the code they run", () => {
    const readers = [
      "src/core/orchestrator/mergeReviews.contributor.test.ts",
      "src/core/orchestrator/mergeReviews.skipRules.test.ts",
      "src/core/orchestrator/mergeReviews.test.ts",
    ];
    for (const owner of [
      "src/core/orchestrator/mergeReviews.ts",
      "src/core/orchestrator/changeMerge.ts",
      "src/core/forge/sendMerge.ts",
      "src/shared/batches.ts",
      "tests/helpers/mergeReviewsHarness.ts",
    ]) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    }
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "The split tasks": the size warning's split of placedCallbacks.test.ts moved its
  // kept answers' cases into a file of their own, and loses no test a change to the code both run
  // ran in the one file.
  it("keeps both files of the placed callbacks' tests selected for the code they run", () => {
    const readers = [
      "src/core/placed/placedCallbacks.keptAnswers.test.ts",
      "src/core/placed/placedCallbacks.test.ts",
    ];
    for (const owner of [
      "src/core/connection/connection.ts",
      "src/core/orchestrator/crewSessions.ts",
      "src/core/placed/placedCopies.ts",
      "src/core/placed/placedSession.ts",
      "src/core/placed/placedSessions.ts",
      "src/core/placed/placedWork.ts",
      "src/core/storage/appendLog.ts",
      "src/core/tasks/taskService.ts",
      "tests/helpers/placedWorld.ts",
    ]) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    }
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "The split tasks": the size warning's split of placedRestartRecovery.test.ts
  // moved its cleanup cases into a file of their own, and both stay selected for the code both run.
  it("keeps both files of the restart recovery's tests selected for the code they run", () => {
    const readers = [
      "src/core/placed/placedOutside.reopen.test.ts",
      "src/core/placed/placedRestartRecovery.test.ts",
    ];
    for (const owner of [
      "src/core/orchestrator/modelReroutes.ts",
      "src/core/pi/modelRuntime.ts",
      "src/core/pi/storedKeyOnly.ts",
      "src/core/placed/placedLedger.ts",
      "src/core/placed/placedSession.ts",
      "src/core/placed/placedSessions.ts",
      "tests/helpers/piStubRuntime.ts",
      "tests/helpers/placedCodex.ts",
      "tests/helpers/placedWorld.ts",
    ]) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    }
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "The split tasks": the size warning's split of release-workflows-handoff.test.ts
  // moved the publication job's fetch-back into a file of its own, and both stay selected for what
  // both run.
  it("keeps both files of the release handoff's tests selected for the files they run", () => {
    const readers = [
      "tests/release-workflows-fetch-back.test.ts",
      "tests/release-workflows-handoff.test.ts",
    ];
    for (const owner of [
      ".github/workflows/release.yml",
      "packaging/linux/aur/PKGBUILD.in",
      "packaging/linux/nix/package.nix.in",
      "packaging/release-source.json",
      "scripts/linux-recipes.ts",
      "tests/helpers/publicationCheckout.ts",
      "tests/helpers/releaseWorkflows.ts",
    ]) {
      expect(directUnitReach([owner], readers, root)).toEqual(readers);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(readers));
    }
    expect(directUnitReach(["src/shared/voice.ts"], readers, root)).toEqual([]);
  });

  // docs/testing.md, "What a task branch requests": the release handoff and fetch-back tests run
  // the fetch-back and patience scripts from copies they place, never naming them in their text.
  it("selects the release handoff and fetch-back tests for the release scripts they run", () => {
    const fetchBack = "tests/release-workflows-fetch-back.test.ts";
    const handoff = "tests/release-workflows-handoff.test.ts";
    const readers = [fetchBack, handoff];
    const selections: Array<[string, string[]]> = [
      ["scripts/fetch-back-copies.sh", [fetchBack, handoff]],
      ["scripts/fetch-without-credential.sh", [fetchBack, handoff]],
      ["scripts/gh-patience.sh", [handoff]],
    ];
    for (const [owner, selected] of selections) {
      expect(directUnitReach([owner], readers, root)).toEqual(selected);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(selected));
    }
  });

  // docs/testing.md, "What a task branch requests": the owners the protected Secrets owner keeps
  // behind its own methods select the tests that drive them, which reach them only through that hub.
  it("keeps the protected Secrets owner's readers selected for the owners behind its methods", () => {
    const readers: Record<string, string[]> = {
      "src/core/secrets/brokeredUses.ts": [
        "src/core/homeMove/secrets.test.ts",
        "src/core/integrations/providers/mcp/mcpIntegration.keys.test.ts",
        "src/core/integrations/providers/mcp/mcpIntegration.signIn.test.ts",
        "src/core/integrations/providers/mcp/ownApp.test.ts",
        "src/core/integrations/providers/signInEnded.test.ts",
        "src/core/integrations/savedOutsideData.test.ts",
        "src/core/secrets/brokered.test.ts",
        "src/core/secrets/legacyLinks.test.ts",
        "src/core/secrets/recoveryRestore.test.ts",
        "src/core/secrets/settings.fromAWindow.test.ts",
        "src/core/secrets/settings.test.ts",
        "src/core/secrets/startOver.test.ts",
        "src/core/standby/secrets.test.ts",
        "src/core/usageReport/usageConnection.integration.test.ts",
        "src/core/usageReport/usageConnection.test.ts",
        "src/main/view/macApprover.test.ts",
      ],
      "src/core/secrets/recoverySealing.ts": [
        "src/core/homeMove/secrets.test.ts",
        "src/core/secrets/legacyLinks.test.ts",
        "src/core/secrets/protected.test.ts",
        "src/core/secrets/recoveryOwner.test.ts",
        "src/core/secrets/recoveryRestore.test.ts",
        "src/core/secrets/settings.forTask.test.ts",
        "src/core/secrets/settings.test.ts",
        "src/core/standby/secrets.test.ts",
      ],
      "src/core/secrets/vault.ts": ["src/core/secrets/settings.test.ts"],
    };
    for (const [owner, read] of Object.entries(readers)) {
      expect(directUnitReach([owner], read, root)).toEqual(read);
      expect(selectLinuxReach([owner], root).run).toEqual(expect.arrayContaining(read));
      expect(directUnitReach(["src/shared/voice.ts"], read, root)).toEqual([]);
    }
  });

  it("does not broaden inventory coverage to unrelated files or the whole shared folder", () => {
    const inventory = "src/shared/actions.test.ts";
    expect(directUnitReach(["src/shared/voice.ts"], [inventory], root)).toEqual([]);
    expect(selectLinuxReach(["src/shared/voice.ts"], root).run).not.toContain(inventory);
  });

  // INF-9437's audit, the captain's pick "1. Four reach rows" (repo rule):
  // widen *Tools.ts to *Tool.ts (INF-8959), firstmateTools.ts -> firstmateAgent.actions.test.ts
  // (INF-9222), any edited test file -> tests/mac-unit-gates.test.ts (INF-8098), and any
  // src/core/ change -> src/core/core.capture.test.ts (INF-7327).
  it("routes INF-9437's four reach rows to the PR check", () => {
    expect(
      directUnitReach(
        ["src/core/pi/personalizeTool.ts"],
        ["tests/firstmate-fixed-context.test.ts", "tests/crewmate-fixed-context.test.ts"],
        root,
      ),
    ).toEqual(["tests/crewmate-fixed-context.test.ts", "tests/firstmate-fixed-context.test.ts"]);
    expect(
      directUnitReach(
        ["src/core/orchestrator/firstmateTools.ts"],
        ["src/core/orchestrator/firstmateAgent.actions.test.ts"],
        root,
      ),
    ).toEqual(["src/core/orchestrator/firstmateAgent.actions.test.ts"]);
    // Test-only edits still select mac-unit-gates.test.ts; editing mac-unit-gates itself keeps its three rounds.
    expect(
      directUnitReach(["tests/phone-order.test.ts"], ["tests/mac-unit-gates.test.ts"], root),
    ).toEqual(["tests/mac-unit-gates.test.ts"]);
    expect(
      directUnitReach(["tests/mac-unit-gates.test.ts"], ["tests/mac-unit-gates.test.ts"], root),
    ).toEqual([]);
    // Any non-test src/core/ edit selects core.capture.test.ts; non-core and core test-only edits do not.
    expect(directUnitReach(["src/core/paths.ts"], ["src/core/core.capture.test.ts"], root)).toEqual(
      ["src/core/core.capture.test.ts"],
    );
    expect(
      directUnitReach(["src/core/paths.test.ts"], ["src/core/core.capture.test.ts"], root),
    ).toEqual([]);
    expect(
      directUnitReach(["src/shared/voice.ts"], ["src/core/core.capture.test.ts"], root),
    ).toEqual([]);
  });

  // INF-19647's review of one day's late faults, the captain's pick "Start now": INF-17669 and
  // INF-18136 each moved English words into the catalog and left a stale language list entry.
  it("selects the record's language sweep for a change to the English words or the language list", () => {
    const sweep = ["tests/browser/language-record.test.ts"];
    for (const file of [
      "src/shared/i18n/messages/en/task.json",
      "src/shared/i18n/messages/en/record.json",
      "scripts/languageSites.json",
    ])
      expect(directUnitReach([file], sweep, root)).toEqual(sweep);
    expect(directUnitReach(["src/shared/i18n/messages/de/task.json"], sweep, root)).toEqual([]);
  });

  // INF-9787's replay: a Tailscale change's branch check failed these two tests, which it reached
  // only through capped two-hop reach (coreServices.ts through a middle module with 7 test
  // importers, dispatcher.ts through one with 1), so the tuned cap must keep them.
  it("keeps the two-hop catches the replay saw under the tuned cap", () => {
    expect(
      directUnitReach(
        ["src/core/coreServices.ts"],
        ["tests/direction-lifecycle-eval.test.ts"],
        root,
      ),
    ).toEqual(["tests/direction-lifecycle-eval.test.ts"]);
    expect(
      directUnitReach(["src/core/dispatcher.ts"], ["tests/reader-offer-eval.test.ts"], root),
    ).toEqual(["tests/reader-offer-eval.test.ts"]);
  });

  // INF-10224's audit, the captain's pick "1. Six reach rows for tests that read files at run
  // time" (repo rule): each case is one late fault's changed files, as its change had them, and
  // the test the merge batch or the alpha failed on.
  it.each([
    // INF-9347 changed when an appearance save settles; merge batch #626 failed the save test.
    [["src/renderer/src/app/appearance.ts"], "src/renderer/src/app/appearance.test.ts"],
    // INF-9098 edited only the native modules test; batch #626 failed the statement census.
    [["tests/linux-native-modules.test.ts"], "tests/statement-check.test.ts"],
    // The batch repair's fix: vitest.config.ts runs the native modules test on its own.
    [["vitest.config.ts"], "tests/statement-check.test.ts"],
    // INF-9109 reworded the refusals; batch #626 failed the first mate capture test.
    [
      ["src/core/orchestrator/askAttribution.ts", "src/shared/refusalList.ts"],
      "src/core/orchestrator/firstmateAgent.capture.test.ts",
    ],
    [["src/core/pi/cardTool.ts"], "src/core/orchestrator/firstmateAgent.capture.test.ts"],
    // INF-9681 uploaded every download file at once; batch #658 failed the release handoff test.
    [
      ["scripts/publish-downloads.ts", "scripts/release-storage.mjs"],
      "tests/release-workflows-handoff.test.ts",
    ],
    // INF-8265 drew Live validation from section files the command process bundles; batch #338
    // failed the secret task folder test, which forks that bundle.
    [
      [
        "src/core/forge/recordSections.ts",
        "src/core/runbooks/cardSections.ts",
        "src/shared/cardSections.ts",
      ],
      "src/core/axi/secretTaskFolder.test.ts",
    ],
    // INF-9638's Tailscale helper failed alphas 136 and 137; the contract test that now holds
    // every Mac packaging job to build the helper reads these by folder listing and built path.
    [
      [
        ".github/workflows/release.yml",
        "electron-builder.yml",
        "scripts/build-tailscale.ts",
        "scripts/verify-app.sh",
      ],
      "tests/release-tailscale-contract.test.ts",
    ],
  ])("routes %j to the test it failed late on", (changed, broke) => {
    for (const file of changed) expect(directUnitReach([file], [broke], root)).toEqual([broke]);
    expect(selectLinuxReach(changed, root).run).toContain(broke);
    expect(directUnitReach(["src/renderer/src/design/index.ts"], [broke], root)).toEqual([]);
    // An edited reader keeps its own three rounds.
    expect(directUnitReach([...changed, broke], [broke], root)).toEqual([]);
  });

  // The Dec 21 audit (INF-16338, the captain's pick "1. Repo rule: six rows for faults the
  // selectors miss"): each case is the source a late fault changed and the test the batch failed.
  it.each([
    // @shared/keyboard has 26 test importers; INF-14512 and INF-15064 broke these.
    ["src/shared/keyboardCommands.ts", "src/renderer/src/app/commandRows.test.ts"],
    ["src/shared/keyboardCommands.ts", "src/renderer/src/settings/keyboardLayers.test.ts"],
    ["src/core/orchestrator/crewmateCards.ts", "src/core/orchestrator/crewmateCards.test.ts"],
  ])("routes %s to %s, which a late fault broke", (file, broke) => {
    expect(directUnitReach([file], [broke], root)).toEqual([broke]);
    expect(selectLinuxReach([file], root).run).toContain(broke);
    expect(directUnitReach(["src/renderer/src/design/index.ts"], [broke], root)).toEqual([]);
  });

  // These paths are selector inputs, not files this test reads. Keeping the directory
  // separate avoids putting this whole suite in the reader round for each audit trigger.
  const inFolder = (folder: string, ...names: string[]) => names.map((name) => `${folder}/${name}`);

  // INF-16917 reworded the refusal of a first mate's card beside a crewmate's card: its branch
  // check passed, and merge batch #2659 failed the delivery card test. The actions and delivery
  // tests pin the same refusal. INF-17170 found the other three by their quoted words, and each
  // failed on a rewording.
  it("routes a card lint change to the harness tests that pin its refusals", () => {
    const [lint = ""] = inFolder("src/core/pi", "cardLint.ts");
    const pins = [
      "src/core/orchestrator/cardActions.merge.test.ts",
      "src/core/orchestrator/crewmateCards.completion.test.ts",
      "src/core/orchestrator/firstmateAgent.actions.test.ts",
      "src/core/orchestrator/firstmateAgent.capture.test.ts",
      "src/core/orchestrator/firstmateAgent.delivery.test.ts",
      "src/core/orchestrator/firstmateAgent.deliveryCards.test.ts",
    ];
    const unrelated = "src/core/storage/cardStore.test.ts";
    expect(directUnitReach([lint], [...pins, unrelated], root)).toEqual(pins);
    expect(selectLinuxReach([lint], root).run).toEqual(expect.arrayContaining(pins));
    expect(directUnitReach(["src/shared/voice.ts"], pins, root)).toEqual([]);
    // An edited reader keeps its own three rounds.
    expect(directUnitReach([lint, ...pins], pins, root)).toEqual([]);
  });

  // INF-16309 turned commands on for one more first mate and INF-17177 added a Settings section:
  // each passed its branch check, and merge batch #2794 failed a test that pins the changed words.
  it.each([
    {
      folder: "src/core/axi",
      name: "servedAppCommands.ts",
      broke: "src/core/core.lineWait.test.ts",
    },
    { folder: "src/shared", name: "showActions.ts", broke: "src/core/pi/cardTool.test.ts" },
    { folder: "src/shared", name: "settingsPlaces.ts", broke: "src/core/pi/cardTool.test.ts" },
  ])("routes $name to $broke, which failed in the merge batch", ({ folder, name, broke }) => {
    const [file = ""] = inFolder(folder, name);
    expect(directUnitReach([file], [broke], root)).toEqual([broke]);
    expect(selectLinuxReach([file], root).run).toContain(broke);
    expect(directUnitReach(["src/shared/voice.ts"], [broke], root)).toEqual([]);
  });

  // The Dec 14 audit (INF-13327) uses each missed source path on its own, so another
  // file in the original change cannot hide a missing link.
  it.each(
    [
      // INF-11291 and INF-12322 refreshed timings the repeats tests read at run time.
      {
        changed: [REACH_TIMINGS_FILE, SHARD_TIMINGS_FILE].map((file) => relative(root, file)),
        readers: ["tests/unit-repeats.test.ts"],
      },
      // INF-10458 and INF-11301 changed channels answered by first mate stand-ins.
      {
        changed: [
          ...inFolder("src/core/pi", "appTools.ts"),
          ...inFolder("src/shared", "crewActionsActions.ts"),
        ],
        readers: [
          "src/core/orchestrator/firstmateAgent.handoffs.test.ts",
          "src/core/orchestrator/firstmateAgent.addressWay.test.ts",
        ],
      },
      // INF-11372 split work channels across the work and tools modules.
      {
        changed: inFolder("src/shared", "work.ts", "workTools.ts"),
        readers: ["src/shared/actions.test.ts", "src/shared/ipc.test.ts"],
      },
      // INF-12238 and INF-10421 changed card thread behavior behind the card service harness.
      {
        changed: inFolder("src/core/orchestrator", "cardThreads.ts", "cardMutationText.ts"),
        readers: [
          "src/core/orchestrator/cardThreads.test.ts",
          "src/core/orchestrator/cardService.threads.test.ts",
        ],
      },
    ].flatMap(({ changed, readers }) => changed.map((path) => ({ path, readers }))),
  )("selects the Dec 14 audit readers for $path", ({ path, readers }) => {
    expect(directUnitReach([path], readers, root)).toEqual(readers.toSorted());
  });

  // The app-builder-lib dependency hunk from 31641ea79d (INF-12522) changed asar's API.
  // The semver-only hunk from 409bee92cf changes the same consumer, but not its asar resolution.
  it.each([
    ["asar", "-      '@electron/asar': 3.4.1\n+      '@electron/asar': 4.3.4\n", true],
    ["semver", "-      semver: 7.7.4\n+      semver: 7.8.6\n", false],
  ])(
    "selects the installed-update fixture only for the asar move, not every lockfile edit (%s)",
    (_name, patch, selected) => {
      const reader = "tests/installed-update-fixtures.test.ts";
      expect(directUnitReach([PNPM_LOCKFILE], [reader], root, patch)).toEqual(
        selected ? [reader] : [],
      );
    },
  );

  // A phone change that uses a phrase the other phone does not fails the phrase test, which lists
  // the apps' folders rather than naming their files: the Android change passed its branch check
  // and held merge batch #1832 (INF-14057), and the iPhone change's branch check passed while the
  // test failed on it (INF-14056). Each case is the files of that change that used those phrases.
  it.each([
    [
      [
        "android/app/src/main/kotlin/com/getinfinitary/app/CardMedia.kt",
        "android/app/src/main/kotlin/com/getinfinitary/app/PhonePhotos.kt",
      ],
    ],
    [
      [
        "ios/Infinitary/InfinitaryApp/CardMediaView.swift",
        "ios/Infinitary/InfinitaryApp/PhoneWaitingPhotos.swift",
      ],
    ],
  ])("routes the phone phrase test to the PR check for %j", (changed) => {
    const phrases = "tests/phone-phrase-parity.test.ts";
    for (const file of changed) expect(directUnitReach([file], [phrases], root)).toEqual([phrases]);
    expect(selectLinuxReach(changed, root).run).toContain(phrases);
    // An edited reader keeps its own three rounds.
    expect(directUnitReach([...changed, phrases], [phrases], root)).toEqual([]);
  });

  it("leaves edited tests to their three rounds rather than adding a fourth", () => {
    const reader = "tests/phone-order.test.ts";
    expect(directUnitReach(["src/shared/ipc.ts", reader], [reader], root)).toEqual([]);
  });
});

// INF-16544's part reach-from-reads: what a test read selects it, through the ledger a run's reports
// build, and an owner split out of one module reaches what that module reaches.
describe("the read ledger", () => {
  // INF-16717: the chooser once kept every parsed test file's syntax tree for
  // the life of its process, 1.6 GB after one selection. It keeps names only.
  it("keeps no parsed trees after choosing for a change to many files", () => {
    setFlagsFromString("--expose-gc");
    const collect = runInNewContext("gc") as () => void;
    collect();
    const before = process.memoryUsage().heapUsed;
    const changed = ["src/core/orchestrator/taskGraph.ts", "src/shared/voice.ts", "package.json"];
    selectLinuxReach(changed, root);
    collect();
    expect((process.memoryUsage().heapUsed - before) / 2 ** 20).toBeLessThan(500);
  }, 120_000);

  const report = (test: string, rest: Partial<FileReport> = {}): FileReport => ({
    test,
    reads: [],
    lists: [],
    listed: {},
    loads: {},
    ...rest,
  });
  const reports: FileReport[] = [
    // A test that reads a data file itself, no literal naming it.
    report("src/shared/actions.test.ts", { reads: ["docs/contract.json"] }),
    // The first test to import piResources.ts saw the read it makes while it loads.
    report("src/core/pi/crewmateTaskTools.test.ts", {
      loads: { "src/core/pi/piResources.ts": ["resources/runbooks/index.json"] },
    }),
    // A test that lists every test file, as the chooser's own gate does.
    report("tests/unit-reach.test.ts", { listsTests: true }),
    report("tests/phone-phrase-parity.test.ts", {
      lists: ["ios/Infinitary/InfinitaryApp"],
      listed: { "ios/Infinitary/InfinitaryApp": ["Screen.swift"] },
    }),
  ];
  const kept = mkdtempSync(join(tmpdir(), "read-ledger-"));
  afterAll(() => rmSync(kept, { recursive: true, force: true }));
  const everyTest = unitFiles(root);

  it("selects the tests that read a changed file, and the tests a module that read it while loading reaches", () => {
    const built = ledgerFromReports(reports, undefined, () => true, everyTest);
    mkdirSync(join(kept, "tests/helpers"), { recursive: true });
    writeFileSync(join(kept, "tests/helpers/readLedger.json"), serializeLedger(built));
    const ledger = readLedger(kept);
    expect(ledger).toEqual(built);
    const readers = [
      "src/shared/actions.test.ts",
      "src/core/pi/crewmateTaskTools.test.ts",
      "src/core/pi/firstmateSession.instructions.contract.test.ts",
      "tests/phone-order.test.ts",
    ];
    expect(directUnitReach(["docs/contract.json"], readers, root, "", ledger)).toEqual([
      "src/shared/actions.test.ts",
    ]);
    // The second test imports the module that loaded the file, so it reads it too.
    expect(directUnitReach(["resources/runbooks/index.json"], readers, root, "", ledger)).toEqual([
      "src/core/pi/crewmateTaskTools.test.ts",
      "src/core/pi/firstmateSession.instructions.contract.test.ts",
    ]);
  });

  // Intent: INF-17597. A helper tests/input-adherence.test.ts called while loading was credited
  // with the 411 files it read for that test, so ipc.ts chose every test importing the helper.
  describe("a helper a test called while loading", () => {
    const HELPER = "tests/helpers/adherenceRule.ts";
    const READ = "src/shared/ipc.ts";
    const caller = report("tests/input-adherence.test.ts", {
      reads: [READ],
      calls: { [HELPER]: [READ] },
    });
    // Each imports the helper.
    const importers = [
      "tests/response-card-adherence.test.ts",
      "tests/status-dot-adherence.test.ts",
    ];
    const chosen = (ledger: ReturnType<typeof ledgerFromReports>) =>
      directUnitReach([READ], [caller.test, ...importers], root, "", ledger);

    it("chooses an importer with no recorded reads, and not one whose own reads leave the file out", () => {
      const named = report("tests/status-dot-adherence.test.ts", { reads: ["package.json"] });
      const built = ledgerFromReports([caller, named], undefined, () => true, everyTest);
      expect(chosen(JSON.parse(serializeLedger(built)))).toEqual([
        "tests/input-adherence.test.ts",
        "tests/response-card-adherence.test.ts",
      ]);
    });

    it("drops the load an earlier ledger credited to the helper, though a test's reads are carried over", () => {
      const earlier = ledgerFromReports(
        [
          report("tests/input-adherence.test.ts", { loads: { [HELPER]: [READ] } }),
          ...importers.map((test) => report(test, { reads: ["package.json"] })),
        ],
        undefined,
        () => true,
        everyTest,
      );
      expect(chosen(earlier)).toEqual(expect.arrayContaining(importers));
      expect(chosen(ledgerFromReports([caller], earlier, () => true, everyTest))).toEqual([
        "tests/input-adherence.test.ts",
      ]);
    });
  });

  it("chooses a test that walked the tree by a changed data file, not by a changed code file", () => {
    const walked = Array.from({ length: WIDE_READER + 1 }, (_, n) => `src/walked/file${n}.ts`);
    const ledger = ledgerFromReports(
      [report("tests/phone-order.test.ts", { reads: [...walked, "docs/contract.json"] })],
      undefined,
      () => true,
      everyTest,
    );
    const readers = ["tests/phone-order.test.ts"];
    expect(directUnitReach(["docs/contract.json"], readers, root, "", ledger)).toEqual(readers);
    expect(directUnitReach([walked.at(0) ?? ""], readers, root, "", ledger)).toEqual([]);
  });

  it("selects the tests that list the test files for an added test file, and not for an edited one", () => {
    const ledger = ledgerFromReports(reports, undefined, () => true, everyTest);
    const listers = ["tests/unit-reach.test.ts", "tests/phone-order.test.ts"];
    expect(directUnitReach(["tests/added-by-a-change.test.ts"], listers, root, "", ledger)).toEqual(
      ["tests/unit-reach.test.ts"],
    );
    expect(directUnitReach(["tests/phone-order.test.ts"], listers, root, "", ledger)).toEqual([]);
  });

  it("selects the tests that listed the folder a new file is in", () => {
    const ledger = ledgerFromReports(reports, undefined, () => true, everyTest);
    const walkers = ["tests/phone-phrase-parity.test.ts", "tests/phone-order.test.ts"];
    expect(
      directUnitReach(["ios/Infinitary/InfinitaryApp/Added.swift"], walkers, root, "", ledger),
    ).toEqual(["tests/phone-phrase-parity.test.ts"]);
    expect(
      directUnitReach(["ios/Infinitary/InfinitaryApp/Screen.swift"], walkers, root, "", ledger),
    ).toEqual([]);
  });

  it("gives an owner split out of a module that alone imports it the tests that module reaches", () => {
    const empty = ledgerFromReports([], undefined, () => true, everyTest);
    const readers = [
      "src/core/orchestrator/taskMoves.test.ts",
      "src/core/orchestrator/idleLadder.test.ts",
      "src/core/storage/cardStore.test.ts",
    ];
    // computerMoves.ts is imported by taskMoves.ts alone.
    expect(
      directUnitReach(["src/core/orchestrator/computerMoves.ts"], readers, root, "", empty),
    ).toEqual(expect.arrayContaining(["src/core/orchestrator/taskMoves.test.ts"]));
    expect(
      directUnitReach(["src/core/orchestrator/computerMoves.ts"], readers, root, "", empty),
    ).not.toContain("src/core/storage/cardStore.test.ts");
  });
});

// A browser test reaches a browser command's helper by the command's name, never by an import:
// INF-20641's change to tests/helpers/pageGuardMedia.ts alone passed a branch check that ran
// neither page guard test calling it.
describe("browser command reach", () => {
  it("selects the browser tests that call a command when only its helper changes", () => {
    const browserTests = [
      "tests/browser/crew-idle-helper.test.ts",
      "tests/browser/layout-invariants.test.ts",
      "tests/browser/page-guard-captures.test.ts",
      "tests/browser/page-guard-copy.test.ts",
      "tests/browser/page-guard-media.test.ts",
    ];
    const noReads = ledgerFromReports([], undefined, () => true, unitFiles(root));
    const reach = (changed: string) => directUnitReach([changed], browserTests, root, "", noReads);
    expect(reach("tests/helpers/pageGuardMedia.ts")).toEqual([
      "tests/browser/page-guard-captures.test.ts",
      "tests/browser/page-guard-media.test.ts",
    ]);
    expect(reach("tests/helpers/pageGuardCopies.ts")).toEqual([
      "tests/browser/page-guard-copy.test.ts",
    ]);
    expect(reach("tests/helpers/journeyHelperPages.ts")).toEqual([
      "tests/browser/crew-idle-helper.test.ts",
      "tests/browser/layout-invariants.test.ts",
    ]);
  });

  it("follows a command written in the table's file and a module that calls a command", () => {
    const fixture = mkdtempSync(join(tmpdir(), "browser-command-reach-"));
    const write = (file: string, text: string) => {
      mkdirSync(join(fixture, file, ".."), { recursive: true });
      writeFileSync(join(fixture, file), text);
    };
    try {
      write("tsconfig.node.json", "{}");
      write("tsconfig.web.json", "{}");
      write("src/index.ts", "export {};\n");
      write("tests/helpers/mediaHelper.ts", "export const media = () => 1;\n");
      write("tests/helpers/shots.ts", "export const shotOf = () => 2;\n");
      write("tests/helpers/unused.ts", "export const unused = () => 3;\n");
      write(
        "tests/helpers/browserCommands.ts",
        [
          'import { media } from "./mediaHelper";',
          'import { shotOf } from "./shots";',
          'import type { unused } from "./unused";',
          "const read = () => shotOf();",
          "function tick() { return read(); }",
          "const plain = (value: typeof unused) => value;",
          "export const browserCommands = { media, tick, plain };",
        ].join("\n"),
      );
      const calls = (name: string) =>
        `import { commands } from "vitest/browser";\nawait commands.${name}();\n`;
      write("tests/browser/media.test.ts", calls("media"));
      write("tests/browser/tick.test.ts", calls("tick"));
      write("tests/browser/plain.test.ts", calls("plain"));
      write("tests/browser/clock.ts", calls("tick"));
      write("tests/browser/beat.test.ts", 'import "./clock";\n');
      // A `commands` of its own is no browser command.
      write("tests/browser/own.test.ts", "const commands = { media() {} };\ncommands.media();\n");
      const files = unitFiles(fixture);
      const noReads = ledgerFromReports([], undefined, () => true, files);
      const reach = (changed: string) => directUnitReach([changed], files, fixture, "", noReads);
      expect(reach("tests/helpers/mediaHelper.ts")).toEqual(["tests/browser/media.test.ts"]);
      expect(reach("tests/helpers/shots.ts")).toEqual([
        "tests/browser/beat.test.ts",
        "tests/browser/tick.test.ts",
      ]);
      expect(reach("tests/helpers/unused.ts")).toEqual([]);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});

describe("every Vitest file", () => {
  // A failed browser test leaves its picture in a git-ignored folder named
  // like its test file; tests/mac-unit-gates.test.ts reads every file listed
  // here, so listing that folder fails it with EISDIR.
  it("lists a failed browser test's screenshot folder as no test file", () => {
    const fixture = mkdtempSync(join(tmpdir(), "unit-files-"));
    try {
      const pictures = join(fixture, "tests/browser/__screenshots__/account-arrival.test.tsx");
      mkdirSync(join(fixture, "src"));
      mkdirSync(pictures, { recursive: true });
      writeFileSync(join(fixture, "tests/browser/account-arrival.test.tsx"), "");
      // Vitest names a failure picture by its test, each character but a letter or digit a dash, and a count.
      writeFileSync(
        join(
          pictures,
          "a-card-s-Sign-in-for-a-new-account-lands-on-the-Add-account-foot-and-starts-it-there-1.png",
        ),
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      expect(unitFiles(fixture)).toEqual(["tests/browser/account-arrival.test.tsx"]);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});

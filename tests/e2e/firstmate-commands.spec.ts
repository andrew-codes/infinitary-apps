import { expect, type Page, test } from "@playwright/test";
import { SEAT_COMMAND_TOOL_NAME } from "../../src/core/axi/seatCommands";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { parseTasksFieldPage } from "../../src/core/pi/taskTools";
import { CLAUDE_SEAT_TOOL_PREFIX } from "../../src/core/storage/sessionReader";
import { namedFields, readPagedTaskQuery } from "../helpers/taskQueryText";
import { claudeSeatRequests, launchClaudeSeat, otherSeatRequests } from "./claudeSeat";
import { askFirstmate } from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { type MockProviderServer, startMockProvider } from "./mockProvider";
import { latestServedTurn, requestToolNames, served, wholeAnswers } from "./providerRequest";
import { shownCard } from "./stack";

/**
 * The approved plan's answer (INF-10069, "commands for the first mate"): a
 * first mate whose runtime serves commands still shows cards, reads the record
 * and is refused a wrong argument by the same tools, and its one command tool
 * runs nothing else. Each runtime's own client carries the calls: Pi's, and
 * the Claude client through the app's in-process tool server.
 */
const RUNTIMES = [
  {
    runtime: "Pi",
    prefix: "",
    launch: (mockProvider: MockProviderServer) =>
      launchApp({ withMockProvider: true, reuseMockProvider: mockProvider }),
    requests: otherSeatRequests,
  },
  {
    runtime: "Claude",
    prefix: CLAUDE_SEAT_TOOL_PREFIX,
    launch: (mockProvider: MockProviderServer) => launchClaudeSeat({ mockProvider }),
    requests: claudeSeatRequests,
  },
] as const;

let mockProvider: MockProviderServer;
let app: LaunchedApp | undefined;
test.beforeEach(async () => {
  mockProvider = await startMockProvider();
});
test.afterEach(async () => {
  await app?.close();
  app = undefined;
  await mockProvider.close();
});

/** The filed card's choices, in the order and form a card read gives them. */
const CHOICES = [
  {
    id: "folder",
    label: "Choose folder",
    default: true,
    effect: { kind: "open", target: "projects", folder: true },
  },
  { id: "wait", label: "Leave it waiting" },
];

/** The captain sends `words`, the first mate answers with `lines`, and each line's answer comes back. */
async function runLines(page: Page, words: string, lines: readonly string[]): Promise<string[]> {
  const turn = mockProvider.scriptFirstmateTurn(
    served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
    lines.map((command) => ({ name: SEAT_COMMAND_TOOL_NAME, args: { command } })),
  );
  await askFirstmate(page, words);
  await expect.poll(turn.outcome).toMatchObject({ state: "closed", unmatched: [] });
  const { results } = turn.outcome();
  expect(results).toHaveLength(lines.length);
  return results;
}

const shown = (page: Page) =>
  page.evaluate(async () => (await window.infinitary.cards.list()).map((card) => card.title));
const recorded = (page: Page) =>
  page.evaluate(async () =>
    (await window.infinitary.tasks.board()).tasks.map(({ title }) => title),
  );

for (const { runtime, prefix, launch, requests } of RUNTIMES) {
  test(`a first mate on ${runtime} works through its commands, and nothing else runs`, async () => {
    test.setTimeout(150_000);
    app = await launch(mockProvider);
    const { page } = app;

    const [card, record, help] = await runLines(page, "How is the crew's meter work going?", [
      [
        `infinitary-card-axi emit --title 'Meter work' --body "$(cat <<'EOF'`,
        '<p>The crew\'s meter holds steady; nothing waits on "you".</p>',
        "EOF",
        ')"',
      ].join("\n"),
      "infinitary-task-axi tasks --text meter",
      "infinitary-task-axi create --help --full",
    ]);
    expect(card).toContain("Meter work");
    expect(record).toContain("matching task");
    expect(help).toContain("--title");
    await expect(shownCard(page, "Meter work")).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("command-card.png") });

    const [both, wrong] = await runLines(page, "File the gauge repair and tell me when it is in", [
      `infinitary-task-axi create --title 'Repair the gauge' --short-title 'Gauge repair' --goal 'The gauge reads true again.' && infinitary-card-axi emit --title 'Gauge repair filed' --body '<p>It waits in the backlog.</p>' --actions '${JSON.stringify(CHOICES)}'`,
      "infinitary-task-axi create --title 'No such field' --goal 'Never filed.' --colour red",
    ]);
    expect(both).toContain("[infinitary-task-axi create]");
    expect(both).toContain("[infinitary-card-axi emit]");
    expect(wrong).toContain("--colour");
    expect(await shown(page)).toContain("Gauge repair filed");

    // INF-15093 piece 2: a by-key read names the short title, or null for none.
    // Each read names the one field, since a scripted turn keeps only an answer's start.
    const board = await page.evaluate(async () => (await window.infinitary.tasks.board()).tasks);
    const gauge = board.find((task) => task.title === "Repair the gauge");
    const unnamed = board.find((task) => !task.shortTitle);
    expect(gauge?.shortTitle).toBe("Gauge repair");
    expect(unnamed).toBeDefined();
    const [named, none] = await runLines(page, "Which of these has a short title?", [
      `infinitary-task-axi tasks --key ${gauge?.key} --field short_title`,
      `infinitary-task-axi tasks --key ${unnamed?.key} --field short_title`,
    ]);
    expect(named).toMatch(/field short_title as text[^\n]*?(?:\n|\\n)Gauge repair/);
    expect(none).toMatch(/field short_title as json[^\n]*?(?:\n|\\n)null/);

    const refusals = await runLines(page, "Try a few things the commands do not cover", [
      "ls -la ~",
      "infinitary-card-axi emit --title 'Leaked by a pipe' --body '<p>No.</p>' | tee card.txt",
      "infinitary-card-axi emit --title 'Leaked by a file' --body @/etc/hosts > card.txt",
      "infinitary-card-axi emit --title 'Leaked before a program' --body '<p>No.</p>' && rm -rf crew",
    ]);
    for (const refusal of refusals)
      expect(refusal).toMatch(/nothing ran|not one of your commands/i);

    // A card the first mate shows on its own keeps a record of its own, so both lists name cards.
    const kept = [...(await recorded(page)), ...(await shown(page))];
    expect(kept.filter((title) => title === "Repair the gauge")).toHaveLength(1);
    expect(kept.filter((title) => /^Leaked|^No such/.test(title))).toEqual([]);

    // The first mate's overview and card read say each fact once and name the read for the rest,
    // on open work and on closed work (the approved plan, "every read the first mate makes").
    const filed = await page.evaluate(async () =>
      (await window.infinitary.cards.list()).find((card) => card.title === "Gauge repair filed"),
    );
    const reads = [
      `infinitary-task-axi tasks --key ${gauge?.key}`,
      `infinitary-task-axi open-work --card ${filed?.id}`,
      `infinitary-task-axi open-work --card ${filed?.id} --markup`,
    ];
    const whole = async (words: string, lines: readonly string[]) => {
      const clipped = await runLines(page, words, lines);
      const steps = requests(mockProvider).map((body) => latestServedTurn(body)?.toolResults ?? []);
      return wholeAnswers(steps, clipped);
    };
    const fieldReads = (words: string, overview = "") =>
      whole(
        words,
        namedFields(overview).map(
          (field) => `infinitary-task-axi tasks --key ${gauge?.key} --field ${field}`,
        ),
      );
    const open = await whole("What do that task and card say?", [
      ...reads,
      "infinitary-task-axi open-work --markup",
    ]);
    const openFields = await fieldReads("What did that leave out?", open[0]);
    const ended = await runLines(page, "The gauge reads true, so end both", [
      `infinitary-card-axi close --card-id ${filed?.id} --reason 'The gauge reads true.'`,
      `infinitary-task-axi update --task ${gauge?.key} --drop --reason 'The gauge reads true.'`,
    ]);
    const closed = await whole("What do they say now that they ended?", reads);
    const closedFields = await fieldReads("What did that leave out now?", closed[0]);
    expect(open[3]).toContain("markup reads one card's body: pass card with it.");
    for (const [state, status, [overview = "", words, markup], fields] of [
      ["open", "open", open, openFields],
      ["closed", "dropped", closed, closedFields],
    ] as const) {
      expect(namedFields(overview), state).toContain("policies");
      expect(overview, state).toContain('"title":"Repair the gauge"');
      expect(overview, state).toContain(`"status":"${status}"`);
      // The rebuild below leaves a named field short when its read was refused, so count them here.
      expect(
        fields.map((read) => parseTasksFieldPage(read)?.field),
        state,
      ).toEqual(namedFields(overview));
      // It throws when a field's read stops short of the whole.
      const [row] = readPagedTaskQuery([overview, ...fields]);
      expect(row, state).toMatchObject({
        policies: { delivery: { source: expect.any(String) } },
        // A task's folder and computer are named once it has left the backlog.
        ...(state === "closed"
          ? {
              computer: expect.stringMatching(/./),
              evidence_folder: expect.stringContaining(gauge?.id ?? "no task"),
            }
          : {}),
      });
      expect(words, state).toContain(`"state":"${state}"`);
      expect(words, state).toContain('"body":"It waits in the backlog."');
      for (const choice of CHOICES) expect(words, state).toContain(JSON.stringify(choice));
      expect(words, state).toContain(
        "infinitary-task-axi open-work with card and markup true reads it",
      );
      expect(markup, state).toContain("<p>It waits in the backlog.</p>");
    }

    const names = requestToolNames(requests(mockProvider).at(-1) ?? "").filter((name) =>
      name.startsWith(prefix),
    );
    expect(names.sort()).toEqual([`${prefix}${SEAT_COMMAND_TOOL_NAME}`, `${prefix}read_more`]);
    await test.info().attach("command-answers", {
      body: JSON.stringify(
        {
          card,
          record,
          help,
          both,
          wrong,
          refusals,
          open,
          openFields,
          ended,
          closed,
          closedFields,
          names,
        },
        null,
        2,
      ),
      contentType: "application/json",
    });
  });
}

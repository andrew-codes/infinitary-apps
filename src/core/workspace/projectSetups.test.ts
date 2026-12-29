import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Card, CardAnswer } from "@shared/cards";
import type { FmEvent } from "@shared/events";
import { inLanguage } from "@shared/i18n/current";
import { wordedCardText, wordSaidMarks } from "@shared/i18n/said";
import {
  batchSetupField,
  projectSetupProposalSchema,
  SETUP_CARD_FIELDS,
  SETUP_CARD_WORDS,
} from "@shared/projectSetup";
import {
  BATCH_HOST_REFUSAL,
  BATCHES_OFF_REFUSAL,
  type RepoHost,
  type RepoSetupCheck,
  type RepoSetupSpec,
  type RepoView,
} from "@shared/repos";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { CoreDispatch } from "../dispatcher";
import { SignInRequiredError, signInRefusal } from "../forge";
import {
  batchSetupCardId,
  type ProjectSetupFacts,
  ProjectSetups,
  setupRowToken,
} from "./projectSetups";

/**
 * The first mate's adopt proposal for a folder (docs/fleet.md, "A folder that
 * is not there"): a relative path reads from the home folder, and a folder
 * that is not there is refused with the folders of a similar name and the
 * Choose folder card to ask on, before anything is checked or carded.
 */
describe("a proposed folder", () => {
  const proposer = (home: string, managed: Pick<RepoView, "id" | "name" | "path">[] = []) => {
    const checked: RepoSetupSpec[] = [];
    const cards: string[] = [];
    const project = new ProjectSetups({
      repos: {
        check: async (spec) => {
          checked.push(spec);
          return { name: "meter", origin: null, host: null, startsGit: false };
        },
        batchesOffered: () => false,
        list: () => managed as RepoView[],
      },
      devices: () => [],
      raiseCard: (card) => cards.push(card.id),
      tell: () => undefined,
      broadcast: () => undefined,
      home,
    });
    return { setups: project, checked, cards };
  };

  it("reads a relative path from the home folder", async () => {
    const home = scratchDir("infinitary-setup-home-");
    const meter = join(home, "github", "octo", "meter");
    mkdirSync(meter, { recursive: true });
    const { setups, checked, cards } = proposer(home);
    const answer = await setups.propose({ kind: "adopt", path: "github/octo/meter" });
    expect(checked).toEqual([{ kind: "adopt", path: meter }]);
    expect(cards).toEqual([answer.cardId]);
  });

  it("refuses a folder that is not there with the folders of a similar name and Choose folder", async () => {
    const home = scratchDir("infinitary-setup-home-");
    const meter = join(home, "github", "octo", "meter");
    mkdirSync(meter, { recursive: true });
    const managedPath = join(home, "projects", "meter-web");
    mkdirSync(managedPath, { recursive: true });
    const { setups, checked, cards } = proposer(home, [
      { id: "repo-meter-web", name: "meter-web", path: managedPath },
    ]);
    const missing = join(home, "code", "meter");
    const refusal = await setups.propose({ kind: "adopt", path: missing }).then(
      () => "",
      (error: Error) => error.message,
    );
    expect(refusal).toContain(`No folder exists at ${missing}.`);
    expect(refusal).toContain(`- ${meter}\n`);
    expect(refusal).toContain(
      `- ${managedPath} (already one of the captain's projects, repo_id repo-meter-web)`,
    );
    expect(refusal).toContain(
      "Choose folder action (effect kind open, target projects, folder true)",
    );
    expect(checked).toEqual([]);
    expect(cards).toEqual([]);
  });

  it("offers Choose folder alone when no folder has a similar name", async () => {
    const home = scratchDir("infinitary-setup-home-");
    const { setups } = proposer(home);
    await expect(setups.propose({ kind: "adopt", path: "~/meter" })).rejects.toThrow(
      `No folder exists at ${join(home, "meter")}, and no folder with a similar name was found.`,
    );
  });
});

describe("the setup card for a folder that brings runbooks", () => {
  const LINE = "Its files bring 2 runbooks, which arrive off; Settings, Runbooks turns each on.";

  const bodyWith = async (
    runbooksIn: (path: string) => Promise<number>,
    panelsIn?: (path: string) => Promise<number>,
  ) => {
    const home = scratchDir("infinitary-setup-home-");
    mkdirSync(join(home, "harbour"));
    const bodies: string[] = [];
    const setups = new ProjectSetups({
      repos: {
        check: async () => ({ name: "harbour", origin: null, host: null, startsGit: false }),
        batchesOffered: () => false,
        list: () => [],
      },
      devices: () => [],
      raiseCard: (card) => bodies.push(card.body),
      tell: () => undefined,
      broadcast: () => undefined,
      home,
      runbooksIn,
      ...(panelsIn ? { panelsIn } : {}),
    });
    await setups.propose({ kind: "adopt", path: "~/harbour" });
    return bodies[0] ?? "";
  };

  it("counts them as arriving off, and says nothing when there are none or the read fails", async () => {
    expect(await bodyWith(async () => 2)).toContain(LINE);
    expect(await bodyWith(async () => 0)).not.toContain("Its files bring");
    expect(
      await bodyWith(async () => {
        throw new Error("not a git repository");
      }),
    ).not.toContain("Its files bring");
  });

  // INF-14675's approved plan, part 2: the same card counts the panels its `.infinitary/panels/` brings.
  it("counts the panels it brings beside its runbooks", async () => {
    const body = await bodyWith(
      async () => 2,
      async () => 1,
    );
    expect(body).toContain(LINE);
    expect(body).toContain(
      "Its files bring 1 panel, which arrives off; Settings, Panels turns it on.",
    );
    expect(
      await bodyWith(
        async () => 0,
        async () => 0,
      ),
    ).not.toContain("Its files bring");
  });
});

/**
 * Adding back a removed project (docs/fleet.md, "Adding a removed project
 * back"): the setup card for a project whose folder is still in the projects
 * folder names that folder, says it is linked where it is, and offers no
 * fresh clone beside it, whether its address or its folder was proposed.
 */
describe("the setup card for a folder a removed project left", () => {
  const origin = "git@github.com:octo/field-notes.git";

  const proposer = (folder: string) => {
    const bodies: string[] = [];
    const setups = new ProjectSetups({
      repos: {
        check: async () => ({
          name: "field-notes",
          origin,
          host: { kind: "github", name: "github.com" },
          startsGit: false,
          leftFolder: folder,
        }),
        batchesOffered: () => false,
        list: () => [],
      },
      devices: () => [],
      raiseCard: (card) => bodies.push(card.body),
      tell: () => undefined,
      broadcast: () => undefined,
      home: scratchDir("infinitary-setup-home-"),
    });
    return { setups, bodies };
  };

  it.each(["clone", "adopt"] as const)(
    "names the folder and links it where it is for a %s proposal",
    async (kind) => {
      const folder = join(scratchDir("infinitary-fleet-"), "field-notes");
      mkdirSync(folder);
      const { setups, bodies } = proposer(folder);
      await setups.propose(
        kind === "clone"
          ? { kind, origin: "https://github.com/octo/field-notes" }
          : { kind, path: folder },
      );
      const body = bodies[0] ?? "";
      expect(body).toContain(`<span class="inf-fact-v inf-mono">${folder}</span>`);
      expect(body).toContain(`<span class="inf-fact-v inf-mono">${origin}</span>`);
      expect(body).toContain("Linked where it is");
      expect(body).not.toContain("Cloned into your projects folder");
      expect(body).toContain(
        "Its folder is still in your projects folder, so adding it links that folder instead of cloning a second copy.",
      );
      expect(body).not.toContain('name="landing"');
    },
  );
});

/**
 * Batch project-setup (INF-9424 part 1; docs/fleet.md, "Asking the first mate
 * to add a project"): 2 to 24 projects on one card, each row ticked by default
 * and opening to today's five settings, independent per-row execution on Add
 * projects, and one wake telling the first mate every row's outcome.
 */
describe("batch project-setup proposals", () => {
  type RaisedCard = Omit<Card, "author" | "priority" | "status" | "createdAt">;

  const repoView = (id: string, name: string, path: string, origin: string | null): RepoView => ({
    id,
    name,
    path,
    origin,
    host: origin ? { kind: "github", name: "github.com" } : null,
    kind: "project",
    setupKind: "adopt",
    delivery: origin ? "direct-pr" : "local-only",
    autonomy: false,
    rigor: "standard",
    runsOn: null,
  });

  const makeHarness = (
    checkFn: (spec: RepoSetupSpec) => Promise<RepoSetupCheck>,
    home = scratchDir("infinitary-batch-setup-"),
  ) => {
    const cards: RaisedCard[] = [];
    const wakes: ProjectSetupFacts[] = [];
    const notes: FmEvent[] = [];
    const setups = new ProjectSetups({
      repos: {
        check: checkFn,
        batchesOffered: () => false,
        list: () => [],
      },
      devices: () => [],
      raiseCard: (card) => cards.push(card),
      tell: (facts) => wakes.push(facts),
      broadcast: (event) => notes.push(event),
      home,
    });
    return { setups, cards, wakes, notes, home };
  };

  it("accepts 2 to 24 projects and rejects 0, 1 or 25", () => {
    const item = (n: number) => ({ kind: "init" as const, name: `proj-${n}` });
    expect(projectSetupProposalSchema.safeParse({ kind: "batch", projects: [] }).success).toBe(
      false,
    );
    expect(
      projectSetupProposalSchema.safeParse({ kind: "batch", projects: [item(1)] }).success,
    ).toBe(false);
    expect(
      projectSetupProposalSchema.safeParse({
        kind: "batch",
        projects: Array.from({ length: 2 }, (_, i) => item(i)),
      }).success,
    ).toBe(true);
    expect(
      projectSetupProposalSchema.safeParse({
        kind: "batch",
        projects: Array.from({ length: 24 }, (_, i) => item(i)),
      }).success,
    ).toBe(true);
    expect(
      projectSetupProposalSchema.safeParse({
        kind: "batch",
        projects: Array.from({ length: 25 }, (_, i) => item(i)),
      }).success,
    ).toBe(false);
  });

  it("renders one card with ticked rows, notes, expandable five settings and stable set id", async () => {
    const home = scratchDir("infinitary-batch-home-");
    const alphaDir = join(home, "alpha");
    const betaDir = join(home, "beta");
    mkdirSync(alphaDir);
    mkdirSync(betaDir);
    const { setups, cards } = makeHarness(async (spec) => {
      if (spec.kind === "adopt" && spec.path === alphaDir) {
        return {
          name: "alpha",
          origin: "https://github.com/octo/alpha.git",
          host: { kind: "github", name: "github.com" },
          startsGit: false,
        };
      }
      return {
        name: "beta",
        origin: null,
        host: null,
        startsGit: true,
      };
    }, home);

    const alphaToken = setupRowToken({ kind: "adopt", path: alphaDir });
    const betaToken = setupRowToken({ kind: "adopt", path: betaDir });
    const first = await setups.propose({
      kind: "batch",
      projects: [
        { kind: "adopt", path: alphaDir, rigor: "reviewed", note: "From firstmate no-mistakes" },
        { kind: "adopt", path: betaDir, delivery: "local-only", autonomy: true },
      ],
      work: "bring over the queued work",
    });
    expect(cards).toHaveLength(1);
    const card = cards[0];
    if (!card) throw new Error("expected card");
    expect(card.id).toBe(first.cardId);
    expect(card.id).toBe(
      batchSetupCardId([
        { kind: "adopt", path: betaDir },
        { kind: "adopt", path: alphaDir },
      ]),
    );
    expect(card.title).toBe("Add 2 projects?");
    expect(card.actions.map((a) => a.label)).toEqual(["Add projects", "Not now"]);
    expect(card.body).toContain("data-inf-card-words");
    expect(card.body).toContain("projectsMoveNotNow");
    expect(card.body).toContain("projectsSetupBatchSuggested");
    expect(card.body).toContain(`name="include" value="${alphaToken}" checked`);
    expect(card.body).toContain(`name="include" value="${betaToken}" checked`);
    expect(card.body).toContain("From firstmate no-mistakes");
    expect(card.body).toContain(`name="${batchSetupField(alphaToken, SETUP_CARD_FIELDS.landing)}"`);
    expect(card.body).toContain(`name="${batchSetupField(alphaToken, SETUP_CARD_FIELDS.runsOn)}"`);
    expect(card.body).toContain(
      `name="${batchSetupField(alphaToken, SETUP_CARD_FIELDS.delivery)}"`,
    );
    expect(card.body).toContain(
      `name="${batchSetupField(alphaToken, SETUP_CARD_FIELDS.autonomy)}"`,
    );
    expect(card.body).toContain(
      `name="${batchSetupField(alphaToken, SETUP_CARD_FIELDS.care)}" value="reviewed" checked`,
    );
    expect(card.body).toContain("bring over the queued work");
  });

  it("keeps ticks and per-row settings pinned to each project when a batch is revised in another order", async () => {
    const { setups, cards, wakes } = makeHarness(async (spec) => ({
      name: spec.kind === "init" ? spec.name : "x",
      origin: null,
      host: null,
      startsGit: false,
    }));
    const alphaToken = setupRowToken({ kind: "init", name: "alpha" });
    const alphaCareField = batchSetupField(alphaToken, SETUP_CARD_FIELDS.care);

    // First proposal: [alpha, beta].
    await setups.propose({
      kind: "batch",
      projects: [
        { kind: "init", name: "alpha" },
        { kind: "init", name: "beta" },
      ],
    });
    const firstCard = cards[0];
    if (!firstCard) throw new Error("expected first card");

    // Revised proposal under the same card id in reversed order: [beta, alpha].
    await setups.propose({
      kind: "batch",
      projects: [
        { kind: "init", name: "beta" },
        { kind: "init", name: "alpha" },
      ],
    });
    const secondCard = cards[1];
    if (!secondCard) throw new Error("expected revised card");
    expect(secondCard.id).toBe(firstCard.id);
    for (const card of [firstCard, secondCard]) {
      expect(card.body).toContain(`name="${SETUP_CARD_FIELDS.include}" value="${alphaToken}"`);
      expect(card.body).toContain(`name="${alphaCareField}"`);
    }

    // Captain's picks recorded on the first card keep only alpha ticked with rigor quick.
    const firstAnswers: CardAnswer[] = [
      { name: SETUP_CARD_FIELDS.include, values: [alphaToken], changed: true },
      { name: alphaCareField, values: ["quick"], changed: true },
    ];
    const effect = secondCard.actions[0]?.effect;
    if (effect?.kind !== "host") throw new Error("expected host effect");

    const configured: { id: string; patch: Record<string, unknown> }[] = [];
    const addedNames: string[] = [];
    setups.bindDispatch((async (channel: string, args: unknown[]) => {
      if (channel === "inf:repos:setup") {
        const spec = args[0] as Extract<RepoSetupSpec, { kind: "init" }>;
        addedNames.push(spec.name);
        return {
          created: true,
          repo: repoView(`r-${spec.name}`, spec.name, `/tmp/${spec.name}`, null),
        };
      }
      if (channel === "inf:repos:configure") {
        const [id, patch] = args as [string, Record<string, unknown>];
        configured.push({ id, patch });
        return { ...repoView(id, id.slice(2), `/tmp/${id}`, null), ...patch };
      }
      throw new Error(`unexpected ${channel}`);
    }) as CoreDispatch);

    await setups.add(effect.arg, firstAnswers);
    expect(addedNames).toEqual(["alpha"]);
    expect(configured).toEqual([{ id: "r-alpha", patch: { rigor: "quick" } }]);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({
      kind: "project-setup",
      outcome: "batch",
      rows: [
        { outcome: "not-ticked", name: "beta" },
        { outcome: "added", name: "alpha", repoId: "r-alpha" },
      ],
    });
  });

  it("omits already-managed projects, falls back to single card when 1 remains, and raises none when 0 remain", async () => {
    const home = scratchDir("infinitary-batch-already-");
    const existing = repoView("repo-a", "alpha", join(home, "alpha"), null);
    const { setups, cards } = makeHarness(async (spec) => {
      if (spec.kind === "init" && spec.name === "alpha") return { existing };
      if (spec.kind === "init" && spec.name === "beta")
        return { existing: { ...existing, id: "repo-b", name: "beta" } };
      return { name: "gamma", origin: null, host: null, startsGit: false };
    }, home);

    const allExisting = await setups.propose({
      kind: "batch",
      projects: [
        { kind: "init", name: "alpha" },
        { kind: "init", name: "beta" },
      ],
    });
    expect(cards).toHaveLength(0);
    expect(allExisting.cardId).toBeUndefined();
    expect(allExisting.text).toContain("alpha (repo_id repo-a)");
    expect(allExisting.text).toContain("beta (repo_id repo-b)");

    const oneRemaining = await setups.propose({
      kind: "batch",
      projects: [
        { kind: "init", name: "alpha" },
        { kind: "init", name: "gamma" },
      ],
    });
    expect(cards).toHaveLength(1);
    expect(cards[0]?.title).toBe("Add gamma as a project?");
    expect(oneRemaining.text).toContain("alpha (repo_id repo-a)");
  });

  it("refuses duplicate targets or duplicate explicit task keys inside a batch without raising a card", async () => {
    const { setups, cards } = makeHarness(async (spec) => ({
      name: spec.kind === "init" ? spec.name : "x",
      origin: null,
      host: null,
      startsGit: false,
      ...(spec.key ? { key: spec.key } : {}),
    }));
    await expect(
      setups.propose({
        kind: "batch",
        projects: [
          { kind: "init", name: "dup" },
          { kind: "init", name: "dup" },
        ],
      }),
    ).rejects.toThrow("listed more than once");
    await expect(
      setups.propose({
        kind: "batch",
        projects: [
          { kind: "init", name: "one", key: "SAM" },
          { kind: "init", name: "two", key: "SAM" },
        ],
      }),
    ).rejects.toThrow("Task key SAM");
    expect(cards).toHaveLength(0);
  });

  it("carries a clone's typed sign-in refusal on a failed row without stopping other rows", async () => {
    const { setups, cards, wakes, notes } = makeHarness(async (spec) => ({
      name: spec.kind === "clone" ? (spec.name ?? "cloned") : "local",
      origin: spec.kind === "clone" ? spec.origin : null,
      host: spec.kind === "clone" ? { kind: "github", name: "github.com" } : null,
      startsGit: false,
    }));
    await setups.propose({
      kind: "batch",
      projects: [
        { kind: "clone", origin: "https://github.com/octo/private.git", name: "private" },
        { kind: "init", name: "local" },
      ],
    });
    const addArg = cards[0]?.actions[0]?.effect;
    if (addArg?.kind !== "host") throw new Error("expected host effect");

    setups.bindDispatch((async (channel: string, args: unknown[]) => {
      if (channel === "inf:repos:setup") {
        const spec = args[0] as RepoSetupSpec;
        if (spec.kind === "clone") {
          const refusal = signInRefusal({ host: "github.com", name: "GitHub" });
          throw new SignInRequiredError(refusal.text, refusal);
        }
        return { created: true, repo: repoView("r-local", "local", "/tmp/local", null) };
      }
      throw new Error(`unexpected ${channel}`);
    }) as CoreDispatch);

    await setups.add(addArg.arg);
    expect(notes).toHaveLength(1);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({
      kind: "project-setup",
      outcome: "batch",
      rows: [
        { outcome: "failed", name: "private", reason: expect.stringContaining("GitHub") },
        { outcome: "added", name: "local", repoId: "r-local" },
      ],
    });
  });

  it("declines the whole batch on Not now with one wake and zero setup calls", async () => {
    const { setups, cards, wakes } = makeHarness(async (spec) => ({
      name: spec.kind === "init" ? spec.name : "x",
      origin: null,
      host: null,
      startsGit: false,
    }));
    const calls: string[] = [];
    setups.bindDispatch((async (channel: string) => {
      calls.push(channel);
      throw new Error("should not be called");
    }) as CoreDispatch);

    await setups.propose({
      kind: "batch",
      projects: [
        { kind: "init", name: "one" },
        { kind: "init", name: "two" },
      ],
    });
    const declineEffect = cards[0]?.actions[1]?.effect;
    if (declineEffect?.kind !== "host") throw new Error("expected host effect");
    setups.decline(declineEffect.arg);
    expect(calls).toEqual([]);
    expect(wakes).toEqual([
      { kind: "project-setup", outcome: "not-now", name: "one", names: ["one", "two"] },
    ]);
  });

  /**
   * Formal verification (bounded check, sizes 2 and 3, 5^2 + 5^3 = 150 cases):
   * Rule: When a batch setup card is accepted, every ticked row is processed in
   * order, no unticked row is ever passed to setup, a row's setup or setting
   * failure never stops later ticked rows, and the first mate hears exactly one
   * wake carrying every row's outcome in order.
   */
  it("bounded check: batch add respects per-row ticks, isolates failures, and wakes once across all 150 cases (sizes 2..3)", async () => {
    const states = ["unticked", "created", "already", "setup-failed", "configure-failed"] as const;
    type RowState = (typeof states)[number];
    const tuples = (size: number): RowState[][] => {
      if (size === 0) return [[]];
      const rest = tuples(size - 1);
      return states.flatMap((s) => rest.map((r) => [s, ...r]));
    };

    let checkedCases = 0;
    for (const size of [2, 3]) {
      for (const combo of tuples(size)) {
        checkedCases++;
        const { setups, cards, wakes } = makeHarness(async (spec) => ({
          name: spec.kind === "init" ? spec.name : "x",
          origin: null,
          host: null,
          startsGit: false,
        }));
        await setups.propose({
          kind: "batch",
          projects: combo.map((_, i) => ({
            kind: "init" as const,
            name: `p${i}`,
            rigor: "reviewed" as const,
          })),
        });
        const effect = cards[0]?.actions[0]?.effect;
        if (effect?.kind !== "host") throw new Error("expected host effect");

        const setupOrder: string[] = [];
        const configuredByIdx = new Map<number, Record<string, unknown>>();
        setups.bindDispatch((async (channel: string, args: unknown[]) => {
          if (channel === "inf:repos:setup") {
            const spec = args[0] as Extract<RepoSetupSpec, { kind: "init" }>;
            setupOrder.push(spec.name);
            const idx = Number(spec.name.slice(1));
            const st = combo[idx];
            if (st === "setup-failed") throw new Error(`boom-${idx}`);
            const repo = repoView(`r-${idx}`, spec.name, `/tmp/${spec.name}`, null);
            return { created: st !== "already", repo };
          }
          if (channel === "inf:repos:configure") {
            const [id, patch] = args as [string, Record<string, unknown>];
            const idx = Number(id.slice(2));
            configuredByIdx.set(idx, patch);
            if (combo[idx] === "configure-failed") throw new Error(`cfg-${idx}`);
            return { ...repoView(id, `p${idx}`, `/tmp/p${idx}`, null), ...patch };
          }
          throw new Error(`unexpected ${channel}`);
        }) as CoreDispatch);

        const tokens = combo.map((_, i) => setupRowToken({ kind: "init", name: `p${i}` }));
        const includeValues = combo
          .map((st, i) => (st === "unticked" ? null : (tokens[i] ?? null)))
          .filter((v): v is string => v !== null);
        // Send distinct per-row setting answers for every row, including rows after unticked/failed rows.
        const perRowAnswers: CardAnswer[] = tokens.flatMap((token, i) => [
          {
            name: batchSetupField(token, SETUP_CARD_FIELDS.care),
            values: [i % 2 === 0 ? "quick" : "reviewed"],
            changed: true,
          },
          {
            name: batchSetupField(token, SETUP_CARD_FIELDS.autonomy),
            values: [i === 2 ? "merges" : "asks"],
            changed: true,
          },
        ]);
        const answers: CardAnswer[] = [
          { name: SETUP_CARD_FIELDS.include, values: includeValues, changed: true },
          ...perRowAnswers,
        ];
        await setups.add(effect.arg, answers);

        const expectedSetupOrder = combo
          .map((st, i) => (st === "unticked" ? null : `p${i}`))
          .filter((v): v is string => v !== null);
        expect(setupOrder).toEqual(expectedSetupOrder);
        expect(wakes).toHaveLength(1);
        const wake = wakes[0];
        if (wake?.outcome !== "batch") throw new Error("expected batch wake");
        expect(wake.rows).toHaveLength(size);
        for (let i = 0; i < size; i++) {
          const st = combo[i];
          const row = wake.rows[i];
          if (!row) throw new Error("expected row");
          expect(row.name).toBe(`p${i}`);
          if (st === "unticked") {
            expect(row.outcome).toBe("not-ticked");
            expect(configuredByIdx.has(i)).toBe(false);
          } else if (st === "already") {
            expect(row.outcome).toBe("already");
            expect(configuredByIdx.has(i)).toBe(false);
          } else if (st === "setup-failed") {
            expect(row.outcome).toBe("failed");
            expect(configuredByIdx.has(i)).toBe(false);
          } else {
            expect(row.outcome).toBe("added");
            expect(configuredByIdx.get(i)).toEqual({
              rigor: i % 2 === 0 ? "quick" : "reviewed",
              ...(i === 2 ? { autonomy: true } : {}),
            });
            if (st === "configure-failed" && row.outcome === "added") {
              expect(row.reason).toContain(`cfg-${i}`);
            }
          }
        }
      }
    }
    expect(checkedCases).toBe(150);
  });

  /**
   * Formal verification (bounded check, sizes 2 and 3, 3^2 + 3^3 = 36 cases):
   * Rule: When a batch of projects is proposed, every item is checked without
   * writing, any refused item rejects the whole batch with no card raised, and
   * already-managed items are omitted so a card only contains new projects.
   */
  it("bounded check: batch propose is atomic on refusals and omits already-managed projects across all 36 cases (sizes 2..3)", async () => {
    const outcomes = ["new", "already", "refused"] as const;
    type CheckOutcome = (typeof outcomes)[number];
    const tuples = (size: number): CheckOutcome[][] => {
      if (size === 0) return [[]];
      const rest = tuples(size - 1);
      return outcomes.flatMap((o) => rest.map((r) => [o, ...r]));
    };

    let checkedCases = 0;
    for (const size of [2, 3]) {
      for (const combo of tuples(size)) {
        checkedCases++;
        const checkedNames: string[] = [];
        const { setups, cards } = makeHarness(async (spec) => {
          const name = spec.kind === "init" ? spec.name : "p0";
          checkedNames.push(name);
          const idx = Number(name.slice(1));
          const kind = combo[idx];
          if (kind === "refused") throw new Error(`bad-${idx}`);
          if (kind === "already") {
            return { existing: repoView(`r-${idx}`, `p${idx}`, `/tmp/p${idx}`, null) };
          }
          return { name: `p${idx}`, origin: null, host: null, startsGit: false };
        });

        const proposal = {
          kind: "batch" as const,
          projects: combo.map((_, i) => ({ kind: "init" as const, name: `p${i}` })),
        };
        const refusedIndices = combo
          .map((o, i) => (o === "refused" ? i : -1))
          .filter((i) => i >= 0);
        if (refusedIndices.length > 0) {
          const err = await setups.propose(proposal).then(
            () => "",
            (error: Error) => error.message,
          );
          expect(checkedNames).toEqual(combo.map((_, i) => `p${i}`));
          for (const idx of refusedIndices) {
            expect(err).toContain(`p${idx}: bad-${idx}`);
          }
          expect(cards).toHaveLength(0);
          continue;
        }
        const answer = await setups.propose(proposal);
        const newIndices = combo.map((o, i) => (o === "new" ? i : -1)).filter((i) => i >= 0);
        const alreadyIndices = combo
          .map((o, i) => (o === "already" ? i : -1))
          .filter((i) => i >= 0);
        for (const i of alreadyIndices) {
          expect(answer.text).toContain(`p${i} (repo_id r-${i})`);
        }
        if (newIndices.length === 0) {
          expect(cards).toHaveLength(0);
          expect(answer.cardId).toBeUndefined();
        } else if (newIndices.length === 1) {
          expect(cards).toHaveLength(1);
          expect(cards[0]?.title).toBe(`Add p${newIndices[0]} as a project?`);
        } else {
          expect(cards).toHaveLength(1);
          const batchCard = cards[0];
          if (!batchCard) throw new Error("expected batch card");
          expect(batchCard.title).toBe(`Add ${newIndices.length} projects?`);
          for (const i of alreadyIndices) {
            expect(batchCard.body).not.toContain(`<b>p${i}</b>`);
          }
          for (const i of newIndices) {
            expect(batchCard.body).toContain(`<b>p${i}</b>`);
          }
        }
      }
    }
    expect(checkedCases).toBe(36);
  });

  // Issue #613: a project-setup clone that fails with Not signed in to a forge
  // resumes once with the captain's chosen settings and work when that host's
  // sign-in becomes ready.
  describe("resuming project-setup clones after forge sign-in", () => {
    it("keeps chosen settings and work on a sign-in refusal and retries once when that host signs in", async () => {
      const { setups, cards, wakes } = makeHarness(async (spec) => ({
        name: spec.kind === "clone" ? (spec.name ?? "alori") : "alori",
        origin: spec.kind === "clone" ? spec.origin : null,
        host: { kind: "github", name: "github.com" },
        startsGit: false,
      }));
      await setups.propose({
        kind: "clone",
        origin: "https://github.com/octo/alori.git",
        name: "alori",
        work: "work on alori",
      });
      const addEffect = cards[0]?.actions[0]?.effect;
      if (addEffect?.kind !== "host") throw new Error("expected host effect");

      let setupCalls = 0;
      let configuredPatch: Record<string, unknown> | undefined;
      setups.bindDispatch((async (channel: string, args: unknown[]) => {
        if (channel === "inf:repos:setup") {
          setupCalls++;
          if (setupCalls === 1) {
            const refusal = signInRefusal({ host: "github.com", name: "GitHub" });
            throw new SignInRequiredError(refusal.text, refusal);
          }
          return {
            created: true,
            repo: repoView("r-alori", "alori", "/tmp/alori", "https://github.com/octo/alori.git"),
          };
        }
        if (channel === "inf:repos:configure") {
          configuredPatch = args[1] as Record<string, unknown>;
          return {
            ...repoView("r-alori", "alori", "/tmp/alori", "https://github.com/octo/alori.git"),
            ...configuredPatch,
          };
        }
        throw new Error(`unexpected ${channel}`);
      }) as CoreDispatch);

      await setups.add(addEffect.arg, [
        { name: "autonomy", values: ["merges"], changed: true },
        { name: "care", values: ["reviewed"], changed: true },
      ]);
      expect(setupCalls).toBe(1);
      expect(wakes).toHaveLength(1);
      expect(wakes[0]).toMatchObject({ kind: "project-setup", outcome: "failed", name: "alori" });

      // Another host signing in does not retry a github.com setup.
      expect(await setups.resumeAfterSignIn("gitlab.com")).toBe(0);
      expect(setupCalls).toBe(1);

      // github.com signing in retries once with the captain's chosen settings and work.
      expect(await setups.resumeAfterSignIn("github.com")).toBe(1);
      expect(setupCalls).toBe(2);
      expect(configuredPatch).toEqual({ autonomy: true, rigor: "reviewed" });
      expect(wakes).toHaveLength(2);
      expect(wakes[1]).toMatchObject({
        kind: "project-setup",
        outcome: "added",
        name: "alori",
        repoId: "r-alori",
        work: "work on alori",
      });

      // A later renewal or health event never retries a second time.
      expect(await setups.resumeAfterSignIn("github.com")).toBe(0);
      expect(setupCalls).toBe(2);
    });

    it("drops a waiting clone with no retry or wake when the repository was already added another way", async () => {
      let addedElsewhere = false;
      const { setups, cards, wakes } = makeHarness(async () =>
        addedElsewhere
          ? {
              existing: repoView(
                "r-alori",
                "alori",
                "/tmp/alori",
                "https://github.com/octo/alori.git",
              ),
            }
          : {
              name: "alori",
              origin: "https://github.com/octo/alori.git",
              host: { kind: "github", name: "github.com" },
              startsGit: false,
            },
      );
      await setups.propose({
        kind: "clone",
        origin: "https://github.com/octo/alori.git",
        name: "alori",
        work: "work on alori",
      });
      const addEffect = cards[0]?.actions[0]?.effect;
      if (addEffect?.kind !== "host") throw new Error("expected host effect");

      let setupCalls = 0;
      setups.bindDispatch((async (channel: string) => {
        if (channel === "inf:repos:setup") {
          setupCalls++;
          const refusal = signInRefusal({ host: "github.com", name: "GitHub" });
          throw new SignInRequiredError(refusal.text, refusal);
        }
        throw new Error(`unexpected ${channel}`);
      }) as CoreDispatch);

      await setups.add(addEffect.arg);
      expect(setupCalls).toBe(1);
      expect(wakes).toHaveLength(1);

      // Captain linked the local folder in the meantime.
      addedElsewhere = true;
      expect(await setups.resumeAfterSignIn("github.com")).toBe(0);
      expect(setupCalls).toBe(1);
      expect(wakes).toHaveLength(1);
    });

    it("clears a waiting clone landing when a second add on the same offer chooses the link landing", async () => {
      const folder = scratchDir("inf-setup-link-");
      const { setups, cards, wakes } = makeHarness(async () => ({
        name: "alori",
        origin: "https://github.com/octo/alori.git",
        host: { kind: "github", name: "github.com" },
        startsGit: false,
      }));
      await setups.propose({
        kind: "adopt",
        path: folder,
        name: "alori",
        work: "work on alori",
      });
      const addEffect = cards[0]?.actions[0]?.effect;
      if (addEffect?.kind !== "host") throw new Error("expected host effect");

      const setupKinds: string[] = [];
      setups.bindDispatch((async (channel: string, args: unknown[]) => {
        if (channel === "inf:repos:setup") {
          const spec = args[0] as RepoSetupSpec;
          setupKinds.push(spec.kind);
          if (spec.kind === "clone") {
            const refusal = signInRefusal({ host: "github.com", name: "GitHub" });
            throw new SignInRequiredError(refusal.text, refusal);
          }
          return {
            created: true,
            repo: repoView("r-alori", "alori", folder, "https://github.com/octo/alori.git"),
          };
        }
        throw new Error(`unexpected ${channel}`);
      }) as CoreDispatch);

      // First add picks the clone landing and fails with Not signed in.
      await setups.add(addEffect.arg, [{ name: "landing", values: ["clone"], changed: true }]);
      expect(setupKinds).toEqual(["clone"]);
      expect(wakes).toHaveLength(1);

      // Second add on the same offer switches to the link landing.
      await setups.add(addEffect.arg, [{ name: "landing", values: ["link"], changed: true }]);
      expect(setupKinds).toEqual(["clone", "adopt"]);
      expect(wakes).toHaveLength(2);

      // Signing in later must not retry the superseded clone landing.
      expect(await setups.resumeAfterSignIn("github.com")).toBe(0);
      expect(setupKinds).toEqual(["clone", "adopt"]);
      expect(wakes).toHaveLength(2);
    });

    it("clears a batch row's waiting clone when a second add on the batch unticks that row", async () => {
      const { setups, cards, wakes } = makeHarness(async (spec) => ({
        name: spec.kind === "clone" ? (spec.name ?? "alori") : "local",
        origin: spec.kind === "clone" ? spec.origin : null,
        host: spec.kind === "clone" ? { kind: "github", name: "github.com" } : null,
        startsGit: false,
      }));
      const localSpec: RepoSetupSpec = { kind: "init", name: "local" };
      await setups.propose({
        kind: "batch",
        work: "work on batch",
        projects: [
          { kind: "clone", origin: "https://github.com/octo/alori.git", name: "alori" },
          localSpec,
        ],
      });
      const addEffect = cards[0]?.actions[0]?.effect;
      if (addEffect?.kind !== "host") throw new Error("expected host effect");

      const setupSpecs: string[] = [];
      setups.bindDispatch((async (channel: string, args: unknown[]) => {
        if (channel === "inf:repos:setup") {
          const spec = args[0] as RepoSetupSpec;
          setupSpecs.push(spec.kind);
          if (spec.kind === "clone") {
            const refusal = signInRefusal({ host: "github.com", name: "GitHub" });
            throw new SignInRequiredError(refusal.text, refusal);
          }
          return {
            created: true,
            repo: repoView("r-local", "local", "/tmp/local", null),
          };
        }
        throw new Error(`unexpected ${channel}`);
      }) as CoreDispatch);

      // First batch add ticks both rows; the clone fails with Not signed in.
      await setups.add(addEffect.arg);
      expect(setupSpecs).toEqual(["clone", "init"]);
      expect(wakes).toHaveLength(1);

      // Second batch add unticks the failed clone row and keeps only the local row.
      await setups.add(addEffect.arg, [
        { name: SETUP_CARD_FIELDS.include, values: [setupRowToken(localSpec)], changed: true },
      ]);
      expect(setupSpecs).toEqual(["clone", "init", "init"]);
      expect(wakes).toHaveLength(2);

      // Signing in later must not retry the unticked clone row.
      expect(await setups.resumeAfterSignIn("github.com")).toBe(0);
      expect(setupSpecs).toEqual(["clone", "init", "init"]);
      expect(wakes).toHaveLength(2);
    });

    it("resumes multiple failed batch clones together into one batch wake carrying shared work", async () => {
      const { setups, cards, wakes } = makeHarness(async (spec) => ({
        name: spec.kind === "clone" ? (spec.name ?? "cloned") : "local",
        origin: spec.kind === "clone" ? spec.origin : null,
        host: spec.kind === "clone" ? { kind: "github", name: "github.com" } : null,
        startsGit: false,
      }));
      await setups.propose({
        kind: "batch",
        work: "work on both",
        projects: [
          { kind: "clone", origin: "https://github.com/octo/one.git", name: "one" },
          { kind: "clone", origin: "https://github.com/octo/two.git", name: "two" },
          { kind: "init", name: "local" },
        ],
      });
      const addEffect = cards[0]?.actions[0]?.effect;
      if (addEffect?.kind !== "host") throw new Error("expected host effect");

      let signedIn = false;
      const setupNames: string[] = [];
      setups.bindDispatch((async (channel: string, args: unknown[]) => {
        if (channel === "inf:repos:setup") {
          const spec = args[0] as RepoSetupSpec;
          const name = spec.kind === "clone" ? (spec.name ?? "cloned") : "local";
          setupNames.push(name);
          if (spec.kind === "clone" && !signedIn) {
            const refusal = signInRefusal({ host: "github.com", name: "GitHub" });
            throw new SignInRequiredError(refusal.text, refusal);
          }
          return {
            created: true,
            repo: repoView(
              `r-${name}`,
              name,
              `/tmp/${name}`,
              spec.kind === "clone" ? spec.origin : null,
            ),
          };
        }
        throw new Error(`unexpected ${channel}`);
      }) as CoreDispatch);

      await setups.add(addEffect.arg);
      expect(setupNames).toEqual(["one", "two", "local"]);
      expect(wakes).toHaveLength(1);

      signedIn = true;
      expect(await setups.resumeAfterSignIn("github.com")).toBe(2);
      expect(setupNames).toEqual(["one", "two", "local", "one", "two"]);
      expect(wakes).toHaveLength(2);
      expect(wakes[1]).toMatchObject({
        kind: "project-setup",
        outcome: "batch",
        work: "work on both",
        rows: [
          { outcome: "added", name: "one", repoId: "r-one" },
          { outcome: "added", name: "two", repoId: "r-two" },
        ],
      });
      expect(await setups.resumeAfterSignIn("github.com")).toBe(0);
    });

    /**
     * Formal verification (bounded check, 2 * 2 * 4 * 2 * 2 * 2 = 128 cases):
     * Rule: A project-setup clone (single or batch) that fails because the host
     * is not signed in is retried at most once when that host's sign-in becomes
     * ready, keeping its chosen settings and work, and is never retried if
     * declined, superseded, already added another way, or for another host or a
     * non-sign-in failure.
     */
    it("bounded check: sign-in resume retries at most once across single and batch cards and all 128 cases", async () => {
      const cardKinds = ["single", "batch"] as const;
      const failures = ["sign-in", "other"] as const;
      const intervenings = ["none", "decline", "second-add", "added-elsewhere"] as const;
      const hostMatches = ["same", "other"] as const;
      const retryOutcomes = ["succeeds", "sign-in-again"] as const;
      const secondTriggers = [false, true] as const;

      let checkedCases = 0;
      for (const cardKind of cardKinds) {
        for (const failure of failures) {
          for (const intervening of intervenings) {
            for (const hostMatch of hostMatches) {
              for (const retryOutcome of retryOutcomes) {
                for (const secondTrigger of secondTriggers) {
                  checkedCases++;
                  let addedElsewhere = false;
                  const { setups, cards, wakes } = makeHarness(async (spec) => {
                    if (spec.kind === "clone" && addedElsewhere) {
                      return {
                        existing: repoView(
                          "r-alori",
                          "alori",
                          "/tmp/alori",
                          "https://github.com/octo/alori.git",
                        ),
                      };
                    }
                    if (spec.kind === "init") {
                      return { name: spec.name, origin: null, host: null, startsGit: false };
                    }
                    return {
                      name: "alori",
                      origin: "https://github.com/octo/alori.git",
                      host: { kind: "github", name: "github.com" },
                      startsGit: false,
                    };
                  });

                  const cloneSpec: RepoSetupSpec = {
                    kind: "clone",
                    origin: "https://github.com/octo/alori.git",
                    name: "alori",
                  };
                  if (cardKind === "single") {
                    await setups.propose({ ...cloneSpec, work: "work on alori" });
                  } else {
                    await setups.propose({
                      kind: "batch",
                      work: "work on alori",
                      projects: [cloneSpec, { kind: "init", name: "local" }],
                    });
                  }
                  const addEffect = cards[0]?.actions[0]?.effect;
                  const declineEffect = cards[0]?.actions[1]?.effect;
                  if (addEffect?.kind !== "host" || declineEffect?.kind !== "host") {
                    throw new Error("expected host effects");
                  }

                  let cloneCalls = 0;
                  let phase: "first" | "second-add" | "resume" = "first";
                  let lastPatch: Record<string, unknown> | undefined;
                  setups.bindDispatch((async (channel: string, args: unknown[]) => {
                    if (channel === "inf:repos:setup") {
                      const spec = args[0] as RepoSetupSpec;
                      if (spec.kind === "init") {
                        return {
                          created: true,
                          repo: repoView("r-local", "local", "/tmp/local", null),
                        };
                      }
                      cloneCalls++;
                      if (phase === "first") {
                        if (failure === "sign-in") {
                          const refusal = signInRefusal({ host: "github.com", name: "GitHub" });
                          throw new SignInRequiredError(refusal.text, refusal);
                        }
                        throw new Error("network timeout");
                      }
                      if (phase === "second-add") {
                        return {
                          created: true,
                          repo: repoView(
                            "r-alori",
                            "alori",
                            "/tmp/alori",
                            "https://github.com/octo/alori.git",
                          ),
                        };
                      }
                      if (retryOutcome === "sign-in-again") {
                        const refusal = signInRefusal({ host: "github.com", name: "GitHub" });
                        throw new SignInRequiredError(refusal.text, refusal);
                      }
                      return {
                        created: true,
                        repo: repoView(
                          "r-alori",
                          "alori",
                          "/tmp/alori",
                          "https://github.com/octo/alori.git",
                        ),
                      };
                    }
                    if (channel === "inf:repos:configure") {
                      lastPatch = args[1] as Record<string, unknown>;
                      return {
                        ...repoView(
                          "r-alori",
                          "alori",
                          "/tmp/alori",
                          "https://github.com/octo/alori.git",
                        ),
                        ...lastPatch,
                      };
                    }
                    throw new Error(`unexpected ${channel}`);
                  }) as CoreDispatch);

                  const careField =
                    cardKind === "single"
                      ? "care"
                      : batchSetupField(setupRowToken(cloneSpec), "care");
                  await setups.add(addEffect.arg, [
                    { name: careField, values: ["reviewed"], changed: true },
                  ]);
                  if (intervening === "decline") {
                    setups.decline(declineEffect.arg);
                  } else if (intervening === "second-add") {
                    phase = "second-add";
                    await setups.add(addEffect.arg);
                  } else if (intervening === "added-elsewhere") {
                    addedElsewhere = true;
                  }

                  phase = "resume";
                  const callsBeforeResume = cloneCalls;
                  const wakesBeforeResume = wakes.length;
                  const triggerHost = hostMatch === "same" ? "github.com" : "gitlab.com";
                  const resumed = await setups.resumeAfterSignIn(triggerHost);
                  const shouldResume =
                    failure === "sign-in" && intervening === "none" && hostMatch === "same";

                  expect(resumed).toBe(shouldResume ? 1 : 0);
                  expect(cloneCalls - callsBeforeResume).toBe(shouldResume ? 1 : 0);
                  if (shouldResume) {
                    expect(wakes.length - wakesBeforeResume).toBe(1);
                    if (retryOutcome === "succeeds") {
                      expect(lastPatch).toEqual({ rigor: "reviewed" });
                      expect(wakes.at(-1)).toMatchObject({
                        kind: "project-setup",
                        outcome: "added",
                        work: "work on alori",
                      });
                    } else {
                      expect(wakes.at(-1)).toMatchObject({
                        kind: "project-setup",
                        outcome: "failed",
                      });
                    }
                  } else {
                    expect(wakes.length - wakesBeforeResume).toBe(0);
                  }

                  if (secondTrigger) {
                    const callsBeforeSecond = cloneCalls;
                    const resumedAgain = await setups.resumeAfterSignIn(triggerHost);
                    expect(resumedAgain).toBe(0);
                    expect(cloneCalls).toBe(callsBeforeSecond);
                  }
                }
              }
            }
          }
        }
      }
      expect(checkedCases).toBe(128);
    });
  });
});

/**
 * Work-first single setup card (INF-9573 part 2, source: user feedback that
 * the first setup card showed settings before the work): when a single-project
 * proposal carries `work` (including a batch falling back to one project), the
 * title names the work, the lead sentence says Start adds the project and a
 * crewmate begins, the facts row stays, the five settings fold under one
 * Suggested settings line, and the primary button reads Start. A proposal
 * without `work`, or a batch with 2+ projects, keeps its existing card.
 */
describe("work-first single setup card", () => {
  type RaisedCard = Omit<Card, "author" | "priority" | "status" | "createdAt">;

  const proposer = (check: (spec: RepoSetupSpec) => Promise<RepoSetupCheck>) => {
    const cards: RaisedCard[] = [];
    const setups = new ProjectSetups({
      repos: {
        check,
        batchesOffered: () => true,
        list: () => [],
      },
      devices: () => [],
      raiseCard: (card) => cards.push(card),
      tell: () => undefined,
      broadcast: () => undefined,
    });
    return { setups, cards };
  };

  it("leads with the work, folds settings under Suggested settings, and uses Start for a new project", async () => {
    const { setups, cards } = proposer(async () => ({
      name: "habit-tracker",
      origin: null,
      host: null,
      startsGit: false,
    }));
    const answer = await setups.propose({
      kind: "init",
      name: "habit-tracker",
      work: "Build a habit tracker web app.",
    });
    expect(answer.text).toContain("Nothing is added until they click Start there");
    const card = cards[0];
    if (!card) throw new Error("expected a setup card");
    expect(card.title).toBe("Build a habit tracker web app in a new project?");
    expect(card.actions.map((action) => action.label)).toEqual(["Start", "Not now"]);
    expect(card.body).toContain(
      "Start adds habit-tracker to your projects, and a crewmate begins the work. Nothing changes until you click Start.",
    );
    expect(card.body).toContain("A new project");
    expect(card.body).toContain("Started in your projects folder");
    expect(card.body).toContain("<details data-setup-settings");
    expect(card.body).toContain("Suggested settings · Local merge · Asks first · Default");
    expect(card.body).toContain(`name="${SETUP_CARD_FIELDS.delivery}"`);
    expect(card.body).toContain(`name="${SETUP_CARD_FIELDS.autonomy}"`);
    expect(card.body).toContain(`name="${SETUP_CARD_FIELDS.care}"`);

    // Catalog facts translate the title, buttons, lead, and summary in other languages.
    inLanguage("zh-Hans", () => {
      expect(wordedCardText(card.title, card.body)).toBe(
        "在新项目中Build a habit tracker web app？",
      );
      expect(wordedCardText(card.actions[0]?.label ?? "", card.body)).toBe("开始");
      expect(wordedCardText(card.actions[1]?.label ?? "", card.body)).toBe("暂不");
      const translatedBody = wordSaidMarks(card.body);
      expect(translatedBody).toContain("建议设置 · 本地合并 · 先询问 · 默认");
      expect(translatedBody).toContain("点击“开始”会将 habit-tracker 添加到你的项目");
    });
  });

  it("uses matching title forms for a folder, a clone, a left-folder clone, and joining an existing project", async () => {
    const home = scratchDir("infinitary-work-first-folder-");
    const folder = join(home, "meter");
    mkdirSync(folder, { recursive: true });

    const adopt = proposer(async () => ({
      name: "meter",
      origin: "https://github.com/octo/meter.git",
      host: { kind: "github", name: "github.com" },
      startsGit: false,
    }));
    await adopt.setups.propose({
      kind: "adopt",
      path: folder,
      autonomy: true,
      rigor: "reviewed",
      work: "open the pull request for the runner fixes",
    });
    expect(adopt.cards[0]?.title).toBe("Open the pull request for the runner fixes in meter?");
    expect(adopt.cards[0]?.body).toContain(
      "Suggested settings · Pull requests · Merges on its own · Careful",
    );

    const clone = proposer(async () => ({
      name: "meter",
      origin: "https://github.com/octo/meter.git",
      host: { kind: "github", name: "github.com" },
      startsGit: false,
    }));
    await clone.setups.propose({
      kind: "clone",
      origin: "https://github.com/octo/meter.git",
      work: "fix the login timeout",
    });
    expect(clone.cards[0]?.title).toBe("Fix the login timeout in a clone of meter?");
    expect(clone.cards[0]?.body).toContain(
      "Suggested settings · Pull requests · Asks first · Default",
    );

    const leftClone = proposer(async () => ({
      name: "meter",
      origin: "https://github.com/octo/meter.git",
      host: { kind: "github", name: "github.com" },
      startsGit: false,
      leftFolder: folder,
    }));
    await leftClone.setups.propose({
      kind: "clone",
      origin: "https://github.com/octo/meter.git",
      work: "fix the login timeout",
    });
    expect(leftClone.cards[0]?.title).toBe("Fix the login timeout in meter?");

    const into = proposer(async () => ({
      name: "wallet-service",
      origin: null,
      host: null,
      startsGit: false,
      project: { id: "proj-wallet", name: "Wallet App", key: "WAL" },
    }));
    await into.setups.propose({
      kind: "init",
      name: "wallet-service",
      project: "WAL",
      work: "add ledger retries",
    });
    expect(into.cards[0]?.title).toBe("Add ledger retries in Wallet App?");
    expect(into.cards[0]?.body).toContain(
      "Start adds the repository wallet-service to Wallet App (key WAL), and a crewmate begins the work.",
    );
    expect(into.cards[0]?.actions[0]?.label).toBe("Start");
  });

  it("keeps the work-first card on a batch single-card fallback when work is present, and keeps today's card without work", async () => {
    const withWork = proposer(async (spec) => {
      const name = spec.kind === "init" ? spec.name : "x";
      if (name === "already-there") {
        return {
          existing: {
            id: "r-existing",
            projectId: "proj-existing",
            projectKey: "EX",
            name,
            path: "/tmp/already-there",
            kind: "project",
            setupKind: "init",
            origin: null,
            host: null,
            delivery: "local-only",
            autonomy: false,
            rigor: "standard",
            runsOn: null,
            createdAt: 0,
          },
        };
      }
      return { name, origin: null, host: null, startsGit: false };
    });
    await withWork.setups.propose({
      kind: "batch",
      projects: [
        { kind: "init", name: "already-there" },
        { kind: "init", name: "fresh-app" },
      ],
      work: "ship the onboarding flow",
    });
    expect(withWork.cards).toHaveLength(1);
    expect(withWork.cards[0]?.title).toBe("Ship the onboarding flow in a new project?");
    expect(withWork.cards[0]?.body).toContain("<details data-setup-settings");
    expect(withWork.cards[0]?.actions[0]?.label).toBe("Start");

    const withoutWork = proposer(async () => ({
      name: "plain-app",
      origin: null,
      host: null,
      startsGit: false,
    }));
    await withoutWork.setups.propose({ kind: "init", name: "plain-app" });
    expect(withoutWork.cards[0]?.title).toBe(SETUP_CARD_WORDS.title("plain-app"));
    expect(withoutWork.cards[0]?.body).not.toContain("data-setup-settings");
    expect(withoutWork.cards[0]?.actions[0]?.label).toBe(SETUP_CARD_WORDS.add);
  });
});

/**
 * The setup card's Where changes go row (docs/fleet.md, "Asking the first mate
 * to add a project"): it offers the deliveries Settings would offer the
 * project, so batched pull requests appear only where its host takes a batch
 * pull request and a runbook offers them, which is exactly when a batched
 * suggestion is accepted. A batched suggestion then arrives selected on the
 * single and batch cards, and picking it again after another option saves it.
 */
describe("the setup card's Where changes go row", () => {
  type RaisedCard = Omit<Card, "author" | "priority" | "status" | "createdAt">;
  const github = { kind: "github", name: "github.com" } as const;

  const proposer = (options: {
    batchesOffered: boolean;
    host?: RepoHost;
    origin?: string | null;
  }) => {
    const cards: RaisedCard[] = [];
    const setups = new ProjectSetups({
      repos: {
        check: async (spec) => {
          const name = spec.kind === "clone" ? (spec.name ?? "meter") : "meter";
          const origin =
            options.origin === undefined ? `https://github.com/octo/${name}.git` : options.origin;
          return { name, origin, host: options.host ?? (origin ? github : null), startsGit: false };
        },
        batchesOffered: () => options.batchesOffered,
        list: () => [],
      },
      devices: () => [],
      raiseCard: (card) => cards.push(card),
      tell: () => undefined,
      broadcast: () => undefined,
      home: scratchDir("infinitary-setup-delivery-"),
    });
    return { setups, cards };
  };

  /** Each delivery radio named `field` in its order, with a trailing * on the checked one. */
  const deliveryRadios = (body: string, field: string): string[] =>
    [...body.matchAll(new RegExp(`name="${field}" value="([a-z-]+)"( checked)?`, "g"))].map(
      (match) => `${match[1]}${match[2] ? "*" : ""}`,
    );

  it.each([
    { work: "fix the login timeout", layout: "work-first" },
    { work: undefined, layout: "open" },
  ])("selects a batched suggestion on the $layout single card", async ({ work }) => {
    const { setups, cards } = proposer({ batchesOffered: true });
    await setups.propose({
      kind: "clone",
      origin: "https://github.com/octo/meter.git",
      delivery: "queue-pr",
      ...(work ? { work } : {}),
    });
    const body = cards[0]?.body ?? "";
    expect(deliveryRadios(body, SETUP_CARD_FIELDS.delivery)).toEqual([
      "direct-pr",
      "queue-pr*",
      "local-only",
    ]);
    expect(body).toContain("> Batched pull requests</label>");
  });

  it("selects a batched suggestion on each row of a batch card", async () => {
    const { setups, cards } = proposer({ batchesOffered: true });
    await setups.propose({
      kind: "batch",
      projects: [
        { kind: "clone", origin: "https://github.com/octo/alpha.git", name: "alpha" },
        {
          kind: "clone",
          origin: "https://github.com/octo/beta.git",
          name: "beta",
          delivery: "queue-pr",
        },
      ],
    });
    const body = cards[0]?.body ?? "";
    const field = (name: string) =>
      batchSetupField(
        setupRowToken({ kind: "clone", origin: `https://github.com/octo/${name}.git`, name }),
        SETUP_CARD_FIELDS.delivery,
      );
    expect(deliveryRadios(body, field("alpha"))).toEqual(["direct-pr*", "queue-pr", "local-only"]);
    expect(deliveryRadios(body, field("beta"))).toEqual(["direct-pr", "queue-pr*", "local-only"]);
  });

  it.each([
    {
      why: "batched pull requests are off",
      batchesOffered: false,
      origin: undefined,
      host: undefined,
      offered: ["direct-pr*", "local-only"],
      refusal: BATCHES_OFF_REFUSAL,
    },
    {
      why: "its host takes no batch pull request",
      batchesOffered: true,
      origin: "https://git.example.com/octo/meter.git",
      host: { kind: "git", name: "git.example.com" } as const,
      offered: ["direct-pr*", "local-only"],
      refusal: BATCH_HOST_REFUSAL,
    },
    {
      why: "it is kept on this computer",
      batchesOffered: true,
      origin: null,
      host: undefined,
      offered: ["local-only*"],
      refusal: "Use Local merge until it lives somewhere else.",
    },
  ])(
    "leaves batched pull requests off when $why, as a batched suggestion is refused there",
    async ({ batchesOffered, origin, host, offered, refusal }) => {
      const { setups, cards } = proposer({ batchesOffered, origin, host });
      await setups.propose({ kind: "init", name: "meter" });
      expect(deliveryRadios(cards[0]?.body ?? "", SETUP_CARD_FIELDS.delivery)).toEqual(offered);
      await expect(
        setups.propose({ kind: "init", name: "meter", delivery: "queue-pr" }),
      ).rejects.toThrow(refusal);
      expect(cards).toHaveLength(1);
    },
  );

  it("saves batched pull requests when the captain picks them on the card", async () => {
    const { setups, cards } = proposer({ batchesOffered: true });
    await setups.propose({ kind: "clone", origin: "https://github.com/octo/meter.git" });
    const card = cards[0];
    expect(deliveryRadios(card?.body ?? "", SETUP_CARD_FIELDS.delivery)).toEqual([
      "direct-pr*",
      "queue-pr",
      "local-only",
    ]);
    const effect = card?.actions[0]?.effect;
    if (effect?.kind !== "host") throw new Error("expected host effect");
    const configured: Record<string, unknown>[] = [];
    setups.bindDispatch((async (channel: string, args: unknown[]) => {
      const repo: RepoView = {
        id: "r-meter",
        name: "meter",
        path: "/tmp/meter",
        origin: "https://github.com/octo/meter.git",
        host: github,
        kind: "project",
        setupKind: "clone",
        delivery: "direct-pr",
        autonomy: false,
        rigor: "standard",
        runsOn: null,
      };
      if (channel === "inf:repos:setup") return { created: true, repo };
      if (channel === "inf:repos:configure") {
        const patch = args[1] as Record<string, unknown>;
        configured.push(patch);
        return { ...repo, ...patch };
      }
      if (channel === "inf:devices:runs-on") return repo;
      throw new Error(`unexpected ${channel}`);
    }) as CoreDispatch);
    await setups.add(effect.arg, [
      { name: SETUP_CARD_FIELDS.delivery, values: ["queue-pr"], changed: true },
    ]);
    expect(configured).toEqual([{ delivery: "queue-pr" }]);
  });
});

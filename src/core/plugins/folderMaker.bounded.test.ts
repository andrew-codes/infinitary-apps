import { writeFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import { authorDesk, listed, listedHarness } from "../../../tests/helpers/listedAdds";
import { harness, PANEL } from "../../../tests/helpers/pluginInstallerHarness";
import { renderSurfacesSection } from "../pi/personalizeTool";
import { checkListing } from "./listingCheck";
import { consentCardId } from "./pluginInstaller";
import { fetchPluginSource } from "./pluginSource";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Outside issue #2052: a panel a person adds from a folder of their own may name no maker, and then
 * reads as theirs everywhere. Its approved change states three rules, each checked here on the real
 * installer, record and panel loader over every mix of what a manifest names and where it comes from:
 * only a folder add may leave out the maker or version, a shown maker goes only on the person's click,
 * and every reader names the same maker. The window's own readers are `personalPlugins.test.ts`'s.
 */

const NAMES = {
  "a maker": "Acme",
  "a blank maker": "  ",
  "an invisible maker": "\u200b\u2800",
  "no maker": undefined,
} as const;
const VERSIONS = { "a version": "1.0.0", "no version": undefined } as const;
const REFUSAL = "names no author name and version";

const files = (named: { name?: string; version?: string }, more: Record<string, unknown> = {}) => ({
  "manifest.json": JSON.stringify({
    title: "Token watch",
    reads: ["tasks.board"],
    ...named,
    ...more,
  }),
  "panel.tsx": PANEL,
});

type Harness = Awaited<ReturnType<typeof harness>>;

const cardOf = (h: Harness, id: string) => h.cards().find((card) => card.id === consentCardId(id));

async function answer(h: Harness, id: string, which: "add" | "decline") {
  h.supervisor.cardActions.act(consentCardId(id), which);
  await h.settled();
}

/** What each of the core's readers calls the added panel's maker: null is none. */
async function makersRead(h: Harness, id: string) {
  const view = h.installed().find((panel) => panel.id === id);
  const line = renderSurfacesSection(
    {
      appearance: { theme: "light" },
      layout: { collapsedPanels: {}, hiddenPanels: {}, placements: {} },
      panels: { enabled: true, offReason: null },
    },
    { extensions: h.installed().filter((panel) => panel.id === id) },
    { knowledge: false },
  ).find((said) => said.startsWith(`- ${id} `));
  const served = h.records.servedPanels().find((panel) => panel.id === id);
  // Settings lists added panels from their records only while the person's panels are off.
  await h.personal.setEnabled(false);
  const off = await h.personal.offPanel(id, "installed");
  await h.personal.setEnabled(true);
  return {
    record: h.records.get(id)?.name,
    served: served?.name,
    snapshot: view?.by,
    settingsWhileOff: off?.by,
    settingsAdded: h.records.view(id)?.author || null,
    surfaces: line?.includes(" (added):")
      ? null
      : (/ \(added, by (.+?)\):/.exec(line ?? "")?.[1] ?? line),
  };
}

const allSay = (maker: string | null) => ({
  record: maker,
  served: maker,
  snapshot: maker,
  settingsWhileOff: maker,
  settingsAdded: maker,
  surfaces: maker,
});

describe("only a folder of the person's own may leave out a panel's maker or version", () => {
  it.each(["path", "npm", "git", "listed"] as const)(
    "at the add and at each load of a panel added by %s",
    { timeout: 120_000 },
    async (source) => {
      const desk = authorDesk();
      // The download alone is this computer's: what npm or git hands over is the folder's files.
      const listing = source === "listed" ? await listedHarness(desk.dir) : null;
      const h =
        listing ??
        (await harness({
          gitAddress: async (address) => address,
          fetch: (request) => fetchPluginSource({ ...request, source: "path" }),
        }));
      const add = async (id: string, named: { name?: string; version?: string }) => {
        if (!listing) return h.installer.install({ source, spec: h.plugin(id, files(named)) });
        listing.list(listed("panel", id, [["1.0.0", desk.commit(id, files(named))]]));
        return h.installer.install({ source, spec: id });
      };
      let cases = 0;
      try {
        for (const [naming, name] of Object.entries(NAMES))
          for (const [dating, version] of Object.entries(VERSIONS)) {
            const label = `${naming}, ${dating}`;
            const id = `add-${cases++}`;
            const taken = source === "path" || (naming === "a maker" && dating === "a version");
            const said = await add(id, { name, version });
            expect(said.includes(REFUSAL), `${label}: ${said}`).toBe(!taken);
            expect(cardOf(h, id) !== undefined, label).toBe(taken);
            // A listing's maker is its author's GitHub account, whatever its manifest names.
            const maker = source === "listed" ? "ana-r" : naming === "a maker" ? "Acme" : null;
            if (taken) {
              const card = cardOf(h, id);
              expect(card?.title, label).toBe(
                maker ? `Add the Token watch panel by ${maker}?` : "Add the Token watch panel?",
              );
              expect(card?.meta, label).toBe([maker, version].filter(Boolean).join(" "));
              expect(card?.body?.includes(m.cardConsentNoMaker()), label).toBe(maker === null);
              await answer(h, id, "add");
              expect(await makersRead(h, id), label).toEqual(allSay(maker));
              expect(h.feed().at(-1), label).toBe(
                maker ? `added "Token watch", a panel by ${maker}` : 'added "Token watch"',
              );
            }

            // The same files under a panel already in: what a load reads is judged like an add.
            const kept = `load-${id}`;
            await add(kept, { name: "Acme", version: "1.0.0" });
            await answer(h, kept, "add");
            expect(h.installed().find((panel) => panel.id === kept)?.error, label).toBeNull();
            const at = join(h.paths.pluginsDir, kept, "manifest.json");
            writeFileSync(at, files({ name, version })["manifest.json"]);
            await h.personal.refresh();
            const loaded = h.installed().find((panel) => panel.id === kept);
            const why = loaded?.error?.message ?? "";
            expect(why.includes(REFUSAL), `${label}: ${why}`).toBe(!taken);
          }
        expect(cases).toBe(8);
      } finally {
        h.personal.dispose();
      }
    },
  );

  it("and the listing check, which reads a folder too, still asks for both", async () => {
    const h = await harness();
    try {
      let cases = 0;
      for (const [naming, name] of Object.entries(NAMES))
        for (const [dating, version] of Object.entries(VERSIONS)) {
          const folder = h.plugin(`listing-${cases++}`, {
            LICENSE: "MIT License\n",
            ...files({ name, version }),
          });
          const verdict = await checkListing({ folder }, join(process.cwd(), "resources/runbooks"));
          const why = verdict.pass ? "" : verdict.refusals.map((refusal) => refusal.why).join(" ");
          expect(why.includes(REFUSAL), `${naming}, ${dating}: ${why}`).toBe(
            !(naming === "a maker" && dating === "a version"),
          );
        }
      expect(cases).toBe(8);
    } finally {
      h.personal.dispose();
    }
  });
});

type Step = { names: "Acme" | null; asks: "the same" | "more"; then: "add" | "decline" | "leave" };
const STEPS: Step[] = (["Acme", null] as const).flatMap((names) =>
  (["the same", "more"] as const).flatMap((asks) =>
    (["add", "decline", "leave"] as const).map((then) => ({ names, asks, then })),
  ),
);
const GRANTS = [["tasks.board"], ["tasks.board", "feed.recent"]];

describe("a maker the person was shown goes only on their click", () => {
  it.each([
    { first: "Acme", nobody: "no maker" },
    { first: "Acme", nobody: "a blank maker" },
    { first: "Acme", nobody: "an invisible maker" },
    { first: null, nobody: "no maker" },
  ] as const)(
    "over every two updates to a folder's panel that first names $first, where naming nobody is $nobody",
    { timeout: 180_000 },
    async ({ first, nobody }) => {
      const h = await harness();
      let runs = 0;
      let dropped = 0;
      let round = 0;
      try {
        for (const one of STEPS)
          for (const two of STEPS) {
            const id = `panel-${runs}`;
            let maker: string | null = first;
            let grants = 0;
            const update = (names: string | null, reads: number) =>
              h.installer.install({
                source: "path",
                spec: h.plugin(id, {
                  ...files(names ? { name: names, version: "1.0.0" } : { name: NAMES[nobody] }, {
                    reads: GRANTS[reads],
                  }),
                  // Each version differs, so none is answered as already added.
                  "round.txt": String(round++),
                }),
              });
            await update(first, 0);
            await answer(h, id, "add");
            for (const [at, step] of [one, two].entries()) {
              const label = `${first}, ${nobody}: ${JSON.stringify([one, two])} at ${at + 1}`;
              const reads = step.asks === "more" ? 1 - grants : grants;
              const drops = maker !== null && step.names === null;
              await update(step.names, reads);
              const card = cardOf(h, id);
              expect(card !== undefined, label).toBe(drops || step.asks === "more");
              expect(
                card?.body?.includes(
                  m.cardConsentUpdateDropsMaker({ title: "Token watch", maker: "Acme" }),
                ) ?? false,
                label,
              ).toBe(drops);
              if (card) {
                // Asking changes nothing: the maker shown before the click is still shown.
                expect(await makersRead(h, id), label).toEqual(allSay(maker));
                if (step.then !== "leave") await answer(h, id, step.then);
              }
              if (!card || step.then === "add") {
                if (drops) dropped++;
                maker = step.names;
                grants = reads;
              }
              expect(await makersRead(h, id), label).toEqual(allSay(maker));
            }
            await h.installer.uninstall(id);
            if (cardOf(h, id)) await answer(h, id, "decline");
            runs++;
          }
        expect(runs).toBe(144);
        expect(dropped).toBeGreaterThan(0);
      } finally {
        h.personal.dispose();
      }
    },
  );
});

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pagesFolder, SOURCE_LANGUAGE, shippedLanguages, wordsOf } from "../docs-site/languages.ts";
import { type LinePart, notInStableLine, type PendingChange } from "../docs-site/not-in-stable.ts";
import {
  type KeyboardModules,
  keyboardPage,
  ownPanelCommands,
} from "../scripts/docs-site-keyboard.ts";
import {
  type ListedRelease,
  ledgerEntries,
  notInStable,
  releaseChanges,
  releasePage,
  releaseSlug,
  whatsNewPage,
} from "../scripts/docs-site-whats-new.ts";
import { NOTE_AREAS } from "../src/core/releaseNotes/catalog";
import * as current from "../src/shared/i18n/current";
import * as keyboard from "../src/shared/keyboard";
import * as keymap from "../src/shared/keymap";
import * as presets from "../src/shared/keyPresets";
import * as panelCards from "../src/shared/plugins/panelCards";
import { compareSemver, isStableVersion } from "../src/shared/semver";

/**
 * The docs site's generated pages (docs/docs-site.md, "Generated pages"):
 * the INF-4711 plan's piece 4 asks that Keyboard come from the app's own
 * command list and What's new from release-notes/, so neither tells a
 * person something the app does not do.
 */

const ROOT = join(import.meta.dirname, "..");
const modules = { keyboard, keymap, presets, panelCards } as unknown as KeyboardModules;
/** The catalog as its type reads it, a Settings section included where a command has one. */
const catalog: Readonly<Record<string, keyboard.KeyboardCommand>> = keyboard.KEYBOARD_COMMANDS;

/**
 * A command the page leaves out: one in a part of the app some builds do not
 * offer. The captain, on calls: "make it available in every build", so their
 * section no longer keeps them off the page.
 */
function leftOut(id: string): boolean {
  const section = keyboard.isCatalogCommand(id) ? catalog[id]?.section : undefined;
  return section !== undefined && section !== "calls";
}

/** A tab's rows as a person reads them: each command's words and the keys in each column. */
function tabRows(page: string, preset: string): Map<string, { mac: string[]; linux: string[] }> {
  const tab = page.split(`<TabItem label="${preset}">`)[1]?.split("</TabItem>")[0] ?? "";
  const decode = (text: string) =>
    text.replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)));
  const caps = (column: string) =>
    [...column.matchAll(/<kbd>(.*?)<\/kbd>/g)].map((match) => decode(match[1] ?? ""));
  const rows = new Map<string, { mac: string[]; linux: string[] }>();
  for (const line of tab.split("\n")) {
    if (!line.startsWith("| ") || !line.endsWith(" |")) continue;
    const [label, mac, linux] = line.slice(2, -2).split(" | ");
    if (label === undefined || label === "Command" || label === "---") continue;
    rows.set(decode(label), { mac: caps(mac ?? ""), linux: caps(linux ?? "") });
  }
  return rows;
}

describe("the Keyboard page", () => {
  const page = keyboardPage(modules);
  const panels = ownPanelCommands(modules);

  it("shows, for every preset and system, the key the app's own hint shows first", () => {
    for (const preset of presets.PRESET_IDS) {
      const rows = tabRows(page, presets.PRESET_LABELS[preset]);
      for (const [system, column] of [
        ["mac", "mac"],
        ["ctrl", "linux"],
      ] as const) {
        const bindings = keymap.resolveBindings(keymap.presetKeymap(preset), panels, system);
        for (const id of keyboard.allCommandIds(panels)) {
          const entry = keyboard.commandEntry(id, panels, system);
          if (!entry || leftOut(id)) continue;
          const row = rows.get(entry.label);
          expect(row, `${preset}: ${entry.label}`).toBeDefined();
          expect(row?.[column][0], `${preset} on ${system}: ${entry.label}`).toBe(
            keyboard.keyHint(id, bindings, system),
          );
        }
      }
    }
  });

  it("lists the Tasks panel's commands with the key the panel suggests", () => {
    const rows = tabRows(page, presets.PRESET_LABELS.legacy);
    const manifest = JSON.parse(
      readFileSync(join(ROOT, "src/panels/now/manifest.json"), "utf8"),
    ) as {
      commands: { label: string; key?: string }[];
    };
    const find = manifest.commands.find((command) => command.key !== undefined);
    expect(find).toBeDefined();
    expect(rows.get(find?.label ?? "")?.mac).toEqual([find?.key]);
  });

  // INF-5272's plan, piece 1: each shipped language's Keyboard page reads
  // each command exactly as the app shows it in that language.
  it("words each command in the page's language, as the app words it there", () => {
    const arabic = keyboardPage({ ...modules, current } as KeyboardModules, "ar");
    const rows = tabRows(arabic, presets.PRESET_LABELS[presets.NEW_PROFILE_PRESET]);
    const labels = current.inLanguage("ar", () =>
      keyboard.allCommandIds(panels).flatMap((id) => {
        const entry = keyboard.commandEntry(id, panels, "mac");
        return entry && !leftOut(id) ? [entry.label] : [];
      }),
    );
    expect(labels).toContain(
      current.inLanguage("ar", () => keyboard.KEYBOARD_COMMANDS["commands.search"].label),
    );
    expect(labels).not.toContain(keyboard.KEYBOARD_COMMANDS["commands.search"].label);
    for (const label of labels) expect(rows.has(label), label).toBe(true);
  });

  it("leaves out a command whose Settings section a build may not offer", () => {
    const hidden = keyboard.COMMAND_IDS.filter(leftOut);
    expect(hidden.length).toBeGreaterThan(0);
    const rows = tabRows(page, presets.PRESET_LABELS[presets.NEW_PROFILE_PRESET]);
    for (const id of hidden) expect(rows.has(keyboard.KEYBOARD_COMMANDS[id].label)).toBe(false);
  });

  it("lists both call commands, which every build offers", () => {
    const rows = tabRows(page, presets.PRESET_LABELS[presets.NEW_PROFILE_PRESET]);
    expect(rows.get(keyboard.KEYBOARD_COMMANDS["call.toggle"].label)).toEqual({
      mac: ["⌥⌘C"],
      linux: ["Ctrl+Alt+C"],
    });
    expect(rows.get(keyboard.KEYBOARD_COMMANDS["call.mute"].label)).toEqual({ mac: [], linux: [] });
  });
});

describe("the What's new page", () => {
  const entries = ledgerEntries(ROOT);
  const manifest = (version: string) =>
    JSON.parse(
      readFileSync(join(ROOT, "release-notes/releases", `${version}.json`), "utf8"),
    ) as ListedRelease;
  const before = manifest("0.6.0");
  const release = manifest("0.6.1");

  it("lists what a stable added over the stable before it, and nothing it already had", () => {
    const listed = releaseChanges(release, before, entries).map((entry) => entry.id);
    const earlier = new Set(before.entryIds);
    expect(listed.length).toBeGreaterThan(0);
    for (const id of listed) {
      expect(release.entryIds).toContain(id);
      expect(earlier.has(id)).toBe(false);
    }
  });

  it("never lists backfilled history or maintenance", () => {
    const listed = releaseChanges(release, null, entries);
    const hidden = release.entryIds
      .map((id) => entries.get(id))
      .filter(
        (entry) =>
          entry?.provenance.origin === "changelog-backfill" || entry?.kind === "maintenance",
      );
    expect(hidden.length).toBeGreaterThan(0);
    for (const entry of hidden) expect(listed.map((item) => item.id)).not.toContain(entry?.id);
  });

  /** Each note as a page shows it: the title its disclosure shows, and what opening it reveals. */
  const disclosures = (page: string) =>
    [...page.matchAll(/^<details>\n<summary>(.*)<\/summary>\n([\s\S]*?)^<\/details>$/gm)].map(
      ([, summary, detail]) => ({ summary: summary ?? "", detail: (detail ?? "").trim() }),
    );
  const html = (text: string) =>
    text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);
  const markdown = (text: string) => text.replace(/[\\`*_[\]<>#|{}]/g, (c) => `\\${c}`);

  it("files each change under its area's heading, in the app's order", () => {
    const page = whatsNewPage([{ release, before }], entries);
    const headings = [...page.matchAll(/^### (.+)$/gm)].map((match) => match[1]);
    const order = NOTE_AREAS.map((area) => area.label as string);
    expect(headings).toEqual(order.filter((label) => headings.includes(label)));
    for (const entry of releaseChanges(release, before, entries)) {
      const area = NOTE_AREAS.find((item) => item.id === (entry.area ?? "other"))?.label ?? "";
      const section = page.split(`### ${area}\n`)[1]?.split("\n### ")[0] ?? "";
      expect(section, entry.id).toContain(`</strong> ${html(entry.title)}</summary>`);
    }
  });

  // INF-6408: the page showed every note's detail open, about 22,000 words; each title stays in view and its detail folds under it.
  it("shows each change's title and folds its detail under it", () => {
    const changes = releaseChanges(release, before, entries);
    const page = whatsNewPage([{ release, before }], entries);
    const shown = disclosures(page);
    expect(shown.map(({ summary }) => summary.replace(/^<strong>.*?<\/strong> /, ""))).toEqual(
      NOTE_AREAS.flatMap((area) =>
        changes
          .filter((entry) => (entry.area ?? "other") === area.id)
          .map((entry) => html(entry.title)),
      ),
    );
    const detailed = changes.filter((entry) => entry.body);
    expect(detailed.length).toBeGreaterThan(0);
    for (const entry of detailed)
      expect(
        shown.map(({ detail }) => detail),
        entry.id,
      ).toContain(markdown(entry.body ?? ""));
  });

  // INF-6408: a stable dropped off the site once five newer ones shipped; now each keeps a page of its own, listed on What's new.
  it("keeps every stable with changes on a page of its own, listed on What's new", () => {
    const stables = readdirSync(join(ROOT, "release-notes/releases"))
      .map((file) => file.replace(/\.json$/, ""))
      .filter((version) => isStableVersion(version))
      .sort((a, b) => compareSemver(b, a) ?? 0)
      .map(manifest);
    const releases = stables.map((stable, index) => ({
      release: stable,
      before: stables[index + 1] ?? null,
    }));
    expect(releases.length).toBeGreaterThan(5);
    const page = whatsNewPage(releases, entries);
    const shown = [...page.matchAll(/^## (\d.*)$/gm)].map((match) => match[1]);
    expect(shown).toEqual(releases.slice(0, 5).map(({ release }) => release.version));
    const index = page.split("\n## Every release\n")[1] ?? "";
    const withChanges = releases.filter(
      ({ release, before }) => releaseChanges(release, before, entries).length > 0,
    );
    expect(withChanges.slice(5).length).toBeGreaterThan(0);
    expect(
      [...index.matchAll(/^- \[(.+?)\]\(\/whats-new\/(.+?)\/\)/gm)].map(([, version, slug]) => [
        version,
        slug,
      ]),
    ).toEqual(withChanges.map(({ release }) => [release.version, releaseSlug(release.version)]));
    const oldest = withChanges.at(-1);
    if (!oldest) throw new Error("no stable with changes");
    const own = releasePage(oldest, entries) ?? "";
    expect(own).toContain(`title: What's new in ${oldest.release.version}`);
    expect(disclosures(own)).toHaveLength(
      releaseChanges(oldest.release, oldest.before, entries).length,
    );
    const quiet = releases.find(
      ({ release, before }) => releaseChanges(release, before, entries).length === 0,
    );
    if (!quiet) throw new Error("no stable without changes");
    expect(releasePage(quiet, entries)).toBeNull();
  });
});

/**
 * INF-17074's approved plan, part docs-not-in-stable: a docs page says which
 * change it describes that no stable release holds, naming the first alpha
 * that does, and says nothing once a stable holds it (docs/docs-site.md, "The
 * line on a change no stable holds").
 */
describe("the line on a change no stable holds", () => {
  const ledger = ledgerEntries(ROOT);
  const entry = (id: string) => {
    const found = ledger.get(id);
    if (!found) throw new Error(`the ledger has no ${id}`);
    return found;
  };
  const release = (version: string, ...entryIds: string[]): ListedRelease => ({
    version,
    date: "2026-11-24",
    entryIds,
  });
  const text = (parts: LinePart[]) => parts.map((part) => part.text).join("");
  const line = (tag: string, changes: PendingChange[]) => {
    const shown = notInStableLine(wordsOf(tag), changes);
    return [shown.line, ...shown.rows].map(text);
  };

  // The move's note as published: first in 0.8.16-alpha.130, then in stable 0.8.16.
  const move = entry("from-firstmate-runbook");
  const before = release("0.8.15");
  const alphas = [
    release("0.8.16-alpha.133", move.id),
    release("0.8.16-alpha.130", move.id),
    release("0.8.16-alpha.129"),
  ];

  it("follows a change from merged, to its first alpha, to the stable that ends the line", () => {
    const shown = (stables: ListedRelease[], published: ListedRelease[]) => {
      const pages = notInStable([move], stables, published);
      expect(pages["from-firstmate"]).toEqual(pages.runbooks);
      const changes = pages["from-firstmate"];
      return changes ? line(SOURCE_LANGUAGE, changes) : null;
    };
    expect(shown([before], alphas.slice(2))).toEqual([
      `Not in a stable release yet: ${move.title} (in no release when this page was published). See Stable or alpha.`,
    ]);
    expect(shown([before], alphas)).toEqual([
      `Not in a stable release yet: ${move.title} (in alpha from 0.8.16-alpha.130). See Stable or alpha.`,
    ]);
    expect(shown([release("0.8.16", move.id), before], alphas)).toBeNull();
  });

  // The review of this part: a page with several changes is read row by row, never as one long sentence.
  it("gives each of several changes a row of its own under one opening line", () => {
    const merged = entry("checked-section").title;
    expect(
      line(SOURCE_LANGUAGE, [
        { title: merged, alpha: null },
        { title: move.title, alpha: "0.8.16-alpha.130" },
      ]),
    ).toEqual([
      "Not in a stable release yet (see Stable or alpha):",
      `${merged} (in no release when this page was published)`,
      `${move.title} (in alpha from 0.8.16-alpha.130)`,
    ]);
  });

  it("names the change, its alpha and that language's own heading in every language the site ships", () => {
    const held = { title: move.title, alpha: "0.8.16-alpha.130" };
    const merged = { title: entry("checked-section").title, alpha: null };
    for (const tag of shippedLanguages()) {
      const page = readFileSync(join(pagesFolder(tag), "update-and-remove.md"), "utf8");
      const heading =
        tag === SOURCE_LANGUAGE
          ? /^## (Stable or alpha)$/m.exec(page)?.[1]
          : /^## (.+) \{#stable-or-alpha\}$/m.exec(page)?.[1];
      expect(heading, tag).toBeTruthy();
      for (const changes of [[held], [merged], [merged, held]]) {
        const { line, rows } = notInStableLine(wordsOf(tag), changes);
        const kinds = (kind: string) =>
          [line, ...rows].flat().flatMap((part) => (part.kind === kind ? [part.text] : []));
        expect(kinds("title"), tag).toEqual(changes.map(({ title }) => title));
        expect(kinds("version"), tag).toEqual(changes.includes(held) ? [held.alpha] : []);
        expect(kinds("link"), tag).toEqual([heading]);
      }
    }
  });

  // The rule for every history: a page names a feature or improvement exactly while no stable holds it, with the
  // lowest alpha that does. Each of the 16 ways four releases can hold a note, for two notes on one page at once.
  it("names a change exactly while no stable holds it, whichever releases hold it", () => {
    const [ALPHA_99, ALPHA_100] = ["0.8.23-alpha.99", "0.8.23-alpha.100"];
    const versions = ["0.8.22", "0.8.23", ALPHA_99, ALPHA_100];
    const other = entry("checked-section");
    const fix = entry("project-naming-instructions");
    const removal = entry("retire-task-releases");
    const expected = ([older, newer, first, second]: boolean[]) =>
      older || newer ? "in stable" : first ? ALPHA_99 : second ? ALPHA_100 : null;
    const ways = Array.from({ length: 16 }, (_, way) =>
      versions.map((_, bit) => (way & (1 << bit)) !== 0),
    );
    let cases = 0;
    for (const moveIn of ways)
      for (const otherIn of ways) {
        const releases = versions.map((version, index) =>
          release(
            version,
            ...(moveIn[index] ? [move.id] : []),
            ...(otherIn[index] ? [other.id] : []),
          ),
        );
        const [older, newer, first, second] = releases as [
          ListedRelease,
          ListedRelease,
          ListedRelease,
          ListedRelease,
        ];
        const want = [
          { title: move.title, alpha: expected(moveIn) },
          { title: other.title, alpha: expected(otherIn) },
        ].filter((change) => change.alpha !== "in stable");
        for (const published of [
          [first, second],
          [second, first],
        ]) {
          const pages = notInStable([move, fix, other, removal], [newer, older], published);
          const shown = pages.runbooks ?? [];
          const at = JSON.stringify({ moveIn, otherIn });
          expect(shown, at).toHaveLength(want.length);
          expect(shown, at).toEqual(expect.arrayContaining(want));
          expect(Object.values(pages).flat(), at).not.toContainEqual(
            expect.objectContaining({ title: expect.toBeOneOf([fix.title, removal.title]) }),
          );
          const ages = shown.map(({ alpha }) => [null, ALPHA_100, ALPHA_99].indexOf(alpha));
          expect(ages, at).toEqual(ages.toSorted());
          cases += 1;
        }
      }
    expect(cases).toBe(512);
  });
});

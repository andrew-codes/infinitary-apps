import { PLACE_SAID } from "@shared/deviceNames";
import {
  cardWordsMark,
  type Said,
  type SaidPart,
  said,
  saidLine,
  saidMark,
  saidSentence,
} from "@shared/i18n/said";
import { isPanelChange, type PanelChangeName, panelChangeLabel } from "@shared/panelChanges";
import {
  type ConsentSummary,
  consentSummary,
  type PluginCapabilities,
} from "@shared/plugins/manifest";
import { readsSaid } from "@shared/vocabulary";
import { originWords, type PanelOrigin } from "../personal/panelLines";
import type { ChangedFile } from "./changedFiles";

/**
 * The consent cards' bodies (`pluginInstaller.ts`, A2a): a runbook's add
 * card and a panel's own card say what is added in the same labeled rows
 * (`dl.inf-grants`), one quiet line of what holds for every panel, and the
 * exact names, each integration's rule and reason, the moves and settings
 * fine print and what a panel keeps under Full details. Every word is a catalog message
 * saved as a fact (`saidMark`, `saidSentence`), so each reader words it in its own language.
 */

/** The consent card's title: adding a panel, or a newer version that asks for something different. */
export function panelConsentTitle(title: string, origin: PanelOrigin, update = false): string {
  const from = originWords(origin);
  return update ? `Update the ${title} panel?` : `Add the ${title} panel${from && ` ${from}`}?`;
}

/** Where the added thing comes from: its author, then the whole source with a folder's own name lit. */
export type ConsentSource = {
  /** Null for a folder's panel whose manifest names no maker. */
  author: string | null;
  /** The author is the project whose own folder brings it, which it is from, never by. */
  project?: true;
  spec: string;
  folder: boolean;
  /** The page showing exactly these files, where the place's own words open none. */
  page?: string;
  /** The public listing it was added by, named under its place. */
  listing?: { id: string; version: string };
};

/** One panel a runbook shows, by its title, with what it was checked to ask for. */
export type ConsentPanel = { title: string; capabilities: PluginCapabilities };

/** A runbook's add card: its description, the rows, the quiet line and, with panels, Full details. */
export function runbookConsentBody(input: {
  description: string;
  source: ConsentSource;
  projects: boolean;
  /**
   * The project a runbook from its repository's own folder serves, alone
   * (docs/project-files.md, "Runbooks"): it reaches the first mate's guides
   * and that project's tasks, and turns its replaced built-in off there only.
   */
  project?: string;
  replacement?: string;
  panels: readonly ConsentPanel[];
  /** A newer version of a listed runbook: what it changes in the copy added. */
  update?: RunbookUpdate;
}): string {
  const panels = input.panels.map((panel) => ({
    ...panel,
    summary: consentSummary(panel.capabilities),
  }));
  const through = panels.some((panel) => panel.summary.integrations.length > 0);
  const count = panels.length;
  const rows = [
    fromRow(input.source),
    row(
      said("cardConsentReaches"),
      saidMark(
        input.project !== undefined
          ? said("cardConsentReachesProject", { project: input.project })
          : input.projects
            ? said("cardConsentReachesNamed")
            : said("cardConsentReachesAll"),
        "dd",
      ),
    ),
    ...(input.replacement
      ? [
          row(
            said("cardConsentTurnsOff"),
            `<dd><b>${escapeHtml(input.replacement)}</b> ${saidMark(
              input.project !== undefined
                ? said("cardConsentTurnsOffInProject", { project: input.project })
                : said("cardConsentTurnBackOn"),
              "span",
              'class="inf-grants-quiet"',
            )}</dd>`,
          ),
        ]
      : []),
    ...(count > 0
      ? [
          `${saidMark(said("cardConsentShowsPanels", { count }), "dt")}${panels
            .map(
              (panel) =>
                `<dd><b>${escapeHtml(panel.title)}</b><span class="inf-grants-lines">${permissionLines(panel.summary).join("")}</span></dd>`,
            )
            .join("")}`,
        ]
      : []),
  ];
  const note =
    count === 0
      ? said("cardConsentGuidanceOnly")
      : through
        ? said("cardConsentRunbookPanelsThrough", { count, here: PLACE_SAID.this })
        : said("cardConsentRunbookPanels", { count, here: PLACE_SAID.this });
  return (
    (input.update ? updateLead(input.update) : "") +
    (input.description.trim() ? `<p>${escapeHtml(input.description)}</p>` : "") +
    `<dl class="inf-grants">${rows.join("")}</dl>` +
    (input.source.listing
      ? saidMark(said("cardConsentListedGuidance"), "p", 'class="inf-grants-note"')
      : "") +
    saidMark(note, "p", 'class="inf-grants-note"') +
    (count > 0
      ? fullDetails(
          panels
            .map((panel) => `<h6>${escapeHtml(panel.title)}</h6>${detailRows(panel.summary)}`)
            .join(""),
        )
      : "") +
    (input.update ? changesSection(input.update, input.source) : "")
  );
}

/** A listed runbook's newer version, as its card names it: the version added, the new one and the files between them. */
export type RunbookUpdate = {
  name: string;
  from: string;
  to: string;
  files: readonly ChangedFile[];
};

/** The title and buttons of a runbook's update card, saved in English and worded where it is drawn. */
export function runbookUpdateWords(name: string) {
  return {
    title: said("cardUpdateTitle", { name }),
    update: said("cardUpdateIt"),
    keep: said("cardUpdateKeep"),
  };
}

function updateLead({ name, from, to }: RunbookUpdate): string {
  return (
    cardWordsMark(Object.values(runbookUpdateWords(name))) +
    saidMark(said("cardUpdateLead", { name, from, to }), "p")
  );
}

/** Every file an update changes, each with its text before and after (docs/runbooks.md, "Adding and removing"). */
function changesSection({ files }: RunbookUpdate, source: ConsentSource): string {
  return `${saidMark(said("cardUpdateChanges"), "h6", 'style="margin-top:var(--space-4)"')}${files.map((file) => changedFile(file, source)).join("")}`;
}

function changedFile(file: ChangedFile, source: ConsentSource): string {
  const { path } = file;
  const name = saidMark(
    file.change === "add"
      ? said("settingsRunbooksProjectFileAdded", { path })
      : file.change === "remove"
        ? said("settingsRunbooksProjectFileRemoved", { path })
        : said("settingsRunbooksProjectFileChanged", { path }),
    "p",
    'class="inf-mono"',
  );
  return `<section data-inf-changed-file="${escapeHtml(path)}">${name}${changedText(file, source)}</section>`;
}

function changedText(file: ChangedFile, source: ConsentSource): string {
  const { path } = file;
  const quiet = 'class="inf-grants-note"';
  if (file.unshown) {
    const unshown = saidMark(said("cardUpdateFileUnshown"), "p", quiet);
    // A removed file has no page at the new version.
    if (!source.page || file.change === "remove") return unshown;
    const page = [
      source.page.replace("/tree/", "/blob/"),
      ...path.split("/").map(encodeURIComponent),
    ].join("/");
    // i18n-exempt: only markup around the file's own path.
    return `${unshown}<p><a href="${escapeHtml(page)}">${escapeHtml(path)}</a></p>`;
  }
  if (file.before === undefined || file.after === undefined)
    return `<pre>${escapeHtml(file.after ?? file.before ?? "")}</pre>`;
  return (
    `<figure data-inf-wording><blockquote data-inf-before>${escapeHtml(file.before)}</blockquote><blockquote data-inf-after>${escapeHtml(file.after)}</blockquote></figure>` +
    (file.cut ? saidMark(said("cardUpdateFileCut"), "p", quiet) : "")
  );
}

/** The title and buttons of a harmful withdrawal's card, saved in English and worded where it is drawn. */
export function withdrawnWords(title: string): Record<"title" | "remove" | "turnOn", Said> {
  return {
    title: said("cardWithdrawnTitle", { title }),
    remove: said("cardWithdrawnRemove"),
    turnOn: said("settingsAddedTurnOn"),
  };
}

/** Why a copy added from Community stopped, and what each button does. */
export function withdrawnBody(item: {
  title: string;
  kind: "panel" | "runbook";
  author: string;
}): string {
  const { title, author } = item;
  return (
    cardWordsMark(Object.values(withdrawnWords(title))) +
    saidMark(
      item.kind === "runbook"
        ? said("cardWithdrawnRunbook", { title, author })
        : said("cardWithdrawnPanel", { title, author }),
      "p",
    ) +
    saidMark(said("cardWithdrawnChoices"), "p")
  );
}

/** A fact's English, as a card saves its title and buttons. */
export function savedWords(fact: Said): string {
  return saidLine(fact).text;
}

/** What a newer version changes, which its card opens with. */
export type PanelUpdate = {
  title: string;
  version: string | null;
  /** The maker the added version names, when this one names none. */
  dropsMaker?: string;
  /** It asks for exactly what was agreed to; without it, for something different. */
  sameGrants?: true;
};

/** An update's opening sentences: that it stops naming its maker, and that it asks for something else. */
function updateWords(update: PanelUpdate, source: ConsentSource): string {
  const { title, dropsMaker } = update;
  if (source.author !== null && update.version !== null)
    return `<p>A new version of <b>${escapeHtml(title)}</b>, a panel ${escapeHtml(originWords(source.project ? { project: source.author } : source.author))}, asks for something different from what you agreed to. Version ${escapeHtml(update.version)}.</p>`;
  const words = [
    ...(dropsMaker === undefined
      ? []
      : [saidMark(said("cardConsentUpdateDropsMaker", { title, maker: dropsMaker }))]),
    ...(update.sameGrants ? [] : [saidMark(said("cardConsentUpdateAsks", { title }))]),
  ];
  return `<p>${words.join(" ")}</p>`;
}

/**
 * A panel's own card: the rows of what it reads, uses, moves and changes, the quiet
 * line and Full details. An update keeps its opening sentence above the rows.
 */
export function panelConsentBody(input: {
  source: ConsentSource;
  capabilities: PluginCapabilities;
  update?: PanelUpdate;
}): string {
  const summary = consentSummary(input.capabilities);
  const reads = readList(summary);
  const through = summary.integrations.length > 0;
  const rows = [
    fromRow(input.source),
    reads
      ? row(said("cardConsentReads"), saidSentence([reads], "dd"))
      : row(said("cardConsentReads"), saidMark(said("cardConsentNothingOfYours"), "dd")),
    ...(through
      ? [
          row(
            said("cardConsentUses"),
            summary.integrations.map((use) => `<dd>${escapeHtml(useNames(use))}</dd>`).join(""),
          ),
        ]
      : []),
    ...(summary.moves
      ? [row(said("cardConsentMoves"), saidMark(said("cardConsentMovesValue"), "dd"))]
      : []),
    // Each setting it may change, one value each, named in the captain's language.
    ...(changesOf(summary).length > 0
      ? [
          row(
            said("cardConsentChanges"),
            changesOf(summary)
              .map((name) => saidMark(said(panelChangeLabel(name)), "dd"))
              .join(""),
          ),
        ]
      : []),
  ];
  const note = through
    ? said("cardConsentPanelNoteThrough", { here: PLACE_SAID.this })
    : said("cardConsentPanelNote", { here: PLACE_SAID.this });
  return (
    (input.update ? updateWords(input.update, input.source) : "") +
    `<dl class="inf-grants">${rows.join("")}</dl>` +
    saidMark(note, "p", 'class="inf-grants-note"') +
    fullDetails(detailRows(summary))
  );
}

/** The From row: the author, then the whole source, a folder's own name lit; with no maker, what that means. */
function fromRow(source: ConsentSource): string {
  const cut = source.folder ? source.spec.replace(/[\\/]+$/, "").search(/[^\\/]*$/) : -1;
  const spec =
    cut > 0
      ? `${escapeHtml(source.spec.slice(0, cut))}<b>${escapeHtml(source.spec.slice(cut).replace(/[\\/]+$/, ""))}</b>`
      : source.page
        ? `<a href="${escapeHtml(source.page)}">${escapeHtml(source.spec)}</a>`
        : escapeHtml(source.spec);
  return row(
    said("cardConsentFrom"),
    `<dd>${source.author === null ? "" : `<b>${escapeHtml(source.author)}</b> `}<code class="inf-grants-source">${spec}</code>${
      source.author === null
        ? saidMark(said("cardConsentNoMaker"), "span", 'class="inf-grants-quiet"')
        : ""
    }${
      source.listing
        ? saidMark(
            said("cardConsentListed", {
              listing: source.listing.id,
              version: source.listing.version,
            }),
            "span",
            'class="inf-grants-quiet"',
          )
        : ""
    }</dd>`,
  );
}

function row(label: Parameters<typeof saidMark>[0], value: string): string {
  return `${saidMark(label, "dt")}${value}`;
}

/** One line per permission under a panel's name on a runbook's card: what it reads, uses, moves and changes. */
function permissionLines(summary: ConsentSummary): string[] {
  const reads = readList(summary);
  return [
    saidMark(
      reads ? said("cardConsentReadsList", { list: reads }) : said("cardConsentReadsNothing"),
    ),
    ...summary.integrations.map((use) =>
      saidMark(said("cardConsentUsesLine", { integration: use.integration, names: namesOf(use) })),
    ),
    ...(summary.moves ? [saidMark(said("cardConsentMovesLine"))] : []),
    ...changesOf(summary).map((name) =>
      saidMark(said("cardConsentChangesLine", { setting: { m: panelChangeLabel(name) } })),
    ),
  ];
}

/** What a panel reads, in the captain's words, as one list. */
function readList(summary: ConsentSummary): SaidPart | undefined {
  return readsSaid(summary.reads, summary.views);
}

function namesOf(use: ConsentSummary["integrations"][number]): string {
  return [...(use.actions ?? []), ...(use.events ?? [])].join(", ");
}

function useNames(use: ConsentSummary["integrations"][number]): string {
  return `${use.integration}: ${namesOf(use)}`;
}

/** The exact names, each integration's rule and reason, the moves and settings fine print and what it keeps. */
function detailRows(summary: ConsentSummary): string {
  const names = [...summary.reads, ...summary.views];
  const rows = [
    ...(names.length > 0 ? [row(said("cardConsentReads"), `<dd>${codes(names)}</dd>`)] : []),
    ...(summary.integrations.length > 0
      ? [
          row(
            said("cardConsentUses"),
            summary.integrations
              .map(
                (use) =>
                  `<dd>${[
                    ...(use.actions?.length
                      ? [
                          saidMark(
                            said("cardConsentUsesActions", {
                              count: use.actions.length,
                              integration: use.integration,
                              names: use.actions.join(", "),
                            }),
                          ),
                        ]
                      : []),
                    ...(use.events?.length
                      ? [
                          saidMark(
                            said("cardConsentUsesEvents", {
                              count: use.events.length,
                              integration: use.integration,
                              names: use.events.join(", "),
                            }),
                          ),
                        ]
                      : []),
                    saidMark(said("cardConsentUsesWhy", { why: use.why })),
                  ].join(" ")}</dd>`,
              )
              .join(""),
          ),
        ]
      : []),
    ...(summary.moves
      ? [row(said("cardConsentMoves"), saidMark(said("cardConsentMovesDetail"), "dd"))]
      : []),
    ...(changesOf(summary).length > 0
      ? [
          row(
            said("cardConsentChanges"),
            `<dd>${codes(changesOf(summary))} ${saidMark(said("cardConsentChangesDetail"))}</dd>`,
          ),
        ]
      : []),
    row(
      said("cardConsentKeeps"),
      saidMark(
        summary.storageBytes === null
          ? said("cardConsentKeepsLittle")
          : said("cardConsentKeepsUpTo", { size: byteWords(summary.storageBytes) }),
        "dd",
      ),
    ),
  ];
  return `<dl class="inf-grants">${rows.join("")}</dl>`;
}

function fullDetails(inner: string): string {
  return `<details class="inf-grants-more">${saidMark(said("cardConsentFullDetails"), "summary")}${inner}</details>`;
}

function codes(names: readonly string[]): string {
  return names.map((name) => `<code>${escapeHtml(name)}</code>`).join(", ");
}

function byteWords(bytes: number): string {
  return bytes < 1024 ? `${bytes} bytes` : `${Math.round(bytes / 1024)} KB`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The settings a panel may change, in the order it names them, each one the host allows. */
function changesOf(summary: ConsentSummary): PanelChangeName[] {
  return summary.actions.filter(isPanelChange);
}

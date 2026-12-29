import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import {
  SHARE_AGREEMENT_FIELD,
  SHARE_AGREEMENT_VALUE,
  type ShareAskFacts,
  type SharedFile,
} from "@shared/listingShare";
import { escapeCardText } from "../orchestrator/cardText";
import { blobOf } from "./shareTree";

/**
 * What a share's click makes public (docs/listing-share.md, "The card"),
 * drawn by the host from the staged files: the account, the repository, the
 * listing and every file whole. A file whose bytes are no longer the ones
 * the ask names throws, so no card ever shows other bytes than it publishes.
 */
export async function shareStrip(share: ShareAskFacts): Promise<string> {
  const { listing, repository, login, registry } = share;
  const back = share.change === "withdraw";
  const rows: [string, string][] = [[m.listingStripAccount(), login]];
  if (repository) {
    const name = `${login}/${repository.name}`;
    rows.push([
      m.listingStripRepository(),
      repository.creates
        ? m.listingStripRepositoryNew({ name })
        : m.listingStripRepositoryHeld({ name }),
    ]);
  }
  rows.push([m.listingStripWhere(), m.listingStripPull({ project: registry })]);
  const list = (label: string, items: readonly string[] | undefined) =>
    items?.length
      ? `<p>${escapeCardText(label)}</p><ul>${items.map((item) => `<li class="inf-mono">${escapeCardText(item)}</li>`).join("")}</ul>`
      : "";
  const files = await Promise.all((share.files ?? []).map((file) => fileStrip(share, file)));
  return [
    '<div class="inf-call" data-inf-call="write" data-inf-call-share>',
    `<div class="inf-call-k">${escapeCardText(back ? m.listingStripBackHeading() : m.listingStripHeading())}</div>`,
    '<dl class="inf-grants">',
    ...rows.map(
      ([label, value]) => `<dt>${escapeCardText(label)}</dt><dd>${escapeCardText(value)}</dd>`,
    ),
    "</dl>",
    `<p>${escapeCardText(m.listingStripListing())}</p>`,
    `<pre data-inf-call-body>${escapeCardText(JSON.stringify(listing, null, 2))}</pre>`,
    repository?.creates ? `<p class="inf-muted">${escapeCardText(m.listingStripNumber())}</p>` : "",
    `<p>${escapeCardText(m.listingStripFork({ project: registry }))}</p>`,
    share.files ? `<p>${escapeCardText(m.listingStripFiles())}</p>${files.join("")}` : "",
    list(m.listingStripRemoved(), share.removed),
    list(m.listingStripMeantPublic(), share.meantPublic),
    share.agreement ? agreementStrip(share.agreement) : "",
    `<p class="inf-muted">${escapeCardText(back ? m.listingStripBackNote() : m.listingStripNote())}</p>`,
    "</div>",
  ].join("");
}

const CHANGE_WORDS: Record<SharedFile["change"], () => string> = {
  new: m.listingStripFileNew,
  changed: m.listingStripFileChanged,
  same: m.listingStripFileSame,
};

async function fileStrip(share: ShareAskFacts, file: SharedFile): Promise<string> {
  const bytes = await readFile(join(share.dir, "files", share.listing.id, file.path));
  // i18n-exempt: served to the crewmate as its card's refusal
  if (blobOf(bytes) !== file.blob)
    throw new Error(`Card refused: ${file.path} changed since it was drafted. Draft it again.`);
  const path = escapeCardText(file.path);
  const body = file.picture
    ? `<img src="${escapeCardText(file.picture)}" alt="${path}">`
    : `<pre data-inf-share-file="${path}">${escapeCardText(bytes.toString("utf8"))}</pre>`;
  return `<details><summary><span class="inf-mono">${path}</span> <span class="inf-muted">${escapeCardText(CHANGE_WORDS[file.change]())}</span></summary>${body}</details>`;
}

function agreementStrip({ version, text }: NonNullable<ShareAskFacts["agreement"]>): string {
  return [
    `<fieldset data-inf-options-only><legend>${escapeCardText(m.listingStripAgreement())}</legend>`,
    `<label><input type="checkbox" name="${SHARE_AGREEMENT_FIELD}" value="${SHARE_AGREEMENT_VALUE}" required> ${escapeCardText(m.listingStripAgreementTick({ version: formatNumber(version) }))}</label>`,
    `<details><summary>${escapeCardText(m.listingStripAgreementRead())}</summary><pre>${escapeCardText(text)}</pre></details>`,
    "</fieldset>",
  ].join("");
}

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readMethodTemplates } from "./intake/draft-check.mjs";
import { isAutomation, isBotCrewReply, isOutside, WRITES } from "./intake/outside.mjs";
import { readMark } from "./triage-mark.mjs";

/**
 * The stable release card both announcement channels post (docs/alpha.md, "Announcing a stable"):
 * the version, the changes shipped since the previous stable, the days since it, and a row of the
 * outside people whose work the stable holds. It reads only work and thank-yous dated by the stable's
 * publication, so the Discord and X jobs of one run draw the same picture; a later run can differ where
 * a person changed their picture, login or permission.
 */

export type StableChanges = { previous: string; total: number };
export type CardPicture = { name: string; alt: string; mime: "image/png"; bytes: Buffer };
export type Read = <T>(path: string) => Promise<T>;
export type Http = (url: string, init?: RequestInit) => Promise<Response>;

/** One stable as the crediting rule sees it: when it was published and which commits and tags it holds. */
export type StableView = { publishedAt: string; holds: (ref: string) => boolean };

/** What the repository's git answers about tags and commits. */
export type ReleaseGit = {
  /** Whether a tag or commit exists in the clone. */
  has: (ref: string) => boolean;
  /** Whether the stable's tag holds a tag or commit; the ref must exist. */
  holds: (version: string, ref: string) => boolean;
  /** The committer time of the commit a stable's tag names, as ISO 8601. */
  commitTime: (version: string) => string;
};

export type Contributor = { login: string; items: number; pulls: number; avatarUrl: string };
type Drawn = { login: string; avatar: string | null };

/** The faces layout the plan's answer picked: up to 30 cells of 62 px, ten to a row. */
export const CARD_CELLS = 30;
export const AVATAR_PX = 62;
const ROW = 10;
/** X's alt text limit; Discord's attachment description takes 1,024. */
export const ALT_LIMIT = 1000;
const AVATAR_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const AVATAR_MAX_BYTES = 1_000_000;
const DAY_MS = 86_400_000;
const PAGE = 100;
const RELEASE_LINK = /\/releases\/tag\/((?:phone-)?v\d+\.\d+\.\d+(?:-alpha\.\d+)?)(?=[)\s/]|$)/;

/** The equivalent of one release-note change file per merged change, exclusions included. */
export function stableChanges(root: string, version: string): StableChanges {
  const tag = `v${version}`;
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  const stable = git("tag", "--merged", tag, "--sort=-version:refname")
    .split("\n")
    .filter((name) => /^v\d+\.\d+\.\d+$/.test(name));
  const at = stable.indexOf(tag);
  const previous = at < 0 ? undefined : stable[at + 1];
  if (!previous) throw new Error(`No earlier stable tag is available for ${tag}.`);
  const added = git("diff", "--no-renames", "--diff-filter=A", "--name-only", previous, tag, "--", "release-notes/changes/*.json");
  return { previous: previous.slice(1), total: added ? added.split("\n").length : 0 };
}

/** The calendar day an instant falls on in Pacific time, where the project's release dates are told, as UTC midnight of that date. */
function pacificDay(at: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "numeric", day: "numeric" })
    .formatToParts(new Date(at));
  const part = (type: string) => Number(parts.find((each) => each.type === type)?.value);
  return Date.UTC(part("year"), part("month") - 1, part("day"));
}

/**
 * The release card's days line, "N days since <previous stable>", from the two release records' publication dates.
 * It counts calendar days, not 24-hour spans, so a stable out on December 3 and the next on December 5 is 2 days apart.
 */
export function sinceLine(previous: string, previousAt: string, publishedAt: string): string {
  const days = (pacificDay(publishedAt) - pacificDay(previousAt)) / DAY_MS;
  if (!Number.isInteger(days) || days < 0)
    throw new Error(`Cannot count days from ${previous}'s publication at ${previousAt} to this stable's at ${publishedAt}.`);
  return `${days} ${days === 1 ? "day" : "days"} since ${previous}`;
}

/** The repository's own git, with every answer cached for the run. */
export function repositoryGit(root: string): ReleaseGit {
  const known = new Map<string, boolean>();
  const held = new Map<string, boolean>();
  const has = (ref: string) => {
    if (!known.has(ref))
      known.set(ref, spawnSync("git", ["-C", root, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { stdio: "ignore" }).status === 0);
    return known.get(ref)!;
  };
  return {
    has,
    holds: (version, ref) => {
      const key = `${version} ${ref}`;
      if (!held.has(key)) {
        if (!has(ref)) throw new Error(`The clone has no ${ref} to compare with v${version}.`);
        const { status } = spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", `${ref}^{commit}`, `v${version}`], { stdio: "ignore" });
        if (status !== 0 && status !== 1) throw new Error(`git could not tell whether v${version} holds ${ref}.`);
        held.set(key, status === 0);
      }
      return held.get(key)!;
    },
    commitTime: (version) => execFileSync("git", ["-C", root, "log", "-1", "--format=%cI", `v${version}`], { encoding: "utf8" }).trim(),
  };
}

/** A merged pull request goes on the card of the first stable that holds its merge commit. */
export function creditsPull(mergeCommit: string, stable: StableView, previous: StableView): boolean {
  return stable.holds(mergeCommit) && !previous.holds(mergeCommit);
}

/**
 * An issue's thank-you goes on the card of the first stable that holds the release it names and was
 * published no earlier than the thank-you, so one posted after its stable came out rolls to the next.
 */
export function creditsThankYou(thanks: { release: string; at: string }, stable: StableView, previous: StableView): boolean {
  const at = Date.parse(thanks.at);
  return (
    stable.holds(thanks.release) &&
    at <= Date.parse(stable.publishedAt) &&
    !(previous.holds(thanks.release) && at <= Date.parse(previous.publishedAt))
  );
}

/** One outside contribution a stable credits: a merged pull request or an issue its crew thanked. */
export type Credit = { kind: "pull" | "issue"; number: number; login: string; avatarUrl: string };

/** Each person's credits counted once per item, most items first, then most merged pull requests, then login A to Z. */
export function rankContributors(credits: readonly Credit[]): Contributor[] {
  const people = new Map<string, Contributor>();
  const counted = new Set<number>();
  for (const { kind, number, login, avatarUrl } of credits) {
    if (counted.has(number)) continue;
    counted.add(number);
    const person = people.get(login) ?? { login, items: 0, pulls: 0, avatarUrl };
    person.items++;
    if (kind === "pull") person.pulls++;
    people.set(login, person);
  }
  const key = (login: string) => login.toLowerCase();
  return [...people.values()].sort(
    (a, b) => b.items - a.items || b.pulls - a.pulls || (key(a.login) < key(b.login) ? -1 : key(a.login) > key(b.login) ? 1 : 0),
  );
}

type User = { login: string; type?: string; avatar_url?: string } | null;
type Pull = { number: number; user: User; merged_at: string | null; merge_commit_sha: string | null; updated_at: string };
type Comment = { issue_url: string; user: User; created_at: string; body?: string | null };
type Issue = { number: number; user: User; created_at: string; pull_request?: unknown };

/**
 * The outside contributions a stable credits: authors of pull requests whose merge commit the stable
 * holds and the previous stable does not, and reporters of issues whose first thank-you from the crew
 * (a comment carrying the released triage mark, by an account that can write or by the workflow that
 * thanks on GitHub) the stable credits.
 * A thank-you on a pull request credits nothing, since the pull request's merge already does.
 */
export async function readCredits(
  version: string, publishedAt: string, previous: string, previousAt: string, read: Read, git: ReleaseGit,
): Promise<Credit[]> {
  const stable: StableView = { publishedAt, holds: (ref) => git.holds(version, ref) };
  const before: StableView = { publishedAt: previousAt, holds: (ref) => git.holds(previous, ref) };
  // Work the previous stable does not hold was merged or released after the commit its tag names,
  // since releases come from main in order; a day's margin covers committer clocks.
  const since = new Date(Date.parse(git.commitTime(previous)) - DAY_MS).toISOString();
  const permissions = new Map<string, string>();
  const permission = async (login: string) => {
    if (!permissions.has(login))
      permissions.set(login, (await read<{ permission: string }>(`/collaborators/${encodeURIComponent(login)}/permission`)).permission);
    return permissions.get(login)!;
  };
  const items: { kind: "pull" | "issue"; number: number; user: NonNullable<User> }[] = [];

  for (let page = 1; ; page++) {
    const pulls = await read<Pull[]>(`/pulls?state=closed&sort=updated&direction=desc&per_page=${PAGE}&page=${page}`);
    for (const pull of pulls)
      // A merge commit the full clone lacks, such as one merged after its checkout, is in no tag it holds.
      if (pull.user && pull.merged_at && pull.merge_commit_sha && git.has(pull.merge_commit_sha) &&
        creditsPull(pull.merge_commit_sha, stable, before))
        items.push({ kind: "pull", number: pull.number, user: pull.user });
    if (pulls.length < PAGE || pulls.some((pull) => Date.parse(pull.updated_at) < Date.parse(since))) break;
  }

  // Every comment created since the bound, up to the stable's publication, by item; a thank-you after it credits a later stable.
  const byItem = new Map<number, Comment[]>();
  for (let page = 1; ; page++) {
    const comments = await read<Comment[]>(`/issues/comments?since=${since}&sort=created&direction=asc&per_page=${PAGE}&page=${page}`);
    for (const comment of comments) {
      const number = Number(/\/issues\/(\d+)$/.exec(comment.issue_url)?.[1]);
      if (!number || Date.parse(comment.created_at) > Date.parse(publishedAt)) continue;
      byItem.set(number, [...(byItem.get(number) ?? []), comment]);
    }
    if (comments.length < PAGE || comments.some((comment) => Date.parse(comment.created_at) > Date.parse(publishedAt))) break;
  }
  const marked = [...byItem].filter(([, comments]) => comments.some((comment) => readMark(comment.body) === "released"));
  const issues = new Map<number, Issue>();
  if (marked.length > 0)
    for (let page = 1; ; page++) {
      const listed = await read<Issue[]>(`/issues?state=all&since=${since}&per_page=${PAGE}&page=${page}`);
      for (const issue of listed) issues.set(issue.number, issue);
      if (listed.length < PAGE) break;
    }
  const { crewmateLine } = readMethodTemplates();
  const firstThanks = async (comments: readonly Comment[]) => {
    for (const comment of comments) {
      if (readMark(comment.body) !== "released" || !comment.user) continue;
      if (isBotCrewReply(comment, crewmateLine)) return comment;
      if (isAutomation(comment)) continue;
      if (WRITES.has(await permission(comment.user.login))) return comment;
    }
    return undefined;
  };
  for (const [number, comments] of marked.sort(([a], [b]) => a - b)) {
    const issue = issues.get(number) ?? (await read<Issue>(`/issues/${number}`));
    if (issue.pull_request || !issue.user) continue;
    let history = comments;
    // An issue opened before the bound may hold an earlier thank-you, which decides its stable instead.
    if (Date.parse(issue.created_at) < Date.parse(since)) {
      history = [];
      for (let page = 1; ; page++) {
        const older = await read<Comment[]>(`/issues/${number}/comments?per_page=${PAGE}&page=${page}`);
        history.push(...older);
        if (older.length < PAGE) break;
      }
    }
    const thanks = await firstThanks(history);
    const release = thanks && RELEASE_LINK.exec(thanks.body ?? "")?.[1];
    if (thanks && release && git.has(`refs/tags/${release}`) &&
      creditsThankYou({ release: `refs/tags/${release}`, at: thanks.created_at }, stable, before))
      items.push({ kind: "issue", number, user: issue.user });
  }

  const credits: Credit[] = [];
  for (const { kind, number, user } of items)
    if (!isAutomation({ user }) && isOutside({ user }, await permission(user.login))) credits.push({ kind, number, login: user.login, avatarUrl: user.avatar_url ?? "" });
  return credits;
}

function imageType(bytes: Buffer): string | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.subarray(0, 4).toString("latin1") === "GIF8") return "image/gif";
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/** A person's GitHub picture at twice its drawn size as a data URL, or null when it cannot be fetched as an image. */
export async function avatarData(avatarUrl: string, fetch: Http): Promise<string | null> {
  try {
    const url = new URL(avatarUrl);
    if (url.protocol !== "https:") return null;
    url.searchParams.set("s", String(AVATAR_PX * 2));
    const response = await fetch(url.href, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    const type = imageType(bytes);
    if (!type || !AVATAR_TYPES.has(type) || bytes.length > AVATAR_MAX_BYTES) return null;
    return `data:${type};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

/** The cells the row draws: every person when they fit, otherwise the first 29 and a last cell for the rest. */
export function drawnCells<T>(people: readonly T[]): { shown: T[]; more: number } {
  if (people.length <= CARD_CELLS) return { shown: [...people], more: 0 };
  return { shown: people.slice(0, CARD_CELLS - 1), more: people.length - (CARD_CELLS - 1) };
}

function thanksLine(count: number): string {
  return `Thanks to ${count} ${count === 1 ? "contributor" : "contributors"}`;
}

/** The card's alt text: today's line, then the thanks and every drawn login that fits within X's limit. */
export function cardAlt(version: string, total: number, since: string, count: number, logins: readonly string[], more: number): string {
  const base = `Infinitary ${version}: ${total} changes shipped, ${since}`;
  if (count === 0) return base;
  for (let fit = logins.length; fit >= 0; fit--) {
    const rest = more + logins.length - fit;
    const names = [...logins.slice(0, fit), ...(rest > 0 ? [`and ${rest} more`] : [])].join(", ");
    const alt = `${base}. ${thanksLine(count)}: ${names}.`;
    if (alt.length <= ALT_LIMIT) return alt;
  }
  return `${base}. ${thanksLine(count)}.`;
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The card's page; every font and picture is inline, so Chrome loads nothing. */
export function cardPage(
  version: string, total: number, since: string, count: number, cells: readonly Drawn[], more: number, font: (name: string) => string,
): string {
  const row = count > 0;
  const faces = cells.map(({ login, avatar }) =>
    avatar ? `<img src="${avatar}" alt="">` : `<span class="cell">${escape(login.slice(0, 1).toUpperCase())}</span>`);
  if (more > 0) faces.push(`<span class="cell">+${more}</span>`);
  const thanks = row
    ? `<section><h2>${thanksLine(count)}</h2><div class="g">${faces.join("")}</div></section>`
    : "";
  // With a row, the top shrinks so three rows of faces still fit inside the middle 800 x 900.
  const size = row
    ? { h1: 60, version: 46, gap: 18, count: Math.min(236, 770 / String(total).length), top: 4, p: 60, footer: 28, below: 12 }
    : { h1: 74, version: 58, gap: 22, count: Math.min(352, 1150 / String(total).length), top: 10, p: 80, footer: 37, below: 22 };
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Infinitary ${version}</title>
<style>
@font-face{font-family:Grotesk;src:url(${font("spacegrotesk-latin.woff2")});font-weight:300 700}
@font-face{font-family:Mono;src:url(${font("jetbrainsmono-normal-latin.woff2")});font-weight:100 800}
*{box-sizing:border-box} html,body{width:1600px;height:900px;margin:0;overflow:hidden}
body{background:radial-gradient(ellipse 46% 60% at 50% 48%,#7fdcff21,transparent 70%),#05070d;color:#e9eef8;font-family:Grotesk,sans-serif;text-align:center}
main{width:800px;height:900px;margin:auto;display:flex;flex-direction:column;align-items:center;justify-content:center}
h1{display:flex;align-items:baseline;gap:${size.gap}px;font-size:${size.h1}px;font-weight:500;line-height:1.2;letter-spacing:-.02em;margin:0}
h1 span{font:400 ${size.version}px Mono,monospace;color:#98a4bd;letter-spacing:0}
strong{font-size:${size.count}px;font-weight:300;line-height:.92;letter-spacing:-.04em;color:#7fdcff;margin-top:${size.top}px}
p{font-size:${size.p}px;line-height:${row ? 1.15 : 1.2};margin:0}
footer{font:400 ${size.footer}px/1.3 Mono,monospace;color:#7a86a0;letter-spacing:.02em;margin-top:${size.below}px}
section{margin-top:34px;width:800px}
h2{font:400 24px/1.3 Mono,monospace;color:#98a4bd;margin:0 0 16px;letter-spacing:.02em}
.g{display:grid;grid-template-columns:repeat(${Math.min(ROW, faces.length)},${AVATAR_PX}px);justify-content:center;gap:12px}
.g img,.cell{width:${AVATAR_PX}px;height:${AVATAR_PX}px;border-radius:50%;box-shadow:0 0 0 3px #05070d,0 0 0 4px #2a3346;object-fit:cover;background:#121826}
.cell{display:flex;align-items:center;justify-content:center;font:500 22px Mono,monospace;color:#98a4bd}
</style><main><h1>Infinitary <span>${version}</span></h1><strong>${total}</strong><p>changes shipped</p>
<footer>${since}</footer>${thanks}</main></html>`;
}

/** Draws a 1600 x 900 page to PNG in headless Chrome, with a scratch home and profile. */
export function screenshot(page: string, chrome: string): Buffer {
  const scratch = mkdtempSync(join(tmpdir(), "release-card-"));
  try {
    const html = join(scratch, "card.html");
    writeFileSync(html, page);
    const output = join(scratch, "release-card.png");
    const env = { PATH: process.env.PATH, HOME: scratch, LANG: "en_US.UTF-8", TMPDIR: scratch };
    execFileSync(chrome, ["--headless", "--disable-background-networking", "--no-first-run", "--no-default-browser-check",
      `--user-data-dir=${join(scratch, "profile")}`, "--force-device-scale-factor=1", "--window-size=1600,900",
      "--timeout=10000", `--screenshot=${output}`, pathToFileURL(html).href], { timeout: 30_000, env, stdio: "ignore" });
    const bytes = readFileSync(output);
    if (bytes.readUInt32BE(16) !== 1600 || bytes.readUInt32BE(20) !== 900 || bytes.length > 5_000_000)
      throw new Error("Chrome did not draw a 1600 × 900 release card within X's image limit.");
    return bytes;
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
}

export type CardInputs = {
  root: string;
  version: string;
  publishedAt: string;
  releasedAt: (stable: string) => Promise<string>;
  read: Read;
  fetch: Http;
  chrome: string;
  git?: ReleaseGit;
};

/** The stable's release card, drawn the same way for every channel. A failed GitHub read throws before anything posts. */
export async function drawReleaseCard({ root, version, publishedAt, releasedAt, read, fetch, chrome, git = repositoryGit(root) }: CardInputs): Promise<CardPicture> {
  const { previous, total } = stableChanges(root, version);
  const previousAt = await releasedAt(previous);
  const since = sinceLine(previous, previousAt, publishedAt);
  const people = rankContributors(await readCredits(version, publishedAt, previous, previousAt, read, git));
  const { shown, more } = drawnCells(people);
  const cells = await Promise.all(shown.map(async ({ login, avatarUrl }) => ({ login, avatar: await avatarData(avatarUrl, fetch) })));
  const fonts = join(root, ".claude/skills/infinitary-design/assets/fonts");
  const font = (name: string) => `data:font/woff2;base64,${readFileSync(join(fonts, name)).toString("base64")}`;
  const bytes = screenshot(cardPage(version, total, since, people.length, cells, more, font), chrome);
  return {
    name: "release-card.png",
    mime: "image/png",
    bytes,
    alt: cardAlt(version, total, since, people.length, shown.map(({ login }) => login), more),
  };
}

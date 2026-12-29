/**
 * Checks an outside intake draft against the closed rules in
 * docs/outside-intake.md and scripts/triage-mark.mjs (INF-9438 part 2).
 *
 * docs/outside-intake.md stays the sole home of the crewmate line, the alpha
 * sentence, the thank-you templates, the reply to a bug the crew does not take and the words that end a reply turning
 * an idea down; scripts/triage-mark.mjs stays the sole
 * home of the mark grammar and dispositions.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ACCEPTED, PR_WELCOME } from "../intake-labels.mjs";
import { DISPOSITIONS, readMark } from "../triage-mark.mjs";

export const DEFAULT_PAGE_PATH = fileURLToPath(
  new URL("../../docs/outside-intake.md", import.meta.url),
);
export const DEFAULT_REPO = "infinitary-labs/infinitary-apps";
export const DEFAULT_DOCS_ORIGIN = "https://docs.getinfinitary.com";

const MARK_COMMENT_RE = /<!--\s*infinitary-triage\b[^>]*-->/g;
const GIT_DESCRIBE_RE = /-\d+-g[0-9a-f]{7,}$/i;
const RELEASE_TAG_RE = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/**
 * Extracts a markdown blockquote starting immediately after `marker` inside
 * `sectionText`, returning its non-empty paragraphs joined by `\n\n`.
 */
function extractBlockquoteAfter(sectionText, marker) {
  const idx = sectionText.indexOf(marker);
  if (idx < 0) throw new Error(`Missing marker in outside-intake.md: ${marker}`);
  const lines = sectionText.slice(idx + marker.length).split(/\r?\n/);
  const quoted = [];
  let started = false;
  for (const line of lines) {
    if (line.startsWith(">")) {
      started = true;
      quoted.push(line.replace(/^>\s?/, ""));
    } else if (started) {
      break;
    }
  }
  if (quoted.length === 0) throw new Error(`Missing blockquote after: ${marker}`);
  return quoted
    .join("\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Reads the crewmate line, alpha sentence, thank-you templates and a turned-down idea's invitation
 * directly from docs/outside-intake.md so the page remains their single home.
 */
export function readMethodTemplates(pagePath = DEFAULT_PAGE_PATH) {
  // The posting job asks once for each item it reads, and the page does not change under a process.
  if (pagePath === DEFAULT_PAGE_PATH) return (defaultTemplates ??= templatesFrom(pagePath));
  return templatesFrom(pagePath);
}

let defaultTemplates;

function templatesFrom(pagePath) {
  const markdown = readFileSync(pagePath, "utf8");
  const sectionIdx = markdown.indexOf("### The thank-you send task");
  if (sectionIdx < 0) throw new Error("docs/outside-intake.md has no '### The thank-you send task' section");
  const section = markdown.slice(sectionIdx);

  const issueBlock = extractBlockquoteAfter(section, "For an issue:");
  const pullBlock = extractBlockquoteAfter(section, "For a merged pull request from outside the maintainers:");
  if (issueBlock.length < 3 || pullBlock.length < 3) {
    throw new Error("Unexpected thank-you template blockquote shape in docs/outside-intake.md");
  }

  const crewmateLine = issueBlock[0];
  const issueTemplate = issueBlock[1];
  const pullTemplate = pullBlock[1];
  const releasedMark = issueBlock[2].replace(/^`|`$/g, "");

  const alphaMatch = issueTemplate.match(/\[\s*(That is an alpha release[^\]]+)\]/);
  if (!alphaMatch) {
    throw new Error("Could not read alpha sentence from issue thank-you template");
  }
  const alphaSentence = alphaMatch[1].trim();

  const reproMatch = issueTemplate.match(/\[(The maintainer's crew reproduced it on version\.)\]/);
  if (!reproMatch) {
    throw new Error("Could not read reproduced sentence from issue thank-you template");
  }

  const rejectIdx = markdown.indexOf("### The reply that turns an idea down");
  if (rejectIdx < 0) throw new Error("docs/outside-intake.md has no '### The reply that turns an idea down' section");
  const [invitation] = extractBlockquoteAfter(markdown.slice(rejectIdx), "last, word for word:");

  return {
    crewmateLine,
    alphaSentence,
    issueTemplate,
    pullTemplate,
    releasedMark,
    invitation,
  };
}

/**
 * The page's replies write the item's author as `@author`. A drafter that copies them word for word
 * can keep that placeholder, which would mention a stranger's account named "author", so a reply
 * names the item's own login there. A longer login such as `@author-x` is not the placeholder, and
 * the lookbehind matches `extractMentions`, so an address such as `me@author.org` is left alone.
 */
export function fillAuthor(body, author) {
  const login = typeof author === "string" ? author.replace(/^@/, "") : "";
  if (typeof body !== "string" || !login) return body;
  return body.replace(/(^|[^A-Za-z0-9._+-])@author(?![A-Za-z0-9-])/g, (_, before) => `${before}@${login}`);
}

function fillRelease(template, author, release, releaseUrl) {
  return template
    .replace("@author", () => `@${author}`)
    .replace("[release](release page)", () => `[${release}](${releaseUrl})`);
}

function readWelcomeReleaseTemplate(pagePath) {
  const markdown = readFileSync(pagePath, "utf8");
  const section = markdown.split(/^### An offer still unanswered\r?$/m)[1]?.split(/^#{1,3} /m)[0];
  return section?.replace(/\r?\n {2}(?=\S)/g, " ")
    .match(/\bWhen that reply went out [^\r\n]+?word for word, "([^"\r\n]+)"/)?.[1];
}

/** The whole part-shipped reply from the page's template, or null when the page does not hold it as expected. */
export function renderWelcomeRelease({ author, release, releaseUrl, prerelease, pagePath = DEFAULT_PAGE_PATH }) {
  const templates = readMethodTemplates(pagePath);
  const template = readWelcomeReleaseTemplate(pagePath);
  const alpha = `[ ${templates.alphaSentence}]`;
  if (!template?.startsWith("@author, ") || !template.includes("[release](release page)") || !template.includes(alpha)) return null;
  const body = fillRelease(template.replace(alpha, prerelease ? alpha.slice(1, -1) : ""), author, release, releaseUrl);
  return `${templates.crewmateLine}\n\n${body}`;
}

/** Renders the expected thank-you body paragraph from the page's template. */
export function renderThankYouBody({
  templates,
  itemKind,
  author,
  release,
  releaseUrl,
  reproducedOn,
  prerelease,
}) {
  const raw = itemKind === "pull" ? templates.pullTemplate : templates.issueTemplate;
  let body = fillRelease(raw, author, release, releaseUrl);

  if (itemKind === "issue") {
    body = body.replace(
      /\[The maintainer's crew reproduced it on version\.\]/,
      reproducedOn ? `The maintainer's crew reproduced it on ${reproducedOn}.` : "",
    );
  }
  body = body.replace(
    /\[\s*That is an alpha release[^\]]+\]/,
    prerelease ? ` ${templates.alphaSentence}` : "",
  );
  return body.replace(/ {2,}/g, " ").trim();
}

const NOT_REPRODUCED = "[The maintainer's crew has not reproduced it.]";
const REPRODUCED_ON = "[The maintainer's crew reproduced it on version.]";
const SAW_IN_PART = "[The maintainer's crew has not tested all of it, but saw **what**, on **version**.]";
/** A version as a reproduce step's result names it, such as "v0.8.14" or "main at 4f43d43f13f": one line with no markup. */
const STEP_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9.+ -]{0,80}$/;

/** What a run showed of a bug: a few words inside the page's sentence, never markup, a link or a sentence of their own. */
const SEEN_RE = /^(?!.*(?:[.!?;:](?:\s|$)|:\/\/))[^\s<>[\]*`@|\\](?:[^\n\r<>[\]*`@|\\]{0,198}[^\s<>[\]*`@|\\])?$/;

/** What a draft's third sentence says the crew saw on `version`, or undefined when it holds no such sentence. */
function seenInPart(draft, version) {
  const [before, after] = SAW_IN_PART.slice(1, -1).replace("**version**", () => version).split("**what**");
  const start = draft.indexOf(before);
  const end = start < 0 ? -1 : draft.indexOf(after, start + before.length);
  return end < 0 ? undefined : draft.slice(start + before.length, end);
}

/**
 * The whole reply to a bug the crew does not take ("Which bugs the crew takes"), from the page's words.
 * `seen` is what a run on `reproducedOn` showed of a bug the crew saw only in part.
 */
export function renderBugWelcome({ author, reproducedOn, seen, repo = DEFAULT_REPO, pagePath = DEFAULT_PAGE_PATH }) {
  const markdown = readFileSync(pagePath, "utf8");
  const at = markdown.indexOf("### Which bugs the crew takes");
  if (at < 0) throw new Error("docs/outside-intake.md has no '### Which bugs the crew takes' section");
  const [line, body, mark] = extractBlockquoteAfter(markdown.slice(at), "with one of the three bracketed sentences:");
  if (!mark || !body.includes(NOT_REPRODUCED) || !body.includes(REPRODUCED_ON) || !body.includes(SAW_IN_PART)) throw new Error("Unexpected shape of the pull-request-welcome reply in docs/outside-intake.md");
  if (seen !== undefined && !reproducedOn) throw new Error("What the crew saw in part names the version it ran on");
  const kept = seen !== undefined ? SAW_IN_PART : reproducedOn ? REPRODUCED_ON : NOT_REPRODUCED;
  const sentence = kept
    .slice(1, -1)
    .replace("**what**", () => seen)
    .replace(/\*\*version\*\*|(?<= on )version(?=\.$)/, () => reproducedOn);
  const said = [NOT_REPRODUCED, REPRODUCED_ON, SAW_IN_PART]
    .reduce((text, choice) => text.replace(choice, () => (choice === kept ? sentence : "")), body)
    .replace("@author", `@${author}`)
    .replace(`github.com/${DEFAULT_REPO}/`, `github.com/${repo}/`)
    .replace(/ {2,}/g, " ");
  return `${line}\n\n${said}\n\n${mark.replace(/^`|`$/g, "")}`;
}

/**
 * Whether a bug with these labels may still get that reply: never one that heard it, nor one the
 * crew told its reporter it would fix.
 */
export const mayWelcomeBug = (labels) => !labels.some((name) => name === PR_WELCOME || name === ACCEPTED);

/** Strips fenced code blocks and inline code spans so code examples do not trip prose checks. */
function stripCode(text) {
  return text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]+`/g, " ");
}

function readStrategyText({ strategyFile, strategyRef = "main", cwd = process.cwd() }) {
  if (strategyFile) {
    return readFileSync(strategyFile, "utf8").replace(/\r\n/g, "\n");
  }
  try {
    return execFileSync("git", ["show", `${strategyRef}:STRATEGY.md`], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).replace(/\r\n/g, "\n");
  } catch (error) {
    throw new Error(
      `Could not read STRATEGY.md from ${strategyRef}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Pages every idea could link, so a link to one names no reason to welcome a pull request for this one. */
const NAMES_NO_FIT = new Set(["CONTRIBUTING.md", "STRATEGY.md"]);

/** The project's own files a draft links on `main`, as paths, without those that show no fit. */
function linkedFiles(urls, repo) {
  const prefix = `/${repo}/blob/main/`;
  return urls.flatMap((url) => {
    try {
      const { origin, pathname } = new URL(url);
      const path = origin === "https://github.com" && pathname.startsWith(prefix) ? decodeURIComponent(pathname.slice(prefix.length)) : "";
      return path && !NAMES_NO_FIT.has(path) ? [path] : [];
    } catch {
      // A malformed address or escape names no file.
      return [];
    }
  });
}

/**
 * Whether `ref` holds a file at `path`; a folder is no file that says anything. The tree says so
 * even in the gate job's sparse clone, which holds no blob it did not check out.
 */
function holdsFile({ path, ref, cwd }) {
  try {
    const [entry] = execFileSync("git", ["ls-tree", "-z", "--full-tree", ref, "--", path], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\0");
    // A path that ends with a slash lists the folder's files, so the entry must be the path itself.
    return /^\d+ blob /.test(entry) && entry.endsWith(`\t${path}`);
  } catch {
    return false;
  }
}

function isAllowedUrl(rawUrl, repo, docsOrigin) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const repoPrefix = `https://github.com/${repo}`;
  const docsBase = docsOrigin.replace(/\/+$/, "");
  const href = parsed.href;
  const matchesPrefix = (prefix) =>
    href === prefix ||
    href.startsWith(`${prefix}/`) ||
    href.startsWith(`${prefix}?`) ||
    href.startsWith(`${prefix}#`);
  return matchesPrefix(repoPrefix) || matchesPrefix(docsBase);
}

/** Extracts URLs from markdown links and bare https?/http links. */
function extractUrls(text) {
  const urls = [];
  // Markdown links [label](url) first, then strip them so bare-URL scan does not double-count.
  const withoutMdLinks = text.replace(/!?\[[^\]]*\]\(([^)\s]+)\)/g, (_, url) => {
    urls.push(url);
    return " ";
  });
  for (const match of withoutMdLinks.matchAll(/https?:\/\/[^\s<>()]+/g)) {
    const cleaned = match[0].replace(/[.,;:!?'"`]+$/, "");
    urls.push(cleaned);
  }
  return urls;
}

/** Extracts @mentions outside code spans and email addresses. */
function extractMentions(text) {
  const cleaned = stripCode(text);
  const mentions = [];
  for (const match of cleaned.matchAll(/(^|[^A-Za-z0-9._+-])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\b/g)) {
    mentions.push(match[2]);
  }
  return mentions;
}

/** Collects quotes in paragraphs referencing STRATEGY.md (and any immediately following blockquote). */
function extractStrategyQuotes(draft, explicitQuotes = []) {
  const quotes = [...explicitQuotes];
  const paragraphs = draft.replace(/\r\n/g, "\n").split(/\n{2,}/);
  for (let i = 0; i < paragraphs.length; i++) {
    const para = paragraphs[i];
    if (!/\bSTRATEGY\.md\b/.test(para)) continue;
    for (const m of para.matchAll(/"([^"\n]{8,})"/g)) quotes.push(m[1]);
    for (const m of para.matchAll(/“([^”\n]{8,})”/g)) quotes.push(m[1]);
    // Also check an immediately following markdown blockquote paragraph.
    const next = paragraphs[i + 1];
    if (next && next.split("\n").every((line) => line.trim().startsWith(">"))) {
      for (const line of next.split("\n")) {
        const text = line.replace(/^\s*>\s?/, "").trim();
        if (text.length >= 8) quotes.push(text);
      }
    }
  }
  return quotes;
}

/**
 * Checks a draft against all closed rules. Returns `{ ok, disposition, problems }`.
 */
export function checkDraft({
  draft,
  author,
  itemKind,
  noMark = false,
  prerelease,
  thankYou = false,
  welcomeRelease = false,
  release,
  releaseUrl,
  reproducedOn,
  allowAnswerParagraph = false,
  bug = false,
  labels,
  maintainerNamed = false,
  stopped = false,
  repo = DEFAULT_REPO,
  docsOrigin = DEFAULT_DOCS_ORIGIN,
  pagePath = DEFAULT_PAGE_PATH,
  strategyRef = "main",
  strategyFile,
  strategyQuotes = [],
  cwd = process.cwd(),
}) {
  const problems = [];
  const templates = readMethodTemplates(pagePath);
  const normalized = String(draft ?? "").replace(/\r\n/g, "\n").trim();

  if (!normalized) {
    return {
      ok: false,
      disposition: null,
      problems: [{ check: "empty", message: "Draft is empty." }],
    };
  }

  // 1. Crewmate line at start
  const firstLine = normalized.split("\n")[0].trim();
  if (firstLine !== templates.crewmateLine) {
    problems.push({
      check: "crewmate-line",
      message: `Draft must open with the crewmate line: ${templates.crewmateLine}`,
    });
  }

  // 2. Triage mark
  const markMatches = [...normalized.matchAll(MARK_COMMENT_RE)];
  const disposition = readMark(normalized);
  if (noMark || welcomeRelease) {
    if (markMatches.length > 0 || disposition !== null) {
      problems.push({
        check: "triage-mark",
        message: "An unmarked reply must not carry a triage mark.",
      });
    }
  } else {
    if (!disposition) {
      problems.push({
        check: "triage-mark",
        message: `Draft must end with a valid triage mark (${Object.keys(DISPOSITIONS).join(", ")}).`,
      });
    } else {
      if (markMatches.length > 1) {
        problems.push({
          check: "triage-mark",
          message: "Draft must carry at most one triage mark.",
        });
      }
      const lines = normalized.split("\n");
      const lastNonEmpty = [...lines].reverse().find((l) => l.trim().length > 0)?.trim() ?? "";
      if (readMark(lastNonEmpty) !== disposition || lastNonEmpty.replace(MARK_COMMENT_RE, "").trim() !== "") {
        problems.push({
          check: "triage-mark",
          message: "Triage mark must sit alone on the final non-empty line.",
        });
      }
      const rule = DISPOSITIONS[disposition];
      if (itemKind && rule.only && rule.only !== itemKind) {
        problems.push({
          check: "triage-mark",
          message: `Disposition "${disposition}" applies only to a ${rule.only}, not a ${itemKind}.`,
        });
      }
      if (thankYou && disposition !== "released") {
        problems.push({
          check: "triage-mark",
          message: `Thank-you reply must carry disposition=released, got ${disposition}.`,
        });
      }
    }
  }

  // 3. Alpha sentence
  const effectivePrerelease = prerelease ?? (thankYou ? false : undefined);
  const hasAlphaSentence = normalized.includes(templates.alphaSentence);
  if (effectivePrerelease === true && !hasAlphaSentence) {
    problems.push({
      check: "alpha-sentence",
      message: `Release is a pre-release; draft must include: ${templates.alphaSentence}`,
    });
  } else if (effectivePrerelease === false && hasAlphaSentence) {
    problems.push({
      check: "alpha-sentence",
      message: "Release is not a pre-release; draft must omit the alpha sentence.",
    });
  }

  // 4. Mentions of author only
  const mentions = extractMentions(normalized);
  const expectedAuthor = author ? String(author).replace(/^@/, "").toLowerCase() : null;
  for (const login of mentions) {
    if (!expectedAuthor || login.toLowerCase() !== expectedAuthor) {
      problems.push({
        check: "mentions",
        message: expectedAuthor
          ? `Mention @${login} is not the item author @${expectedAuthor}.`
          : `Unexpected mention @${login} with no item author specified.`,
      });
    }
  }

  // 5. Links to project's own pages only
  const urls = extractUrls(normalized);
  for (const url of urls) {
    if (!isAllowedUrl(url, repo, docsOrigin)) {
      problems.push({
        check: "links",
        message: `Link is outside this project's GitHub pages and docs site: ${url}`,
      });
    }
  }

  // 6. No image or HTML (other than the single valid triage mark comment)
  const withoutValidMark =
    disposition && markMatches.length === 1
      ? normalized.replace(MARK_COMMENT_RE, "")
      : normalized;
  const proseWithoutCode = stripCode(withoutValidMark);
  if (/!\[[^\]]*\]\([^)]*\)|!\[[^\]]*\]\[[^\]]*\]/.test(proseWithoutCode)) {
    problems.push({
      check: "no-image-or-html",
      message: "Draft must not contain images.",
    });
  }
  if (/<!--/.test(proseWithoutCode)) {
    problems.push({
      check: "no-image-or-html",
      message: "Draft must not contain HTML comments other than the triage mark.",
    });
  }
  if (/<\/?[A-Za-z][^>]*>/.test(proseWithoutCode)) {
    problems.push({
      check: "no-image-or-html",
      message: "Draft must not contain HTML tags.",
    });
  }

  // 7. Thank-you word-for-word template check
  if (thankYou) {
    if (!itemKind || (itemKind !== "issue" && itemKind !== "pull")) {
      problems.push({
        check: "thank-you-template",
        message: "Thank-you check requires --item-kind issue or pull.",
      });
    } else if (!author || !release || !releaseUrl) {
      problems.push({
        check: "thank-you-template",
        message: "Thank-you check requires --author, --release and --release-url.",
      });
    } else {
      if (reproducedOn) {
        if (itemKind !== "issue") {
          problems.push({
            check: "thank-you-template",
            message: "A pull request thank-you must not include the reproduced sentence.",
          });
        } else if (GIT_DESCRIBE_RE.test(reproducedOn) || !RELEASE_TAG_RE.test(reproducedOn)) {
          problems.push({
            check: "thank-you-template",
            message: `Reproduced version "${reproducedOn}" is not a published release tag.`,
          });
        }
      }
      const expectedBody = renderThankYouBody({
        templates,
        itemKind,
        author: String(author).replace(/^@/, ""),
        release,
        releaseUrl,
        reproducedOn,
        prerelease: Boolean(effectivePrerelease),
      });
      const paragraphs = normalized
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);
      const expectedExact = [templates.crewmateLine, expectedBody, templates.releasedMark];
      const matchesExact =
        paragraphs.length === 3 &&
        paragraphs[0] === expectedExact[0] &&
        paragraphs[1] === expectedExact[1] &&
        paragraphs[2] === expectedExact[2];
      const matchesWithOneAnswer =
        allowAnswerParagraph &&
        paragraphs.length === 4 &&
        paragraphs[0] === expectedExact[0] &&
        paragraphs[1] === expectedExact[1] &&
        paragraphs[3] === expectedExact[2];
      if (!matchesExact && !matchesWithOneAnswer) {
        problems.push({
          check: "thank-you-template",
          message: allowAnswerParagraph
            ? `Thank-you draft does not match the template (with at most one answer paragraph). Expected body: ${expectedBody}`
            : `Thank-you draft does not match the template word for word. Expected body: ${expectedBody}`,
        });
      }
    }
  }

  if (welcomeRelease) {
    const refuse = (message) => problems.push({ check: "welcome-release-template", message });
    if (thankYou || reproducedOn !== undefined || allowAnswerParagraph) {
      refuse("--welcome-release does not allow --thank-you, --reproduced-on or --allow-answer-paragraph.");
    } else if (itemKind !== "issue" || !author || !release || !releaseUrl || typeof prerelease !== "boolean") {
      refuse("--welcome-release requires --item-kind issue, --author, --release, --release-url and --prerelease true or false.");
    } else {
      const expected = renderWelcomeRelease({ author: String(author).replace(/^@/, ""), release, releaseUrl, prerelease, pagePath });
      if (expected === null) refuse("Could not read the unmarked release reply template from An offer still unanswered.");
      else if (normalized !== expected) refuse(`The unmarked release reply must match the template word for word. Expected: ${expected}`);
    }
  }

  // 8. A bug's pull-request-welcome reply goes out with no click, so its words are the page's and it goes out once
  if (bug && disposition === PR_WELCOME) {
    const refuse = (message) => problems.push({ check: "bug-welcome", message });
    if (!author) refuse("A bug's pull-request-welcome reply is checked with --author.");
    else if (reproducedOn !== undefined && !STEP_VERSION_RE.test(reproducedOn)) refuse(`"${reproducedOn}" is not a version a reproduce step names.`);
    else {
      const seen = reproducedOn && seenInPart(normalized, reproducedOn);
      if (seen !== undefined && !SEEN_RE.test(seen)) refuse(`What the crew saw is a few plain words in the page's sentence, not "${seen}".`);
      const expected = renderBugWelcome({ author: String(author).replace(/^@/, ""), reproducedOn, seen, repo, pagePath });
      const [line, body, mark] = expected.split("\n\n");
      const said = normalized.split(/\n{2,}/).map((p) => p.trim());
      // One paragraph before the mark answers a comment that says a shipped fix did not work.
      const answered = allowAnswerParagraph && said.length === 4 && said[0] === line && said[1] === body && said[3] === mark;
      if (normalized !== expected && !answered) refuse(`A bug's pull-request-welcome reply is word for word the page's. Expected: ${expected}`);
    }
    if (!labels) refuse("A bug's pull-request-welcome reply is checked against the issue's labels: pass --labels, empty for none.");
    else if (!mayWelcomeBug(labels)) refuse(`The issue is labeled ${labels.filter((name) => !mayWelcomeBug([name])).join(" and ")}, so this bug never gets the reply (again).`);
  }

  // 9. An idea's pull-request-welcome reply names the line it fits (which 11 finds on main) or the file that already says it
  if (!bug && disposition === PR_WELCOME && !maintainerNamed && extractStrategyQuotes(normalized).length === 0) {
    const files = linkedFiles(urls, repo);
    if (!files.some((path) => holdsFile({ path, ref: strategyRef, cwd }))) {
      problems.push({
        check: "idea-welcome",
        message: files.length
          ? `No file the reply links is on ${strategyRef}: ${files.join(", ")}.`
          : "A pull request is welcome only for an idea that fits: quote the STRATEGY.md line it fits or link the file on main that already says what it puts right. Pass --bug for a bug, or --maintainer-named when the maintainer's own words name this issue as one that welcomes a pull request.",
      });
    }
  }

  // 10. A reply that turns an idea down can be wrong, so it asks its author what it missed
  if (!bug && !stopped && itemKind !== "pull" && disposition === "declined" && !normalized.replace(/\s+/g, " ").includes(templates.invitation))
    problems.push({
      check: "idea-invitation",
      message: `A reply that turns an idea down ends, before its mark, with: ${templates.invitation} Pass --bug for a bug, or --stopped when the maintainer stopped work the crew had promised.`,
    });

  // 11. Quoted STRATEGY.md lines present verbatim on main
  const quotes = extractStrategyQuotes(normalized, strategyQuotes);
  if (quotes.length > 0) {
    let strategyText;
    try {
      strategyText = readStrategyText({ strategyFile, strategyRef, cwd });
    } catch (error) {
      problems.push({
        check: "strategy-quote",
        message: error instanceof Error ? error.message : String(error),
      });
      strategyText = null;
    }
    if (strategyText !== null) {
      for (const quote of quotes) {
        if (!strategyText.includes(quote)) {
          problems.push({
            check: "strategy-quote",
            message: `Quoted STRATEGY.md line is not present verbatim on ${strategyFile ?? strategyRef}: "${quote}"`,
          });
        }
      }
    }
  }

  return {
    ok: problems.length === 0,
    disposition,
    problems,
  };
}

function readStdin() {
  return readFileSync(0, "utf8");
}

function main() {
  const { values } = parseArgs({
    options: {
      file: { type: "string" },
      author: { type: "string" },
      "item-kind": { type: "string" },
      "no-mark": { type: "boolean", default: false },
      prerelease: { type: "string" },
      "thank-you": { type: "boolean", default: false },
      "welcome-release": { type: "boolean", default: false },
      release: { type: "string" },
      "release-url": { type: "string" },
      "reproduced-on": { type: "string" },
      "allow-answer-paragraph": { type: "boolean", default: false },
      bug: { type: "boolean", default: false },
      labels: { type: "string" },
      "maintainer-named": { type: "boolean", default: false },
      stopped: { type: "boolean", default: false },
      repo: { type: "string", default: DEFAULT_REPO },
      "docs-origin": { type: "string", default: DEFAULT_DOCS_ORIGIN },
      page: { type: "string", default: DEFAULT_PAGE_PATH },
      "strategy-ref": { type: "string", default: "main" },
      "strategy-file": { type: "string" },
      "strategy-quote": { type: "string", multiple: true },
      cwd: { type: "string", default: process.cwd() },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    console.log(
      [
        "Usage: node scripts/intake/draft-check.mjs [--file PATH] --author LOGIN [--item-kind issue|pull]",
        "       [--no-mark] [--prerelease true|false] [--thank-you --release TAG --release-url URL [--reproduced-on TAG] [--allow-answer-paragraph]]",
        "       [--welcome-release --item-kind issue --release TAG --release-url URL --prerelease true|false]",
        "       [--bug --labels \"needs triage,bug\" [--reproduced-on VERSION] [--allow-answer-paragraph]] for a reply to a bug",
        "       [--maintainer-named] for an idea's pr-welcome reply the maintainer's own words asked for",
        "       [--stopped] for the declined reply to work the maintainer stopped",
        "Reads the draft from --file or stdin and prints JSON { ok, disposition, problems }. Exits 1 when any check fails.",
      ].join("\n"),
    );
    return;
  }

  let prerelease;
  if (values.prerelease === "true") prerelease = true;
  else if (values.prerelease === "false") prerelease = false;
  else if (values.prerelease !== undefined) {
    console.log(JSON.stringify({ ok: false, disposition: null, problems: [{ check: "args", message: "--prerelease must be true or false." }] }, null, 2));
    process.exitCode = 1;
    return;
  }

  const draft = values.file ? readFileSync(values.file, "utf8") : readStdin();
  const result = checkDraft({
    draft,
    author: values.author,
    itemKind: values["item-kind"],
    noMark: values["no-mark"],
    prerelease,
    thankYou: values["thank-you"],
    welcomeRelease: values["welcome-release"],
    release: values.release,
    releaseUrl: values["release-url"],
    reproducedOn: values["reproduced-on"],
    allowAnswerParagraph: values["allow-answer-paragraph"],
    bug: values.bug,
    maintainerNamed: values["maintainer-named"],
    stopped: values.stopped,
    labels: values.labels?.split(",").map((name) => name.trim()).filter(Boolean),
    repo: values.repo,
    docsOrigin: values["docs-origin"],
    pagePath: values.page,
    strategyRef: values["strategy-ref"],
    strategyFile: values["strategy-file"],
    strategyQuotes: values["strategy-quote"] ?? [],
    cwd: values.cwd,
  });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}

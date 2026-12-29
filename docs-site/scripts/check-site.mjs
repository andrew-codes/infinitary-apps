// The docs site's check (docs/docs-site.md, "The check"): it serves the built
// site from dist/ on this computer, opens every page in a browser that may
// reach only that server, and fails on
// - a page that does not answer or does not draw its title,
// - a page that describes a change no stable release holds and does not say so
//   under its title, in its language, naming the change and leading to its
//   language's Update and remove page, or any other page that shows such a line,
// - a page that does not name its language and direction, itself as its
//   canonical address, and its version in every shipped language and
//   x-default as alternates (docs/docs-site.md, "Languages"),
// - a shipped language's home page whose language menu cuts its name short,
//   or whose theme menu cuts any of its choices short,
// - a missing localized share image or crawler sitemap directive,
// - a request to any other host,
// - a cookie,
// - a link between pages, or to a heading, that leads nowhere,
// - a picture that does not draw, or a video whose file does not answer as a
//   video or whose poster does not draw,
// - a space after a full-width full stop (。), which Chinese and Japanese
//   never put there, though their pages break a line after each sentence,
// - search that draws no search box, or finds nothing, with the network limited to the site itself,
//   in English and, from each shipped language's home page, for a word of
//   one of its page titles, finding that language's own pages,
// - the wordmark drawn in anything but the text color, or leading anywhere
//   but getinfinitary.com's landing page in the page's language,
// - a first visit that does not follow the visitor's system to dark or light
//   (Starlight opens dark unless the system asks for light; Chromium cannot
//   stand in for a system that states no preference, so that case is not here).
//
//   pnpm --dir docs-site build && pnpm --dir docs-site check
//
// Pages open side by side, a few at a time.
//
// SCREENSHOTS=<folder> also saves the home, Install and First launch pages in dark and light there.
//
// --origin <address> opens the pages there instead of serving dist/, such as
// the live https://docs.getinfinitary.com after a publish or Cloudflare's own
// local runtime serving this Worker (docs/docs-site.md, "Publishing"). The
// pages still come from dist/, so build the version that address serves. A
// page that the site's security policy blocks anything on fails there.

import { createReadStream, readFileSync, realpathSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
// Starlight's own English words, which a translated page's notices must not show.
import starlightEnglish from "../node_modules/@astrojs/starlight/dist/translations/en.js";
import { pagesFolder, SITE_ORIGIN, segmentOf, shippedLanguages, SOURCE_LANGUAGE, textDirection, wordsOf } from "../languages.ts";
import { CHANNELS_PAGE, notInStableLine } from "../not-in-stable.ts";

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".xml": "application/xml",
  ".txt": "text/plain",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
};

/** How many pages the check opens at once. */
const SIDE_BY_SIDE = 6;

const failures = [];
const fail = (message) => failures.push(message);

async function files(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await files(full)));
    else out.push(relative(DIST, full).split(sep).join("/"));
  }
  return out;
}

async function fileFor(pathname) {
  const clean = decodeURIComponent(pathname).replace(/^\/+/, "");
  if (clean.split("/").includes("..")) return undefined;
  for (const candidate of [clean, join(clean, "index.html"), `${clean}.html`]) {
    const full = join(DIST, candidate);
    try {
      if ((await stat(full)).isFile()) return full;
    } catch {}
  }
  return undefined;
}

/** A static server for dist/ that answers an unknown address with the site's own 404 page, as the host will. */
function serve() {
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    const found = await fileFor(pathname);
    const file = found ?? join(DIST, "404.html");
    response.writeHead(found ? 200 : 404, {
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    });
    createReadStream(file).pipe(response);
  });
  // Never close an idle connection: this process also requests the share pictures, and when it stalls after
  // sending one on a reused connection, Node's default idle limit runs out before the server reads the request,
  // so the server resets the connection (ECONNRESET).
  server.keepAliveTimeout = 0;
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

const { values } = parseArgs({ options: { origin: { type: "string" } } });
const server = values.origin ? undefined : await serve();
const origin = values.origin
  ? new URL(values.origin).origin
  : `http://127.0.0.1:${server.address().port}`;
const pages = (await files(DIST))
  .filter((file) => file.endsWith(".html"))
  .map((file) => `/${file.replace(/(^|\/)index\.html$/, "$1")}`);

const SITEMAP = new Map(
  (await readdir(DIST))
    .filter((name) => /^sitemap-\d+\.xml$/.test(name))
    .flatMap((name) => [...readFileSync(join(DIST, name), "utf8").matchAll(/<url>([\s\S]*?)<\/url>/g)])
    .map(([, entry]) => [
      /<loc>([^<]*)<\/loc>/.exec(entry)?.[1],
      Object.fromEntries([...entry.matchAll(/hreflang="([^"]*)" href="([^"]*)"/g)].map(([, lang, href]) => [lang, href])),
    ]),
);

const sortedEntries = (object) => Object.entries(object).sort(([a], [b]) => a.localeCompare(b));

/** The shipped languages, each with its address prefix ("/" for English, "/ar/" for Arabic). */
const LANGUAGES = shippedLanguages().map((tag) => ({
  tag,
  prefix: tag === SOURCE_LANGUAGE ? "/" : `/${segmentOf(tag)}/`,
}));

/** The language a site address is in: the one whose prefix it starts with, English for the rest. */
function languageOf(path) {
  return LANGUAGES.find(({ tag, prefix }) => tag !== SOURCE_LANGUAGE && path.startsWith(prefix)) ?? LANGUAGES[0];
}

function inLanguage(path, language) {
  return `${language.prefix}${path.slice(languageOf(path).prefix.length)}`;
}

/** The changes no stable release holds, by page, as the build wrote them (docs/docs-site.md, "The line on a change no stable holds"). */
const NOT_IN_STABLE = JSON.parse(readFileSync(new URL("../src/not-in-stable.json", import.meta.url), "utf8"));

/** What a page draws under its title on changes no stable holds, read in the page; null for nothing. */
function stableLine() {
  const block = document.querySelector("h1 + .not-in-stable");
  if (!block) return null;
  const texts = (selector) => [...block.querySelectorAll(selector)].map((node) => node.textContent.trim());
  const link = block.querySelector("a");
  return {
    line: texts("p"),
    rows: texts("li"),
    titles: texts("bdi[lang]"),
    link: link && { text: link.textContent, href: link.getAttribute("href") },
  };
}

/**
 * A page's line against the one its language's words give. At --origin only the
 * changes and the link are compared: an alpha published after the page changes
 * which release this computer's build names, and their order, not the live page.
 */
function stableLineProblem(path, drawn) {
  const language = languageOf(path);
  const changes = NOT_IN_STABLE[path.slice(language.prefix.length).replace(/\/$/, "") || "index"];
  const words = changes && notInStableLine(wordsOf(language.tag), changes);
  const text = (parts) => parts.map((part) => part.text).join("");
  const want = words
    ? {
        line: [text(words.line)],
        rows: words.rows.map(text),
        titles: changes.map(({ title }) => title),
        link: { text: wordsOf(language.tag)["notInStable.link"], href: `${language.prefix}${CHANNELS_PAGE}` },
      }
    : null;
  const compared = (shown) =>
    JSON.stringify(shown && values.origin ? { titles: shown.titles.toSorted(), link: shown.link } : shown);
  if (compared(drawn) === compared(want)) return undefined;
  return `${path} draws ${compared(drawn)} under its title on changes no stable release holds, not ${compared(want)}`;
}

function languageMarks() {
  return {
    lang: document.documentElement.lang,
    dir: document.documentElement.dir,
    canonical: document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? null,
    alternates: Object.fromEntries(
      [...document.querySelectorAll('link[rel="alternate"][hreflang]')].map((link) => [
        link.getAttribute("hreflang"),
        link.getAttribute("href"),
      ]),
    ),
    // Heading links in the page's own language; What's new's English notes keep English ones.
    anchors: [...document.querySelectorAll(".sl-anchor-link .sr-only")]
      .filter((label) => label.closest("[lang]")?.lang === document.documentElement.lang)
      .map((label) => label.textContent.trim()),
    // The header and the phone-width menu each draw the same select; read one.
    menu: [...(document.querySelector("starlight-lang-select select")?.options ?? [])].map((option) =>
      option.textContent.trim(),
    ),
  };
}

/**
 * How much room each name the header's menus can show needs and has, read in the page: the
 * language menu's name for the page's language, and each of the theme menu's choices in turn.
 * A select draws only its chosen name, so each is measured in a span set in the select's type.
 * Choosing a theme here only shows its name: no change event fires, so the theme stays as it was.
 */
function menuNames() {
  const visible = (menu) => [...document.querySelectorAll(`${menu} select`)].find((select) => select.checkVisibility());
  const room = (select) => {
    const style = getComputedStyle(select);
    const name = select.selectedOptions[0]?.textContent.trim() ?? "";
    const probe = document.createElement("span");
    probe.textContent = name;
    probe.style.position = "absolute";
    probe.style.visibility = "hidden";
    probe.style.whiteSpace = "pre";
    for (const property of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "fontStretch", "letterSpacing", "wordSpacing"]) {
      probe.style[property] = style[property];
    }
    select.after(probe);
    const needs = probe.getBoundingClientRect().width;
    probe.remove();
    const sides = ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"];
    const holds = select.getBoundingClientRect().width - sides.reduce((sum, side) => sum + parseFloat(style[side]), 0);
    return { name, needs, holds };
  };
  const language = visible("starlight-lang-select");
  const theme = visible("starlight-theme-select");
  const names = language ? [{ menu: "language", ...room(language) }] : [];
  if (theme) {
    const chosen = theme.selectedIndex;
    for (let index = 0; index < theme.options.length; index++) {
      theme.selectedIndex = index;
      names.push({ menu: "theme", ...room(theme) });
    }
    theme.selectedIndex = chosen;
  }
  return { language: Boolean(language), theme: Boolean(theme), names };
}

/** How a page's language marks fall short (docs/docs-site.md, "Languages"). */
function languageProblems(path, marks) {
  const language = languageOf(path);
  const problems = [];
  const wantDir = textDirection(language.tag);
  if (marks.lang !== language.tag) problems.push(`${path} says its language is ${marks.lang}, not ${language.tag}`);
  if (marks.dir !== wantDir) problems.push(`${path} runs ${marks.dir}, not ${wantDir}`);
  if (marks.canonical !== `${SITE_ORIGIN}${path}`) problems.push(`${path} names ${marks.canonical} as its address`);
  const want = Object.fromEntries([
    ...LANGUAGES.map((other) => [other.tag, `${SITE_ORIGIN}${inLanguage(path, other)}`]),
    ["x-default", `${SITE_ORIGIN}${inLanguage(path, LANGUAGES[0])}`],
  ]);
  for (const [tag, href] of Object.entries(want)) {
    if (marks.alternates[tag] !== href) problems.push(`${path} names ${marks.alternates[tag]} as its ${tag} version, not ${href}`);
  }
  for (const tag of Object.keys(marks.alternates)) {
    if (!(tag in want)) problems.push(`${path} names a ${tag} version the site does not ship`);
  }
  if (LANGUAGES.length > 1 && marks.menu.length !== LANGUAGES.length) {
    problems.push(`${path}'s language menu lists ${marks.menu.join(", ")}`);
  }
  // A translated page's heading links name their heading in its own language's words, not Starlight's English.
  const english = starlightEnglish["heading.anchorLabel"].split("{{")[0];
  const untranslated = marks.anchors.find((label) => label.startsWith(english));
  if (language.tag !== SOURCE_LANGUAGE && untranslated) problems.push(`${path} labels a heading link "${untranslated}"`);
  return problems;
}

/**
 * The English words of the search window Starlight builds with (Pagefind's
 * default UI, which keeps them in its bundle rather than exporting them): its
 * clear button and each form of its result count, with the count and the
 * searched word taken out, as a page shows them.
 */
function pagefindEnglish() {
  const starlight = realpathSync(fileURLToPath(new URL("../node_modules/@astrojs/starlight/dist/translations/en.js", import.meta.url)));
  const bundle = readFileSync(createRequire(starlight).resolve("@pagefind/default-ui"), "utf8");
  const block = /translations\/en\.json[\s\S]*?var strings\d* = (\{[\s\S]*?\n\});/.exec(bundle)?.[1] ?? "";
  const strings = Object.fromEntries([...block.matchAll(/^\s*(\w+): "(.*)",?$/gm)].map(([, key, value]) => [key, value]));
  if (!strings.clear_search || !strings.one_result || !strings.many_results) {
    throw new Error("Pagefind's English search words could not be read from its bundle");
  }
  const bare = (template) => template.replace("[SEARCH_TERM]", "").replace("[COUNT]", "").trim();
  return { clear: strings.clear_search, counts: new Set([bare(strings.one_result), bare(strings.many_results)]) };
}

/** A word to search for in a language: the longest in the title of its Install page, which every language has. */
function searchWord(language) {
  if (language.tag === SOURCE_LANGUAGE) return "Discord";
  const page = readFileSync(join(pagesFolder(language.tag), "install.md"), "utf8");
  const title = /^title:\s*"?(.+?)"?\s*$/m.exec(page)?.[1] ?? "";
  return title.split(/\s+/).sort((a, b) => b.length - a.length)[0] ?? "";
}

const browser = await chromium.launch();

/** A browser context whose only reachable host is the local server; anything else fails the check. */
async function siteOnlyContext(options = {}) {
  const context = await browser.newContext(options);
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin || url.protocol === "data:" || url.protocol === "blob:") {
      return route.continue();
    }
    fail(`A page asked another host for ${url.href}`);
    return route.abort();
  });
  return context;
}

try {
  const context = await siteOnlyContext({ colorScheme: "dark" });
  const watch = (page) => {
    page.on("pageerror", (error) => fail(`${page.url()} threw: ${error.message}`));
    // A script, style or font the site's security policy blocks shows only as a console error.
    page.on("console", (message) => {
      if (message.type() === "error" && /Content Security Policy/i.test(message.text())) {
        fail(`${page.url()} was blocked by its security policy: ${message.text().slice(0, 160)}`);
      }
    });
    return page;
  };
  const tabs = await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => watch(await context.newPage())));
  const page = tabs[0];
  /**
   * Runs each item through a tab of its own, SIDE_BY_SIDE at a time. With fresh, each item opens
   * in a new tab, closed after, instead of one of the tabs that walk page after page.
   */
  const sideBySide = async (items, visit, { fresh = false } = {}) => {
    let next = 0;
    await Promise.all(
      tabs.map(async (walker) => {
        while (next < items.length) {
          const item = items[next++];
          if (!fresh) {
            await visit(walker, item);
            continue;
          }
          const tab = watch(await context.newPage());
          try {
            await visit(tab, item);
          } finally {
            await tab.close();
          }
        }
      }),
    );
  };
  const links = [];
  const shareImages = new Set();

  // The approved SEO plan: a crawler can discover the sitemap even when the edge adds comments.
  const robots = await context.request.get(`${origin}/robots.txt`, { maxRedirects: 0 });
  const sitemapDirective = `Sitemap: ${SITE_ORIGIN}/sitemap-index.xml`;
  if (robots.status() !== 200 || !(await robots.text()).split(/\r?\n/).includes(sitemapDirective)) {
    fail(`robots.txt answered ${robots.status()}; expected a 200 with ${sitemapDirective}`);
  } else {
    const sitemap = await context.request.get(`${origin}/sitemap-index.xml`, { maxRedirects: 0 });
    if (sitemap.status() !== 200 || !/<sitemapindex\b/.test(await sitemap.text())) {
      fail(`The robots.txt sitemap index answered ${sitemap.status()} or was not a sitemap index`);
    } else {
      console.log(`robots.txt → ${sitemapDirective} → HTTP 200 sitemap index`);
    }
  }

  await sideBySide(pages, async (tab, path) => {
    const response = await tab.goto(origin + path, { waitUntil: "load" });
    if (response?.status() !== 200) fail(`${path} answered ${response?.status()}`);
    // The approved SEO plan: a share client gets a localized picture, size and alt text from every page.
    const share = await tab.evaluate(() => ({
      og: Object.fromEntries([...document.querySelectorAll('head meta[property^="og:image"]')].map((tag) => [tag.getAttribute("property"), tag.content])),
      imageCount: document.querySelectorAll('head meta[property="og:image"]').length,
      twitter: Object.fromEntries([...document.querySelectorAll('head meta[name^="twitter:"]')].map((tag) => [tag.name, tag.content])),
    }));
    const image = new URL(`/share/${segmentOf(languageOf(path).tag)}.jpg`, SITE_ORIGIN);
    const alt = share.og["og:image:alt"];
    if (
      share.imageCount !== 1 || share.og["og:image"] !== image.href || !alt?.trim() ||
      share.og["og:image:type"] !== "image/jpeg" || share.og["og:image:width"] !== "1200" ||
      share.og["og:image:height"] !== "630" || share.twitter["twitter:card"] !== "summary_large_image" ||
      share.twitter["twitter:image"] !== image.href || share.twitter["twitter:image:alt"] !== alt
    ) {
      fail(`${path} has incomplete share metadata for ${image.pathname}`);
    } else if (!shareImages.has(image.pathname)) {
      shareImages.add(image.pathname);
      const asset = await context.request.get(`${origin}${image.pathname}`, { maxRedirects: 0 });
      const size = await tab.evaluate(async (src) => {
        const picture = new Image();
        picture.src = src;
        return picture.decode().then(() => `${picture.naturalWidth} × ${picture.naturalHeight}`, () => "does not draw");
      }, image.pathname);
      if (asset.status() !== 200 || !asset.headers()["content-type"]?.startsWith("image/jpeg") || size !== "1200 × 630") {
        fail(`${image.pathname} answered ${asset.status()} ${asset.headers()["content-type"]}; ${size}`);
      } else {
        console.log(`${image.pathname} → HTTP 200 JPEG, ${size}`);
      }
    }
    const title = (await tab.locator("main h1").first().textContent())?.trim();
    if (!title) fail(`${path} drew no title`);
    const stableProblem = stableLineProblem(path, await tab.evaluate(stableLine));
    if (stableProblem) fail(stableProblem);
    if (await tab.evaluate(() => document.cookie)) fail(`${path} set a cookie`);
    // The page's words as the browser draws them, a line break inside a paragraph as a space.
    const spaced = await tab.evaluate(
      () => /.{0,12}。[ \u00a0].{0,12}/u.exec(document.querySelector("main .sl-markdown-content")?.innerText ?? "")?.[0],
    );
    if (spaced) fail(`${path} draws a space after 。: "${spaced}"`);
    const broken = await tab.$$eval("main img", (images) =>
      images.filter((image) => !image.complete || image.naturalWidth === 0).map((image) => image.getAttribute("src")),
    );
    for (const src of broken) fail(`${path} shows a picture that does not draw: ${src}`);
    // A video waits for its visitor's press (preload="none"), so its file and poster are asked for here.
    const videos = await tab.$$eval("main video", (all) =>
      all.map((video) => ({ src: video.getAttribute("src"), poster: video.getAttribute("poster") })),
    );
    for (const video of videos) {
      const problem = await tab.evaluate(async ({ src, poster }) => {
        if (!src || !poster) return `it names no file or no poster (${src}, ${poster})`;
        const answer = await fetch(src, { method: "HEAD" }).catch((error) => String(error));
        if (typeof answer === "string") return `its file ${src} could not be asked for: ${answer}`;
        const type = answer.headers.get("content-type") ?? "";
        if (answer.status !== 200 || !type.startsWith("video/mp4")) return `its file ${src} answered ${answer.status} ${type}`;
        const picture = new Image();
        picture.src = poster;
        const drawn = await picture.decode().then(() => picture.naturalWidth > 0, () => false);
        return drawn ? undefined : `its poster ${poster} does not draw`;
      }, video);
      if (problem) fail(`${path} shows a video that cannot play: ${problem}`);
    }
    for (const href of await tab.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href")))) {
      links.push({ from: path, href });
    }
    const landingPage = new URL(languageOf(path).prefix, "https://getinfinitary.com").href;
    const wordmark = await tab.evaluate(() => document.querySelector("header .wordmark")?.getAttribute("href") ?? null);
    if (wordmark !== landingPage) fail(`${path}'s wordmark leads to ${wordmark}, not the landing page ${landingPage}`);
    if (path !== "/404.html") {
      const marks = await tab.evaluate(languageMarks);
      for (const problem of languageProblems(path, marks)) fail(problem);
      // The sitemap names the same alternates as the page's head, x-default included.
      const listed = SITEMAP.get(`${SITE_ORIGIN}${path}`);
      if (!listed) fail(`The sitemap does not list ${path}`);
      else if (JSON.stringify(sortedEntries(listed)) !== JSON.stringify(sortedEntries(marks.alternates))) {
        fail(`The sitemap names ${JSON.stringify(listed)} as ${path}'s alternates, its head ${JSON.stringify(marks.alternates)}`);
      }
    }
  });

  // Every link that stays on this site leads to a page, and a #heading to a heading on it.
  // Each linked page opens once for all the headings linked on it: opening it once per heading
  // loaded the same pages hundreds of times in the same few tabs.
  const headingLinks = new Map();
  for (const { from, href } of links) {
    if (href === null || /^(mailto:|tel:)/.test(href)) continue;
    const url = new URL(href, origin + from);
    const local = url.origin === origin || url.origin === SITE_ORIGIN;
    if (!local) continue;
    const file = await fileFor(url.pathname);
    if (!file) {
      fail(`${from} links to ${href}, which leads nowhere`);
      continue;
    }
    if (url.hash && file.endsWith(".html")) {
      if (!headingLinks.has(url.pathname)) headingLinks.set(url.pathname, new Map());
      const linked = headingLinks.get(url.pathname);
      if (!linked.has(url.hash)) linked.set(url.hash, []);
      linked.get(url.hash).push({ from, href });
    }
  }
  await sideBySide([...headingLinks], async (tab, [pathname, linked]) => {
    await tab.goto(origin + pathname, { waitUntil: "load" });
    const missing = await tab.evaluate(
      (hashes) => hashes.filter((hash) => document.getElementById(decodeURIComponent(hash.slice(1))) === null),
      [...linked.keys()],
    );
    for (const hash of missing) {
      for (const { from, href } of linked.get(hash)) fail(`${from} links to ${href}, but that page has no ${hash}`);
    }
  });

  // The header's menus show each name whole, never cut short with an ellipsis (docs/docs-site.md,
  // "Languages"): on each shipped language's home page, the language menu's name and each of the
  // theme menu's choices fit inside their menu.
  await sideBySide(LANGUAGES, async (tab, language) => {
    await tab.goto(`${origin}${language.prefix}`, { waitUntil: "load" });
    await tab.evaluate(() => document.fonts.ready);
    const menus = await tab.evaluate(menuNames);
    if (LANGUAGES.length > 1 && !menus.language) fail(`${language.prefix} draws no language menu`);
    if (!menus.theme) fail(`${language.prefix} draws no theme menu`);
    for (const { menu, name, needs, holds } of menus.names) {
      if (needs > holds + 0.05) {
        fail(`${language.prefix}'s ${menu} menu cuts "${name}" short: it needs ${needs.toFixed(1)}px and the menu holds ${holds.toFixed(1)}px`);
      }
    }
  });

  const unknown = await page.goto(`${origin}/no-such-page/`);
  if (unknown?.status() !== 404 || !(await page.locator("main h1").count())) {
    fail("An unknown address does not draw the site's own not-found page");
  }

  // Search runs in the browser from the site's own files, in each language from its own home page,
  // and its window speaks that language: its result count, in either form, and clear button are not Pagefind's English.
  // Starlight builds the search box only when the browser next has idle time. Headless
  // Chromium on a busy computer can stop drawing without ever having had idle time, and
  // nothing then asks it to draw again, as a visitor's pointer would: the box never comes.
  // Waiting on animation frames keeps the page drawing, so the idle time comes.
  // Each search opens in a fresh tab: a tab that walked the pages above keeps them in its
  // browser's memory, and on a busy computer such a tab sometimes never gets that idle time.
  const searchWords = new Map();
  await sideBySide(LANGUAGES, async (tab, language) => {
    const word = searchWord(language);
    await tab.goto(`${origin}${language.prefix}`, { waitUntil: "load" });
    await tab.locator("site-search button[data-open-modal]").first().click();
    const searchBox = await tab
      .waitForFunction(() => document.querySelector("site-search input") !== null, undefined, {
        polling: "raf",
        timeout: 30_000,
      })
      .then(
        () => true,
        () => false,
      );
    if (!searchBox) {
      fail(`Search on ${language.prefix} never drew its search box`);
      return;
    }
    await tab.locator("site-search input").first().fill(word);
    const result = tab.locator(".pagefind-ui__result-link").first();
    try {
      await result.waitFor({ state: "visible", timeout: 10_000 });
      const href = (await result.getAttribute("href")) ?? "";
      if (languageOf(new URL(href, origin).pathname).tag !== language.tag) {
        fail(`Searching for "${word}" on ${language.prefix} led to ${href}, a page in another language`);
      }
      const count = (await tab.locator(".pagefind-ui__message").first().innerText()).replace(word, "").replace(/\p{Nd}+/gu, "");
      const clear = await tab.locator(".pagefind-ui__search-clear").first().innerText();
      searchWords.set(language.tag, { count: count.trim(), clear: clear.trim() });
    } catch {
      fail(`Searching for "${word}" on ${language.prefix} found nothing`);
    }
  }, { fresh: true });
  const englishSearch = pagefindEnglish();
  for (const [tag, words] of searchWords) {
    if (tag === SOURCE_LANGUAGE) continue;
    if (englishSearch.counts.has(words.count) || words.clear === englishSearch.clear) {
      fail(`Search on /${segmentOf(tag)}/ shows its result count or clear button in English ("${words.count}", "${words.clear}")`);
    }
  }

  // What's new stays English in every language (docs/docs-site.md, "Languages"):
  // each language's page shows the English notes, marked English, under
  // Starlight's notice, in that language, that the page is not translated yet.
  await page.goto(`${origin}/whats-new/`, { waitUntil: "load" });
  const notes = await page.locator("main .sl-markdown-content").innerText();
  await sideBySide(
    LANGUAGES.filter(({ tag }) => tag !== SOURCE_LANGUAGE),
    async (tab, language) => {
      const path = `${language.prefix}whats-new/`;
      await tab.goto(origin + path, { waitUntil: "load" });
      if ((await tab.locator("main .sl-markdown-content").innerText()) !== notes) {
        fail(`${path} does not show What's new's English notes`);
      }
      const notesLanguage = await tab
        .locator("main .sl-markdown-content")
        .evaluate((notes) => notes.closest("[lang]")?.getAttribute("lang"));
      if (notesLanguage !== SOURCE_LANGUAGE) fail(`${path} marks its English notes as ${notesLanguage}`);
      const notice = tab.locator("main .fallback-notice");
      const marked = (await notice.count()) === 1 ? await notice.evaluate((element) => [element.lang, element.dir]) : [];
      if (marked[0] !== language.tag || marked[1] !== textDirection(language.tag)) {
        fail(`${path} does not mark its notice as ${language.tag}, ${textDirection(language.tag)}: ${marked.join(", ")}`);
      }
      const words = (await notice.first().textContent())?.trim() ?? "";
      if (!words || words === starlightEnglish["i18n.untranslatedContent"]) {
        fail(`${path} does not say, in its language, that the page is not translated yet: "${words}"`);
      }
    },
  );

  if ((await context.cookies()).length > 0) fail("The site stored a cookie");
  await context.close();

  // Light follows the visitor's system, and so does dark.
  for (const [scheme, theme] of [
    ["dark", "dark"],
    ["light", "light"],
  ]) {
    const themed = await siteOnlyContext({
      colorScheme: scheme,
      viewport: { width: 1280, height: 800 },
    });
    const view = await themed.newPage();
    await view.goto(`${origin}/`, { waitUntil: "load" });
    await view.evaluate(() => document.fonts.ready);
    const drawn = await view.evaluate(() => {
      const probe = (name) => {
        const element = document.createElement("span");
        element.style.color = `var(${name})`;
        document.body.append(element);
        const color = getComputedStyle(element).color;
        element.remove();
        return color;
      };
      const wordmark = document.querySelector("header .wordmark");
      return {
        theme: document.documentElement.dataset.theme,
        wordmark: wordmark ? getComputedStyle(wordmark).color : null,
        weight: wordmark ? getComputedStyle(wordmark).fontWeight : null,
        text: probe("--fg-1"),
        accent: probe("--accent"),
      };
    });
    if (drawn.theme !== theme) {
      fail(`A visitor whose system asks for ${scheme} sees the ${drawn.theme} theme, not ${theme}`);
    }
    if (drawn.wordmark !== drawn.text || drawn.wordmark === drawn.accent || drawn.weight !== "500") {
      fail(
        `In ${theme}, the wordmark is drawn ${drawn.wordmark} at weight ${drawn.weight}, not the text color ${drawn.text} at 500`,
      );
    }
    if (process.env.SCREENSHOTS) {
      await view.screenshot({ path: join(process.env.SCREENSHOTS, `docs-home-${theme}.png`) });
      await view.goto(`${origin}/install/`, { waitUntil: "load" });
      await view.evaluate(() => document.fonts.ready);
      await view.screenshot({ path: join(process.env.SCREENSHOTS, `docs-install-${theme}.png`) });
      await view.goto(`${origin}/first-launch/`, { waitUntil: "load" });
      await view.evaluate(() => document.fonts.ready);
      await view.screenshot({ path: join(process.env.SCREENSHOTS, `docs-first-launch-${theme}.png`) });
    }
    await themed.close();
  }
} finally {
  await browser.close();
  server?.close();
}

if (failures.length > 0) {
  console.error(`The docs site check failed:\n${failures.map((f) => `- ${f}`).join("\n")}`);
  process.exit(1);
}
console.log(
  `The docs site check passed at ${origin}: ${pages.length} pages, every request to the site itself.`,
);

import { expect, type FrameLocator, type Locator, type Page, test } from "@playwright/test";
import { card, catalog, decide, envelope, open, option, phone, share } from "./helpers";
import { SHARE_TEST } from "./server";

/**
 * The page a shared link opens, as the captain asked on INF-14427: the card drawn as the app draws it, working at a
 * phone's and a desktop's width, votes on its options and buttons, and notes on its words, parts and picture places.
 */

const evidence = process.env.SHARE_PAGE_EVIDENCE;

async function picture(page: Page, name: string): Promise<void> {
  if (evidence)
    await page.screenshot({
      path: `${evidence}/${test.info().project.name}-${name}.png`,
      fullPage: false,
    });
}

test("a saved plan card draws whole, with its questions and buttons", async ({ page }) => {
  const plan = envelope(0);
  const shared = await share(plan);
  const frame = await open(page, shared.url);
  await expect(page.getByRole("heading", { level: 1, name: plan.title })).toBeVisible();
  await expect(page.getByText("Shared by Sam")).toBeVisible();
  // Its words, a tradeoff chart's option and a question's option, drawn by the app's own card sheet.
  await expect(frame.getByText("1. How often does the list pick a new book?")).toBeAttached();
  await expect(frame.locator('input[type="radio"][name="pace"]').first()).toBeAttached();
  await expect(page.getByRole("heading", { name: "What would you do?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve and build" })).toBeVisible();
  await expect(page.getByText("Sam decides. Votes and notes only inform.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Report this page" })).toBeVisible();
  // Before anyone writes, the card has no notes, as a card in the app has no thread before its first message.
  await expect(card(page).locator(".notes-column")).toBeHidden();
  await picture(page, "plan");
});

test("every typeface the page names loads under its own policy", async ({ page }) => {
  // The card drawn as the app draws it: the page's own letters, Cyrillic among them, come in the app's typefaces.
  // A typeface the build carries as a data: address is refused by the page's font-src 'self' and falls back.
  await open(page, (await share(envelope(0))).url);
  const refused = await page.evaluate(async () => {
    const faces = [...document.fonts];
    const results = await Promise.allSettled(faces.map((face) => face.load()));
    return faces
      .filter((_, index) => results[index]?.status === "rejected")
      .map((face) => `${face.family} ${face.style} ${face.unicodeRange}`);
  });
  expect(refused).toEqual([]);
});

test("a vote counts at once, shows the split only after voting, and can be taken back", async ({
  page,
}) => {
  const plan = envelope(0);
  const shared = await share(plan);
  const frame = await open(page, shared.url);
  const monthly = await option(frame, "pace", "monthly");
  await expect(frame.locator("[data-inf-vote-under]").first()).toHaveText("No votes yet.");
  await monthly.click();
  // The bot check passes in the stand-in, and the vote lands.
  await expect(frame.locator("[data-inf-vote-mine]")).toHaveCount(1);
  await expect(frame.locator("[data-inf-vote-count]").first()).toBeVisible();
  // Names stay on the page: the line in the card's frame never says who.
  await expect(frame.locator("[data-inf-vote-under]").first()).toContainText("Your vote counts.");
  await picture(page, "voted");
  // Say why starts a note on the question itself.
  await frame.getByRole("button", { name: "Say why" }).first().click();
  await expect(page.locator(".anchor")).toContainText(
    "1. How often does the list pick a new book?",
  );
  await frame.getByRole("button", { name: "Take it back" }).click();
  await expect(frame.locator("[data-inf-vote-mine]")).toHaveCount(0);
  await expect(frame.locator("[data-inf-vote-count]")).toHaveCount(0);
  // A press on the card's button is a vote too, never an action.
  await page.getByRole("button", { name: "Approve and build" }).click();
  await expect(page.getByRole("button", { name: /Approve and build/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator(".card-foot .under")).toContainText("Counted as Guest 1.");
});

test("a note on selected words shows in the notes and lights its words", async ({ page }) => {
  const decision = envelope(1);
  const shared = await share(decision);
  const frame = await open(page, shared.url);
  const words = frame.getByText("I recommend drawing without the card's scripts.", {
    exact: false,
  });
  // A person drags across the paragraph's first line; the frame reports the selection once the pointer lifts.
  const box = await words.boundingBox();
  if (!box) throw new Error("The paragraph is not drawn");
  await page.mouse.move(box.x + 2, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(box.width - 2, 260), box.y + 8, { steps: 8 });
  await page.mouse.up();
  // The frame reports the selection; the page offers Copy and Annotate under it, as the app does.
  await page.getByRole("button", { name: "Annotate" }).click();
  const shown = card(page);
  await expect(shown.locator(".anchor")).toContainText("recommend drawing without");
  await page.getByPlaceholder("Your name (optional)").fill("Ada");
  await page
    .getByPlaceholder("Your note. Everyone with the link sees it.")
    .fill("Agreed: words matter more than motion.");
  await page.getByRole("button", { name: "Post" }).click();
  const note = shown.locator(".note").first();
  await expect(note).toContainText("Agreed: words matter more than motion.");
  await expect(note).toContainText("Ada (name not checked)");
  await expect(note.locator(".at")).toContainText("recommend drawing without");
  // The viewer's own note shows them the notes: beside the card on a desktop, in its body's place on a phone.
  await expect(shown.locator(".notes-column")).toBeVisible();
  if (phone(page))
    await expect(shown.getByRole("button", { name: "Notes · 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  await picture(page, "note");
  // A flat reply under it, and the writer may delete it.
  await note.getByRole("button", { name: "Reply" }).click();
  await page
    .getByPlaceholder("Your note. Everyone with the link sees it.")
    .fill("And phones still open it.");
  await page.getByRole("button", { name: "Post" }).click();
  await expect(shown.locator(".note.reply")).toContainText("And phones still open it.");
  await note.getByRole("button", { name: "Delete" }).click();
  await expect(shown.locator(".note")).toHaveCount(0);
});

test("pointing at a part starts a note on it", async ({ page }) => {
  const shared = await share(envelope(1));
  const frame = await open(page, shared.url);
  await card(page).getByRole("button", { name: "Point at" }).click();
  await frame.getByText("In Safari's engine, WebKit", { exact: false }).click();
  await expect(page.locator(".anchor")).toContainText("In Safari's engine, WebKit");
  await page.getByPlaceholder("Your note. Everyone with the link sees it.").fill("Which iPhones?");
  await page.getByRole("button", { name: "Post" }).click();
  await expect(page.locator(".note .at")).toContainText("In Safari's engine");
});

/**
 * INF-15957, a fault found while making the note box a reply field: a part's quote is one line above the field, and a
 * long one ran the field and Post off the page's right edge.
 */
test("a long part's quote keeps the note box inside the card", async ({ page }) => {
  const shared = await share(envelope(1));
  const frame = await open(page, shared.url);
  const shown = card(page);
  await shown.getByRole("button", { name: "Point at" }).click();
  await frame.getByText("In Safari's engine, WebKit", { exact: false }).click();
  await expect(shown.locator(".anchor")).toContainText("In Safari's engine, WebKit");
  const right = async (part: Locator) => {
    const box = await part.boundingBox();
    if (!box) throw new Error("A part of the card is not drawn");
    return box.x + box.width;
  };
  const column = await right(shown);
  expect(await right(shown.getByRole("textbox", { name: "Your note" }))).toBeLessThanOrEqual(
    column,
  );
  expect(await right(shown.getByRole("button", { name: "Post" }))).toBeLessThanOrEqual(column);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
});

test("a picture's place takes a note", async ({ page }) => {
  const shared = await share(envelope(1));
  const frame = await open(page, shared.url);
  await frame.locator("figure svg").first().click();
  const viewer = page.locator("dialog.viewer");
  await expect(viewer).toBeVisible();
  const box = await viewer.locator("img").boundingBox();
  if (!box) throw new Error("The picture viewer drew no picture");
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + 60, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator(".anchor")).toContainText("A place in:");
  await page
    .getByPlaceholder("Your note. Everyone with the link sees it.")
    .fill("This row is the problem.");
  await page.getByRole("button", { name: "Post" }).click();
  await expect(page.locator(".note .at")).toContainText("A place in:");
});

test("a link in the card asks first and shows its whole address", async ({ page }) => {
  const card = {
    ...envelope(1),
    html: '<p>Read <a href="https://example.com/a/long/path?with=query&and=more">the source</a>.</p>',
  };
  const shared = await share(card);
  const frame = await open(page, shared.url);
  const opened = page
    .context()
    .waitForEvent("page", { timeout: 1_000 })
    .catch(() => undefined);
  await frame.getByRole("link", { name: "the source" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Open this address?");
  await expect(dialog.locator(".address")).toHaveText(
    "https://example.com/a/long/path?with=query&and=more",
  );
  // Nothing opened before the person said so.
  expect(await opened).toBeUndefined();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});

/**
 * INF-15032: the page opens a stranger's link "never one on the viewer's own computer" (INF-14511), so an https
 * address on loopback is refused as plain http is, by name and by number, with no Open and no window.
 */
test("a link to the viewer's own computer is refused over https too", async ({ context, page }) => {
  const words = catalog("en");
  const addresses = [
    `https://localhost:${SHARE_TEST.collectorPort}/office-hours`,
    `https://127.0.0.1:${SHARE_TEST.collectorPort}/office-hours`,
    `https://[::1]:${SHARE_TEST.collectorPort}/office-hours`,
  ];
  const shared = await share({
    ...envelope(1),
    html: addresses
      .map((href, at) => `<p>See <a href="${href}">Office hours ${at + 1}</a>.</p>`)
      .join(""),
  });
  const frame = await open(page, shared.url);
  const opened: string[] = [];
  context.on("page", (other) => opened.push(other.url()));
  for (const [at, href] of addresses.entries()) {
    await frame.getByRole("link", { name: `Office hours ${at + 1}` }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator(".address")).toHaveText(href);
    if (at === 0) await picture(page, "link-own-computer");
    await expect(dialog.getByRole("heading")).toHaveText(words("shareLinkRefusedHeading"));
    await expect(dialog).toContainText(words("shareLinkOwnRefusedSaid"));
    await expect(
      dialog.getByRole("button", { name: words("shareOpenLink"), exact: true }),
    ).toHaveCount(0);
    await dialog.getByRole("button", { name: words("shareCancel") }).click();
    await expect(dialog).toBeHidden();
  }
  await expect(page).toHaveURL(shared.url);
  expect(opened).toEqual([]);
});

/** The page's address carries the link's key, so the site's window gets neither the page as opener nor its address. */
test("Made with Infinitary opens the website in a new window", async ({ context, page }) => {
  await context.route("https://getinfinitary.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Infinitary</title>" }),
  );
  const shared = await share(envelope(1));
  await open(page, shared.url);
  const made = page.locator("footer").getByRole("link", { name: catalog("en")("shareMadeWith") });
  const opens: ((link: Locator) => Promise<void>)[] = [
    (link) => link.click(),
    async (link) => {
      await link.focus();
      await page.keyboard.press("Enter");
    },
  ];
  for (const press of opens) {
    const opened = context.waitForEvent("page");
    await press(made);
    const site = await opened;
    await expect(site).toHaveURL("https://getinfinitary.com/");
    expect(await site.evaluate(() => [window.opener, document.referrer])).toEqual([null, ""]);
    await site.close();
  }
  await expect(page).toHaveURL(shared.url);
});

test("a note's words stay words, whatever they hold", async ({ page }) => {
  const shared = await share(envelope(1));
  await open(page, shared.url);
  const hostile = `<img src=x onerror="document.title='owned'"><script>document.title='owned'</script>`;
  await page.getByPlaceholder("Your name (optional)").fill(`<b>Mallory</b>`);
  await page.getByPlaceholder("Your note. Everyone with the link sees it.").fill(hostile);
  await page.getByRole("button", { name: "Post" }).click();
  const note = page.locator(".note").first();
  await expect(note.locator(".words")).toHaveText(hostile);
  await expect(note).toContainText("<b>Mallory</b> (name not checked)");
  await expect(note.locator("img, script")).toHaveCount(0);
  await expect(note.locator("b")).toHaveText("<b>Mallory</b> (name not checked)");
  expect(await page.title()).not.toBe("owned");
});

type Drawn = { left: number; right: number; top: number; bottom: number };

/** Where each piece of an element's words is drawn, from the characters of its first match in them. */
async function drawn<K extends string>(
  where: Locator,
  pieces: Record<K, string>,
): Promise<Record<K, Drawn>> {
  const boxes = await where.evaluate(
    (element, pieces: Record<string, string>) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const texts: Text[] = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node as Text);
      const words = texts.map((text) => text.data).join("");
      // A start at a text's very end would add that text's empty, zero-width box to the piece's.
      const at = (index: number, end: boolean): [Text, number] => {
        let rest = index;
        for (const text of texts) {
          if (end ? rest <= text.data.length : rest < text.data.length) return [text, rest];
          rest -= text.data.length;
        }
        throw new Error(`${index} is past "${words}"`);
      };
      const found: Record<string, Drawn> = {};
      for (const [key, piece] of Object.entries(pieces)) {
        const start = words.indexOf(piece);
        if (start < 0) throw new Error(`"${piece}" is not in "${words}"`);
        const range = document.createRange();
        range.setStart(...at(start, false));
        range.setEnd(...at(start + piece.length, true));
        const { left, right, top, bottom } = range.getBoundingClientRect();
        found[key] = { left, right, top, bottom };
      }
      return found;
    },
    pieces as Record<string, string>,
  );
  return boxes as Record<K, Drawn>;
}

/**
 * Where `later` is drawn against `first` in words read left to right: after it on its line, on a later line, or
 * before it.
 */
function reading(first: Drawn, later: Drawn): "after" | "on a later line" | "before" {
  if (later.top >= first.bottom - 1) return "on a later line";
  return later.top > first.top - 1 && later.left >= first.right - 1 ? "after" : "before";
}

/**
 * INF-15133: a name typed with a right-to-left override (U+202E) turned its whole line around, so the
 * "(name not checked)" a viewer relies on read backwards, before the name. An isolate's end (U+2069) or a paragraph
 * separator (U+2029) in a name would end the isolate the page draws it in, and let an override after it out.
 */
for (const [holding, typed, drawnAs] of [
  ["a right-to-left override", "\u202Eana<b>x</b>", "ana<b>x</b>"],
  ["an isolate's end before an override", "Ana\u2069\u202E", "Ana"],
  ["a paragraph separator before an override", "Ana\u2029\u202E", "Ana"],
] as const)
  test(`a typed name holding ${holding} reads in order, its mark after it`, async ({ page }) => {
    const shared = await share(envelope(1));
    await open(page, shared.url);
    await page.getByPlaceholder("Your name (optional)").fill(typed);
    await page.getByPlaceholder("Your note. Everyone with the link sees it.").fill("Seen.");
    await page.getByRole("button", { name: "Post" }).click();
    const who = page.locator(".note header b");
    await expect(who).toContainText("checked)");
    // The mark may wrap at the notes column's width: read in order, its first word follows the name and its last word follows
    // its first.
    const at = await drawn(who, { name: drawnAs, open: "(name", close: "checked)" });
    expect(["after", "on a later line"]).toContain(reading(at.name, at.open));
    expect(["after", "on a later line"]).toContain(reading(at.open, at.close));
    await expect(who).toHaveText(`${drawnAs} (name not checked)`);
  });

/**
 * INF-15133's "draws in its own isolate": a name keeps its own direction wherever the page names it, and the words
 * beside it keep theirs. Read right to left, the Hebrew "Sarah K." ends at its left, so its full stop is drawn left
 * of its letters.
 */
test("a typed name draws in its own direction wherever the page names it", async ({ page }) => {
  const letters = "\u05e9\u05e8\u05d4";
  const name = `${letters} \u05db.`;
  const shared = await share({ ...envelope(1), author: name });
  await open(page, shared.url);
  await page.getByPlaceholder("Your name (optional)").fill(name);
  await page.getByPlaceholder("Your note. Everyone with the link sees it.").fill("Seen.");
  await page.getByRole("button", { name: "Post" }).click();
  const top = page.locator(".top p");
  await expect(top).toContainText(name);
  const atTop = await drawn(top, { letters, stop: ".", name });
  expect(atTop.stop.right).toBeLessThanOrEqual(atTop.letters.left + 1);
  for (const [where, next] of [
    [page.locator(".foot p").first(), "decides"],
    [page.locator(".note header b"), "(name"],
  ] as const) {
    await expect(where).toContainText(name);
    // The name and the word after it come from one reading: the posted note can land between two readings and move
    // the page's foot, so their places would disagree.
    const at = await drawn(where, { letters, stop: ".", name, after: next });
    expect(at.stop.right).toBeLessThanOrEqual(at.letters.left + 1);
    expect(["after", "on a later line"]).toContain(reading(at.name, at.after));
  }
});

/** The goal's "Words come from the app's catalog in every language": Arabic reads right to left, Japanese left to right. */
for (const [language, direction] of [
  ["ar", "rtl"],
  ["ja", "ltr"],
] as const) {
  test(`the page speaks ${language} and reads ${direction}`, async ({ browser }) => {
    const words = catalog(language);
    const context = await browser.newContext({ locale: language });
    const page = await context.newPage();
    const shared = await share(envelope(0));
    await open(page, shared.url);
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await expect(page.locator("html")).toHaveAttribute("dir", direction);
    await expect(page.getByRole("button", { name: words("shareReport") })).toBeVisible();
    await picture(page, `words-${language}`);
    await context.close();
  });
}

/** The captain's "responsive so work well on both desktop and mobile browsers": nothing runs off the side at 390 px. */
test("nothing runs off the side of a phone's width, even a long unbroken word", async ({
  page,
}) => {
  test.skip(!phone(page), "a phone's width");
  const card = {
    ...envelope(0),
    title: `A title with ${"averylongunbrokenword".repeat(6)} in it`,
  };
  const shared = await share(card);
  await open(page, shared.url);
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBe(0);
});

/** Whether a frame shows no backdrop of its own: a blank patch inside its right edge matches the page beside it. */
async function seamless(page: Page, frame: string): Promise<boolean> {
  const box = await page.locator(frame).boundingBox();
  if (!box) throw new Error(`${frame} has no box`);
  const patch = (x: number) =>
    page.screenshot({
      clip: { x: Math.round(x), y: Math.round(box.y) + 2, width: 4, height: 4 },
    });
  const inside = await patch(box.x + box.width - 8);
  return inside.equals(await patch(box.x + box.width + 4));
}

/** The page follows the viewer's light or dark setting, as the app follows its own. */
test("the page and its card follow the viewer's light or dark setting", async ({ page }) => {
  const shared = await share(envelope(0));
  const brightness = async () =>
    page.evaluate(() => {
      const [r = 0, g = 0, b = 0] = (
        getComputedStyle(document.body).backgroundColor.match(/\d+(\.\d+)?/g) ?? []
      ).map(Number);
      return (r + g + b) / 3;
    });
  await page.emulateMedia({ colorScheme: "light" });
  const frame = await open(page, shared.url);
  expect(await brightness()).toBeGreaterThan(200);
  expect(await seamless(page, ".card-body iframe")).toBe(true);
  const lightText = await frame.locator("body").evaluate((body) => getComputedStyle(body).color);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(brightness).toBeLessThan(60);
  await expect
    .poll(() => frame.locator("body").evaluate((body) => getComputedStyle(body).color))
    .not.toBe(lightText);
  await expect.poll(() => seamless(page, ".card-body iframe")).toBe(true);
  await picture(page, "dark");
});

/** Finding F28: the bot check's frame shows only the check, with no block or border of its own in the dialog. */
for (const colorScheme of ["light", "dark"] as const)
  test(`the bot check sits in its dialog with no backdrop in ${colorScheme}`, async ({ page }) => {
    // Turnstile's script draws a 300 by 65 frame in the line it is given; this one asks and never answers.
    await page.context().route("**/turnstile-stand-in.js", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `window.turnstile = { render: function (el) { el.innerHTML = '<iframe style="width: 300px; height: 65px; border: 0; visibility: hidden"></iframe>'; return "w"; } };`,
      }),
    );
    const shared = await share(envelope(0));
    await page.emulateMedia({ colorScheme });
    const frame = await open(page, shared.url);
    await (await option(frame, "pace", "monthly")).click();
    const check = page.frameLocator(".verify .widget");
    await expect(check.locator("#widget iframe")).toBeAttached();
    const box = await page.locator(".verify .widget").boundingBox();
    expect([box?.width, box?.height]).toEqual([300, 65]);
    expect(await check.locator("html").evaluate((html) => html.scrollHeight)).toBe(65);
    expect(await seamless(page, ".verify .widget")).toBe(true);
  });

/** Finding F7: a check that fails says so, and the vote it was for is not drawn as counted. */
test("a failed bot check says so and counts nothing", async ({ page }) => {
  await page.context().route("**/turnstile-stand-in.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.turnstile = { render: function (el, o) { setTimeout(function () { o["error-callback"](); }, 50); return "w"; }, remove: function () {} };`,
    }),
  );
  const shared = await share(envelope(0));
  const frame = await open(page, shared.url);
  await (await option(frame, "pace", "monthly")).click();
  await expect(page.locator(".toast")).toHaveText(catalog("en")("shareVerifyFailed"));
  await expect(frame.locator("[data-inf-vote-mine]")).toHaveCount(0);
});

/** Finding F13: a note the service refuses keeps its words in the box, so nothing typed is lost. */
test("a note the service refuses keeps its words and says why", async ({ page }) => {
  await page.routeWebSocket(/\/v1\/links\/.*\/live/, (socket) => {
    const service = socket.connectToServer();
    socket.onMessage((message) => {
      if (JSON.parse(String(message)).t === "note")
        socket.send(JSON.stringify({ t: "error", error: "notes-full", for: "note" }));
      else service.send(message);
    });
    service.onMessage((message) => socket.send(message));
  });
  const shared = await share(envelope(1));
  await open(page, shared.url);
  const box = page.getByPlaceholder("Your note. Everyone with the link sees it.");
  await box.fill("Words I would not want to type twice.");
  await page.getByRole("button", { name: "Post" }).click();
  await expect(page.locator(".toast")).toHaveText(catalog("en")("shareNotesFull"));
  await expect(box).toHaveValue("Words I would not want to type twice.");
  await expect(page.locator(".note")).toHaveCount(0);
});

/** Finding F4: deciding closes voting, never the notes; they stay open until the link ends. */
test("after the author decides, notes and replies still post", async ({ page }) => {
  const shared = await share(envelope(0));
  await open(page, shared.url);
  await decide(shared);
  await expect(page.locator(".banner")).toContainText("Voting is closed.");
  const shown = card(page);
  const box = page.getByPlaceholder("Your note. Everyone with the link sees it.");
  await box.fill("Noted for next month.");
  await page.getByRole("button", { name: "Post" }).click();
  const note = shown.locator(".note").first();
  await expect(note).toContainText("Noted for next month.");
  await note.getByRole("button", { name: "Reply" }).click();
  await box.fill("Same here.");
  await page.getByRole("button", { name: "Post" }).click();
  await expect(shown.locator(".note.reply")).toContainText("Same here.");
});

/**
 * INF-15957, the captain's ask: the note box "should be made similar to how a card reply works there for
 * familiarity". As the app's reply field, it is one line at rest and grows a line at a time to five, then scrolls;
 * Enter posts and Shift+Enter adds a line; Post lights once there are words, and the caret stays in the field.
 */
test("the note box works as a card's reply field does", async ({ page }) => {
  const shared = await share(envelope(1));
  await open(page, shared.url);
  const shown = card(page);
  const field = shown.getByRole("textbox", { name: "Your note" });
  const post = shown.getByRole("button", { name: "Post" });
  const height = () => fieldHeight(field);
  // Post with nothing typed puts the caret in the field and posts nothing.
  await expect(post).not.toHaveAttribute("data-lit");
  await post.click();
  await expect(field).toBeFocused();
  const rest = await height();
  await field.pressSequentially("Which iPhones?");
  await expect(post).toHaveAttribute("data-lit");
  expect(await height()).toBe(rest);
  await page.keyboard.press("Shift+Enter");
  await field.pressSequentially("And iPads?");
  const two = await height();
  expect(two).toBeGreaterThan(rest);
  for (const line of ["Three", "Four", "Five"]) {
    await page.keyboard.press("Shift+Enter");
    await field.pressSequentially(line);
  }
  const five = await height();
  expect(five).toBeGreaterThan(two);
  for (const line of ["Six", "Seven"]) {
    await page.keyboard.press("Shift+Enter");
    await field.pressSequentially(line);
  }
  expect(await height()).toBe(five);
  expect(await field.evaluate((box) => box.scrollHeight > box.clientHeight)).toBe(true);
  await picture(page, "note-box-lines");
  await page.keyboard.press("Enter");
  const note = shown.locator(".note").first();
  // textContent, not toHaveText, which would read each line break as a space.
  await expect(note.locator(".words")).toHaveJSProperty(
    "textContent",
    "Which iPhones?\nAnd iPads?\nThree\nFour\nFive\nSix\nSeven",
  );
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await expect(post).not.toHaveAttribute("data-lit");
  expect(await height()).toBe(rest);
});

/**
 * INF-15957: Enter posts, so an Enter pressed again before the service takes the note must not post it twice. The
 * service's echo of the note is held until the second press, so the words are still in the box when it lands.
 */
test("a second Enter before the service takes a note posts it once", async ({ page }) => {
  let sent = 0;
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.routeWebSocket(/\/v1\/links\/.*\/live/, (socket) => {
    const service = socket.connectToServer();
    socket.onMessage((message) => {
      if (JSON.parse(String(message)).t === "note") sent++;
      service.send(message);
    });
    service.onMessage((message) => {
      if (JSON.parse(String(message)).t === "note") void held.then(() => socket.send(message));
      else socket.send(message);
    });
  });
  const shared = await share(envelope(1));
  await open(page, shared.url);
  const shown = card(page);
  const field = shown.getByRole("textbox", { name: "Your note" });
  await field.fill("Once is enough.");
  await field.press("Enter");
  await expect.poll(() => sent).toBe(1);
  await field.press("Enter");
  release();
  await expect(shown.locator(".note")).toHaveCount(1);
  await expect(field).toHaveValue("");
  expect(sent).toBe(1);
});

/**
 * INF-15957: on a touch screen the box answers as the phone apps' reply field does, since an on-screen keyboard has
 * no Shift+Return: Return adds a line, Post sends, and Post shows no ⏎. Firefox emulates no touch screen.
 */
test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("Return adds a line and Post posts", async ({ page, browserName }) => {
    test.skip(browserName === "firefox", "Firefox has no mobile emulation");
    const shared = await share(envelope(1));
    await open(page, shared.url);
    const shown = card(page);
    const field = shown.getByRole("textbox", { name: "Your note" });
    await field.pressSequentially("Which iPhones?");
    await page.keyboard.press("Enter");
    await field.pressSequentially("And iPads?");
    await expect(field).toHaveValue("Which iPhones?\nAnd iPads?");
    await expect(shown.locator(".note")).toHaveCount(0);
    const post = shown.getByRole("button", { name: "Post" });
    // ⏎ beside Post says Return posts, which it does not here.
    await expect(post.locator(".key")).toBeHidden();
    await post.tap();
    await expect(shown.locator(".note .words")).toHaveJSProperty(
      "textContent",
      "Which iPhones?\nAnd iPads?",
    );
  });

  /**
   * INF-15957, a fault found while moving the note box into the card: on a phone the pill cut its placeholder, which
   * says everyone with the link sees a note, mid-word. An empty box is as tall as its placeholder's words, which a
   * phone's larger touch type lays out on two lines at 390 px once the page's own font has loaded. Here the font
   * lands after the box is drawn, as on a slow network, and WebKit announces no loadingdone for it.
   */
  test("an empty note box shows its whole placeholder", async ({ page, browserName }) => {
    test.skip(browserName === "firefox", "Firefox has no mobile emulation");
    let landFonts!: () => void;
    const fontsHeld = new Promise<void>((resolve) => {
      landFonts = resolve;
    });
    await page.route(/\/assets\/[^/]+\.woff2$/, async (route) => {
      await fontsHeld;
      await route.continue();
    });
    await page.setViewportSize({ width: 390, height: 844 });
    // WebKit holds the page's load, which opening waits for, until its fonts land.
    const opened = open(page, (await share(envelope(1))).url);
    const field = card(page).getByRole("textbox", { name: "Your note" });
    await expect(field).toBeVisible();
    // A whole frame after the box is laid out, its first draw, in the fallback type, is done.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    landFonts();
    await opened;
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const height = () => fieldHeight(field);
    const resting = await height();
    await field.fill("Seen.");
    const oneLine = await height();
    await field.fill("Your note. Everyone with the link sees it.");
    expect(await height()).toBe(resting);
    expect(resting).toBeGreaterThan(oneLine);
    await field.fill("");
    expect(await height()).toBe(resting);
  });
});

/**
 * The note box's laid-out height, read from its own box rather than its rectangle on screen: Firefox's rectangle reads
 * a few millionths of a pixel apart once the box moves, as it does when a phone's card turns to its notes on a post.
 */
async function fieldHeight(field: Locator): Promise<number> {
  return field.evaluate((box) => Number.parseFloat(getComputedStyle(box).height));
}

/** Where a part of the page is drawn; a part that is not drawn fails the test. */
async function drawnBox(
  part: Locator,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await part.boundingBox();
  if (!box) throw new Error("A part of the page is not drawn");
  return box;
}

/**
 * Drags across a paragraph's words in the card's frame, from the first letter to the last, as a person selects
 * them; the whole paragraph when no words are named.
 */
async function selectInCard(
  page: Page,
  frame: FrameLocator,
  paragraph: string,
  words?: string,
): Promise<void> {
  const ends = await frame
    .locator("p", { hasText: paragraph })
    .first()
    .evaluate((p, words) => {
      const text = p.firstChild as Text;
      const chosen = words ?? text.data;
      const start = text.data.indexOf(chosen);
      const letter = (at: number) => {
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + 1);
        return range.getBoundingClientRect();
      };
      const first = letter(start);
      const last = letter(start + chosen.length - 1);
      return {
        from: { x: first.left + 1, y: (first.top + first.bottom) / 2 },
        to: { x: last.right - 1, y: (last.top + last.bottom) / 2 },
      };
    }, words);
  const box = await drawnBox(page.locator(".card-body iframe"));
  await page.mouse.move(box.x + ends.from.x, box.y + ends.from.y);
  await page.mouse.down();
  await page.mouse.move(box.x + ends.to.x, box.y + ends.to.y, { steps: 8 });
  await page.mouse.up();
}

/**
 * INF-15957: the captain's reply on the first version, "the "point at" entry point is also different", puts Point at
 * in the card's head; their pick among the foot's designs, "Ballot, then note", lays out the foot under the card's
 * body: the card's buttons as a ballot's rows, the note box under them, then the name and Post at the row's end. Once
 * this browser voted, each row shows its count and a bar as long as its share of the votes.
 */
test("the card's foot is a ballot, then the note box, and Point at sits in its head", async ({
  page,
}) => {
  await open(page, (await share(envelope(0))).url);
  const shown = card(page);
  const foot = shown.locator(".card-foot");
  const cardBody = await drawnBox(shown.locator(".card-body"));
  const choice = foot.getByRole("button", { name: "Approve and build" });
  const row = await drawnBox(choice);
  const field = await drawnBox(foot.getByRole("textbox", { name: "Your note" }));
  const name = await drawnBox(foot.getByRole("textbox", { name: "Your name", exact: true }));
  const post = await drawnBox(foot.getByRole("button", { name: "Post" }));
  expect(row.y).toBeGreaterThanOrEqual(cardBody.y + cardBody.height - 1);
  expect(row.width).toBeCloseTo(field.width, 0);
  expect(field.y).toBeGreaterThanOrEqual(row.y + row.height - 1);
  expect(post.y).toBeGreaterThanOrEqual(field.y + field.height - 1);
  expect(post.x + post.width).toBeCloseTo(field.x + field.width, 0);
  expect(name.x + name.width).toBeLessThanOrEqual(post.x);
  await picture(page, "card-foot");
  const bar = (button: Locator) =>
    button.evaluate((made) => parseFloat(getComputedStyle(made, "::before").width));
  expect(await bar(choice)).toBe(0);
  await choice.click();
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  // One vote, this browser's: its row holds the whole share, and every other row none.
  await expect(choice.locator(".count")).toHaveText("1");
  await expect.poll(() => bar(choice)).toBeCloseTo((await drawnBox(choice)).width - 2, 0);
  const others = foot.locator(".choice[aria-pressed=false]");
  await expect(others.first().locator(".count")).toHaveText("0");
  expect(await bar(others.first())).toBe(0);
  const point = shown.locator(".card-head").getByRole("button", { name: "Point at" });
  await expect(point).toHaveAttribute("aria-pressed", "false");
  await point.click();
  await expect(point).toHaveAttribute("aria-pressed", "true");
  await point.click();
  await expect(point).toHaveAttribute("aria-pressed", "false");
});

/**
 * INF-15957, the captain's ask to make the page's notes work as the app's: selected words offer Copy and Annotate
 * under them, as on a card in the app. Copy puts the words on the clipboard and reads Copied for a moment; the words
 * stay selected, so Annotate still starts a note on them.
 */
test("selected words offer Copy and Annotate, as on a card in the app", async ({ page }) => {
  await page.addInitScript(() => {
    const copied: string[] = [];
    Object.defineProperty(window, "copiedWords", { value: copied });
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (words: string) => void copied.push(words) },
    });
  });
  const frame = await open(page, (await share(envelope(1))).url);
  const words = "I recommend drawing without the card's scripts.";
  await selectInCard(page, frame, words, words);
  const copy = page.getByRole("button", { name: "Copy", exact: true });
  await expect(copy).toBeVisible();
  await picture(page, "copy-annotate");
  await copy.click();
  await expect(page.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { copiedWords: string[] }).copiedWords),
  ).toEqual([words]);
  await expect(copy).toBeVisible();
  await page.getByRole("button", { name: "Annotate" }).click();
  await expect(page.locator(".anchor")).toContainText(words);
  await expect(page.getByRole("textbox", { name: "Your note" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Annotate" })).toBeHidden();
});

/**
 * INF-15957: the card's frame sends at most 240 characters of selected words, so Copy is offered only for words the
 * page has whole, and Annotate still starts a note on a longer selection.
 */
test("Copy is left off for selected words longer than the card sends", async ({ page }) => {
  const frame = await open(page, (await share(envelope(1))).url);
  await selectInCard(page, frame, "I recommend drawing without the card's scripts.");
  const annotate = page.getByRole("button", { name: "Annotate" });
  await expect(annotate).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy", exact: true })).toBeHidden();
  await annotate.click();
  await expect(page.locator(".anchor")).toContainText(
    "I recommend drawing without the card's scripts.",
  );
});

/**
 * INF-15957, the captain's ask to unify the page with the app: once a card has notes they sit beside it in the same
 * box, as a card's thread does, with the note box and the card's buttons under them. Collapse puts the box back in
 * the card's foot with the newest note above it, from the keyboard too, and a new note opens the notes again.
 */
test("notes sit beside the card as its thread and fold back into it", async ({ browser, page }) => {
  test.skip(phone(page), "a desktop's width");
  const shared = await share(envelope(0));
  await open(page, shared.url);
  const shown = card(page);
  const field = shown.getByRole("textbox", { name: "Your note" });
  const column = shown.locator(".notes-column");
  await expect(column).toBeHidden();
  await field.fill("Monthly gives time to read.");
  await field.press("Enter");
  await expect(column.locator(".note")).toContainText("Monthly gives time to read.");
  const whole = await drawnBox(shown);
  const cardBody = await drawnBox(shown.locator(".card-body"));
  const beside = await drawnBox(column);
  expect(beside.x).toBeGreaterThanOrEqual(cardBody.x + cardBody.width - 1);
  expect(beside.x + beside.width).toBeLessThanOrEqual(whole.x + whole.width + 1);
  await expect(column.getByRole("textbox", { name: "Your note" })).toBeFocused();
  await expect(column.getByRole("button", { name: "Approve and build" })).toBeVisible();
  await expect(shown.locator(".card-foot")).toBeHidden();
  await picture(page, "notes-beside");
  await column.getByRole("button", { name: "Collapse notes" }).click();
  await expect(column).toBeHidden();
  const latest = shown.getByRole("button", { name: "Show notes, 1 note" });
  await expect(latest).toContainText("Monthly gives time to read.");
  await expect(latest).toBeFocused();
  await expect(
    shown.locator(".card-foot").getByRole("textbox", { name: "Your note" }),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(column).toBeVisible();
  await expect(column.getByRole("button", { name: "Collapse notes" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(column).toBeHidden();
  const other = await browser.newContext();
  const second = await other.newPage();
  await open(second, shared.url);
  await second.getByRole("textbox", { name: "Your note" }).fill("Weekly is too fast.");
  await second.getByRole("button", { name: "Post" }).click();
  await expect(column).toBeVisible();
  await expect(column.locator(".note").last()).toContainText("Weekly is too fast.");
  await expect(shown.locator(".latest")).toBeHidden();
  await other.close();
});

/**
 * INF-15957: a phone's width leaves no room beside the card, so, as a card's thread does on a narrow screen in the
 * app, the card's head switches its body for its notes in place, and the note box stays at the card's foot. Someone
 * else's note never takes the card away from the person reading it.
 */
test("on a phone the card's head switches between the card and its notes", async ({
  browser,
  page,
}) => {
  test.skip(!phone(page), "a phone's width");
  const shared = await share(envelope(1));
  await open(page, shared.url);
  const shown = card(page);
  const cardSwitch = shown.getByRole("button", { name: "Card", exact: true });
  await expect(cardSwitch).toBeHidden();
  const other = await browser.newContext();
  const second = await other.newPage();
  await open(second, shared.url);
  await second.getByRole("textbox", { name: "Your note" }).fill("Which iPhones?");
  await second.getByRole("button", { name: "Post" }).click();
  const notesSwitch = shown.getByRole("button", { name: "Notes · 1" });
  await expect(notesSwitch).toHaveAttribute("aria-pressed", "false");
  await expect(cardSwitch).toHaveAttribute("aria-pressed", "true");
  await expect(shown.locator(".card-body")).toBeVisible();
  await notesSwitch.click();
  await expect(shown.locator(".card-body")).toBeHidden();
  await expect(shown.locator(".notes-column .note")).toContainText("Which iPhones?");
  await expect(
    shown.locator(".card-foot").getByRole("textbox", { name: "Your note" }),
  ).toBeVisible();
  await picture(page, "notes-in-place");
  // Point at picks the card's words, so it turns the card back to them.
  await shown.getByRole("button", { name: "Point at" }).click();
  await expect(shown.locator(".card-body")).toBeVisible();
  await expect(cardSwitch).toHaveAttribute("aria-pressed", "true");
  await other.close();
});

/**
 * INF-15957: in the app a card's button carries its field's words with the choice. Here a button is a vote, so its
 * press votes and posts the box's words as a note.
 */
test("a press on the card's button carries the box's words as a note", async ({ page }) => {
  await open(page, (await share(envelope(0))).url);
  const field = page.getByRole("textbox", { name: "Your note" });
  await field.fill("Ship it this week.");
  await page.getByRole("button", { name: "Approve and build" }).click();
  await expect(page.getByRole("button", { name: /Approve and build/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator(".note .words")).toHaveText("Ship it this week.");
  await expect(field).toHaveValue("");
});

/** Finding F12 and AGENTS.md's "Every feature works from the keyboard": a picture's place is marked with keys alone. */
test("a picture's place can be marked from the keyboard", async ({ page }) => {
  const shared = await share(envelope(1));
  const frame = await open(page, shared.url);
  await frame.locator("figure svg").first().click();
  const viewer = page.locator("dialog.viewer");
  await expect(viewer).toBeVisible();
  await viewer.getByRole("application").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.locator(".anchor")).toContainText("A place in:");
});

/**
 * Finding F6: one question with more options than the vote script draws keeps its first 64, and every other question
 * on the card still votes.
 */
test("a question with too many options leaves the rest of the card voting", async ({ page }) => {
  const many = Array.from({ length: 65 }, (_, n) => `<option value="o${n}">Book ${n}</option>`);
  const card = {
    ...envelope(0),
    html: `<fieldset><legend>Which book first?</legend><select name="book"><option value="">Choose</option>${many.join("")}</select></fieldset>
<fieldset><legend>How often?</legend><label><input type="radio" name="pace" value="monthly"> Monthly</label><label><input type="radio" name="pace" value="weekly"> Weekly</label></fieldset>`,
  };
  const shared = await share(card);
  const frame = await open(page, shared.url);
  await frame.locator('label:has(input[value="weekly"])').click();
  await expect(frame.locator("[data-inf-vote-mine]")).toHaveCount(1);
  // The select is drawn as a list of its first 64 options, which vote as rows do.
  await expect(frame.locator("[data-inf-vote-option]")).toHaveCount(64);
  await frame.locator('[data-inf-vote-option="o3"]').click();
  await expect(frame.locator("[data-inf-vote-mine]")).toHaveCount(2);
});

test("a question asked as a select inside a label shows only its buttons", async ({ page }) => {
  const card = {
    ...envelope(0),
    html: `<label>Where does the list live? <select name="place"><option value="wiki">The wiki</option><option value="board">The team's board</option></select></label>`,
  };
  const shared = await share(card);
  const frame = await open(page, shared.url);
  await expect(frame.locator('[data-inf-vote-option="board"]')).toBeVisible();
  // A picked option in a select that still showed would count no vote, so the buttons must be its only way in.
  await expect(frame.locator('select[name="place"]')).toBeHidden();
  await frame.locator('[data-inf-vote-option="board"]').click();
  await expect(frame.locator("[data-inf-vote-mine]")).toHaveCount(1);
});

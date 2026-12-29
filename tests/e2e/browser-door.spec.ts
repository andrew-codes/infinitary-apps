import { generateKeyPairSync, sign } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium, expect, test } from "@playwright/test";
import { BROWSER_CHALLENGE_PATH, BROWSER_UPGRADE_QUERY, browserProofText } from "@shared/browsers";
import { NOTE_COMMENT_LABEL, POINT_AT, queuedNotesWords } from "@shared/cardNotes";
import { CONNECTION_PATH } from "@shared/connection";
import * as m from "@shared/i18n/messages.generated";
import WebSocket from "ws";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { cardLibraryUrl } from "../../src/shared/cardPictures";
import { chromiumLaunchOptions } from "../helpers/browserChromiumTemp";
import { ADDING_ENGINE, HARBOUR_LIBRARY, keptLibraryName } from "../helpers/cardLibraryFixture";
import { claimedPort } from "../helpers/claimedPort";
import { scratchDir } from "../helpers/scratchDirs";
import { seedCardMediaDirectory } from "./cardFixtures";
import { openDevices } from "./deviceFixtures";
import { dictationCap } from "./dictation";
import { cardBody, cardBodyElement } from "./frames";
import { launchApp } from "./launch";
import { encodePng } from "./pictureFixtures";
import { pastePictures, promptInput } from "./prompt";
import { readSavedData } from "./savedData";
import { cardReply, shownCard, shownEntry } from "./stack";
import { focusOn, pressKey } from "./windowKeys";

/**
 * The browser door (docs/browser-door.md), from the approved plan for
 * opening the first mate in a browser: Control from a web browser in Settings -> Devices
 * makes a one-use link; a Chromium that opens it on this computer pairs,
 * shows the first mate's window, answers a card with a note pointed at in it
 * and a picture, as the app does, and runs a card's own
 * script, with the library and engine it names, and loads its picture from a frame the door serves it, and it
 * offers no dictation and its Settings leaves out what only the desktop
 * program does, and a card's code that asks for the microphone is refused with
 * nothing asked (docs/browser-door.md, "What stays with the app"); Remove cuts it off at
 * once; another origin, an unpaired key and a removed key are each refused
 * before any frame; and a page still holding a removed browser's key says it
 * is not paired. Settings is driven by keys (docs/keyboard.md).
 */

const TITLE = "Choose the harbour for Friday";
const SCRIPTED = "Read the tide table";
const NOTE = "Only if the crane is free";
const PICTURE_TASK = "tide-task";
const LIBRARY = keptLibraryName(PICTURE_TASK, HARBOUR_LIBRARY, "js");
const ENGINE = keptLibraryName(PICTURE_TASK, ADDING_ENGINE, "bin");
const PICTURE = `${PICTURE_TASK}-${"d".repeat(32)}.png`;

/** A card's own code that asks for the microphone on a press, and writes how the ask ended. */
const LISTENER = `<button id="listen" type="button">Start microphone</button><p id="heard"></p><script>document.getElementById("listen").addEventListener("click", function () { var say = function (words) { document.getElementById("heard").textContent = words; }; navigator.mediaDevices.getUserMedia({ audio: true }).then(function () { say("microphone on"); }, function (error) { say("refused: " + error.name); }); });</script>`;

/** What the door answers an upgrade, before any frame: the status, or "open" when it let the socket in. */
function upgrade(port: number, query: URLSearchParams, origin: string): Promise<number | "open"> {
  return new Promise((resolve) => {
    const socket = new WebSocket(`ws://localhost:${port}${CONNECTION_PATH}?${query}`, {
      headers: { Origin: origin },
    });
    socket.on("open", () => {
      socket.close();
      resolve("open");
    });
    socket.on("unexpected-response", (_request, response) => resolve(response.statusCode ?? 0));
    socket.on("error", () => resolve(0));
  });
}

async function challenge(
  port: number,
  origin: string,
): Promise<{ status: number; nonce?: string }> {
  const answer = await fetch(`http://localhost:${port}${BROWSER_CHALLENGE_PATH}`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: "{}",
  });
  const body = answer.ok ? ((await answer.json()) as { nonce: string }) : undefined;
  return { status: answer.status, ...(body ? { nonce: body.nonce } : {}) };
}

test("a browser on this computer pairs with a one-use link, answers a card, and Remove cuts it off", async () => {
  const userDataDir = scratchDir("infinitary-browser-door-");
  const db = openDatabase(userDataDir);
  new CardStore(db).upsert({
    id: "harbour-choice",
    title: TITLE,
    author: "firstmate",
    meta: "firstmate",
    priority: 50,
    body: "<p>The east harbour has room on Friday; the west one is full until Sunday.</p>",
    status: "ready",
    createdAt: Date.now(),
    actions: [
      { id: "east", label: "Take the east harbour", default: true },
      { id: "wait", label: "Wait for the west one" },
    ],
  });
  // The captain's choice on the review (2026-12-22): a card's own script runs in a browser too,
  // from a frame the door serves under that browser's key.
  new CardStore(db).upsert({
    id: "tide-table",
    title: SCRIPTED,
    author: "firstmate",
    meta: "firstmate",
    priority: 40,
    body: `<p role="status">waiting</p><img src="app-frame://images/${PICTURE}" alt="The tide table"><script src="${cardLibraryUrl(LIBRARY.slice(0, -3), "js")}"></script><script type="application/octet-stream" id="engine" src="${cardLibraryUrl(ENGINE.slice(0, -4), "bin")}"></script><script>inf.bytes(document.getElementById("engine").getAttribute("src")).then(Harbour.start).then(function (engine) { document.querySelector("[role=status]").textContent = "ran, 2 + 3 = " + engine.add(2, 3); });</script>${LISTENER}`,
    status: "ready",
    createdAt: Date.now(),
    actions: [{ id: "done", label: "Done", default: true }],
  });
  db.close();
  // The home's own copies of the card's picture, library and engine, where the card picture host keeps them.
  const kept = seedCardMediaDirectory(userDataDir, PICTURE_TASK);
  writeFileSync(join(kept, LIBRARY), HARBOUR_LIBRARY);
  writeFileSync(join(kept, ENGINE), ADDING_ENGINE);
  writeFileSync(
    join(kept, PICTURE),
    encodePng(48, 24, (x) => (x < 24 ? [40, 120, 200] : [230, 200, 60])),
  );
  const port = await claimedPort();
  const origin = `http://localhost:${port}`;
  // A model to talk to closes the first-run gate, so the message box is enabled and its hint is
  // the one dictation decides, not the gate's.
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: { INFINITARY_BROWSER_DOOR_PORT: String(port) },
  });
  let browser: Browser | undefined;
  try {
    const { page } = launched;
    // Nothing is paired and no link is open: the door is not listening.
    await expect(fetch(`${origin}/`)).rejects.toThrow();

    await openDevices(page);
    const add = page.locator('[data-device-add="browser"]');
    await add.scrollIntoViewIfNeeded();
    await pressKey(add, "Enter");
    const link = page.locator("[data-browser-panel] [data-browser-link]").first();
    await expect(link).toHaveText(new RegExp(`^${origin}/pair#`));
    const pairing = (await link.textContent()) ?? "";

    browser = await chromium.launch(chromiumLaunchOptions({}));
    const tab = await browser.newPage();
    const pageErrors: string[] = [];
    tab.on("pageerror", (error) => pageErrors.push(error.message));
    await tab.goto(pairing);
    // The window, drawn in the browser, shows the first mate's card.
    await expect(shownCard(tab, TITLE)).toBeVisible({ timeout: 30_000 });
    // The link is spent: the address no longer carries its code.
    expect(new URL(tab.url()).hash).toBe("");
    // Settings lists the browser, open now.
    const row = page.locator("[data-browser-row]");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(m.devicesBrowserConnected());

    // The approved plan gives a browser the desktop window itself: a card there offers Point at, and
    // a choice carries the note and a picture (the review's browser-page-reads-as-older-first-mate).
    await tab.getByRole("button", { name: new RegExp(`^${POINT_AT}`) }).click();
    // e2e-frame-actions: native -- the tab is a browser's own page, never the hidden test window, and a real press in a card it draws is what this proves
    await cardBody(tab, TITLE).getByText("The east harbour has room on Friday").click();
    const comment = tab.getByRole("textbox", { name: NOTE_COMMENT_LABEL });
    await comment.fill(NOTE);
    await comment.press("Enter");
    await expect(tab.getByText(queuedNotesWords(1), { exact: true })).toBeVisible();
    await pastePictures(cardReply(tab).field, [{ name: "harbour.png" }]);
    await expect(cardReply(tab).pictures).toHaveCount(1);
    // Focus coming back from a card's page must raise no error.
    expect(pageErrors).toEqual([]);
    // With a note waiting, the choices are drawn beside the reply, outside the card's own region.
    await shownEntry(tab)
      .getByRole("button", { name: "Take the east harbour", exact: true })
      .click();
    await expect
      .poll(() =>
        readSavedData(userDataDir, (saved) =>
          saved.prepare("SELECT chosen_action FROM cards WHERE id = ?").get("harbour-choice"),
        ),
      )
      .toEqual({ chosen_action: "east" });
    const carried = await tab.evaluate(
      async () => (await window.infinitary.cards.past("harbour-choice"))?.carried,
    );
    expect(carried?.notes?.map((note) => note.comment)).toEqual([NOTE]);
    expect(carried?.pictures).toHaveLength(1);

    // The next card carries its own script, a library and an engine: mounted at the door under this browser's key, they run.
    await expect(shownCard(tab, SCRIPTED)).toBeVisible();
    await expect(cardBodyElement(tab, SCRIPTED)).toHaveAttribute(
      "src",
      new RegExp(`^${origin}/frame/[A-Za-z0-9_-]{32}/card-[0-9a-f-]{36}/$`),
    );
    await expect(cardBody(tab, SCRIPTED).getByRole("status")).toHaveText("ran, 2 + 3 = 5", {
      timeout: 20_000,
    });
    // Its picture loads from the door under the same key (the review's frame-pictures-journey).
    const picture = cardBody(tab, SCRIPTED).getByRole("img", { name: "The tide table" });
    await expect(picture).toHaveAttribute(
      "src",
      new RegExp(`^${origin}/frame/[A-Za-z0-9_-]{32}/images/${PICTURE}$`),
    );
    await expect
      .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBe(48);
    // Its code asks for the microphone, and hears the website's own refusal: the window in a
    // browser offers no card a device, so it draws no question that an Allow could not keep.
    // e2e-frame-actions: native -- a website's microphone ask follows a real press, and the tab is a browser's own page
    await cardBody(tab, SCRIPTED).getByRole("button", { name: "Start microphone" }).click();
    await expect(cardBody(tab, SCRIPTED).locator("#heard")).toHaveText("refused: NotAllowedError");
    await expect(tab.locator("[data-card-capture]")).toHaveCount(0);

    // The main window offers no dictation in a browser: the page says no recognizer runs here, so
    // the message box's hint never names the dictation key. The window decides from two reads it
    // makes as it opens, the recognizer's place and the dictation choice, which the page answers
    // as off. The same reads asked again come back after the window's own, and a frame after that
    // the hint is drawn from both. The box is focused first: while it is not, the Vim keys' hint
    // names the key that returns to it instead, whatever dictation does.
    await tab.evaluate(async () => {
      await window.infinitary.voice.recognizer();
      await window.infinitary.settings.getDictation();
    });
    await focusOn(promptInput(tab));
    await tab.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))),
    );
    await expect(promptInput(tab)).toHaveAttribute("placeholder", /.+/);
    expect(await promptInput(tab).getAttribute("placeholder")).not.toContain(dictationCap());

    // Settings in the browser leaves out what only the desktop program does: no dictation, Dock,
    // update or Start at login of its own, which the first mate's computer leads, and no overlay key.
    await tab.getByRole("button", { name: "Settings", exact: true }).click();
    await tab.getByRole("tab", { name: "General", exact: true }).click();
    await expect(tab.locator('[data-setting="home-update"]')).toBeVisible();
    for (const own of ["dictation", "show-in-dock", "version"])
      await expect(tab.locator(`[data-setting="${own}"]`)).toHaveCount(0);
    // The one Start at login row is the first mate's computer's own.
    await expect(tab.locator('[data-setting="start-at-login"]')).toHaveCount(1);
    await tab.getByRole("tab", { name: "Keyboard", exact: true }).click();
    await expect(tab.locator('[data-setting="keyboard-preset"]')).toBeVisible();
    await expect(tab.locator('[data-setting="keyboard-card-overlay"]')).toHaveCount(0);

    // Another origin is refused before any frame, at the challenge and at the upgrade.
    expect((await challenge(port, "https://evil.example")).status).toBe(403);
    const foreign = await challenge(port, origin);
    expect(foreign.status).toBe(200);
    const browserId = (await row.getAttribute("data-browser-row")) ?? "";
    expect(
      await upgrade(
        port,
        new URLSearchParams({
          [BROWSER_UPGRADE_QUERY.browser]: browserId,
          [BROWSER_UPGRADE_QUERY.nonce]: foreign.nonce ?? "",
          [BROWSER_UPGRADE_QUERY.proof]: "",
        }),
        "https://evil.example",
      ),
    ).toBe(403);

    // A key the computer never paired, signing a real challenge, is refused.
    const stranger = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const asked = await challenge(port, origin);
    const proof = sign("sha256", Buffer.from(browserProofText(origin, asked.nonce ?? ""), "utf8"), {
      key: stranger.privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    expect(
      await upgrade(
        port,
        new URLSearchParams({
          [BROWSER_UPGRADE_QUERY.browser]: "browser-00000000-0000-4000-8000-000000000000",
          [BROWSER_UPGRADE_QUERY.nonce]: asked.nonce ?? "",
          [BROWSER_UPGRADE_QUERY.proof]: proof,
        }),
        origin,
      ),
    ).toBe(401);

    // The browser's own kept key, held by the test before Remove, to sign with once it is removed.
    await tab.evaluate(
      () =>
        new Promise<void>((done, fail) => {
          const opened = indexedDB.open("infinitary-browser", 1);
          opened.onsuccess = () => {
            const read = opened.result.transaction("keys").objectStore("keys").get("door");
            read.onsuccess = () => {
              Object.assign(window, { heldKey: read.result });
              done();
            };
            read.onerror = () => fail(read.error);
          };
          opened.onerror = () => fail(opened.error);
        }),
    );

    // A second link keeps the door open once the only paired browser is gone.
    await pressKey(add, "Enter");
    const copy = page.locator("[data-browser-panel] [data-browser-copy-line] button").first();
    await expect(copy).toBeFocused();

    // Remove, from the list's one Tab stop: the browser's tab is cut at once and says so, and
    // focus goes to the open link, since the button is off while it is open.
    // The row's one button is Remove; its accessible name also names the browser it removes.
    const removeButton = row.getByRole("button");
    await expect(removeButton).toHaveText(m.devicesBrowserRemove());
    await pressKey(removeButton, "Enter");
    await expect(page.locator("[data-browser-row]")).toHaveCount(0);
    await expect(tab.getByText(m.devicesBrowserPageRemoved())).toBeVisible();
    await expect(copy).toBeFocused();

    // The removed key, signing a fresh challenge of the door's own origin, is refused.
    const fresh = await challenge(port, origin);
    const removedProof = await tab.evaluate(
      async ({ text }) => {
        const held = (window as unknown as { heldKey: { keys: CryptoKeyPair } }).heldKey;
        const signature = await crypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" },
          held.keys.privateKey,
          new TextEncoder().encode(text),
        );
        let letters = "";
        for (const byte of new Uint8Array(signature)) letters += String.fromCharCode(byte);
        return btoa(letters).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
      },
      { text: browserProofText(origin, fresh.nonce ?? "") },
    );
    expect(
      await upgrade(
        port,
        new URLSearchParams({
          [BROWSER_UPGRADE_QUERY.browser]: browserId,
          [BROWSER_UPGRADE_QUERY.nonce]: fresh.nonce ?? "",
          [BROWSER_UPGRADE_QUERY.proof]: removedProof,
        }),
        origin,
      ),
    ).toBe(401);
    // A tab closed before Remove still holds the key: put it back, and the reopened page
    // hears the browser is not paired and says so, rather than retrying.
    await tab.evaluate(
      () =>
        new Promise<void>((done, fail) => {
          const opened = indexedDB.open("infinitary-browser", 1);
          opened.onsuccess = () => {
            const kept = opened.result
              .transaction("keys", "readwrite")
              .objectStore("keys")
              .put((window as unknown as { heldKey: unknown }).heldKey, "door");
            kept.onsuccess = () => done();
            kept.onerror = () => fail(kept.error);
          };
          opened.onerror = () => fail(opened.error);
        }),
    );
    await tab.reload();
    await expect(tab.getByText(m.devicesBrowserPageNotPaired())).toBeVisible();
  } finally {
    await browser?.close();
    await launched.close();
  }
});

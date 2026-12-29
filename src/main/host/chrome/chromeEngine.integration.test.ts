import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer as createSecureServer } from "node:https";
import { join } from "node:path";
import { BrowserViews } from "@core/browser/browserViews";
import { HIDDEN_PAGE_WORDS } from "@core/browser/crewmateCommands";
import { decidePageRequest, headersOf } from "@core/browser/destinations";
import { TaskBrowsers } from "@core/browser/taskBrowsers";
import {
  FORM_RESEND,
  type HostAskKind,
  type HostBrowserOpen,
  type HostBrowserPage,
  type HostDialogAnswer,
  type HostPageDialog,
} from "@core/host";
import { createOrgTelemetry } from "@core/usageReport/createOrgTelemetry";
import { type BrowserRules, NO_BROWSER_RULES } from "@shared/browserRules";
import type { TaskBrowserFrame } from "@shared/taskBrowser";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  APP,
  CLIPBOARD_CASES,
  captainPress,
  chrome,
  displaylessLinux,
  engine,
  guarded,
  local,
  openedPorts,
  opening,
  other,
  PUBLIC_ADDRESS,
  PUBLIC_NAME,
  press,
  secondPages,
  seen,
  serveChromeEngineSite,
  site,
  targetNamed,
  textOf,
  UNCLAIMED,
  until,
} from "../../../../tests/helpers/chromeEngineSite";
import { customApiCaFixture } from "../../../../tests/helpers/customApiCaFixture";
import { jpegSize } from "../../../../tests/helpers/jpegSize";
import {
  closeCollectors,
  collector,
  managedSettings,
  records,
} from "../../../../tests/helpers/otlpCollector";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { workComputerBrowsers } from "../../../../tests/helpers/workComputerBrowsers";
import { chromeMajor } from "./chromeEngine";

/**
 * Google Chrome as the task browser's second engine (docs/task-browser.md,
 * "Google Chrome as a second engine"; INF-4585's plan, piece 2), driven for
 * real: the Chrome installed on this computer, a local site, and the
 * browser's own connection guard. Each case is a promise the plan makes of
 * the engine. A computer without Chrome has nothing to drive, so the file
 * is a probe and its cases say so rather than pass. The person's own browser
 * is in chromeEngine.ownBrowser.integration.test.ts, and how Chrome starts
 * and what its profiles leave in chromeEngine.profiles.integration.test.ts.
 */

// Each case starts its own Chrome (docs/test-cohorts.md budget).
vi.setConfig({ testTimeout: 15_000 });

serveChromeEngineSite();

describe.skipIf(!chrome)("Google Chrome as the task browser's second engine", () => {
  it("opens a page in this computer's Chrome that sites see as Google Chrome, not automation", async () => {
    const { open } = await opening();
    const dir = scratchDir("chrome-capture-");
    const running = engine(dir);
    const page = await running.open(open);
    expect(page.engine).toMatchObject({ kind: "chrome" });
    expect(chromeMajor(`Chrome/${(page.engine as { version: string }).version}`)).toBeGreaterThan(
      0,
    );
    expect(await page.load(local("/facts"))).toEqual({ ok: true, status: 200 });
    const facts = JSON.parse(await until(() => textOf(page, "webdriver")));
    expect(facts.webdriver).toBe(false);
    expect(facts.brands).toContain("Google Chrome");
    expect(facts.ua).not.toMatch(/Electron|Headless|infinitary/i);
    // The page is sized, not Chrome's window, whose own bars take room of their own.
    expect({ width: facts.width, height: facts.height }).toEqual({ width: 1280, height: 800 });
    const reading = running.pages()[0];
    expect(await reading?.shown()).toBe(false);
    const picture = await page.capture({ fullPage: false });
    expect(picture).toMatchObject({ width: 1280, height: 800 });
    expect(await reading?.shown()).toBe(false);
    page.close();
    await running.stop();
    expect(existsSync(join(dir, "downloads"))).toBe(false);
  });

  // INF-9921's approved plan, approach stop-flashes: on Linux a picture
  // never brings Chrome's minimized window onto the screen, which it did
  // for every picture before; Mac and Windows never did.
  it("takes every picture of a long page without bringing its window onto the screen", async () => {
    const { open } = await opening();
    const running = engine();
    const page = await running.open(open);
    await page.load(local("/long"));
    const reading = running.pages()[0];
    if (!reading) throw new Error("no page");
    await reading.evaluate("window.scrollTo(0, 3000)");
    let pictured = false;
    let shown = 0;
    const watching = (async () => {
      while (!pictured) {
        if (await reading.shown()) shown += 1;
      }
    })();
    const view = await page.capture({ fullPage: false });
    const whole = await page.capture({ fullPage: true });
    // After the whole page, the page is back at its own size and scroll.
    const after = await reading.evaluate("JSON.stringify([innerWidth, innerHeight, scrollY])");
    const green = await page.capture({ fullPage: false, target: await targetNamed(page, "Green") });
    pictured = true;
    await watching;
    expect(shown).toBe(0);
    expect(view).toMatchObject({ width: 1280, height: 800 });
    // The page is taller than the whole-page cap of 8,000 rows.
    expect(whole).toMatchObject({ width: 1280, height: 8000 });
    expect(JSON.parse(String(after))).toEqual([1280, 800, 3000]);
    // Its first row is the page's red top, as Chrome itself reads the picture.
    const top = await reading.evaluate(
      `new Promise((done) => { const image = new Image(); image.onload = () => { const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height; const context = canvas.getContext("2d"); context.drawImage(image, 0, 0); done(Array.from(context.getImageData(640, 0, 1, 1).data).join(",")); }; image.src = "data:image/png;base64,${Buffer.from(whole?.png ?? []).toString("base64")}"; })`,
    );
    expect(top).toBe("229,72,77,255");
    expect(green).toMatchObject({ width: 300, height: 120 });
    page.close();
  });

  // #390: a watched page made larger, as a maximized view makes it, kept
  // its pictures at the size the stream was first asked at, because Chrome
  // refuses a second stream while one runs; the view drew it small and a
  // press on it landed short of its place.
  it("streams a watched page's pictures at its new size once it is made larger", async () => {
    const { open } = await opening();
    const page = await engine().open(open);
    await page.load(local("/ticking"));
    const frames: { label: string; drawn: string }[] = [];
    const stop = page.watch((frame) => {
      const drawn = jpegSize(Buffer.from(frame.data, "base64"));
      frames.push({
        label: `${frame.width}x${frame.height}`,
        drawn: drawn ? `${drawn.width}x${drawn.height}` : "",
      });
    });
    await until(() => frames.some((frame) => frame.drawn === "1280x800") || undefined);
    await page.resize({ width: 1866, height: 681 });
    await until(() => frames.some((frame) => frame.drawn === "1866x681") || undefined);
    const last = frames.at(-1);
    stop();
    expect(last).toEqual({ label: "1866x681", drawn: "1866x681" });
    page.close();
  });

  // Outside request #1382's approved plan, part 1: a resting page gives a small
  // view one picture at two pixels per point, "with no resize seen by the page".
  // Its lab lost half the resizes sent beside a still. Linux and Windows take no still.
  it.runIf(process.platform === "darwin")(
    "takes a sharp still the page sees nothing of, and loses no resize or picture beside one",
    async () => {
      const { open } = await opening();
      const running = engine();
      const page = await running.open(open);
      await page.load(local("/rests"));
      const reading = running.pages()[0];
      const streamed = new Set<string>();
      let last = "";
      let lastSize = "";
      const stop = page.watch((frame) => {
        lastSize = `${frame.width}x${frame.height}`;
        streamed.add(lastSize);
        last = frame.data;
      });
      await until(() => last || undefined);
      const resting = last;
      const sizeOf = (still: string | undefined) => jpegSize(Buffer.from(still ?? "", "base64"));
      for (let taken = 0; taken < 5; taken += 1)
        expect(sizeOf(await page.still())).toEqual({ width: 2560, height: 1600 });
      const said = "JSON.stringify([resizes, ratios.length, innerWidth, innerHeight])";
      expect(await reading?.evaluate(said)).toBe("[0,1,1280,800]");
      expect([...streamed]).toEqual(["1280x800"]);
      for (let round = 0; round < 10; round += 1) {
        const size = round % 2 ? { width: 1280, height: 800 } : { width: 390, height: 640 };
        await Promise.all([page.still(), page.resize(size)]);
        expect(await reading?.evaluate("innerWidth")).toBe(size.width);
        await until(() => lastSize === `${size.width}x${size.height}` || undefined);
      }
      const [picture] = await Promise.all([page.capture({ fullPage: false }), page.still()]);
      expect(picture).toMatchObject({ width: 1280, height: 800 });
      await until(() => last === resting || undefined);
      // No still reached the stream at its own size, and the stream goes on after one beside a crewmate's picture.
      expect([...streamed].sort()).toEqual(["1280x800", "390x640"]);
      // A change drawn as a still begins reaches the stream too, whose last picture is the page now.
      const painted = (color: string) =>
        reading?.evaluate(`void (document.body.style.background = "${color}")`);
      await painted("blue");
      const blue = await until(() => (last !== resting ? last : undefined));
      await painted("red");
      const red = await until(() => (last !== blue ? last : undefined));
      await painted("blue");
      await until(() => last === blue || undefined);
      await painted("red");
      await page.still();
      await until(() => last === red || undefined);
      stop();
      page.close();
    },
  );

  // The review of the same plan's part 1: an input beside a still was lost, by
  // measure in Chrome every one sent 20 ms into it, on the page as in a frame.
  it.skipIf(process.platform !== "darwin")(
    "loses no press, click or key beside a still, on the page or in another site's frame",
    async () => {
      const { open } = await opening();
      const running = engine();
      const page = await running.open(open);
      await page.load(local("/signs-in"));
      await until(() => targetNamed(page, "Your vault password").catch(() => undefined));
      const reading = running.pages()[0];
      await reading?.evaluate(
        "window.heard = []; for (const type of ['mousedown', 'mouseup', 'keydown']) addEventListener(type, (event) => { heard.push([type, event.key ?? [event.clientX, event.clientY].join()].join(' ')); }, true); void 0",
      );
      const pointer = (type: "move" | "down" | "up", x: number, y: number) =>
        page.input({
          kind: "pointer",
          type,
          x,
          y,
          button: type === "move" ? "none" : "left",
          clickCount: type === "move" ? 0 : 1,
          modifiers: 0,
        });
      const beside = async (intoIt: number, send: () => Promise<unknown>) => {
        const still = page.still();
        await new Promise((resolve) => setTimeout(resolve, intoIt));
        await send();
        expect(jpegSize(Buffer.from((await still) ?? "", "base64"))).toEqual({
          width: 2560,
          height: 1600,
        });
      };
      for (const intoIt of [0, 5, 20, 40]) {
        for (let round = 0; round < 5; round += 1) {
          await reading?.evaluate("void (heard.length = 0)");
          await beside(intoIt, async () => {
            // Sent together, as a quick press is: the release never overtakes its press.
            await Promise.all([
              pointer("move", 700, 500),
              pointer("down", 700, 500),
              pointer("up", 700, 500),
            ]);
          });
          await beside(intoIt, () => page.click({ x: 640, y: 420 }));
          await beside(intoIt, () => page.press("Escape"));
          // A still that begins while the button is held.
          await pointer("down", 710, 510);
          await beside(intoIt, () => pointer("up", 710, 510));
          expect(JSON.parse(String(await reading?.evaluate("JSON.stringify(heard)")))).toEqual([
            "mousedown 700,500",
            "mouseup 700,500",
            "mousedown 640,420",
            "mouseup 640,420",
            "keydown Escape",
            "mousedown 710,510",
            "mouseup 710,510",
          ]);
          expect(await page.field()).toBeNull();
          await beside(intoIt, async () => {
            await pointer("move", 130, 140);
            await pointer("down", 130, 140);
            await pointer("up", 130, 140);
          });
          expect((await page.field())?.kind).toBe("password");
        }
      }
      page.close();
    },
    60_000,
  );

  // The same plan: "Never its value, name or label", also in a frame from another site.
  it("names the focused field by its kind and box alone, inside another site's frame and a closed shadow root", async () => {
    const { open } = await opening();
    const running = engine();
    const page = await running.open(open);
    await page.load(local("/signs-in"));
    expect(await page.field()).toBeNull();
    await page.focus(
      await until(() => targetNamed(page, "Your vault password").catch(() => undefined)),
    );
    await page.insertText("hunter2");
    expect(await page.field()).toEqual({
      kind: "password",
      box: { x: 30, y: 120, width: 200, height: 40 },
    });
    await page.load(local("/fields"));
    const reading = running.pages()[0];
    await reading?.evaluate("shut.querySelector('input').focus()");
    expect(await page.field()).toMatchObject({ kind: "email" });
    await until(() => reading?.evaluate("Boolean(frames[0]?.document.getElementById('code'))"));
    await reading?.evaluate("frames[0].document.getElementById('code').focus()");
    expect(await page.field()).toMatchObject({ kind: "code" });
    await reading?.evaluate("document.getElementById('note').focus()");
    expect(await page.field()).toMatchObject({ kind: "multiline" });
    await reading?.evaluate("document.activeElement.blur()");
    expect(await page.field()).toBeNull();
    page.close();
  });

  it("types and clicks with real input, and asks the core about every request", async () => {
    const { open, recorded } = await opening();
    const page = await engine().open(open);
    await page.load(local("/"));
    await page.focus(await targetNamed(page, "Name", "textbox"));
    await page.insertText("Ada");
    await press(page, "Go");
    expect(await until(() => textOf(page, "hi Ada"))).toBe("hi Ada");
    seen.length = 0;
    await page.load(local("/picture"));
    await until(() => seen.some((hit) => hit.path === "/allowed.png") || undefined);
    expect(seen.map((hit) => hit.path)).not.toContain("/refused.png");
    expect(recorded.blocked).toContain(local("/refused.png"));
    expect(await page.load(local("/refused-page"))).toEqual({
      ok: false,
      code: "ERR_BLOCKED_BY_CLIENT",
    });
    page.close();
  });

  it("asks the core about the requests of a frame inside a frame from other sites, and of its worker", async () => {
    const { open, recorded } = await opening();
    const page = await engine().open(open);
    seen.length = 0;
    await page.load(`http://${PUBLIC_NAME}:${site.port}/nest-top`);
    await until(
      () =>
        (recorded.blocked.includes(local("/refused-nested")) &&
          recorded.blocked.includes(local("/refused-worker"))) ||
        undefined,
    );
    expect(seen.map((hit) => hit.path)).toContain("/nest-inner");
    expect(seen.map((hit) => hit.path)).not.toContain("/refused-nested");
    expect(seen.map((hit) => hit.path)).not.toContain("/refused-worker");
    page.close();
  });

  // Intent: a large upload in a task's Chrome never freezes the app (INF-17844's
  // ask), which it did while each event about it was decoded with the whole
  // body in it. Only the installed Chrome can say where it puts a body, so a
  // version that moves it fails here.
  it("never decodes the body of an upload or of a form a page sends", async () => {
    const { open } = await opening();
    const running = engine();
    const page = await running.open(open);
    await page.load(local("/"));
    seen.length = 0;
    const parse = vi.spyOn(JSON, "parse");
    onTestFinished(() => parse.mockRestore());
    const reading = running.pages()[0];
    const size = 2 * 1024 * 1024;
    await reading?.evaluate(
      `fetch("/uploaded", { method: "PUT", body: "a".repeat(${size}) }).then(() => {
        const form = Object.assign(document.createElement("form"), { method: "post", action: "/sent" });
        form.append(Object.assign(document.createElement("input"), { type: "hidden", name: "a", value: "a".repeat(${size}) }));
        document.body.append(form);
        setTimeout(() => form.submit());
      })`,
    );
    await until(() => page.url().endsWith("/sent") || undefined);
    expect(seen.map((each) => [each.path, Number(each.headers?.["content-length"])])).toEqual(
      expect.arrayContaining([
        ["/uploaded", size],
        ["/sent", size + "a=".length],
      ]),
    );
    const longest = Math.max(...parse.mock.calls.map(([text]) => String(text).length));
    expect(longest).toBeLessThan(size);
  });

  it("opens a websocket only to a port on this computer the browser opened, from a page here or off it", async () => {
    const { open } = await opening();
    const page = await engine().open(open);
    seen.length = 0;
    other.reached = 0;
    await page.load(local("/sockets"));
    await until(() => seen.some((hit) => hit.path === "upgrade /live") || undefined);
    await page.load(`http://${PUBLIC_NAME}:${site.port}/sockets`);
    await until(() => seen.filter((hit) => hit.path === "upgrade /live").length === 2 || undefined);
    expect(other.reached).toBe(0);
    page.close();
  });

  it("reaches a name off this computer only through the browser's guard, signed in as that browser", async () => {
    const { open } = await opening();
    const page = await engine().open(open);
    guarded.length = 0;
    expect(await page.load(`http://${PUBLIC_NAME}:${site.port}/facts`)).toEqual({
      ok: true,
      status: 200,
    });
    // A page on plain http is no secure context, so Chrome gives it no brands to show.
    expect(await until(() => textOf(page, "webdriver"))).toContain('"webdriver":false');
    expect(guarded).toContain(PUBLIC_ADDRESS);
    page.close();
  });

  it("never goes past a certificate that does not verify, and tells the core", async () => {
    const certificates = customApiCaFixture(scratchDir("chrome-ca-"));
    const untrusted = createSecureServer(
      { key: certificates.leafKey, cert: certificates.leaf },
      (_request, response) => {
        response.writeHead(200, { "content-type": "text/html" });
        response.end("<!doctype html><title>Untrusted</title><p>This page should not open</p>");
      },
    );
    await new Promise<void>((resolve) => untrusted.listen(0, "127.0.0.1", resolve));
    try {
      const port = (untrusted.address() as { port: number }).port;
      openedPorts.add(port);
      const at = `https://localhost:${port}/`;
      const { open, recorded } = await opening();
      const page = await engine().open(open);
      const outcome = await page.load(at);
      expect(outcome).toMatchObject({ ok: false, code: expect.stringMatching(/^ERR_CERT_/) });
      expect(recorded.refused).toContainEqual({
        kind: "certificate",
        url: at,
        code: expect.stringMatching(/^net::ERR_CERT_/),
      });
      // Nothing on the page offers to go on anyway.
      const words = (await page.nodes()).map((node) => node.name).join(" ");
      expect(words).not.toMatch(/proceed|should not open/i);
      page.close();
    } finally {
      openedPorts.clear();
      untrusted.close();
    }
  });

  it("refuses a site's sign-in box and tells the core", async () => {
    const { open, recorded } = await opening();
    const page = await engine().open(open);
    await page.load(local("/sign-in-box"));
    expect(recorded.refused).toContainEqual({ kind: "sign-in-box", url: local("/sign-in-box") });
    page.close();
  });

  it("dismisses a dialog and takes a page's request for a file", async () => {
    const { open, recorded } = await opening();
    const page = await engine().open(open);
    await page.load(local("/dialog"));
    await press(page, "Ask");
    expect(await until(() => textOf(page, "false"))).toBe("false");
    expect(recorded.dialogs).toEqual(["confirm: Pay now?"]);
    await page.load(local("/file"));
    const field = await targetNamed(page, "Choose File", "button").catch(async () => {
      const nodes = await page.nodes();
      const node = nodes.find((n) => n.role === "button" && n.target);
      if (!node?.target) throw new Error("no file field");
      return node.target;
    });
    const box = await page.box(field);
    if (!box) throw new Error("the file field has no box");
    await page.click({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await until(() => recorded.choosers > 0 || undefined);
    page.close();
  });

  // A page's confirm and prompt wait on the captain's own answer (INF-14662: a site's
  // Next opened a confirm the browser answered Cancel, so the captain's press did nothing).
  it("holds a page's dialog until the core answers, and gives the page that answer", async () => {
    const held: HostPageDialog[] = [];
    const answers: ((answer: HostDialogAnswer) => void)[] = [];
    const { open } = await opening({
      dialog: (dialog) => {
        held.push(dialog);
        return new Promise((resolve) => answers.push(resolve));
      },
    });
    const page = await engine().open(open);
    await page.load(local("/dialogs"));
    // The press goes on only once the dialog it opened is answered.
    const confirmed = captainPress(page, "Confirm");
    await until(() => answers.length === 1 || undefined);
    expect(held[0]).toMatchObject({
      kind: "confirm",
      message: "Are you sure you have reviewed all information?",
      url: local("/dialogs"),
    });
    answers[0]?.({ accept: true });
    await confirmed;
    expect(await until(() => textOf(page, "confirm"))).toBe("confirm true");
    const prompted = captainPress(page, "Prompt");
    await until(() => answers.length === 2 || undefined);
    expect(held[1]).toMatchObject({ kind: "prompt", message: "Your name?", text: "Sam" });
    answers[1]?.({ accept: true, text: "Ada Lovelace" });
    await prompted;
    expect(await until(() => textOf(page, "prompt"))).toBe("prompt Ada Lovelace");
    // A dialog nobody answered ends with its page.
    void captainPress(page, "Confirm").catch(() => undefined);
    await until(() => answers.length === 3 || undefined);
    let ended = false;
    void held[2]?.ended.then(() => {
      ended = true;
    });
    page.close();
    expect(await until(() => ended || undefined)).toBe(true);
  });

  it("asks the core before a site's permission, grants a yes in Chrome, and takes it back", async () => {
    let allow = true;
    const { open, recorded } = await opening({ ask: (kind) => allow && kind === "notifications" });
    const page = await engine().open(open);
    await page.load(local("/asks"));
    await press(page, "Notify");
    expect(await until(() => textOf(page, "answer"))).toBe("answer granted, now granted");
    expect(recorded.asks).toEqual(["notifications"]);
    await page.revokeAsks();
    allow = false;
    await page.load(local("/asks"));
    await press(page, "Notify");
    expect(await until(() => textOf(page, "answer"))).toBe("answer denied, now denied");
    expect(recorded.asks).toEqual(["notifications", "notifications"]);
    page.close();
  });

  // INF-7386 found a crewmate's click on a site's copy button wrote this
  // computer's clipboard, and INF-7387's review that in the kept profile the
  // captain's write grant for a site reaches every browser on that site.
  it("runs a site's copy command only in the kept browser the captain holds, its frames and later pages included, until the return", async () => {
    const kept = engine(undefined, { kept: true });
    // The kept profile's browsers share its one connection guard.
    const { open } = await opening();
    const held = await kept.open(open);
    const driven = await kept.open(open);
    for (const page of [held, driven]) {
      await page.load(local("/copies"));
      await until(() => textOf(page, "Copy in the frame never pressed"));
    }
    const answered = (page: HostBrowserPage, name: string, presses: number) =>
      until(() =>
        textOf(page, `${name} answered`).then((said) =>
          said?.endsWith(` ${presses}`) ? said : undefined,
        ),
      );
    held.allowCopies();
    for (const name of ["Copy on the page", "Copy in the frame"]) {
      await captainPress(held, name);
      expect(await answered(held, name, 1)).toBe(`${name} answered true 1`);
      await press(driven, name);
      expect(await answered(driven, name, 1)).toBe(`${name} answered false 1`);
    }
    await held.load(local("/copies"));
    await until(() => textOf(held, "Copy in the frame never pressed"));
    for (const name of ["Copy on the page", "Copy in the frame"]) {
      await captainPress(held, name);
      expect(await answered(held, name, 1)).toBe(`${name} answered true 1`);
    }
    await held.revokeAsks();
    for (const name of ["Copy on the page", "Copy in the frame"]) {
      await press(held, name);
      expect(await answered(held, name, 2)).toBe(`${name} answered false 2`);
    }
    held.close();
    driven.close();
  });

  // INF-16537: in the kept profile Chrome's clipboard grant is by site and
  // reaches every browser of the profile, so a browser the crewmate drives
  // stays off the captain's clipboard because the page guard sees each call;
  // the engine holds each window a site opens until the guard is in it. No
  // browser holds a clipboard grant here, so Chrome itself refuses a call the
  // guard missed, and this computer's clipboard is never touched.
  it("asks the core for every clipboard read in a kept browser the crewmate drives, through a window the site opened and a frame inside it too", async () => {
    const { open, recorded } = await opening({ popups: true });
    const driven = await engine(undefined, { kept: true }).open(open);
    await driven.load(local("/clipboard"));
    await until(() => textOf(driven, "nothing answered"));
    let presses = 0;
    const answer = async (name: string) => {
      const asked = recorded.asks.length;
      const [lead, end] = [`${name} answered `, ` ${++presses}`];
      await press(driven, name);
      const said = await until(() =>
        textOf(driven, lead).then((words) => (words?.endsWith(end) ? words : undefined)),
      );
      return { answer: said.slice(lead.length, -end.length), asks: recorded.asks.slice(asked) };
    };
    expect(await answer("Read the permissions")).toEqual({
      answer: "read denied write denied",
      asks: [],
    });
    const answers: Record<string, { answer: string; asks: HostAskKind[] }> = {};
    for (const { name } of CLIPBOARD_CASES) answers[name] = await answer(name);
    // A write needs no ask: unheld, the guard refuses it outright.
    const asks = (call: string): HostAskKind[] => (call.startsWith("read") ? ["clipboard"] : []);
    const refused = (call: string) => ({ answer: "refused NotAllowedError", asks: asks(call) });
    expect(answers).toEqual(
      Object.fromEntries(CLIPBOARD_CASES.map(({ call, name }) => [name, refused(call)])),
    );
    driven.close();
  }, 60_000);

  it("opens a second page the core lets in, and never one it refuses", async () => {
    secondPages.length = 0;
    const { open, recorded } = await opening({ popups: true });
    const page = await engine().open(open);
    await page.load(local("/opens"));
    await press(page, "Open");
    const second = await until(() => secondPages[0]);
    await until(() => second.url().endsWith("/second") || undefined);
    await until(() => second.title() === "Second" || undefined);
    await press(page, "Other");
    await until(() => recorded.popups.find((url) => url.includes("refused-window")));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(secondPages).toHaveLength(1);
    page.close();
  });

  it("tells the core a second page closed itself", async () => {
    secondPages.length = 0;
    const { open, recorded } = await opening({ popups: true });
    const page = await engine().open(open);
    await page.load(local("/opens-check"));
    await press(page, "Pay");
    const second = await until(() => secondPages[0]);
    await until(() => second.title() === "Check" || undefined);
    await press(second, "Approve");
    await until(() => recorded.ended[0]);
    expect(recorded.ended).toEqual(["closed itself"]);
    expect(page.url()).toBe(local("/opens-check"));
    page.close();
  });

  it("opens a form's answer in a second page, sent once and never again on reload", async () => {
    secondPages.length = 0;
    const { open, recorded } = await opening({ popups: true });
    const page = await engine().open(open);
    await page.load(local("/form-popup"));
    const before = seen.filter((request) => request.path === "/sent").length;
    await press(page, "Send");
    const second = await until(() => secondPages[0]);
    await until(() => second.url().endsWith("/sent") || undefined);
    expect(recorded.popups).toEqual([local("/sent")]);
    expect(seen.filter((request) => request.path === "/sent").length).toBe(before + 1);
    await second.settle();
    expect(await second.reload()).toEqual({ ok: false, code: FORM_RESEND });
    expect(seen.filter((request) => request.path === "/sent").length).toBe(before + 1);
    page.close();
  });

  it("saves a download where the core says", async () => {
    const downloads = scratchDir("chrome-downloads-");
    const { open, recorded } = await opening({ downloads });
    const page = await engine().open(open);
    await page.load(local("/download"));
    await press(page, "Get", "link");
    const outcome = await until(() => recorded.downloads[0]);
    expect(outcome.state).toBe("completed");
    expect(readFileSync(join(downloads, "receipt.txt"), "utf8")).toBe("a receipt");
    page.close();
  });

  // INF-11627: a key Google Cloud console built in such a frame stayed in
  // Chrome's temporary folder, told to no task, in the kept profile.
  it.each([
    ["an empty context", undefined],
    ["the kept profile", { kept: true }],
  ] as const)(
    "saves a file a frame from another site builds, and one in a frame inside it, where the core says, in %s",
    async (_where, kept) => {
      const downloads = scratchDir("chrome-downloads-");
      const dir = scratchDir("chrome-engine-");
      const { open, recorded } = await opening({ downloads });
      const page = await engine(dir, kept).open(open);
      await page.load(`http://${PUBLIC_NAME}:${site.port}/build-top`);
      await until(() => textOf(page, "Build inner"));
      await press(page, "Build middle");
      await until(() => recorded.downloads[0]);
      await press(page, "Build inner");
      await until(() => recorded.downloads[1]);
      expect(recorded.downloads.map((outcome) => outcome.state)).toEqual([
        "completed",
        "completed",
      ]);
      for (const name of ["middle.json", "inner.json"]) {
        expect(readFileSync(join(downloads, name), "utf8")).toBe('{"type":"service_account"}');
      }
      const left = readdirSync(join(dir, "downloads"), { recursive: true, withFileTypes: true });
      expect(left.filter((entry) => entry.isFile()).map((entry) => entry.name)).toEqual([]);
      page.close();
    },
  );

  it("never reloads the answer to a form that was sent", async () => {
    const { open } = await opening();
    const page = await engine().open(open);
    await page.load(local("/form"));
    await press(page, "Send");
    await until(() => page.url().endsWith("/sent") || undefined);
    await page.settle();
    expect(await page.reload()).toEqual({ ok: false, code: FORM_RESEND });
    page.close();
  });

  it("gives each browser its own empty site data, gone when it closes", async () => {
    const chromeEngine = engine();
    const first = await opening();
    const one = await chromeEngine.open(first.open);
    await one.load(local("/cookie"));
    expect((await one.cookies.all()).map((cookie) => cookie.name)).toContain("club");
    const second = await opening();
    const two = await chromeEngine.open(second.open);
    expect(await two.cookies.all()).toEqual([]);
    one.close();
    two.close();
  });

  // INF-12325: Chrome on Linux drops the kept profile's session as its last page closes.
  it.skipIf(displaylessLinux)(
    "keeps a sign-in held only for the browser's session in the kept profile after its last browser closed",
    async () => {
      // The kept profile lasts while the app runs, as the built-in engine's
      // kept partition does: a later task allowed the site finds the cookie.
      const kept = engine(undefined, { kept: true });
      const { open } = await opening();
      const one = await kept.open(open);
      await one.load(local("/cookie"));
      expect((await one.cookies.all()).map((cookie) => cookie.name)).toContain("club");
      one.close();
      const two = await kept.open(open);
      expect((await two.cookies.all()).map((cookie) => cookie.name)).toContain("club");
      two.close();
    },
  );

  it("signs the kept profile out of a site's page storage, with a page open there and with none", async () => {
    const kept = engine(undefined, { kept: true });
    const { open } = await opening();
    const origin = `http://127.0.0.1:${site.port}`;
    const one = await kept.open(open);
    await one.load(local("/stored"));
    await one.load(local("/show"));
    expect(await until(() => textOf(one, "stored"))).toBe("stored sam");
    // Remove while a task's page is open in the kept profile.
    await kept.forget?.(() => [], [origin]);
    await one.load(local("/show"));
    expect(await until(() => textOf(one, "stored"))).toBe("stored null");
    await one.load(local("/stored"));
    one.close();
    // Remove with no page open there.
    await kept.forget?.(() => [], [origin]);
    const two = await kept.open(open);
    await two.load(local("/show"));
    expect(await until(() => textOf(two, "stored"))).toBe("stored null");
    two.close();
  });
});

/**
 * Every way INF-10590's lab found a page can move to another app, each in a
 * Chrome of its own: the press that makes the move (none for a page that
 * moves as it loads), the page it starts on, and what tells the core.
 */
const APP_MOVES: {
  name: string;
  start: string;
  press?: [string, string];
  told: "asked" | "popup";
}[] = [
  { name: "a link", start: "/app", press: ["Link", "link"], told: "asked" },
  { name: "a script's move", start: "/app", press: ["Assign", "button"], told: "asked" },
  { name: "a form sent there", start: "/app", press: ["Form", "button"], told: "asked" },
  { name: "a refresh tag", start: "/app-meta", told: "asked" },
  { name: "a timed move after loading", start: "/app-timed", told: "asked" },
  { name: "a frame a script adds", start: "/app", press: ["Frame", "button"], told: "asked" },
  {
    name: "the server's redirect of the page",
    start: "/app",
    press: ["Redirect", "link"],
    told: "asked",
  },
  { name: "the server's redirect of a frame", start: "/app-redirect-frame", told: "asked" },
  { name: "a frame written in the page", start: "/app-frame", told: "asked" },
  { name: "a new window", start: "/app", press: ["Window", "button"], told: "popup" },
  { name: "a link to a new tab", start: "/app", press: ["Blank", "link"], told: "popup" },
];

/** The page's count of presses on Probe, once a real click on it reached the page. */
async function probed(page: HostBrowserPage): Promise<string | undefined> {
  await press(page, "Probe");
  return until(() => textOf(page, "presses 1"));
}

describe.skipIf(!chrome)(
  'a page\'s move to another app in Google Chrome (docs/task-browser.md, "Where a page may go")',
  () => {
    for (const move of APP_MOVES) {
      it(`refuses ${move.name}, tells the core, and the page keeps taking input`, {
        timeout: 30_000,
      }, async () => {
        const { open, recorded } = await opening();
        const page = await engine(undefined, undefined, (url) => url.startsWith("dict:")).open(
          open,
        );
        await page.load(local(move.start));
        if (move.press) await press(page, ...move.press);
        if (move.told === "popup") await until(() => recorded.popups.includes(APP) || undefined);
        else
          await until(() => recorded.blocked.some((url) => url.startsWith("dict:")) || undefined);
        // A move Chrome itself started is closed by a blank page and back.
        if (move.start === "/app-frame") {
          await until(() => recorded.navigated.includes("about:blank") || undefined);
          await until(() => page.url() === local("/app-frame") || undefined);
          await page.settle();
        }
        expect(page.url()).toBe(local(move.start));
        expect(await probed(page)).toBe("presses 1");
        page.close();
      });
    }

    it("goes to a blank page and back once until new input reaches the page, never in a loop, and comes back taking input", {
      timeout: 30_000,
    }, async () => {
      const { open, recorded } = await opening();
      const page = await engine(undefined, undefined, (url) => url.startsWith("dict:")).open(open);
      await page.load(local("/app-frame"));
      await until(() => recorded.navigated.includes("about:blank") || undefined);
      // Back on the page, its frame asks again, which the return's policy refuses.
      await until(
        () => recorded.blocked.filter((url) => url.startsWith("dict:")).length >= 2 || undefined,
      );
      // Chrome 159 shows a new question for that ask well within this wait,
      // which a press after it would never pass (INF-11061).
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      expect(recorded.navigated.filter((url) => url === "about:blank")).toHaveLength(1);
      expect(page.url()).toBe(local("/app-frame"));
      expect(await probed(page)).toBe("presses 1");
      page.close();
    });

    it("never goes to a blank page from a form's answer, which going back would send again", {
      timeout: 30_000,
    }, async () => {
      const { open, recorded } = await opening();
      const page = await engine(undefined, undefined, (url) => url.startsWith("dict:")).open(open);
      await page.load(local("/app-form"));
      const before = seen.filter((request) => request.path === "/app-sent").length;
      await press(page, "Send");
      await until(() => page.url().endsWith("/app-sent") || undefined);
      await until(() => recorded.blocked.some((url) => url.startsWith("dict:")) || undefined);
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      expect(recorded.navigated).not.toContain("about:blank");
      expect(seen.filter((request) => request.path === "/app-sent").length).toBe(before + 1);
      page.close();
    });

    it("keeps taking input when no app on the computer claims the address, going to a blank page and back only on Linux", {
      timeout: 30_000,
    }, async () => {
      const { open, recorded } = await opening();
      const page = await engine(undefined, undefined, () => false).open(open);
      await page.load(local("/unclaimed-frame"));
      await until(() => recorded.blocked.includes(UNCLAIMED) || undefined);
      // Chrome on macOS and Windows asks nothing about it; Chrome on Linux
      // asks all the same, and the blank page and back closes its question.
      if (process.platform === "linux") {
        await until(() => recorded.navigated.includes("about:blank") || undefined);
        await until(() => page.url() === local("/unclaimed-frame") || undefined);
        await page.settle();
      } else {
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        expect(recorded.navigated).not.toContain("about:blank");
      }
      expect(page.url()).toBe(local("/unclaimed-frame"));
      expect(await probed(page)).toBe("presses 1");
      page.close();
    });
  },
);

/**
 * Intent: the approved plan's part "browser-native rules" and the captain's
 * answer "pages-only" (docs/task-browser.md, "An organization's rules"): in
 * Chrome, the organization's blocked path is refused as a page and as a
 * frame while a picture from it loads, and its header reaches every request
 * to the site it names, in a browser of its own and in the kept profile,
 * with the site's cookies still sent. The core's real decision and headers
 * (`decidePageRequest`, `headersOf`) answer the engine.
 */
describe.skipIf(!chrome)("the organization's rules in Chrome", () => {
  const HEADER = "X-GoogApps-Allowed-Domains";
  const ruled = async () => {
    const { open, recorded } = await opening();
    // The browser opened the site under both names, and the rules name one.
    const opened = new Set([`http://127.0.0.1:${site.port}`, `http://localhost:${site.port}`]);
    const rules: BrowserRules = {
      ...NO_BROWSER_RULES,
      blocked: [`127.0.0.1:${site.port}/blocked`],
      headers: [{ urls: [`127.0.0.1:${site.port}`], name: HEADER, value: "example.com" }],
    };
    const ruledOpen: HostBrowserOpen = {
      ...open,
      allow: (request) => {
        const decision = decidePageRequest(request, opened, new Set(), undefined, undefined, rules);
        if (!decision.allowed) recorded.blocked.push(request.url);
        return decision.allowed;
      },
      headers: (url) => headersOf(rules, url),
    };
    return { open: ruledOpen, recorded };
  };
  const asked = (path: string) => seen.filter((hit) => hit.path === path);

  it("refuses a blocked path as a page and as a frame, and loads a picture from it", async () => {
    const { open, recorded } = await ruled();
    const page = await engine().open(open);
    seen.length = 0;
    expect(await page.load(local("/blocked/page"))).toEqual({
      ok: false,
      code: "ERR_BLOCKED_BY_CLIENT",
    });
    await page.load(local("/rules-frames"));
    await until(() => recorded.blocked.includes(local("/blocked/frame")) || undefined);
    await until(() => asked("/blocked/logo.png").length > 0 || undefined);
    expect(asked("/blocked/page")).toEqual([]);
    expect(asked("/blocked/frame")).toEqual([]);
    page.close();
  });

  it.each([
    ["a browser of its own", undefined],
    ["the kept profile", { kept: true } as const],
  ])(
    "adds the header to the site's requests in %s, with its cookie, and to no other site",
    async (_, kept) => {
      const { open } = await ruled();
      const page = await engine(undefined, kept).open(open);
      await page.load(local("/cookie"));
      seen.length = 0;
      await page.load(local("/rules-frames"));
      await until(() => asked("/blocked/logo.png").length > 0 || undefined);
      const document = asked("/rules-frames")[0];
      expect(document?.headers?.[HEADER.toLowerCase()]).toBe("example.com");
      expect(document?.headers?.cookie).toContain("club=member");
      expect(asked("/blocked/logo.png")[0]?.headers?.[HEADER.toLowerCase()]).toBe("example.com");
      seen.length = 0;
      await page.load(`http://localhost:${site.port}/second`);
      expect(asked("/second")[0]?.headers?.[HEADER.toLowerCase()]).toBeUndefined();
      page.close();
    },
  );

  /**
   * Intent: a fault found while fixing INF-19369: a request the header was
   * added to told the site it was redirected to the page's whole address,
   * which can hold a sign-in's code, where the page's referrer policy names
   * only its origin.
   */
  it("tells a site such a request is redirected to only the page's origin, as the page's referrer policy does", async () => {
    const { open } = await ruled();
    const page = await engine().open(open);
    seen.length = 0;
    await page.load(local("/rules-hop"));
    await until(() => asked("/hopped").length > 0 || undefined);
    expect(asked("/hop-elsewhere")[0]?.headers?.[HEADER.toLowerCase()]).toBe("example.com");
    expect(asked("/hop-elsewhere")[0]?.headers?.referer).toBe(local("/rules-hop"));
    expect(asked("/hopped")[0]?.headers?.referer).toBe(local("/"));
    page.close();
  });
});

// Hiding the page at Return control (docs/task-browser.md, "Hiding the
// page") through Chrome. Intent: INF-4121's approved plan, piece 2: the
// crewmate reads nothing of the page until it reloads it or goes to another
// page; the captain's answer on its review: coming back to it keeps it hidden
// "until the crewmate reloads the page".
describe.skipIf(!chrome)("a page hidden at Return control in Google Chrome", () => {
  it("stays hidden through a move within it and on going back to it, and reads once reloaded", async () => {
    const chromeEngine = engine();
    const browsers = new TaskBrowsers({
      host: { open: (input) => chromeEngine.open(input) },
      evidenceDir: () => scratchDir("chrome-hidden-evidence-"),
    });
    try {
      const browser = browsers.forTask("t1");
      expect((await browser.navigate({ url: local("/loads") })).text).toContain("load 1");
      const handle = { session: browsers.session, generation: 1 };
      expect(await browsers.takeControl("t1", handle)).toEqual({ ok: true });
      expect(await browsers.returnControl("t1", handle, { hidePage: true })).toEqual({ ok: true });
      const page = chromeEngine.pages()[0];
      await page?.evaluate("location.hash = 'key'");
      await until(async () => (await page?.evaluate("location.hash")) === "#key" || undefined);
      const hidden = (text: string) => {
        expect(text).toContain(HIDDEN_PAGE_WORDS);
        expect(text).not.toMatch(/load \d/);
      };
      hidden((await browser.inspect({})).text);
      expect((await browser.navigate({ url: local("/dialog") })).text).toContain("Ask");
      hidden((await browser.navigate({ go: "back" })).text);
      hidden((await browser.inspect({})).text);
      expect((await browser.navigate({ go: "reload" })).text).toMatch(/load [23]/);
    } finally {
      browsers.closeAll();
    }
  });
});

// Outside request #1382's approved plan, part 1: orders to a computer that runs
// work carry a small view's options, and one without the change sends its
// stream, which the home still paces.
describe.skipIf(!chrome)("a work computer's page in Google Chrome, watched from the home", () => {
  it.each([
    { there: "with the change", changes: ["paced-browser-pictures"] },
    { there: "without the change", changes: [] },
  ])("paces a phone's pictures beside a window's stream, $there", async ({ changes }) => {
    const chromeEngine = engine();
    const { home, computer } = await workComputerBrowsers({
      url: local("/ticking"),
      changes,
      open: (input) => chromeEngine.open(input),
    });
    const views = new BrowserViews(() => home);
    const watched = () => {
      const seen: TaskBrowserFrame[] = [];
      return {
        seen,
        view: { show: (frame: TaskBrowserFrame) => void seen.push(frame), onGone: () => {} },
      };
    };
    const phone = watched();
    const desktop = watched();
    const began = performance.now();
    views.watch(phone.view, "t1", { everyMs: 100, still: true });
    views.watch(desktop.view, "t1");
    await until(() => phone.seen.length > 15);
    expect(phone.seen.length).toBeLessThanOrEqual(1 + (performance.now() - began) / 100);
    expect(desktop.seen.length).toBeGreaterThan(phone.seen.length);
    expect(
      phone.seen.every((frame) => (changes.length ? frame.field === null : !("field" in frame))),
    ).toBe(true);
    await computer.browsers.forTask("t1").navigate({ url: local("/rests") });
    // Only a Mac takes a still; elsewhere, and without the change, the stream's last picture stands.
    const sharp = changes.length > 0 && process.platform === "darwin";
    await until(() =>
      sharp ? phone.seen.at(-1)?.sharp : phone.seen.at(-1)?.data === desktop.seen.at(-1)?.data,
    );
    const last = phone.seen.at(-1);
    expect(jpegSize(Buffer.from(last?.data ?? "", "base64"))).toEqual(
      sharp ? { width: 2560, height: 1600 } : { width: 1280, height: 800 },
    );
    expect(last).toMatchObject({ width: 1280, height: 800 });
    expect(desktop.seen.some((frame) => "field" in frame || "sharp" in frame)).toBe(false);
  });
});

// The audit stream (docs/audit-stream.md) through Chrome: the real task
// browsers on this engine send each top-level page, a redirect's hop, a
// page the browser refuses and a download with its file's hash to a real
// organization sender and a local collector, and never a frame.
describe.skipIf(!chrome)("the audit stream through Google Chrome", () => {
  beforeEach(() => {
    vi.stubEnv("HOME", scratchDir("chrome-audit-home-"));
    vi.stubEnv("CLAUDE_CONFIG_DIR", "");
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await closeCollectors();
  });

  it("sends each page the crewmate's browser opens or is refused and each download, with its hash", async () => {
    const org = await collector();
    const { telemetry } = createOrgTelemetry({
      dataDir: scratchDir("chrome-audit-data-"),
      version: "0.8.17",
      computer: "home",
      lastRunEndedUnexpectedly: false,
      policy: () => ({ sources: [], effective: {} }) as never,
      roleOf: () => "crewmate",
      workKindOf: () => null,
      taskKeyOf: () => "ACME-12",
      names: { name: "design-mac", account: "ada" },
      managedSettings: managedSettings(org.url, { OTEL_LOG_TOOL_DETAILS: "1" }),
      log: () => {},
    });
    await telemetry.start();
    const evidence = scratchDir("chrome-audit-evidence-");
    const chromeEngine = engine();
    const browsers = new TaskBrowsers({
      host: { open: (input) => chromeEngine.open(input) },
      evidenceDir: () => evidence,
      audit: (task, body) => telemetry.audit(task, body),
    });
    try {
      const browser = browsers.forTask("t1");
      await browser.navigate({ url: local("/audit") });
      await browser.navigate({ url: local("/audit-hop") });
      await browser.navigate({ url: local("/audit-away") });
      await until(() => seen.some((request) => request.path === "/audit-away") || undefined);
      await browser.navigate({ url: local("/file.txt") });
      const file = join(evidence, "downloads", "receipt.txt");
      await until(() => existsSync(file) || undefined);
      const sha256 = createHash("sha256").update("a receipt").digest("hex");
      const read = () =>
        records(org.arrived).filter((r) => String(r.name).startsWith("infinitary.browser."));
      await until(async () => {
        await telemetry.flush();
        return read().some((r) => r["file.hash.sha256"] === sha256) || undefined;
      });
      const pages = read()
        .filter((r) => r.name === "infinitary.browser.page")
        .map((r) => [r["url.full"], r["browser.outcome"]]);
      expect(pages).toEqual([
        [local("/audit"), "opened"],
        [local("/audit-hop"), "opened"],
        [local("/sent"), "opened"],
        [local("/audit-away"), "opened"],
        ["http://169.254.169.254/latest/", "refused"],
        [local("/file.txt"), "opened"],
      ]);
      expect(
        read()
          .filter((r) => r.name === "infinitary.browser.download")
          .map((r) => [r["download.phase"], r["file.name"], r["file.hash.sha256"]]),
      ).toEqual([
        ["start", "receipt.txt", undefined],
        ["end", "receipt.txt", sha256],
      ]);
      expect(readFileSync(file, "utf8")).toBe("a receipt");
    } finally {
      browsers.closeAll();
      telemetry.stop();
      await telemetry.spool.running()?.catch(() => undefined);
    }
  });
});

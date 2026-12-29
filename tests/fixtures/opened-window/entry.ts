import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { app, webContents } from "electron";
import { TaskBrowsers } from "../../../src/core/browser/taskBrowsers";
import { createTaskBrowserHost } from "../../../src/main/host/taskBrowser";

/**
 * The task browser's core and its built-in engine in an Electron of their own,
 * for `tests/e2e/task-browser-opened-window.spec.ts`. Nothing else is attached
 * to its pages: Playwright holds each window of an app it started until it has
 * joined that window, which also holds back the script that opened it.
 */

export type OpenedWindowStep = {
  name: string;
  /** What the page's own script does to open a window; `reading(view)` tells whose a view's calls are. */
  script: string;
  /** Whose first script tells what it reads: the page's own, or the opened page's or its frame's. */
  reads: "page" | "opened page";
  /** What becomes of the window as the engine makes it, once the host has it. */
  ending?: "closes" | "cannot be prepared";
  /** What the engine runs in the page as it makes the window, before the host has it. */
  asMade?: string;
  /** Loads the page in the process its site's service worker started, not one started for a window. */
  inWorkerProcess?: boolean;
  /** Goes on with the page of the step before. */
  samePage?: boolean;
};
export type OpenedWindowRun = { steps: OpenedWindowStep[]; evidence: string; answers: string };

/**
 * A document tells which of its calls are the page guard's rather than making
 * them, so a run never reaches the computer's own clipboard or passkeys.
 */
const PAGE_SCRIPT = `
  const whose = (call) => typeof call !== "function" ? "missing"
    : Function.prototype.toString.call(call).includes("[native code]") ? "browser" : "guard";
  const calls = (view) => ({
    "passkey sign-in": whose(view.CredentialsContainer?.prototype.get),
    "new passkey": whose(view.CredentialsContainer?.prototype.create),
    "copy command": whose(view.Document.prototype.execCommand),
    "clipboard read": whose(view.Clipboard?.prototype.readText),
  });
  const reading = (view) => {
    if (!view) return "no window";
    const frame = view.document.createElement("iframe");
    view.document.body.append(frame);
    return { window: calls(view), frame: calls(frame.contentWindow) };
  };
  const fromRemovedFrame = (take) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const taken = take(frame.contentWindow);
    frame.remove();
    return taken;
  };
  const link = (href, rel) => {
    const made = Object.assign(document.createElement("a"), { href, rel, target: "_blank" });
    document.body.append(made);
    made.click();
  };
  const send = (action) => {
    const made = Object.assign(document.createElement("form"), { action, method: "post", target: "_blank" });
    document.body.append(made);
    made.submit();
  };`;

let told: (reading: unknown) => void = () => undefined;

/** One server, two sites: a browser takes `localhost` and `127.0.0.1` for different ones. */
async function openSites(): Promise<{ site: string; other: string }> {
  const server = createServer(async (request, response) => {
    if (request.url === "/told") {
      let body = "";
      for await (const chunk of request) body += String(chunk);
      response.end();
      told(JSON.parse(body));
      return;
    }
    if (request.url === "/worker.js") {
      response.setHeader("content-type", "text/javascript");
      response.end();
      return;
    }
    const bodies: Record<string, string> = {
      "/opened": `<script>fetch(SITE + "/told", { method: "POST", mode: "no-cors", body: JSON.stringify(reading(window)) })</script>`,
      // Its script keeps it busy, so its frame starts before the page can answer the host.
      "/framing": `<iframe src="${other}/opened"></iframe><script>for (const end = Date.now() + 300; Date.now() < end; );</script>`,
    };
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(
      `<!doctype html><title>Shop</title><body><script>const SITE = "${site}", OTHER = "${other}";${PAGE_SCRIPT}</script>${bodies[request.url ?? ""] ?? "<p>Open a window</p>"}`,
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const site = `http://localhost:${port}`;
  const other = `http://127.0.0.1:${port}`;
  return { site, other };
}

async function within(wait: Promise<unknown>, otherwise: string): Promise<unknown> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(otherwise), 10_000);
  });
  return Promise.race([wait, late]).finally(() => clearTimeout(timer));
}

async function runSteps(run: OpenedWindowRun): Promise<Record<string, unknown>> {
  const { site, other } = await openSites();
  const browsers = new TaskBrowsers({
    host: createTaskBrowserHost(),
    evidenceDir: () => run.evidence,
  });
  const answers: Record<string, unknown> = {};
  for (const step of run.steps) {
    if (!step.samePage) {
      browsers.closeAll();
      // The crewmate opens the other site first, so the page may go there too.
      for (const url of [`${other}/`, `${site}/`])
        await browsers.forTask("opened-window").navigate({ url });
    }
    const page = webContents.getAllWebContents().find((each) => each.getURL() === `${site}/`);
    if (!page) throw new Error("The site's page is not open");
    if (step.inWorkerProcess) {
      const crewmate = browsers.forTask("opened-window");
      const workers = page.session.serviceWorkers;
      await page.executeJavaScript(
        `navigator.serviceWorker.register("/worker.js").then(() => navigator.serviceWorker.ready).then(() => "ready")`,
      );
      await crewmate.navigate({ url: `${other}/` });
      // The worker that just started runs in the page's old process.
      await page.debugger.sendCommand("ServiceWorker.enable");
      await page.debugger.sendCommand("ServiceWorker.stopAllWorkers");
      const { versionId } = await workers.startWorkerForScope(`${site}/`);
      await crewmate.navigate({ url: `${site}/` });
      if (workers.getInfoFromVersionID(versionId).renderProcessId !== page.getProcessId())
        throw new Error("The page is not in its service worker's process");
    }
    const { asMade } = step;
    if (asMade)
      page.prependOnceListener("did-create-window", () => {
        void page.debugger.sendCommand("Runtime.evaluate", { expression: asMade });
      });
    if (step.ending)
      page.once("did-create-window", (child) => {
        if (step.ending === "closes") child.destroy();
        else child.webContents.debugger.detach();
      });
    const telling = new Promise((resolve) => {
      told = resolve;
    });
    const wentOn = await within(page.executeJavaScript(step.script), "the page did not go on");
    answers[step.name] =
      step.reads === "page" ? wentOn : await within(telling, "the opened page told nothing");
  }
  browsers.closeAll();
  return answers;
}

app.dock?.hide();
app.on("window-all-closed", () => undefined);
void app
  .whenReady()
  .then(async () => {
    const run = JSON.parse(readFileSync(process.argv.at(-1) ?? "", "utf8")) as OpenedWindowRun;
    writeFileSync(run.answers, JSON.stringify(await runSteps(run), null, 2));
    app.exit(0);
  })
  .catch((error: unknown) => {
    console.error(error);
    app.exit(1);
  });

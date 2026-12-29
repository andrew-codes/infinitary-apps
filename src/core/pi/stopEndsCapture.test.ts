/**
 * Outside issue #1507 (reproduced by INF-13503; kin of #846 and #1371): a
 * Codex crewmate's capture_panel waited on a window that never answered, and
 * every interrupt, Stop and Cancel waited with it, since Pi's stop waits for
 * the running tool and the tool never heard the stop. A message sent
 * meanwhile was then written into the cut turn, counted read, and carried by
 * no request. The reporter expected interrupts that take effect and a
 * message that is not lost. A real Pi session on a loopback stand-in for the
 * Codex service runs the real capture_panel through the real PanelBuildTools
 * and OwnWindow, whose window never answers, under the turn's stop order as
 * the crewmate's hooks pass it (`CrewToolHooks`), and is stopped as an
 * interrupt stops it (`CrewStops`): the stop asked of the turn, then the
 * session told.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { OwnWindowAsked } from "@shared/ownWindow";
import type { PersonalSnapshot } from "@shared/personal/manifest";
import type { PanelMount } from "@shared/personal/mounts";
import { afterEach, expect, it } from "vitest";
import {
  type CodexStandIn,
  codexStandInRuntime,
  startCodexStandIn,
} from "../../../tests/helpers/codexDialect";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { BrowserViewer } from "../browser/browserViews";
import { CrewTurn } from "../orchestrator/crewTurn";
import { OwnWindow } from "../ownWindow";
import { CAPTURE_STOPPED_REASON, PanelBuildTools } from "../personal/panelBuildTools";
import { PanelMountsHolder } from "../personal/panelMounts";
import type { ModelSession } from "../session/session";
import { catalogRefreshesSettled } from "./modelRuntime";
import { capturePanelToolFor, renderCaptureText } from "./panelTools";
import { createPiSessionFactory } from "./session";

const PROVIDER = "fm-codex-standin";
/** The reporter's crewmate ran on a ChatGPT sign-in. */
const MODEL = "gpt-6.1-sol";
const PANEL = "tokyo-clock";
const STEER = "From the first mate: what is holding the capture?";

let service: CodexStandIn | undefined;
let opened: ModelSession | undefined;
afterEach(async () => {
  opened?.dispose();
  await opened?.closed();
  await catalogRefreshesSettled();
  await service?.close();
  opened = undefined;
  service = undefined;
});

/** The personal workspace as capture_panel reads it: one docked panel the window said it drew. */
function buildTools(ownWindow: OwnWindow): PanelBuildTools {
  const view = {
    id: PANEL,
    source: "personal",
    title: "Tokyo clock",
    present: true,
    error: null,
  } as unknown as PersonalSnapshot["extensions"][number];
  const drawn: PanelMount = {
    id: PANEL,
    kind: "personal",
    version: "v1",
    state: "drawn",
    rail: "left",
    why: null,
  };
  const mounts = new PanelMountsHolder();
  mounts.note({ panels: [drawn] });
  return new PanelBuildTools({
    options: {
      workspaceDir: "/nowhere",
      // Beside a command, as the packaged desktop app runs, the capture is the window's ask (src/core/index.ts).
      capture: {
        capturePanel: (input, signal) => ownWindow.capturePanel(input, signal),
      },
      mounts,
    },
    enabled: () => true,
    refresh: async () => {},
    touched: async () => [],
    snapshot: () => ({ extensions: [view], drafts: [] }) as unknown as PersonalSnapshot,
    verdictOf: () => undefined,
    isLoaded: () => true,
    railVersionOf: () => "v1",
    titleOf: () => "Tokyo clock",
    placeIndex: () => "",
    hold: () => {},
  });
}

/** The words of each message the session's record kept, by role. */
function recorded(file: string): { role: string; text: string }[] {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map(
      (line) =>
        JSON.parse(line) as { type?: string; message?: { role?: string; content?: unknown } },
    )
    .filter((entry) => entry.type === "message")
    .map((entry) => ({
      role: entry.message?.role ?? "",
      text: JSON.stringify(entry.message?.content ?? ""),
    }));
}

it("a stop ends a capture its window never answers at once, and hands back the message sent meanwhile unread", async () => {
  let turns = 0;
  // The model's first turn asks for the picture; any later one answers in words.
  service = await startCodexStandIn((request) => {
    if (request.summary) return { text: "## Goal\nPhotograph the panel.", stop: "complete" };
    turns += 1;
    return turns === 1
      ? { call: { name: "capture_panel", arguments: { id: PANEL } } }
      : { text: "Answered.", stop: "complete" };
  });
  const root = scratchDir("infinitary-stop-capture-");
  const runtime = await codexStandInRuntime(service.url, join(root, "store"), PROVIDER, MODEL);
  const asks: OwnWindowAsked[] = [];
  let askedWindow!: () => void;
  const windowAsked = new Promise<void>((resolve) => {
    askedWindow = resolve;
  });
  const ownWindow = new OwnWindow((asked) => {
    asks.push(asked);
    askedWindow();
  });
  // A window that takes panel captures and never answers one, as Windows' hidden copy never drew.
  ownWindow.here({
    show: () => {},
    onGone: () => {},
    changes: ["window-panel-capture"],
  } as unknown as BrowserViewer);
  const tools = buildTools(ownWindow);
  const turn = new CrewTurn("idle");
  turn.begin([1]);
  const results: string[] = [];
  const capture = capturePanelToolFor().bind({
    onCapturePanel: async (input: { id: string }, signal?: AbortSignal) => {
      const result = await tools.capture(input.id, "task-1507", turn.stopOf(signal));
      results.push(renderCaptureText(result));
      return result;
    },
  } as never);
  if (!capture) throw new Error("capture_panel did not bind");
  const session = await createPiSessionFactory({ agentDir: join(root, "pi") }).open(
    codingSpec({
      binding: { backend: "pi", runtime },
      cwd: root,
      owner: "task-1507",
      model: { provider: PROVIDER, id: MODEL },
      recordDir: join(root, "sessions"),
      tools: [capture],
    }),
  );
  opened = session;
  const prompt = session.prompt("Photograph the Tokyo clock panel with capture_panel.");
  await windowAsked;
  await session.steer(STEER);
  turn.request("stop");
  await session.abort();
  await prompt;

  // The stop ended the capture, which never had an answer from the window to wait for.
  expect(asks.map((asked) => asked.ask.kind)).toEqual(["capture-panel"]);
  expect(results).toEqual([`Could not capture "${PANEL}": ${CAPTURE_STOPPED_REASON}.`]);
  // The message is the owner's again, for the next turn, and nothing took it in.
  expect(session.takeUndeliveredSteers()).toEqual([STEER]);
  expect(service.requests.some((request) => request.raw.includes(STEER))).toBe(false);
  const record = session.recordPath();
  if (!record) throw new Error("the session kept no record");
  expect(recorded(record).filter((message) => message.text.includes(STEER))).toEqual([]);
});

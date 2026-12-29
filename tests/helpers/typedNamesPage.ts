import type { BrowserNode } from "../../src/core/browser/outline";
import type { HostPageEvents } from "../../src/core/host";
import {
  AskGrants,
  type ProtocolPage,
  protocolCommands,
  protocolState,
} from "../../src/main/host/pageProtocol";
import reading from "../fixtures/typed-names/reading.json";

/**
 * A page whose names take in what was typed on it, as the app's host reads
 * it. `tests/fixtures/typed-names/reading.json` holds the page's source and
 * what the built-in engine answered once each field was typed into: its
 * accessibility tree and page snapshot, less what the host does not read,
 * answered here to the host's own commands. Recorded, since the browser
 * builds these names and a hand-written tree would only say what we think it
 * does.
 */

/** What each field of the page holds, by its id. */
export const TYPED = {
  password: "Harbor-Lantern-42",
  code: "739215",
  note: "ring twice",
  days: "30",
  kept: "Ada's spare key",
  desk: "Pier 9 locker",
  floor: "mezzanine",
  day: "17 March",
  gate: "north stairs",
  /** No number and no whole date, in fields the page hid once they were typed into: each has an empty value. */
  backup: "4-21-7",
  from: "11 / 0 / 0",
  /** A password field on a part of the page that is not shown, whose value the browser gives whole. */
  old: "Harbor-Lantern-41",
} as const;

const SHOP = { frameId: "shop", owner: 7, session: "frame-session" };

/**
 * The host's own reading of the page, or of a page that shows it in a frame
 * from another site; without `snapshot` the engine refuses the page snapshot.
 */
export function typedNamesNodes(options: ReadingOptions = {}): Promise<BrowserNode[]> {
  return hostNodes(reading, options);
}

/** What an engine answered for one page: its accessibility tree and page snapshot. */
type Reading = { tree: unknown[]; snapshot: unknown };
type ReadingOptions = {
  framed?: boolean;
  snapshot?: boolean;
  /** The engine refuses the other site's frame's tree: the frame is still there, or went away. */
  frameFails?: "still there" | "gone";
};

/** The host's own reading of a page an engine's answers were recorded from. */
export async function hostNodes(
  recorded: Reading,
  { framed = false, snapshot = true, frameFails }: ReadingOptions = {},
): Promise<BrowserNode[]> {
  const outer = {
    tree: [
      {
        nodeId: "1",
        role: { value: "RootWebArea" },
        name: { value: "Shop" },
        childIds: ["2"],
        backendDOMNodeId: 1,
      },
      {
        nodeId: "2",
        role: { value: "Iframe" },
        name: { value: "" },
        childIds: [],
        backendDOMNodeId: SHOP.owner,
      },
    ],
    snapshot: { documents: [], strings: [] },
  };
  const page: ProtocolPage = {
    sendTo: async <T>(method: string, _params?: Record<string, unknown>, session?: string) => {
      if (method === "DOMSnapshot.captureSnapshot" && !snapshot) throw new Error("no snapshot");
      if (method === "Accessibility.getFullAXTree" && session && frameFails) {
        if (frameFails === "gone") {
          await state.frames.onEvent(
            "Target.detachedFromTarget",
            { sessionId: SHOP.session },
            undefined,
          );
        }
        throw new Error("no tree");
      }
      const shown = framed && !session ? outer : recorded;
      const answers: Record<string, unknown> = {
        "Accessibility.getFullAXTree": { nodes: shown.tree },
        "DOMSnapshot.captureSnapshot": shown.snapshot,
        "DOM.getFrameOwner": { backendNodeId: SHOP.owner },
        "Page.getFrameTree": { frameTree: { frame: { id: "top", url: "https://pay.example/" } } },
      };
      return (answers[method] ?? {}) as T;
    },
    events: new Proxy({} as HostPageEvents, { get: () => () => undefined }),
    onRefused: () => undefined,
    allow: () => false,
    grants: new AskGrants(async () => undefined),
    alive: () => true,
    url: () => "https://pay.example/",
    clipboard: {
      readText: () => "",
      keep: () => undefined,
      clear: () => undefined,
      empty: () => true,
    },
  };
  const state = protocolState(page, { width: 1280, height: 800 });
  if (framed) {
    await state.frames.onEvent(
      "Target.attachedToTarget",
      { sessionId: SHOP.session, targetInfo: { type: "iframe", targetId: SHOP.frameId } },
      undefined,
    );
  }
  return protocolCommands(page, state).nodes();
}

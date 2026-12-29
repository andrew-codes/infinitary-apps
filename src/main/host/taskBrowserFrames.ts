import { type BrowserNode, type DrawnPiece, isFrame } from "@core/browser/outline";
import type { HostBrowserBox } from "@core/host";

/**
 * A task page's frames (docs/task-browser.md, "Frames"): the browser runs
 * a frame from another site in a process of its own, which the page's
 * protocol reaches only as a target of its own. Each one is attached as
 * it starts, paused until its page's guards are in it, and read and used
 * through its own session; a frame from the page's own site shares the
 * page's session and is read there by its frame id.
 *
 * The core names an element by one number (`BrowserNode.target`): the
 * page's own elements keep the browser's number, and a frame target's
 * carry that frame's place above `FRAME_SPAN`, so a number names its
 * frame as well as its element and is never used in another frame.
 * Clicks and typing still go to the page's own session, which routes
 * them to the frame under the point or holding the focus; only a box is
 * moved by where its frames sit on the page. A page drawn offscreen routes
 * no click, so there the host finds the frame (`./offscreenInput.ts`).
 */

/** The protocol, sent to the page's own session or to one of its frames'. */
export type SessionSend = <T = Record<string, unknown>>(
  method: string,
  params?: Record<string, unknown>,
  sessionId?: string,
) => Promise<T>;

/** Above every element number a browser gives, so each frame target has a span of its own. */
const FRAME_SPAN = 2 ** 31;

/** A frame running as a target of its own, attached through its parent's session. */
type FrameTarget = {
  sessionId: string;
  frameId: string;
  /** The session it was attached through; none for the page's own. */
  parent: string | undefined;
  /** Its place, which its elements' numbers carry. */
  place: number;
};

type RawAxValue = { value?: unknown };
type RawAxNodes = { relatedNodes?: { backendDOMNodeId?: number }[] };
/** One place a name could come from, in the order the browser tries them; the first with words, not superseded, gave it. */
type RawAxSource = {
  type: string;
  value?: RawAxValue;
  attributeValue?: RawAxNodes;
  nativeSource?: string;
  nativeSourceValue?: RawAxNodes;
  superseded?: boolean;
};
export type RawAxNode = {
  nodeId: string;
  ignored?: boolean;
  role?: RawAxValue;
  name?: RawAxValue & { sources?: RawAxSource[] };
  value?: RawAxValue;
  properties?: { name: string; value?: RawAxValue }[];
  childIds?: string[];
  backendDOMNodeId?: number;
};

/** Where a node's name came from (`BrowserNode.namedBy`). */
function namedBy(raw: RawAxNode): number[] | undefined {
  const source = raw.name?.sources?.find((from) => from.value?.value && !from.superseded);
  if (!source || source.type === "contents") return undefined;
  // A document's or a drawing's `<title>`: the browser names no element for it.
  if (source.type !== "relatedElement" || source.nativeSource === "title") return [];
  const related = (source.attributeValue ?? source.nativeSourceValue)?.relatedNodes ?? [];
  const ids = related.flatMap((node) => node.backendDOMNodeId ?? []);
  return ids.length > 0 ? ids : undefined;
}

export function nodeOf(raw: RawAxNode): BrowserNode {
  const properties: Record<string, string | number | boolean> = {};
  for (const property of raw.properties ?? []) {
    const value = property.value?.value;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      properties[property.name] = value;
    }
  }
  const value = raw.value?.value;
  const named = namedBy(raw);
  return {
    id: raw.nodeId,
    role: typeof raw.role?.value === "string" ? raw.role.value : "",
    name: typeof raw.name?.value === "string" ? raw.name.value : "",
    ...(value === undefined || value === null ? {} : { value: String(value) }),
    ignored: raw.ignored === true,
    childIds: raw.childIds ?? [],
    ...(raw.backendDOMNodeId !== undefined ? { target: raw.backendDOMNodeId } : {}),
    ...(named ? { namedBy: named } : {}),
    properties,
  };
}

type FrameTree = { frame: { id: string; url: string }; childFrames?: FrameTree[] };

/** Where an element is: the session that reaches it, its own number there, and its frames from the page down. */
export type ElementPlace = { sessionId: string | undefined; node: number; chain: FrameTarget[] };

/** A point of the page as the frame that holds it measures it, with that frame's chain from the page down. */
export type FramePoint = { x: number; y: number; chain: readonly FrameTarget[] };

/** Give one document's nodes their own ids, so two documents' nodes never share one. */
function renamed(nodes: BrowserNode[], prefix: string): BrowserNode[] {
  if (!prefix) return nodes;
  return nodes.map((node) => ({
    ...node,
    id: `${prefix}${node.id}`,
    childIds: node.childIds.map((id) => `${prefix}${id}`),
  }));
}

function rootOf(nodes: readonly BrowserNode[]): BrowserNode | undefined {
  const children = new Set(nodes.flatMap((node) => node.childIds));
  return nodes.find((node) => !children.has(node.id));
}

/** Keep on a document what a frame in it draws, when no node of the frame's own can say it. */
function keepDrawn(nodes: BrowserNode[], drawnTyped: NonNullable<BrowserNode["drawnTyped"]>): void {
  const root = rootOf(nodes);
  if (!root || drawnTyped.length === 0) return;
  root.drawnTyped = [...(root.drawnTyped ?? []), ...drawnTyped];
}

/** Move the words a frame's document draws to where the frame stands in the words around it. */
function drawInPlace(nodes: BrowserNode[], owner: number, document: BrowserNode[]): void {
  const root = rootOf(nodes);
  const shown = rootOf(document);
  const inner = shown?.drawnText;
  if (!root || !shown || !inner) return;
  const outer = root.drawnText ?? { pieces: [], unread: false };
  const here = (piece: DrawnPiece): boolean => "frame" in piece && piece.frame === owner;
  const pieces = outer.pieces.some(here)
    ? outer.pieces.flatMap((piece) => (here(piece) ? inner.pieces : [piece]))
    : [...outer.pieces, ...inner.pieces];
  root.drawnText = { pieces, unread: outer.unread || inner.unread };
  shown.drawnText = undefined;
}

function frameNode(nodes: readonly BrowserNode[], owner: number): BrowserNode | undefined {
  return nodes.find((node) => node.target === owner && isFrame(node));
}

function graft(nodes: BrowserNode[], owner: number, url: string, document: BrowserNode[]): boolean {
  const frame = frameNode(nodes, owner);
  const root = rootOf(document);
  if (!frame || !root) return false;
  frame.childIds = [...frame.childIds, root.id];
  frame.frameUrl = url;
  nodes.push(...document);
  return true;
}

/**
 * Adds to a session's nodes what a snapshot of it reads. `placed` is whether
 * the page's tree holds a node for the frame they came from: one hidden from
 * screen readers has none, so nothing in the frame reaches the outline.
 */
type MarkNodes = (
  nodes: BrowserNode[],
  sessionId: string | undefined,
  placed: boolean,
) => Promise<BrowserNode[]>;

export class PageFrames {
  private readonly bySession = new Map<string, FrameTarget>();
  private readonly byPlace = new Map<number, FrameTarget>();
  private next = 1;

  constructor(
    private readonly send: SessionSend,
    /** Put the page's guards into a frame that just started, before its own script runs. */
    private readonly prepare: (sessionId: string) => Promise<void>,
    /**
     * Whether a frame that could not be prepared stays held: an engine whose
     * preparation is what holds a frame's own frames and workers keeps it
     * from running, so nothing it starts skips the core.
     */
    private readonly holdUnprepared = false,
  ) {}

  /**
   * A protocol event: a frame target attached or went away. A target that
   * is not a frame is let go at once; a frame runs once it is prepared, and
   * unless `holdUnprepared`, whether or not that worked, so a page never
   * waits on it.
   */
  async onEvent(
    method: string,
    params: Record<string, unknown>,
    from: string | undefined,
  ): Promise<void> {
    if (method === "Target.attachedToTarget") {
      const sessionId = String(params.sessionId ?? "");
      const info = params.targetInfo as { type?: string; targetId?: string } | undefined;
      if (!sessionId) return;
      if (info?.type !== "iframe" || !info.targetId) {
        await this.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => undefined);
        await this.send("Target.detachFromTarget", { sessionId }, from).catch(() => undefined);
        return;
      }
      const frame: FrameTarget = {
        sessionId,
        frameId: info.targetId,
        parent: from,
        place: this.next,
      };
      this.next += 1;
      this.bySession.set(sessionId, frame);
      this.byPlace.set(frame.place, frame);
      try {
        await this.prepare(sessionId);
      } catch {
        // A frame that went away while it was prepared has nothing left to run.
        if (this.holdUnprepared) return;
      }
      await this.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => undefined);
      return;
    }
    if (method === "Target.detachedFromTarget") {
      const gone = String(params.sessionId ?? "");
      // All found before any is dropped: a frame inside is known by the one that holds it.
      const left = [...this.bySession.values()].filter(
        (frame) =>
          frame.sessionId === gone || this.chainOf(frame).some((up) => up.sessionId === gone),
      );
      for (const frame of left) {
        this.bySession.delete(frame.sessionId);
        this.byPlace.delete(frame.place);
      }
    }
  }

  /** The sessions of the frames from other sites attached now. */
  sessions(): string[] {
    return [...this.bySession.keys()];
  }

  /** The session of a frame from another site held by a session's document, or none for a frame it shares. */
  sessionOf(frameId: string, parent: string | undefined): string | undefined {
    for (const frame of this.bySession.values())
      if (frame.frameId === frameId && frame.parent === parent) return frame.sessionId;
    return undefined;
  }

  /**
   * The session of the innermost frame from another site under a point of
   * the page, or none when the page's own document is there. Each document
   * names its element at the point, so a frame covered by something else, or
   * one that lets the pointer through, is not under it.
   */
  async under(point: { x: number; y: number }): Promise<string | undefined> {
    let session: string | undefined;
    let { x, y } = point;
    for (;;) {
      const inside = [...this.bySession.values()].filter((frame) => frame.parent === session);
      if (inside.length === 0) return session;
      // The browser takes the point in the document, however far it is scrolled.
      const { cssVisualViewport: view } = await this.send<{
        cssVisualViewport: { pageX: number; pageY: number };
      }>("Page.getLayoutMetrics", {}, session);
      const { backendNodeId: hit } = await this.send<{ backendNodeId: number }>(
        "DOM.getNodeForLocation",
        { x: Math.round(x + view.pageX), y: Math.round(y + view.pageY) },
        session,
      );
      let next: FrameTarget | undefined;
      for (const frame of inside) {
        const owner = await this.send<{ backendNodeId?: number }>(
          "DOM.getFrameOwner",
          { frameId: frame.frameId },
          session,
        ).catch(() => undefined);
        if (owner?.backendNodeId === hit) next = frame;
      }
      const at = next && (await this.offset([next], false));
      if (!next || !at) return session;
      session = next.sessionId;
      x -= at.x;
      y -= at.y;
    }
  }

  /** The number the core holds for an element of a session, from the browser's own. */
  targetOf(node: number, sessionId: string | undefined): number {
    const frame = sessionId ? this.bySession.get(sessionId) : undefined;
    return frame ? frame.place * FRAME_SPAN + node : node;
  }

  /** Where the element a core number names is; a frame that went away is nowhere. */
  placeOf(target: number): ElementPlace | undefined {
    const place = Math.floor(target / FRAME_SPAN);
    const node = target % FRAME_SPAN;
    if (place === 0) return { sessionId: undefined, node, chain: [] };
    const frame = this.byPlace.get(place);
    if (!frame) return undefined;
    return { sessionId: frame.sessionId, node, chain: [...this.chainOf(frame), frame] };
  }

  private chainOf(frame: FrameTarget): FrameTarget[] {
    const chain: FrameTarget[] = [];
    let parent = frame.parent ? this.bySession.get(frame.parent) : undefined;
    while (parent) {
      chain.unshift(parent);
      parent = parent.parent ? this.bySession.get(parent.parent) : undefined;
    }
    return chain;
  }

  /**
   * The whole page's accessibility tree: the page's own document, each
   * frame's under its frame's node. `marked` adds what a snapshot of a
   * session reads (`reading.ts`), with the browser's own numbers.
   */
  async nodes(marked: MarkNodes): Promise<BrowserNode[]> {
    return this.session(undefined, marked, true);
  }

  /** One session's documents, and the frame targets attached through it, beneath them. */
  private async session(
    sessionId: string | undefined,
    marked: MarkNodes,
    placed: boolean,
  ): Promise<BrowserNode[]> {
    const tree = await this.send<{ nodes?: RawAxNode[] }>(
      "Accessibility.getFullAXTree",
      {},
      sessionId,
    );
    // Each document's node ids are its own, so they take a prefix naming it.
    const tag = sessionId ? `f${this.bySession.get(sessionId)?.place ?? "x"}` : "p";
    let documents = 0;
    const prefix = (): string => {
      documents += 1;
      return `${tag}d${documents}:`;
    };
    let nodes = (tree.nodes ?? []).map(nodeOf);
    if (sessionId) nodes = renamed(nodes, prefix());
    // The frames from the page's own site, which share its session.
    const own = await this.send<{ frameTree?: FrameTree }>("Page.getFrameTree", {}, sessionId)
      .then((answer) => answer.frameTree?.childFrames ?? [])
      .catch(() => [] as FrameTree[]);
    const pending = [...own];
    while (pending.length > 0) {
      const child = pending.shift() as FrameTree;
      pending.push(...(child.childFrames ?? []));
      try {
        const sub = await this.send<{ nodes?: RawAxNode[] }>(
          "Accessibility.getFullAXTree",
          { frameId: child.frame.id },
          sessionId,
        );
        const owner = await this.send<{ backendNodeId?: number }>(
          "DOM.getFrameOwner",
          { frameId: child.frame.id },
          sessionId,
        );
        if (owner.backendNodeId === undefined) continue;
        graft(
          nodes,
          owner.backendNodeId,
          child.frame.url,
          renamed((sub.nodes ?? []).map(nodeOf), prefix()),
        );
      } catch {
        // A frame that went away mid-read is not read.
      }
    }
    nodes = await marked(nodes, sessionId, placed);
    // Each element's number names its frame too, so a ref never reaches another frame's.
    nodes = nodes.map((node) => ({
      ...node,
      ...(node.target === undefined ? {} : { target: this.targetOf(node.target, sessionId) }),
      ...(node.namedBy
        ? { namedBy: node.namedBy.map((from) => this.targetOf(from, sessionId)) }
        : {}),
      ...(node.drawnTyped
        ? {
            drawnTyped: node.drawnTyped.map((each) =>
              each === "unknown"
                ? each
                : { ...each, target: this.targetOf(each.target, sessionId) },
            ),
          }
        : {}),
      ...(node.drawnText
        ? {
            drawnText: {
              ...node.drawnText,
              pieces: node.drawnText.pieces.map((piece) =>
                "frame" in piece ? { frame: this.targetOf(piece.frame, sessionId) } : piece,
              ),
            },
          }
        : {}),
    }));
    // The frames from other sites attached through this session.
    for (const frame of [...this.bySession.values()].filter((f) => f.parent === sessionId)) {
      try {
        const owner = await this.send<{ backendNodeId?: number }>(
          "DOM.getFrameOwner",
          { frameId: frame.frameId },
          sessionId,
        );
        if (owner.backendNodeId === undefined) throw new Error("the browser named no owner");
        const url = await this.send<{ frameTree?: FrameTree }>(
          "Page.getFrameTree",
          {},
          frame.sessionId,
        ).then((answer) => answer.frameTree?.frame.url ?? "");
        const target = this.targetOf(owner.backendNodeId, sessionId);
        const inPlace = placed && frameNode(nodes, target) !== undefined;
        const document = await this.session(frame.sessionId, marked, inPlace);
        drawInPlace(nodes, target, document);
        if (!graft(nodes, target, url, document)) {
          keepDrawn(
            nodes,
            document.flatMap((node) => node.drawnTyped ?? []),
          );
        }
      } catch {
        // One that went away mid-read shows nothing; one still there may show what was typed in it, or a key.
        if (this.bySession.has(frame.sessionId)) keepDrawn(nodes, ["unknown"]);
      }
    }
    return nodes;
  }

  /**
   * The innermost frame from another site the page shows at a point, by the
   * page's own hit test in each document on the way down, so an element
   * over a frame, or a frame that takes no pointer, keeps the point.
   */
  async at(point: { x: number; y: number }): Promise<FramePoint> {
    let found: FramePoint = { ...point, chain: [] };
    for (;;) {
      const from = found.chain.at(-1)?.sessionId;
      const inside = [...this.bySession.values()].filter((frame) => frame.parent === from);
      if (inside.length === 0) return found;
      try {
        const frameId = await this.frameIdAt(found, from);
        const frame = inside.find((candidate) => candidate.frameId === frameId);
        const next = frame && (await this.into(frame, found));
        if (!frame || !next) return found;
        found = { ...next, chain: [...found.chain, frame] };
      } catch {
        // A frame that went away while it was looked up leaves the point where it was found.
        return found;
      }
    }
  }

  /** A point of the page as the last of these frames measures it, on or off the frame; nothing once one is gone. */
  async within(
    chain: readonly FrameTarget[],
    point: { x: number; y: number },
  ): Promise<FramePoint | undefined> {
    let { x, y } = point;
    for (const frame of chain) {
      const next = this.bySession.has(frame.sessionId)
        ? await this.into(frame, { x, y }).catch(() => undefined)
        : undefined;
      if (!next) return undefined;
      ({ x, y } = next);
    }
    return { x, y, chain };
  }

  /** The frame whose element a session's document shows at a point of its view. */
  private async frameIdAt(
    { x, y }: { x: number; y: number },
    sessionId: string | undefined,
  ): Promise<string | undefined> {
    // The browser's hit test takes whole document coordinates, not the view's.
    const { cssLayoutViewport: view } = await this.send<{
      cssLayoutViewport: { pageX: number; pageY: number };
    }>("Page.getLayoutMetrics", {}, sessionId);
    const { backendNodeId } = await this.send<{ backendNodeId: number }>(
      "DOM.getNodeForLocation",
      { x: Math.floor(x + view.pageX), y: Math.floor(y + view.pageY) },
      sessionId,
    );
    const { node } = await this.send<{ node: { frameId?: string } }>(
      "DOM.describeNode",
      { backendNodeId },
      sessionId,
    );
    return node.frameId;
  }

  /**
   * A point of the document that holds a frame, as the frame measures it:
   * along the edges of the frame's content as the page shows them, so a
   * frame the page moved, turned or scaled keeps its own coordinates.
   */
  private async into(
    frame: FrameTarget,
    { x, y }: { x: number; y: number },
  ): Promise<{ x: number; y: number } | undefined> {
    const { backendNodeId } = await this.send<{ backendNodeId: number }>(
      "DOM.getFrameOwner",
      { frameId: frame.frameId },
      frame.parent,
    );
    const { model } = await this.send<{ model: FrameBox }>(
      "DOM.getBoxModel",
      { backendNodeId },
      frame.parent,
    );
    return insideBox(model, { x, y });
  }

  /**
   * Lays out an element's document as it is now. The browser answers
   * `DOM.getBoxModel` and `DOM.getContentQuads` from the page's last layout,
   * and a hidden page that draws once a second can keep one from before the
   * pointer closed a menu. Reading a box from inside the page lays out its
   * document, and those around it in the same session, without waiting for a
   * frame. `DOM.scrollIntoViewIfNeeded` does the same, so a box measured after
   * it needs no call of this.
   */
  async layOut(node: number, sessionId: string | undefined): Promise<void> {
    const { object } = await this.send<{ object?: { objectId?: string } }>(
      "DOM.resolveNode",
      { backendNodeId: node },
      sessionId,
    );
    if (!object?.objectId) return;
    await this.send(
      "Runtime.callFunctionOn",
      {
        objectId: object.objectId,
        // i18n-exempt: a script the page runs
        functionDeclaration:
          "function () { this.ownerDocument.documentElement.getBoundingClientRect(); }",
      },
      sessionId,
    );
  }

  /**
   * Where a frame's own viewport sits on the page, and the part of the page
   * it shows: its owner element's content box, in each frame above it in
   * turn. With `scroll`, each owner is scrolled into view first.
   */
  async offset(
    chain: readonly FrameTarget[],
    scroll: boolean,
  ): Promise<{ x: number; y: number; clip: HostBrowserBox } | null> {
    let x = 0;
    let y = 0;
    let clip: HostBrowserBox | undefined;
    for (const frame of chain) {
      const owner = await this.send<{ backendNodeId?: number }>(
        "DOM.getFrameOwner",
        { frameId: frame.frameId },
        frame.parent,
      );
      if (owner.backendNodeId === undefined) return null;
      if (scroll) {
        await this.send(
          "DOM.scrollIntoViewIfNeeded",
          { backendNodeId: owner.backendNodeId },
          frame.parent,
        );
      } else {
        await this.layOut(owner.backendNodeId, frame.parent);
      }
      const { model } = await this.send<{ model?: { content?: number[] } }>(
        "DOM.getBoxModel",
        { backendNodeId: owner.backendNodeId },
        frame.parent,
      );
      const content = model?.content;
      if (!content || content.length < 8) return null;
      const left = x + Math.min(content[0] ?? 0, content[6] ?? 0);
      const top = y + Math.min(content[1] ?? 0, content[3] ?? 0);
      const right = x + Math.max(content[2] ?? 0, content[4] ?? 0);
      const bottom = y + Math.max(content[5] ?? 0, content[7] ?? 0);
      const box = { x: left, y: top, width: right - left, height: bottom - top };
      clip = clip ? intersect(clip, box) : box;
      x = left;
      y = top;
    }
    return clip ? { x, y, clip } : null;
  }
}

/** An element's box as the browser answers it: its corners as shown, from its own top left on, and its border box's own size. */
type FrameBox = { content: number[]; border: number[]; width: number; height: number };

/** A point of the page measured along a box's content edges, in the box's own pixels. */
function insideBox(
  { content, border, width, height }: FrameBox,
  point: { x: number; y: number },
): { x: number; y: number } | undefined {
  // Its top edge as shown, then its left one.
  const edges = ([x0 = 0, y0 = 0, x1 = 0, y1 = 0, , , x3 = 0, y3 = 0]: number[]) => ({
    top: { x: x1 - x0, y: y1 - y0 },
    left: { x: x3 - x0, y: y3 - y0 },
  });
  const { top, left } = edges(content);
  const outer = edges(border);
  const area = top.x * left.y - top.y * left.x;
  if (!area) return undefined;
  const dx = point.x - (content[0] ?? 0);
  const dy = point.y - (content[1] ?? 0);
  // Only the border box's own size is given; the content shows at the same scale.
  const across = (width * Math.hypot(top.x, top.y)) / Math.hypot(outer.top.x, outer.top.y);
  const down = (height * Math.hypot(left.x, left.y)) / Math.hypot(outer.left.x, outer.left.y);
  // A page is told whole pixels, cut and not rounded: 413.99999 would land a pixel off.
  const settled = (value: number) => Math.round(value * 1000) / 1000;
  return {
    x: settled(((dx * left.y - dy * left.x) / area) * across),
    y: settled(((dy * top.x - dx * top.y) / area) * down),
  };
}

function intersect(a: HostBrowserBox, b: HostBrowserBox): HostBrowserBox {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

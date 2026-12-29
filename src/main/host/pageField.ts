import type { HostBrowserBox } from "@core/host";
import type { TaskBrowserField, TaskBrowserFieldKind } from "@shared/taskBrowser";
import type { ProtocolPage, ProtocolState } from "./pageProtocol";

/**
 * The page's focused editable field (docs/task-browser.md, "Pictures for a
 * small view"), so a phone opens the right keyboard and keeps the field in
 * sight. The page answers only what the field is, never its value, name or
 * label, and what it answers is told as one of the closed kinds, so no text
 * of the page's can come through. It is read from outside the page's own
 * tree: a frame, from any site, and a closed shadow root are all entered.
 */

/** What the page says of an editable element: nothing it holds. */
export type FieldFacts = {
  tag: "input" | "textarea" | "editable";
  type?: unknown;
  mode?: unknown;
  autocomplete?: unknown;
};

/** How many documents and shadow roots deep a focus is followed. */
const DEPTH = 16;
/** The remote objects one reading holds, let go together at its end. */
const GROUP = "infinitary-field";

const FACTS = `function () {
  const tag = this.localName;
  if (tag === "input" || tag === "textarea") {
    if (this.disabled || this.readOnly) return null;
    return { tag, type: this.type, mode: this.inputMode, autocomplete: this.autocomplete };
  }
  return this.isContentEditable ? { tag: "editable" } : null;
}`;

const BY_TYPE: Record<string, TaskBrowserFieldKind> = {
  text: "text",
  url: "text",
  email: "email",
  password: "password",
  number: "number",
  tel: "phone",
  search: "search",
};
const BY_MODE: Record<string, TaskBrowserFieldKind> = {
  email: "email",
  numeric: "number",
  decimal: "number",
  tel: "phone",
  search: "search",
};

/** The kind of an editable field, or nothing for a control that takes no typing, such as a checkbox. */
export function fieldKind(facts: FieldFacts): TaskBrowserFieldKind | undefined {
  if (facts.tag !== "input") return "multiline";
  const type = Object.hasOwn(BY_TYPE, String(facts.type)) ? BY_TYPE[String(facts.type)] : undefined;
  if (!type) return undefined;
  const wanted = String(facts.autocomplete ?? "")
    .toLowerCase()
    .split(/\s+/);
  // A site's "show password" turns the field to text; it still holds a password.
  if (type === "password" || wanted.some((word) => /^(current|new)-password$/.test(word))) {
    return "password";
  }
  if (wanted.includes("one-time-code")) return "code";
  const mode = String(facts.mode);
  return type === "text" && Object.hasOwn(BY_MODE, mode) ? BY_MODE[mode] : type;
}

type Remote = { objectId?: string };
type Described = {
  backendNodeId: number;
  frameId?: string;
  contentDocument?: { backendNodeId: number };
  shadowRoots?: { backendNodeId: number; shadowRootType?: string }[];
};

export async function focusedField(
  page: ProtocolPage,
  state: ProtocolState,
  boxOf: (target: number) => Promise<HostBrowserBox | null>,
): Promise<TaskBrowserField | null> {
  const sessions = new Set<string | undefined>([undefined]);
  let sessionId: string | undefined;
  const documentOf = async (): Promise<string | undefined> => {
    const { result } = await page.sendTo<{ result: Remote }>(
      "Runtime.evaluate",
      { expression: "document", objectGroup: GROUP },
      sessionId,
    );
    return result.objectId;
  };
  const objectOf = async (backendNodeId: number): Promise<string | undefined> => {
    const { object } = await page.sendTo<{ object: Remote }>(
      "DOM.resolveNode",
      { backendNodeId, objectGroup: GROUP },
      sessionId,
    );
    return object.objectId;
  };
  try {
    let root = await documentOf();
    for (let depth = 0; root && depth < DEPTH; depth += 1) {
      const { result: active } = await page.sendTo<{ result: Remote }>(
        "Runtime.callFunctionOn",
        {
          objectId: root,
          functionDeclaration: "function () { return this.activeElement; }", // i18n-exempt: a script the page runs
          objectGroup: GROUP,
        },
        sessionId,
      );
      if (!active.objectId) return null;
      const [{ result: facts }, { node }] = await Promise.all([
        page.sendTo<{ result: { value?: FieldFacts | null } }>(
          "Runtime.callFunctionOn",
          { objectId: active.objectId, functionDeclaration: FACTS, returnByValue: true },
          sessionId,
        ),
        page.sendTo<{ node: Described }>(
          "DOM.describeNode",
          { objectId: active.objectId, depth: 0 },
          sessionId,
        ),
      ]);
      if (facts.value) {
        const kind = fieldKind(facts.value);
        if (!kind) return null;
        const box = await boxOf(state.frames.targetOf(node.backendNodeId, sessionId));
        return { kind, ...(box ? { box } : {}) };
      }
      const inside = node.frameId ? state.frames.sessionOf(node.frameId, sessionId) : undefined;
      if (inside) {
        sessionId = inside;
        sessions.add(inside);
        root = await documentOf();
        continue;
      }
      const next =
        node.contentDocument ??
        // An input's own drawing is a root of the browser's, with nothing of the page's in it.
        node.shadowRoots?.find((shadow) => shadow.shadowRootType !== "user-agent");
      root = next ? await objectOf(next.backendNodeId) : undefined;
    }
    return null;
  } finally {
    for (const session of sessions)
      void page
        .sendTo("Runtime.releaseObjectGroup", { objectGroup: GROUP }, session)
        .catch(() => undefined);
  }
}

import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useCallback, useEffect, useRef } from "react";
import { Button } from "../core/Button";
import {
  HEADING_STYLE,
  META_STYLE,
  NO_DRAG,
  tabRing,
  useViewerFade,
  useViewerKeys,
  ViewerShell,
} from "./ViewerShell";

/**
 * Text read over the whole window, the picture viewer's twin (the design skill's
 * `components/cards/PictureViewer.prompt.md`, "A proof log" and "Text not sent yet"): a kept proof
 * log (`LogReader`) and a long paste or text file still waiting in a message box
 * (`PastedTextChip`) draw this one surface.
 *
 * The reader owns its own leaving, as the viewer does: `onClose` is called once it is gone, and
 * the caller returns focus to what opened it.
 */

/** The text to read, or the words that stand in its place while there is none. */
export type ReaderContent = { text: string } | { state: string; words: string };

export type TextReaderProps = {
  /** What the dialog is called. */
  label: string;
  /** The data attribute that names this reader, such as `data-log-reader`. */
  marker: string;
  name: string;
  /** The text's size, and its lines where the caller counts them. */
  size: string;
  content: ReaderContent;
  closeLabel: string;
  /**
   * Remove from message, for text still waiting in a message box; `off` while that box's line is
   * leaving. It closes the reader, and `onClose` is told the text was removed.
   */
  remove?: { off: boolean } | undefined;
  onClose: (removed: boolean) => void;
};

export function TextReader({
  label,
  marker,
  name,
  size,
  content,
  closeLabel,
  remove,
  onClose,
}: TextReaderProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLPreElement>(null);
  const removed = useRef(false);
  const closed = useCallback(() => onClose(removed.current), [onClose]);
  const { shown, leaving, open, close } = useViewerFade(dialogRef, closed);
  const readable = "text" in content;

  // In on the frame after the first paint at opacity 0, as the picture viewer fades in.
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus moves in once, on opening
  useEffect(() => {
    dialogRef.current?.focus();
    open();
  }, []);

  // The text takes focus once it is there, so the reading keys scroll it at once.
  useEffect(() => {
    if (!readable) return;
    const dialog = dialogRef.current;
    if (dialog && document.activeElement === dialog) textRef.current?.focus();
  }, [readable]);

  // Esc and the Tab ring, captured at the window so they never reach the stack underneath.
  useViewerKeys(leaving, (event) => {
    if (event.key === "Escape") {
      close();
    } else if (event.key !== "Tab" || !tabRing(event, dialogRef.current)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  });

  return (
    <ViewerShell
      dialogRef={dialogRef}
      label={label}
      marker={marker}
      shown={shown}
      leaving={leaving}
      heading={
        <span data-log-name="" style={HEADING_STYLE}>
          {name}
        </span>
      }
      meta={
        <span data-log-size="" style={META_STYLE}>
          {size}
        </span>
      }
      tools={
        remove && (
          <Button
            variant="ghost"
            size="sm"
            data-viewer-remove=""
            disabled={remove.off}
            onClick={() => {
              removed.current = true;
              close();
            }}
            style={NO_DRAG}
          >
            {m.uiPictureViewerRemove()}
          </Button>
        )
      }
      closeLabel={closeLabel}
      close={close}
    >
      {/* The backdrop's click is the pointer's twin of Esc, which the window
          listener above already gives the keyboard. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the backdrop, see above */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Esc is its key */}
      <div
        data-log-row=""
        onClick={(event) => {
          if (event.target === event.currentTarget) close();
        }}
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          justifyContent: "center",
          padding: "0 var(--space-8) var(--space-8)",
        }}
      >
        {"text" in content ? (
          <pre
            ref={textRef}
            data-log-text=""
            // The text's own direction, so a log in a right-to-left window reads as written.
            dir="auto"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region the keyboard reads
            tabIndex={0}
            style={TEXT_STYLE}
          >
            {content.text}
          </pre>
        ) : (
          <p
            data-log-state={content.state}
            style={{
              alignSelf: "center",
              margin: 0,
              color: "var(--fg-2)",
              fontSize: "var(--text-sm)",
            }}
          >
            {content.words}
          </p>
        )}
      </div>
    </ViewerShell>
  );
}

const TEXT_STYLE: React.CSSProperties = {
  margin: 0,
  width: "100%",
  maxWidth: "120ch",
  overflow: "auto",
  padding: "var(--space-4)",
  fontFamily: "var(--font-mono)",
  fontSize: "var(--text-xs)",
  lineHeight: 1.6,
  color: "var(--fg-1)",
  background: "var(--bg-1)",
  borderRadius: "var(--radius-s)",
  boxShadow: "var(--shadow-2)",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  // Over the `plaintext` the browser gives a `pre` with `dir="auto"`, under which Chromium takes
  // over a minute to lay out one 5 MB line, such as a minified file.
  unicodeBidi: "isolate",
};

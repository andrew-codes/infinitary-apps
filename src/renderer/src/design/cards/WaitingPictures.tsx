import { fileSizeWords } from "@shared/attachments";
import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ImageAttachment } from "../core/ComposerField";
import { IconButton } from "../core/IconButton";
import { labelArrival } from "../core/iconLabel";
import { focusWithRing } from "../focus";
import { motionToken } from "../motion";
import { PictureViewer, type ViewerPicture } from "./PictureViewer";

/**
 * The pictures waiting in a message box before it is sent (the design skill's
 * `components/voice/VoiceInput.prompt.md`, "Waiting pictures";
 * `docs/composer.md`, "Files"): one chip each with a thumbnail at the
 * picture's own shape, its name and size and Remove. Resting the mouse on a
 * thumbnail, or Tab reaching it, shows a peek above the box; a press, Enter
 * or Space opens the picture in the viewer, which pages the box's pictures
 * and takes one out with Remove from message. The main and overlay message
 * box, a card's reply row and the Crewmate tab box draw this same row.
 */

/** The peek's picture fits within this box at its own shape (the design skill's VoiceInput, "The peek"). */
export const PEEK_MAX = { width: 320, height: 240 } as const;
/** The peek's distance from the message box and the window's edges. */
const PEEK_GAP = 8;

const ICON_X = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M18 6 6 18M6 6l12 12" />
  </svg>
);

const CHIP_STYLE: React.CSSProperties = {
  display: "flex",
  flex: "0 0 auto",
  alignItems: "center",
  gap: "var(--space-2)",
  padding: "var(--space-1)",
  borderRadius: "var(--radius-s)",
  background: "var(--bg-2)",
  border: "1px solid var(--line-1)",
  fontSize: "var(--text-xs)",
};

const THUMB_BUTTON: React.CSSProperties = {
  display: "flex",
  flex: "0 0 auto",
  padding: 0,
  margin: 0,
  border: 0,
  background: "none",
  color: "inherit",
  cursor: "zoom-in",
  borderRadius: "var(--radius-xs)",
};

const THUMB: React.CSSProperties = {
  display: "block",
  height: "var(--space-7)",
  width: "auto",
  minWidth: "var(--space-6)",
  maxWidth: "calc(var(--space-9) - var(--space-2))",
  objectFit: "cover",
  boxSizing: "border-box",
  borderRadius: "var(--radius-xs)",
  border: "1px solid var(--line-1)",
};

/** A waiting picture's name: a picture pasted with none reads as the composer's word for one. */
function nameOf(image: WaitingPicture): string {
  return image.name?.trim() || m.uiVoiceImage();
}

/** The picture's size from its preview, a base64 data URL: three bytes for every four characters. */
function bytesOf(image: WaitingPicture): number {
  const payload = image.preview.length - image.preview.indexOf(",") - 1;
  return Math.floor((payload * 3) / 4);
}

/** What a chip draws of a waiting picture: VoiceInput hands over no bytes beside the preview. */
export type WaitingPicture = Pick<ImageAttachment, "id" | "preview" | "name">;

type Peek = { id: string; thumb: HTMLElement };

export type WaitingPicturesProps = {
  images: readonly WaitingPicture[];
  /** The chip's marker, which the box's tests and journeys read: `data-voice-input-attachment` or `data-card-reply-picture`. */
  marker: "data-voice-input-attachment" | "data-card-reply-picture";
  /** The message box the peek sits above and clear of. */
  box: React.RefObject<HTMLElement | null>;
  /** The box's field, which takes the focus when the viewer's last picture is removed. */
  field: React.RefObject<HTMLElement | null>;
  /** While the line leaves, nothing comes out of it: Remove is off, in the chip and the viewer. */
  sending?: boolean;
  onRemove: (id: string) => void;
};

/**
 * The chips themselves, with no row of their own: each box lays them out in its own chip row,
 * beside its pasted text and file chips.
 */
export function WaitingPictures({
  images,
  marker,
  box,
  field,
  sending = false,
  onRemove,
}: WaitingPicturesProps) {
  const [peek, setPeek] = useState<Peek | null>(null);
  // The peek as last set, read by the window's key listener before React draws it.
  const peekRef = useRef<Peek | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const goneAt = useRef(Number.NEGATIVE_INFINITY);
  const thumbs = useRef(new Map<string, HTMLButtonElement>());
  // The viewer's last picture was removed: its close puts the focus in the field.
  const emptied = useRef(false);
  // The viewer's close gives the focus back to a thumbnail, which shows no peek for it.
  const returning = useRef(false);
  // The thumbnail that opened the viewer, which its close gives the focus back to.
  const opener = useRef<string | null>(null);

  const show = useCallback((next: Peek) => {
    peekRef.current = next;
    setPeek(next);
  }, []);
  // Every key passes through here, so it sets state only when a peek shows: a state change
  // during a key's dispatch redraws whatever is open over the box, and a window key listener
  // that its redraw swaps (an expanded card part's) never hears that very key.
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    if (!peekRef.current) return;
    peekRef.current = null;
    goneAt.current = performance.now();
    setPeek(null);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // A peek whose picture left the box goes with it.
  useEffect(() => {
    if (peek && !images.some((image) => image.id === peek.id)) hide();
  }, [images, peek, hide]);

  // Typing, a drag or the window losing focus takes the peek away, and cancels one still waiting
  // to show; Esc takes it away and nothing else, as a fact's label does (docs/keyboard.md, "Facts
  // shown on rest").
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && peekRef.current) {
        event.preventDefault();
        event.stopPropagation();
      }
      hide();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("dragstart", hide, true);
    window.addEventListener("dragenter", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("dragstart", hide, true);
      window.removeEventListener("dragenter", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, [hide]);

  const rest = (id: string, thumb: HTMLElement) => {
    window.clearTimeout(timer.current);
    // Resting on a neighbour while one shows, or just after it went, moves it there at once.
    const arrival = labelArrival(peek !== null, performance.now() - goneAt.current);
    if (arrival !== "wait") {
      show({ id, thumb });
      return;
    }
    timer.current = window.setTimeout(
      () => show({ id, thumb }),
      motionToken(thumb, "--delay-label"),
    );
  };

  const shown = open === null ? -1 : images.findIndex((image) => image.id === open);
  const pictures: ViewerPicture[] = images.map((image) => ({
    src: image.preview,
    alt: nameOf(image),
    width: 0,
    height: 0,
  }));
  const peeked = peek ? images.find((image) => image.id === peek.id) : undefined;

  return (
    <>
      {images.map((image) => {
        const name = nameOf(image);
        return (
          <div key={image.id} {...{ [marker]: "" }} style={CHIP_STYLE}>
            <button
              type="button"
              ref={(node) => {
                if (node) thumbs.current.set(image.id, node);
                else thumbs.current.delete(image.id);
              }}
              data-waiting-picture-open=""
              aria-label={m.composerPictureOpen({ name })}
              style={THUMB_BUTTON}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") rest(image.id, event.currentTarget);
              }}
              onPointerLeave={(event) => {
                if (event.pointerType === "mouse") hide();
              }}
              onPointerDown={hide}
              onFocus={(event) => {
                // Tab reaching it shows the peek at once; a press's focus and the viewer's
                // closing do not.
                if (returning.current) returning.current = false;
                else if (event.currentTarget.matches(":focus-visible"))
                  show({ id: image.id, thumb: event.currentTarget });
              }}
              onBlur={hide}
              onClick={() => {
                hide();
                emptied.current = false;
                opener.current = image.id;
                setOpen(image.id);
              }}
            >
              <img src={image.preview} alt="" draggable={false} style={THUMB} />
            </button>
            <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
              <span
                style={{
                  maxWidth: "var(--space-9)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  color: "var(--fg-1)",
                }}
              >
                {name}
              </span>
              <span style={{ color: "var(--fg-3)", whiteSpace: "nowrap" }}>
                {fileSizeWords(bytesOf(image))}
              </span>
            </span>
            <IconButton
              label={m.uiVoiceRemove({ name })}
              disabled={sending}
              onClick={() => onRemove(image.id)}
            >
              {ICON_X}
            </IconButton>
          </div>
        );
      })}
      {peek && peeked && (
        <PicturePeek key={peeked.id} image={peeked} thumb={peek.thumb} box={box} />
      )}
      {shown >= 0 && (
        <PictureViewer
          title={m.composerPicturesNotSent()}
          pictures={pictures}
          index={shown}
          onIndex={(at) => {
            const now = images[at];
            if (now) setOpen(now.id);
          }}
          remove={{
            off: sending,
            act: (at) => {
              const gone = images[at];
              if (!gone) return;
              if (images.length === 1) emptied.current = true;
              // The viewer shows the next picture in its place, or the one before at the end.
              const next = images[at + 1] ?? images[at - 1];
              if (next) setOpen(next.id);
              onRemove(gone.id);
            },
          }}
          onClose={() => {
            // The opener, unless it was removed in the viewer: then the picture shown at close.
            const back =
              (opener.current === null ? undefined : thumbs.current.get(opener.current)) ??
              (open === null ? undefined : thumbs.current.get(open));
            opener.current = null;
            setOpen(null);
            if (emptied.current) {
              emptied.current = false;
              field.current?.focus();
            } else if (back) {
              returning.current = true;
              focusWithRing(back);
              returning.current = false;
            }
          }}
        />
      )}
    </>
  );
}

/**
 * The peek: the picture fitted within `PEEK_MAX` at its own shape, above the message box and
 * clear of it, lined up with its thumbnail and kept inside the window; below the box only where
 * the window has no room above. It is decoration: the thumbnail's name says the same words, so it
 * is hidden from assistive technology, and it never takes the pointer.
 */
function PicturePeek({
  image,
  thumb,
  box,
}: {
  image: WaitingPicture;
  thumb: HTMLElement;
  box: React.RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const [drawn, setDrawn] = useState(false);

  // A scroll that moves the thumbnail, such as Tab bringing a cut-off one into its row, places the
  // peek again; one that leaves it where it was, such as a transcript following its new lines,
  // changes nothing.
  const measure = useCallback(() => {
    const peek = ref.current;
    if (!peek) return;
    const size = peek.getBoundingClientRect();
    const from = thumb.getBoundingClientRect();
    const frame = (box.current ?? thumb).getBoundingClientRect();
    const rtl = getComputedStyle(thumb).direction === "rtl";
    const start = rtl ? from.right - size.width : from.left;
    const left = Math.min(
      Math.max(PEEK_GAP, start),
      Math.max(PEEK_GAP, window.innerWidth - size.width - PEEK_GAP),
    );
    const above = frame.top - PEEK_GAP - size.height;
    const top = above >= PEEK_GAP ? above : frame.bottom + PEEK_GAP;
    setPlace((was) => (was?.left === left && was.top === top ? was : { left, top }));
  }, [thumb, box]);
  useLayoutEffect(() => {
    if (drawn) measure();
  }, [drawn, measure]);
  useEffect(() => {
    if (!drawn) return;
    window.addEventListener("scroll", measure, true);
    return () => window.removeEventListener("scroll", measure, true);
  }, [drawn, measure]);

  return createPortal(
    <div
      ref={ref}
      data-waiting-picture-peek=""
      aria-hidden="true"
      style={{
        position: "fixed",
        left: place?.left ?? 0,
        top: place?.top ?? 0,
        visibility: place ? "visible" : "hidden",
        zIndex: 25,
        pointerEvents: "none",
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-1)",
        padding: "var(--space-2)",
        borderRadius: "var(--radius-m)",
        background: "var(--bg-2)",
        border: "1px solid var(--line-2)",
        boxShadow: "var(--shadow-2)",
        maxWidth: PEEK_MAX.width + 2 * PEEK_GAP,
      }}
    >
      <img
        src={image.preview}
        alt=""
        onLoad={() => setDrawn(true)}
        ref={(node) => {
          if (node?.complete && node.naturalWidth > 0) setDrawn(true);
        }}
        style={{
          display: "block",
          maxWidth: PEEK_MAX.width,
          maxHeight: PEEK_MAX.height,
          width: "auto",
          height: "auto",
          objectFit: "contain",
          borderRadius: "var(--radius-xs)",
        }}
      />
      <span
        style={{
          display: "flex",
          gap: "var(--space-1)",
          minWidth: 0,
          fontSize: "var(--text-xs)",
          lineHeight: "var(--leading-body)",
          whiteSpace: "nowrap",
        }}
      >
        <span
          style={{
            color: "var(--fg-1)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            minWidth: 0,
          }}
        >
          {nameOf(image)}
        </span>
        <span style={{ color: "var(--fg-3)", flex: "0 0 auto" }}>
          {m.composerPicturePeekHint()}
        </span>
      </span>
    </div>,
    document.body,
  );
}

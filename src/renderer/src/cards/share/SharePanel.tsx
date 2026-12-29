import { windowFrameDocument, windowFrameMessage } from "@shared/browserFrames";
import {
  CARD_LINK_ALLOWANCE,
  type CardLinkRefusal,
  type CardLinkView,
  HIDDEN_WORD_MAX,
  HIDDEN_WORDS_MAX,
  type PrivateDetailKind,
  type ShareChoices,
  type ShareLook,
  type SharePreview,
} from "@shared/cardLinks";
import { currentLanguage } from "@shared/i18n/current";
import { formatDate, formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { FRAME_BRIDGE_VERSION, frameMessageSchema } from "@shared/plugins/bridge";
import { FRAME_SANDBOX, SRCDOC_FRAME_CSP } from "@shared/plugins/containment";
import { buildFrameDocument } from "@shared/plugins/frameDocument";
import { SHARED_NAME_MAX } from "@shared/share/sharedCard";
import type React from "react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useShellStore } from "../../app/store";
import { Button, Input, Switch } from "../../design";
import { useModalKeys } from "../../design/core/modalKeys";
import { postToFrame } from "../../plugins/frames/postToFrame";
import { cardStylesheet } from "../prototypeSrcdoc";
import { useCardLinks } from "./cardLinksView";
import { sharePreviewPage } from "./previewPage";
import { ShareDaysSelect } from "./ShareDaysSelect";
import { postsOwed, SharePosts, useSharePosts } from "./SharePosts";
import { useSharePanel } from "./sharePanelStore";

const KIND_WORDS: Record<PrivateDetailKind, () => string> = {
  path: m.cardShareKindPath,
  computer: m.cardShareKindComputer,
  email: m.cardShareKindEmail,
  address: m.cardShareKindAddress,
  key: m.cardShareKindKey,
};

const REFUSAL_WORDS: Record<CardLinkRefusal, () => string> = {
  disabled: m.cardShareRefusedDisabled,
  closed: m.cardShareRefusedClosed,
  "not-shareable": m.cardShareRefusedNotShareable,
  "too-big": m.cardShareRefusedTooBig,
  "open-links": m.cardShareRefusedOpenLinks,
  "too-many": m.cardShareRefusedTooMany,
  unavailable: m.cardShareRefusedUnavailable,
  unreachable: m.cardShareRefusedUnreachable,
  gone: m.cardShareRefusedGone,
  changed: m.cardShareRefusedChanged,
};

const QUIET: React.CSSProperties = {
  margin: 0,
  fontSize: "var(--text-sm)",
  color: "var(--fg-3)",
  lineHeight: "var(--leading-body)",
};

const HEADING: React.CSSProperties = {
  margin: 0,
  fontSize: "var(--text-sm)",
  fontWeight: 500,
  color: "var(--fg-1)",
};

function look(seen?: string, post?: string): ShareLook {
  return {
    style: cardStylesheet(),
    language: currentLanguage(),
    ...(seen ? { seen } : {}),
    ...(post ? { post } : {}),
  };
}

/** The window's one Share panel, open while `useSharePanel` names a card. */
export function SharePanelHost() {
  const cardId = useSharePanel((s) => s.cardId);
  const close = useSharePanel((s) => s.close);
  return cardId ? <SharePanel key={cardId} cardId={cardId} onClose={close} /> : null;
}

/**
 * The Share panel (docs/card-links.md, "The Share panel"; design skill `components/cards/SharePanel.prompt.md`):
 * the finished page, the private details found, the words the author hides, pictures left out, the name people see,
 * what stays on this computer and how long the link lasts. Nothing leaves until Create link, or Update link on a card
 * already shared; every other control only builds the preview again. The one part anyone who sees the link can read
 * without its key is the preview for posts and chats, drawn beside its switch (`SharePosts`).
 */
export function SharePanel({ cardId, onClose }: { cardId: string; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const nameId = useId();
  const daysId = useId();
  const [preview, setPreview] = useState<SharePreview | null>(null);
  const live = useCardLinks();
  const [choices, setChoices] = useState<ShareChoices | null>(null);
  const [link, setLink] = useState<CardLinkView | null>(null);
  const [refusal, setRefusal] = useState<CardLinkRefusal | null>(null);
  const [busy, setBusy] = useState<"create" | "update" | "end" | "decision" | null>(null);
  const [copied, setCopied] = useState(false);
  /** A choice changed since the link's copy was sent, so Update link has something to send. */
  const [dirty, setDirty] = useState(false);
  const [word, setWord] = useState("");
  const selected = useRef("");
  const hideSelection = useRef<HTMLButtonElement>(null);
  useModalKeys(root, onClose);
  const posts = useSharePosts(cardId, choices, { digest: preview?.digest, linkId: link?.id, look });

  const build = useCallback(
    (next: ShareChoices | null) => {
      void window.infinitary.cardLinks.preview(cardId, next, look()).then(
        (answer) => {
          if (!answer.ok) {
            setRefusal(answer.refusal);
            return;
          }
          setPreview(answer.preview);
          setChoices(answer.preview.choices);
          setLink(answer.preview.link ?? null);
        },
        () => setRefusal("unavailable"),
      );
    },
    [cardId],
  );
  useEffect(() => build(null), [build]);

  const change = (next: Partial<ShareChoices>) => {
    if (!choices) return;
    const merged = { ...choices, ...next };
    setChoices(merged);
    if (link) setDirty(true);
    build(merged);
  };

  // A card revised while the panel was open: the app refused to send what the author has not seen, so the page is
  // drawn again from the card as it is now.
  const refused = (answer: CardLinkRefusal) => {
    setRefusal(answer);
    if (answer === "changed") build(choices);
  };

  const hide = (text: string) => {
    const words = text.trim().slice(0, HIDDEN_WORD_MAX);
    if (!choices || !words || choices.hide.includes(words)) return;
    if (choices.hide.length >= HIDDEN_WORDS_MAX) return;
    change({ hide: [...choices.hide, words] });
  };

  const create = async () => {
    if (!choices) return;
    setBusy("create");
    setRefusal(null);
    try {
      const now = await posts.settled();
      if (!now.choices) return;
      const made = await window.infinitary.cardLinks.create(
        cardId,
        now.choices,
        look(now.digest, now.post),
      );
      if (made.ok) {
        setLink(made.link);
        setDirty(false);
      } else refused(made.refusal);
    } catch {
      setRefusal("unavailable");
    } finally {
      setBusy(null);
    }
  };

  const update = async () => {
    if (!choices || !link) return;
    setBusy("update");
    setRefusal(null);
    try {
      const now = await posts.settled();
      if (!now.choices) return;
      const sent = await window.infinitary.cardLinks.update(
        link.id,
        now.choices,
        look(now.digest, now.post),
      );
      if (sent.ok) {
        setLink(sent.link);
        setDirty(false);
      } else {
        refused(sent.refusal);
        if (sent.refusal === "gone") setLink(null);
      }
    } catch {
      setRefusal("unavailable");
    } finally {
      setBusy(null);
    }
  };

  const end = async () => {
    if (!link) return;
    setBusy("end");
    setRefusal(null);
    try {
      const ended = await window.infinitary.cardLinks.end(link.id);
      if (ended.ok) setLink(null);
      else setRefusal(ended.refusal);
    } catch {
      setRefusal("unavailable");
    } finally {
      setBusy(null);
    }
  };

  const showDecision = async (on: boolean) => {
    if (!link) return;
    setBusy("decision");
    try {
      const shown = await window.infinitary.cardLinks.showDecision(link.id, on);
      if (shown.ok) setLink(shown.link);
      else setRefusal(shown.refusal);
    } catch {
      setRefusal("unavailable");
    } finally {
      setBusy(null);
    }
  };

  const copy = () => {
    if (!link) return;
    void navigator.clipboard.writeText(link.url).then(
      () => setCopied(true),
      () => {},
    );
  };

  // The live view follows every create, end and expiry from any window; the preview's copy is as it was when built.
  const allowance = live?.allowance ?? preview?.allowance;
  // A preview still on its way when Create link answered is heard of from the live view once it lands.
  const held =
    link?.preview === "unsure" ? live?.links.find((one) => one.id === link.id) : undefined;
  const linkNow = held ? { ...link, preview: held.preview } : link;
  const owed = linkNow ? postsOwed(posts, linkNow) : undefined;

  return createPortal(
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "var(--space-4)",
        background: "color-mix(in srgb, var(--bg-0) 80%, transparent)",
        backdropFilter: "var(--blur-overlay)",
        WebkitBackdropFilter: "var(--blur-overlay)",
      }}
    >
      <div
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-share-panel=""
        style={{
          width: "min(calc(9 * var(--space-9)), 100%)",
          maxHeight: "calc(100dvh - 2 * var(--space-4))",
          overflowY: "auto",
          boxSizing: "border-box",
          background: "var(--bg-2)",
          border: "1px solid var(--line-2)",
          borderRadius: "var(--radius-l)",
          boxShadow: "var(--shadow-2)",
          padding: "var(--space-5)",
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-4)",
          textAlign: "start",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
          <h2
            id={titleId}
            style={{ margin: 0, fontSize: "var(--text-md)", fontWeight: 500, color: "var(--fg-1)" }}
          >
            {m.cardShareTitle()}
          </h2>
          <p style={QUIET}>{m.cardShareLead()}</p>
        </div>
        {preview?.scripts ? (
          <p data-share-scripts="" style={{ ...QUIET, color: "var(--warn)" }}>
            {m.cardShareScripts()}
          </p>
        ) : null}
        {preview ? (
          <PreviewFrame
            preview={preview}
            onSelection={(text, focus) => {
              selected.current = text;
              if (focus) hideSelection.current?.focus();
            }}
          />
        ) : refusal ? null : (
          <p style={QUIET}>{m.cardShareReading()}</p>
        )}
        {preview && choices ? (
          <>
            <section
              data-share-hide=""
              style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}
            >
              <h3 style={HEADING}>{m.cardShareHideHeading()}</h3>
              <p style={QUIET}>{m.cardShareHideLead()}</p>
              <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
                <Button
                  variant="secondary"
                  size="sm"
                  data-share-hide-selection=""
                  ref={hideSelection}
                  onClick={() => hide(selected.current)}
                >
                  {m.cardShareHideSelection()}
                </Button>
                <Input
                  aria-label={m.cardShareHideWords()}
                  placeholder={m.cardShareHideWords()}
                  value={word}
                  maxLength={HIDDEN_WORD_MAX}
                  data-share-hide-field=""
                  onChange={(event) => setWord(event.target.value)}
                  onSend={() => {
                    hide(word);
                    setWord("");
                  }}
                  style={{ flex: "1 1 16ch" }}
                />
              </div>
              {choices.hide.length > 0 ? (
                <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 4 }}>
                  {choices.hide.map((hidden) => (
                    <li
                      key={hidden}
                      data-share-hidden-word=""
                      style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}
                    >
                      <span className="inf-mono" style={{ ...QUIET, color: "var(--fg-2)" }}>
                        {hidden}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => change({ hide: choices.hide.filter((w) => w !== hidden) })}
                      >
                        {m.cardShareUnhide()}
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
            <section
              data-share-details=""
              style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}
            >
              <h3 style={HEADING}>{m.cardShareDetailsHeading()}</h3>
              <p style={QUIET}>
                {preview.details.length ? m.cardShareDetailsLead() : m.cardShareDetailsNone()}
              </p>
              {preview.details.map((detail) => (
                <div
                  key={detail.id}
                  data-share-detail={detail.kind}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "var(--space-3)",
                  }}
                >
                  <span style={{ minWidth: 0, display: "grid" }}>
                    <span style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
                      {detail.kind === "key" && detail.text !== undefined
                        ? m.cardShareKindNamed()
                        : KIND_WORDS[detail.kind]()}{" "}
                      · {m.cardShareDetailCount({ count: detail.count })}
                    </span>
                    <span
                      className="inf-mono"
                      style={{ ...QUIET, overflowWrap: "anywhere", color: "var(--fg-1)" }}
                    >
                      {detail.text ?? m.cardShareKeyNeverShown()}
                    </span>
                  </span>
                  {detail.text === undefined ? null : (
                    <Switch
                      aria-label={m.cardShareDetailShow({ text: detail.text })}
                      checked={detail.shown}
                      onChange={(on) =>
                        change({
                          show: on
                            ? [...choices.show, detail.id]
                            : choices.show.filter((id) => id !== detail.id),
                        })
                      }
                    />
                  )}
                </div>
              ))}
            </section>
            {preview.pictures.length > 0 ? (
              <section
                data-share-pictures=""
                style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}
              >
                <h3 style={HEADING}>{m.cardSharePicturesHeading()}</h3>
                <p style={QUIET}>{m.cardSharePicturesLead()}</p>
                {preview.pictures.map((picture, index) => (
                  <div
                    key={picture.file}
                    data-share-picture={picture.file}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "var(--space-3)",
                    }}
                  >
                    <span style={{ ...QUIET, color: "var(--fg-2)", overflowWrap: "anywhere" }}>
                      {picture.alt || m.cardSharePictureNumber({ number: formatNumber(index + 1) })}
                    </span>
                    <Switch
                      label={m.cardSharePictureLeaveOut()}
                      labelPosition="before"
                      checked={picture.leftOut}
                      onChange={(out) =>
                        change({
                          leaveOut: out
                            ? [...choices.leaveOut, picture.file]
                            : choices.leaveOut.filter((file) => file !== picture.file),
                        })
                      }
                    />
                  </div>
                ))}
              </section>
            ) : null}
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
              <label htmlFor={nameId} style={HEADING}>
                {m.cardShareName()}
              </label>
              <span style={QUIET}>{m.cardShareNameLead()}</span>
              <Input
                id={nameId}
                value={choices.name ?? ""}
                maxLength={SHARED_NAME_MAX}
                data-share-name=""
                onChange={(event) => {
                  const name = event.target.value;
                  const { name: _drop, ...rest } = choices;
                  setChoices(name ? { ...rest, name } : rest);
                  if (link) setDirty(true);
                }}
                onBlur={() => build(choices)}
              />
            </div>
            <SharePosts posts={posts} link={linkNow} />
            <section
              data-share-stays=""
              style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}
            >
              <h3 style={HEADING}>{m.cardShareStaysHeading()}</h3>
              <p style={QUIET}>{m.cardShareStays()}</p>
              {preview.files.length > 0 ? (
                <p style={QUIET}>{m.cardShareStaysFiles({ names: preview.files.join(", ") })}</p>
              ) : null}
              {preview.recordings ? <p style={QUIET}>{m.cardShareStaysRecordings()}</p> : null}
            </section>
            {link || !allowance ? null : (
              <label
                htmlFor={daysId}
                style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}
              >
                <span style={HEADING}>{m.cardShareDays()}</span>
                <ShareDaysSelect
                  id={daysId}
                  allowance={allowance}
                  days={choices.days}
                  onChange={(days) => change({ days })}
                />
              </label>
            )}
            {allowance ? (
              <p data-share-allowance="" style={QUIET}>
                {allowance.unlimited
                  ? m.cardShareAllowanceUnlimited({ count: allowance.inUse })
                  : m.cardShareAllowance({
                      inUse: formatNumber(allowance.inUse),
                      links: formatNumber(allowance.links),
                    })}{" "}
                {allowance.links < CARD_LINK_ALLOWANCE.links
                  ? allowance.grows
                    ? m.cardShareFirstWeekGrows({
                        links: formatNumber(allowance.links),
                        days: formatNumber(allowance.days),
                        fullLinks: formatNumber(CARD_LINK_ALLOWANCE.links),
                        fullDays: formatNumber(CARD_LINK_ALLOWANCE.days),
                        date: formatDate(allowance.grows, { month: "long", day: "numeric" }),
                      })
                    : m.cardShareFirstWeek({
                        links: formatNumber(allowance.links),
                        days: formatNumber(allowance.days),
                        fullLinks: formatNumber(CARD_LINK_ALLOWANCE.links),
                        fullDays: formatNumber(CARD_LINK_ALLOWANCE.days),
                      })
                  : null}
              </p>
            ) : null}
          </>
        ) : null}
        {link ? (
          <section
            data-share-link=""
            style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}
          >
            <p
              className="inf-mono"
              data-share-link-url=""
              style={{ ...QUIET, color: "var(--fg-1)", overflowWrap: "anywhere" }}
            >
              {link.url}
            </p>
            <p style={QUIET}>
              {m.cardShareLinkUntil({
                date: formatDate(link.expiresAt, { month: "long", day: "numeric" }),
              })}
              {link.changed ? ` ${m.cardShareChanged()}` : ""}
            </p>
            <Switch
              label={m.cardShareShowDecision()}
              checked={link.showDecision}
              disabled={busy !== null}
              onChange={(on) => void showDecision(on)}
            />
            <p style={QUIET}>{m.cardShareShowDecisionLead()}</p>
          </section>
        ) : null}
        {refusal ? (
          <p role="alert" data-share-refusal={refusal} style={{ ...QUIET, color: "var(--danger)" }}>
            {REFUSAL_WORDS[refusal]()}
          </p>
        ) : null}
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            flexWrap: "wrap",
            gap: "var(--space-2)",
          }}
        >
          <Button variant="ghost" size="sm" onClick={onClose}>
            {m.cardShareClose()}
          </Button>
          {link ? (
            <>
              <Button
                variant="danger"
                size="sm"
                data-share-end=""
                pending={busy === "end"}
                disabled={busy !== null}
                onClick={() => void end()}
              >
                {m.cardShareEnd()}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                data-share-update=""
                pending={busy === "update"}
                disabled={busy !== null || !preview || !(link.changed || dirty || owed)}
                onClick={() => void update()}
              >
                {m.cardShareUpdate()}
              </Button>
              <Button variant="primary" size="sm" data-share-copy="" onClick={copy}>
                {copied ? m.cardShareCopied() : m.cardShareCopyLink()}
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              size="sm"
              data-share-create=""
              pending={busy === "create"}
              disabled={busy !== null || !preview || refusal === "disabled"}
              onClick={() => void create()}
            >
              {m.cardShareCreate()}
            </Button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * The finished page as the link shows it: the copy's markup under the card stylesheet, in a card frame - scripts on
 * for the frame's own bridge alone, never the window's origin (docs/architecture.md, D-9). The bridge reports the
 * words the author selects as it does for a note in the app, and that report is all the panel reads from the frame.
 */
function PreviewFrame({
  preview,
  onSelection,
}: {
  preview: SharePreview;
  /** `focus`: the words were picked by Tab or Enter, which the bridge holds back, so the panel moves focus on. */
  onSelection: (text: string, focus: boolean) => void;
}) {
  const theme = useShellStore((s) => s.theme);
  // The preview hears no theme message, so it is born with the window's choice on personal details.
  const hidden = !useShellStore((s) => s.privateDetailsShown);
  const frame = useRef<HTMLIFrameElement>(null);
  const srcdoc = useMemo(
    () =>
      buildFrameDocument({
        csp: SRCDOC_FRAME_CSP,
        theme,
        style: cardStylesheet(),
        html: sharePreviewPage({ title: preview.title, html: preview.html }),
        private: hidden,
      }),
    [preview.title, preview.html, theme, hidden],
  );
  const [height, setHeight] = useState<number | null>(null);
  /** The document the frame has drawn, so `data-frame-drawn` marks only the page now asked for. */
  const [drawn, setDrawn] = useState<string | null>(null);
  const selected = useRef(onSelection);
  selected.current = onSelection;
  useEffect(() => {
    let documentId: string | undefined;
    const send = (message: Record<string, unknown>) =>
      postToFrame(frame.current?.contentWindow, { fm: FRAME_BRIDGE_VERSION, ...message });
    const heard = (event: MessageEvent) => {
      if (event.source === null || event.source !== frame.current?.contentWindow) return;
      const parsed = frameMessageSchema.safeParse(windowFrameMessage(event.data));
      if (!parsed.success) return;
      const message = parsed.data;
      if (message.type === "ready") {
        if (documentId || !message.document) return;
        documentId = message.document;
        send({ type: "initialize", document: documentId });
        // Notes stay off; the bridge's selection report is what the panel takes, with no part lit.
        send({ type: "annotation", document: documentId, mode: false, queued: [] });
        return;
      }
      if (!documentId || ("document" in message && message.document !== documentId)) return;
      if (message.type === "resize") {
        // A width of 0 is a layout before the frame's width reached it, as frameController skips (INF-4619).
        if (message.width === 0) return;
        const border = 2;
        setHeight(Math.ceil(message.height) + border);
        if (message.initialized) setDrawn(srcdoc);
      } else if (message.type === "annotate" && message.target.span) {
        const text = message.target.excerpt.trim();
        if (text) selected.current(text, message.focus);
        send({ type: "annotation", document: documentId, mode: false, queued: [] });
      } else if (message.type === "selection-cleared") {
        selected.current("", false);
      }
    };
    window.addEventListener("message", heard);
    return () => window.removeEventListener("message", heard);
  }, [srcdoc]);
  return (
    <iframe
      ref={frame}
      title={m.cardSharePreview()}
      data-share-preview=""
      {...(drawn === srcdoc ? { "data-frame-drawn": "" } : {})}
      sandbox={FRAME_SANDBOX}
      srcDoc={windowFrameDocument(srcdoc)}
      style={{
        width: "100%",
        // The hairline counts inside the full width, or the frame is 2px wider than the panel, which then scrolls
        // sideways.
        boxSizing: "border-box",
        height: height ?? "min(50dvh, calc(6 * var(--space-9)))",
        maxHeight: "min(50dvh, calc(6 * var(--space-9)))",
        // The panel scrolls as a whole; a column that shrank the frame would cut the page it shows.
        flexShrink: 0,
        border: "1px solid var(--line-1)",
        borderRadius: "var(--radius-m)",
        background: "var(--bg-1)",
      }}
    />
  );
}

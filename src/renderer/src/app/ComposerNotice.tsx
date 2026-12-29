import { COMPOSER_NOTICE_WORDS, type ComposerNotice as ComposerNoticeKind } from "@shared/composer";
import * as m from "@shared/i18n/messages.generated";
import { useEffect } from "react";
import { Button } from "../design";
import { isView, namedNoticeWords } from "../devices/viewWords";
import { NoticeStrip } from "./NoticeStrip";
import { useShellStore } from "./store";

/**
 * The composer's one quiet line under the input: why a draft was kept or a
 * pasted picture was refused. Plain words, no error color - nothing was
 * lost, and this says where it went. Hidden when there is nothing to say.
 *
 * It says too when a change may not outlast a power cut (docs/composer.md, "Recall
 * and a failed send"): one made anywhere in this window, a message, a card's press
 * or a setting, or work a card's press started in any window or phone. One is
 * in front at a time, the message box's on Home and in the card overlay and
 * `SettingsSaveNotice` where no message box shows, so each listens; the phone
 * layout keeps the message box's mounted behind its pages.
 */
export function ComposerNotice({ width }: { width: string }) {
  const notice = useShellStore((s) => s.composerNotice);
  const dismiss = useShellStore((s) => s.dismissComposerNotice);
  const show = useShellStore((s) => s.showComposerNotice);
  useEffect(() => window.infinitary.app.onSaveUnconfirmed(() => show("not-on-disk")), [show]);
  if (!notice) return null;
  return <ComposerNoticeView width={width} notice={notice} onDismiss={dismiss} />;
}

/**
 * Settings has no message box, so the one line that is about any change, not only
 * a message, stands at the foot of the window there, where the key reminder gives way to it.
 */
export function SettingsSaveNotice({ width }: { width: string }) {
  const unsaved = useShellStore((s) => s.composerNotice === "not-on-disk");
  return (
    <div
      hidden={!unsaved}
      style={{
        position: "absolute",
        left: "50%",
        bottom: "var(--space-3)",
        transform: "translateX(-50%)",
        borderRadius: "var(--radius-m)",
        boxShadow: "var(--shadow-2)",
      }}
    >
      <ComposerNotice width={width} />
    </div>
  );
}

/** The same notice and dismiss control in the main composer and a card reply. */
export function ComposerNoticeView({
  width,
  notice,
  onDismiss,
}: {
  width: string;
  notice: ComposerNoticeKind;
  onDismiss: () => void;
}) {
  // On an app controlling another Mac, a notice about that Mac names it.
  const thisMac = useShellStore((s) => s.thisMac);
  const words =
    (isView(thisMac) ? namedNoticeWords(notice, thisMac) : null) ?? COMPOSER_NOTICE_WORDS[notice];
  return (
    <NoticeStrip width={width} data-composer-notice={notice}>
      <span style={{ flex: 1, fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>{words}</span>
      <Button variant="ghost" size="sm" onClick={onDismiss} style={{ flexShrink: 0 }}>
        {m.shellComposerNoticeDismiss()}
      </Button>
    </NoticeStrip>
  );
}

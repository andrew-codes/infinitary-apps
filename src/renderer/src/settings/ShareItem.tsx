import * as m from "@shared/i18n/messages.generated";
import type { ShareAskKind, ShareItem, ShareStart } from "@shared/listingShare";
import { useCallback, useState } from "react";
import { useShellStore } from "../app/store";
import { Button } from "../design";
import { isView } from "../devices/viewWords";

/**
 * Share on a row of the captain's own panels and runbooks (docs/listing-share.md,
 * "Where it starts"): the press starts the task that prepares the share, and
 * the row says so until the tab closes. Nothing is public before that task's
 * card asks.
 */

const keyOf = ({ kind, id }: ShareItem) => `${kind}:${id}`;
const pressOf = (item: ShareItem, ask: ShareAskKind) => `${ask}:${keyOf(item)}`;

type ShareLine = { words: string; failed: boolean };

const failedWords = (ask: ShareAskKind) =>
  ask === "take-back" ? m.communityTakeBackFailed() : m.listingShareFailed();

function lineOf(answer: ShareStart, ask: ShareAskKind): ShareLine {
  if (answer.started)
    return {
      words: answer.already ? m.listingShareAlready() : m.listingShareStarted(),
      failed: false,
    };
  if (answer.why === "runbook-off")
    return {
      words: m.listingShareRunbookOff({ runbook: m.settingsRunbookShareName() }),
      failed: true,
    };
  return {
    words: answer.why === "not-yours" ? m.listingShareNotYours() : failedWords(ask),
    failed: true,
  };
}

/** Whether the first mate this window works with starts a share, and each row's press, a share or a take back, and line. */
export function useShare() {
  const thisMac = useShellStore((s) => s.thisMac);
  const offered = !isView(thisMac) || thisMac.sharesListings === true;
  const [pending, setPending] = useState<string | null>(null);
  const [lines, setLines] = useState<ReadonlyMap<string, ShareLine>>(new Map());
  const share = useCallback(async (item: ShareItem, ask: ShareAskKind = "share") => {
    const key = keyOf(item);
    const press = pressOf(item, ask);
    setPending(press);
    let line: ShareLine;
    try {
      const { kind, id } = item;
      // A first mate from before Take back refuses a request that names an ask.
      const request = ask === "share" ? { kind, id } : { kind, id, ask };
      line = lineOf(await window.infinitary.settings.share(request), ask);
    } catch {
      line = { words: failedWords(ask), failed: true };
    }
    setLines((was) => new Map(was).set(key, line));
    setPending((now) => (now === press ? null : now));
  }, []);
  return {
    offered,
    share,
    pending: (item: ShareItem, ask: ShareAskKind = "share") => pending === pressOf(item, ask),
    busy: pending !== null,
    line: (item: ShareItem) => lines.get(keyOf(item)),
  };
}

export type Sharing = ReturnType<typeof useShare>;

export function ShareButton({
  item,
  name,
  sharing,
}: {
  item: ShareItem;
  name: string;
  sharing: Sharing;
}) {
  return (
    <Button
      variant="secondary"
      size="sm"
      data-share={keyOf(item)}
      aria-label={m.listingShareNamed({ name })}
      pending={sharing.pending(item)}
      disabled={sharing.busy}
      onClick={() => void sharing.share(item)}
    >
      {m.listingShareButton()}
    </Button>
  );
}

export function ShareSaid({ line }: { line: ShareLine }) {
  return (
    <span
      role="status"
      data-share-said={line.failed ? "failed" : "started"}
      style={{
        display: "block",
        fontSize: "var(--text-sm)",
        color: line.failed ? "var(--danger)" : "var(--fg-3)",
      }}
    >
      {line.words}
    </span>
  );
}

import * as m from "@shared/i18n/messages.generated";
import type { ListedRow } from "@shared/listings";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { readCardsAgain } from "../app/cardsReadAgain";
import { useShellStore } from "../app/store";
import { Button } from "../design/core/Button";
import { changesOff, changesOffWords, isView } from "../devices/viewWords";
import { updateAdded } from "./AddedItemRow";
import { refusalWords } from "./communityWords";
import { PolicyLockedValue } from "./policyLock";
import { SettingError } from "./settingRows";
import { useFocusThroughSave } from "./useFocusThroughSave";

/**
 * How a shared item stands on the first mate's computer, in Find's row and on
 * its page alike: Add, Update, or the word for one that takes neither. Add
 * raises the consent card asking the first mate raises.
 */
export function useListedStands(
  listing: ListedRow | undefined,
  /** Reads again how the item stands, which the press may have changed. */
  onChanged: () => Promise<unknown>,
): {
  control: ReactNode;
  error: ReactNode;
  /** The element that holds the control, so a press keeps its focus. */
  box: (element: HTMLElement | null) => () => void;
} {
  const thisMac = useShellStore((s) => s.thisMac);
  const off = isView(thisMac) && changesOff(thisMac) ? changesOffWords(thisMac) : undefined;
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useFocusThroughSave(adding);
  // A person who went on while the files were fetched stays where they are.
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const press = async (change: () => Promise<void>, failed: () => string) => {
    setAdding(true);
    setError(null);
    try {
      await change();
    } catch {
      setError(failed());
    } finally {
      setAdding(false);
    }
  };
  const update = (id: string) =>
    press(async () => {
      await updateAdded(id);
      await onChanged();
    }, m.settingsAddedUpdateFailed);
  const add = (id: string) =>
    press(async () => {
      const answer = await window.infinitary.listings.add(id);
      if (answer.state === "asking") {
        if (here.current) await bringForward(answer.cardId);
        return;
      }
      if (answer.state === "refused") setError(refusalWords(answer.why));
      await onChanged();
    }, m.communityWhyUnfetched);

  const button = (it: ListedRow) => {
    const newer = it.update;
    return (
      <Button
        size="sm"
        variant={newer === undefined ? "secondary" : "primary"}
        aria-label={
          newer === undefined
            ? m.communityAddNamed({ name: it.name })
            : m.settingsAddedUpdateNamed({ name: it.name, version: newer })
        }
        pending={adding}
        disabled={adding}
        off={off !== undefined}
        note={off}
        onClick={() => void (newer === undefined ? add(it.id) : update(it.id))}
      >
        {newer === undefined ? m.communityAdd() : m.settingsAddedUpdate()}
      </Button>
    );
  };
  const control = !listing ? null : listing.mine ? (
    <PolicyLockedValue>{m.communityMine()}</PolicyLockedValue>
  ) : listing.blocked ? (
    <PolicyLockedValue>{m.settingsPolicyBlocked()}</PolicyLockedValue>
  ) : listing.added && listing.update === undefined ? (
    <PolicyLockedValue>{m.communityAdded()}</PolicyLockedValue>
  ) : (
    button(listing)
  );
  return { control, error: error ? <SettingError error={error} /> : null, box };
}

/** Settings covers the stage, so the card this press put up comes forward, read again when its push is still on its way. */
async function bringForward(cardId: string): Promise<void> {
  const shell = useShellStore.getState;
  shell().setView("home");
  if (shell().focusCard(cardId)) return;
  await readCardsAgain(shell);
  shell().focusCard(cardId);
}

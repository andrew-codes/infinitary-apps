import * as m from "@shared/i18n/messages.generated";
import { runbookName } from "@shared/runbookWords";
import { type AddedRow, AddedRows } from "./AddedRows";
import { addedPage } from "./AddressLink";
import type { OpenedItem } from "./CommunityItem";
import { LINE } from "./CommunityLists";
import { SECTION_GAP, SectionLabel, SettingError, SettingRow } from "./settingRows";
import type { Community } from "./useCommunity";

/**
 * Community's Added: every runbook and panel added from elsewhere, with the
 * lines and buttons its row has in Settings, Runbooks and Settings, Panels.
 */
export function CommunityAdded({
  community,
  onOpen,
}: {
  community: Community;
  onOpen: (item: OpenedItem) => void;
}) {
  const { tabsOlder, runbooks, panels } = community;
  if (tabsOlder !== null)
    return (
      <p role="status" data-community-older="added" style={{ ...LINE, margin: 0 }}>
        {m.communityTabsUpdateThere({ computer: tabsOlder })}
      </p>
    );
  const books = runbooks.value?.flatMap((book): AddedRow[] =>
    book.added
      ? [
          {
            title: runbookName(book),
            added: book.added,
            policyBlocked: book.policyBlocked ? true : undefined,
            error: book.error,
          },
        ]
      : [],
  );
  return (
    <>
      <AddedKind
        kind="runbook"
        onOpen={onOpen}
        rows={books}
        empty={m.communityAddedNoRunbooks()}
        question={(name) => m.settingsRunbooksRemoveAsk({ name })}
        saved={runbooks}
        remove={(id) => window.infinitary.settings.removeRunbook(id)}
      />
      <div style={{ marginTop: SECTION_GAP }}>
        <AddedKind
          kind="panel"
          onOpen={onOpen}
          rows={panels.value ?? undefined}
          empty={m.communityAddedNoPanels()}
          question={(name) => m.settingsAddedPanelRemoveAsk({ name })}
          saved={panels}
          remove={(id) => window.infinitary.settings.removeAddedPanel(id)}
        />
      </div>
    </>
  );
}

function AddedKind({
  kind,
  onOpen,
  rows,
  empty,
  question,
  saved,
  remove,
}: {
  kind: "runbook" | "panel";
  onOpen: (item: OpenedItem) => void;
  /** Undefined until they are read. */
  rows: readonly AddedRow[] | undefined;
  empty: string;
  question: (name: string) => string;
  saved: Pick<Community["panels"], "saving" | "error" | "change">;
  remove: (id: string) => Promise<unknown>;
}) {
  /** Only an item added by its listing has a page. */
  const door = (id: string) => {
    const row = rows?.find(({ added }) => added.id === id);
    if (row?.added.commit === undefined) return undefined;
    const { title, added } = row;
    return () => onOpen({ id, kind, name: title, author: added.author, added });
  };
  const name = kind === "runbook" ? m.communityRunbooks() : m.communityPanels();
  return (
    <section aria-label={name} data-community-added={kind}>
      <SectionLabel>{name}</SectionLabel>
      {rows?.length === 0 && <p style={{ ...LINE, margin: 0 }}>{empty}</p>}
      <AddedRows
        rows={rows ?? []}
        row={(id, drawn) => (
          <SettingRow id={`community-added-${id}`} onTitle={door(id)} {...drawn} />
        )}
        question={question}
        saving={saved.saving}
        save={saved.change}
        remove={remove}
        pageOf={addedPage}
      />
      <SettingError error={saved.error} surface={`community-added-${kind}`} />
    </section>
  );
}

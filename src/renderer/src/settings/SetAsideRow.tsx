import { fileSizeWords } from "@shared/attachments";
import { formatDate } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { SetAsidePlace } from "@shared/setAside";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../design";
import { focusWithRing } from "../design/focus";
import { InfoMark } from "./InfoMark";
import { SETTINGS_QUIET_TEXT, SettingRow } from "./settingRows";
import { useSettingSave } from "./useSettingSave";

const folderId = ({ deviceId, move }: SetAsidePlace) => `${deviceId ?? ""}/${move}`;

/**
 * Old copies from a move, in Settings → General (docs/devices.md, "What a
 * move set aside"): each folder a move or a join set aside, on every
 * computer in reach, with a Remove of its own. The row shows only while
 * there is one, or right after the last one went, or left something it says.
 * Remove asks once under its own line, with the choice that keeps the copy
 * focused so Enter never deletes.
 */
export function SetAsideRow() {
  const save = useSettingSave(() => window.infinitary.retention.setAside());
  const [asking, setAsking] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLDivElement>(null);
  // The line being asked about, so focus goes back to its Remove, or to the next one, once its question closes.
  const askedAt = useRef<number | null>(null);
  const folders = save.value ?? [];
  // A copy can leave the list under its question, as when its computer answers too late: the question goes with it.
  if (asking !== null && !folders.some((folder) => folderId(folder) === asking)) setAsking(null);

  // A size still being measured is read again: the read itself waits for it a while, so this never spins.
  useEffect(() => {
    if (save.value === null || save.value.some((folder) => folder.bytes === null))
      void save.refresh();
  }, [save.value, save.refresh]);

  useLayoutEffect(() => {
    if (asking !== null) {
      if (keep.current) focusWithRing(keep.current);
      return;
    }
    const from = askedAt.current;
    askedAt.current = null;
    // Focus the person moved elsewhere meanwhile stays there.
    if (from === null || document.activeElement !== document.body) return;
    const removes = [
      ...(list.current?.querySelectorAll<HTMLElement>("[data-set-aside-remove]") ?? []),
    ];
    const next =
      removes.find((button) => Number(button.dataset.setAsideRemove) >= from) ??
      removes.at(-1) ??
      note.current ??
      list.current;
    if (next) focusWithRing(next);
  }, [asking]);

  const ask = (id: string, index: number) => {
    askedAt.current = index;
    setAsking(id);
  };
  const remove = ({ deviceId, move }: SetAsidePlace) => {
    setRemoved(false);
    void save
      .save(async () => {
        const left = await window.infinitary.retention.removeSetAside({ deviceId, move });
        setRemoved(true);
        return left;
      })
      .finally(() => setAsking(null));
  };

  // A Remove that left something behind takes its copy off the list, and the row stays to say what stayed.
  const said = save.error !== null && save.value !== null;
  if (folders.length === 0 && !removed && !said) return null;
  return (
    <SettingRow
      id="set-aside"
      error={save.error}
      title={m.settingsGeneralSetAside()}
      titleTag={<InfoMark words={m.settingsGeneralSetAsideDescription()} />}
      description={null}
      control={null}
      detail={
        <>
          {folders.length > 0 && (
            <ul
              ref={list}
              tabIndex={-1}
              aria-label={m.settingsGeneralSetAside()}
              style={{
                display: "grid",
                gap: "var(--space-2)",
                listStyle: "none",
                margin: 0,
                marginBlockStart: "var(--space-3)",
                padding: 0,
              }}
            >
              {folders.map((folder, index) => {
                const { computer, bytes, needed, record } = folder;
                const date = formatDate(folder.at, { dateStyle: "medium" });
                const id = folderId(folder);
                return (
                  <li key={id} data-set-aside={folder.move}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "var(--space-4)",
                        fontSize: "var(--text-sm)",
                      }}
                    >
                      <span style={{ color: "var(--fg-2)", minWidth: 0 }}>
                        {bytes === null
                          ? m.settingsGeneralSetAsideMeasuring({ computer, date })
                          : m.settingsGeneralSetAsideSize({
                              computer,
                              date,
                              size: fileSizeWords(bytes),
                            })}
                      </span>
                      {needed ? (
                        <span style={{ color: SETTINGS_QUIET_TEXT, flexShrink: 0 }}>
                          {m.settingsGeneralSetAsideNeeded()}
                        </span>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          data-set-aside-remove={index}
                          aria-label={m.settingsGeneralSetAsideRemoveNamed({ computer, date })}
                          disabled={asking !== null || save.saving}
                          onClick={() => ask(id, index)}
                        >
                          {m.settingsGeneralSetAsideRemove()}
                        </Button>
                      )}
                    </div>
                    {asking === id && (
                      <div
                        data-set-aside-question=""
                        style={{
                          display: "grid",
                          gap: "var(--space-2)",
                          marginBlockStart: "var(--space-2)",
                        }}
                      >
                        <div
                          style={{
                            fontSize: "var(--text-sm)",
                            fontWeight: 500,
                            color: "var(--fg-1)",
                          }}
                        >
                          {record
                            ? m.settingsGeneralSetAsideQuestionRecord({ computer, date })
                            : m.settingsGeneralSetAsideQuestionWork({ computer, date })}
                        </div>
                        <span style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}>
                          <Button
                            variant="secondary"
                            size="sm"
                            ref={keep}
                            disabled={save.saving}
                            onClick={() => setAsking(null)}
                          >
                            {m.settingsGeneralSetAsideKeep()}
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            pending={save.saving}
                            onClick={() => remove(folder)}
                          >
                            {m.settingsGeneralSetAsideConfirm()}
                          </Button>
                        </span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {removed && (
            <div
              ref={note}
              role="status"
              tabIndex={-1}
              style={{
                fontSize: "var(--text-sm)",
                color: "var(--fg-2)",
                marginBlockStart: "var(--space-2)",
              }}
            >
              {m.settingsGeneralSetAsideRemoved()}
            </div>
          )}
        </>
      }
    />
  );
}

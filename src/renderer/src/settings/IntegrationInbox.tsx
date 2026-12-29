import type { AutomationRule } from "@shared/automation";
import { formatDateTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { INBOX_WORDS, type IntegrationDoorView, type IntegrationView } from "@shared/integrations";
import { useEffect, useRef, useState } from "react";
import { useCopyCode } from "../accounts/CopyCode";
import { useShellStore } from "../app/store";
import { Button, Switch } from "../design";
import { focusWithRing } from "../design/focus";
import { useFirstMateName } from "../devices/useFirstMatePlace";
import { SettingRow } from "./settingRows";

/**
 * The box of the captain's own command, `infinitary-axi`, in the inbox's
 * place (docs/axi-commands.md, "Infinitary from your terminal"; INF-1894),
 * kept as the inbox's box was (docs/integrations.md, "The inbox"; the
 * captain's reply on INF-1214: "it should be its own section, and default
 * it's off, and we tell the user what it is, and that they can turn it
 * on"): its name, what it is and a switch, then, while it is on, the line
 * to copy, one note, and whether a rule tells the first mate. The switch is
 * the connection's pause (INF-1567, direction C): off, the notes and the key
 * stay and scripts get an error.
 */
export function InboxSection({
  inbox,
  rules,
  loaded,
  onTurn,
  onLink,
}: {
  inbox: IntegrationView | undefined;
  rules: readonly AutomationRule[] | null;
  loaded: boolean;
  onTurn: (on: boolean) => void;
  onLink: () => void;
}) {
  const firstMateName = useFirstMateName();
  const on = inbox !== undefined && !inbox.paused;
  const box = useRef<HTMLDivElement>(null);
  // A card or a panel that named the Inbox (`settingsItem` "inbox"): its
  // switch takes the keyboard, and turning it on stays the captain's click.
  const arrival = useShellStore(
    (s) => s.settingsItem?.section === "integrations" && s.settingsItem.item === "inbox",
  );
  useEffect(() => {
    if (!arrival || !loaded) return;
    useShellStore.getState().clearSettingsItem();
    const toggle = box.current?.querySelector<HTMLElement>('[role="switch"]');
    if (!toggle) return;
    toggle.scrollIntoView?.({ block: "nearest" });
    focusWithRing(toggle);
  }, [arrival, loaded]);
  return (
    <div
      ref={box}
      className="fm-forges-box fm-integrations-inbox"
      // Its place in the shared list (src/shared/settingsPlaces.ts), which a card lands on.
      data-setting="inbox"
      data-inbox-section={on ? "on" : "off"}
    >
      <div className="fm-integrations-inbox-head">
        <div>
          <div className="fm-integrations-inbox-title">{INBOX_WORDS.title}</div>
          <p className="fm-integrations-door-lead">
            {firstMateName === null
              ? INBOX_WORDS.intro
              : m.settingsIntegrationsCommandIntro({ computer: firstMateName })}
          </p>
        </div>
        <Switch checked={on} disabled={!loaded} aria-label={INBOX_WORDS.toggle} onChange={onTurn} />
      </div>
      {loaded && !on && inbox && (
        <p className="fm-integrations-door-note" data-inbox-off="kept">
          {INBOX_WORDS.offKept}
        </p>
      )}
      {on && <p className="fm-integrations-door-note">{INBOX_WORDS.reach}</p>}
      {on && inbox.door && <InboxDoorPanel door={inbox.door} rules={rules} onLink={onLink} />}
    </div>
  );
}

/**
 * Whether a rule tells the first mate of a note (INF-1567, the captain's
 * q4: "the box then never says told at once when it is false"): a
 * turned-on rule listens; else one paused in Automation, named; else none.
 */
function inboxRuleLine(rules: readonly AutomationRule[]): {
  state: "told" | "paused" | "none";
  words: string;
} {
  if (rules.some((rule) => rule.state === "enabled" && rule.stopped === undefined))
    return { state: "told", words: INBOX_WORDS.told };
  const paused = rules.find((rule) => rule.state === "paused");
  if (paused)
    return { state: "paused", words: INBOX_WORDS.rulePaused(paused.name ?? INBOX_WORDS.ruleName) };
  return { state: "none", words: INBOX_WORDS.noRule };
}

/**
 * The inbox's open part (docs/integrations.md, "The inbox"; INF-1474, the
 * captain's wording B, shown whole on their reply to INF-1475): the line a
 * program runs, in full and copied with one press, and one note; then the
 * short name's link where the folder takes one or already holds it (the
 * captain's q4: nothing where it cannot be made); then whether a rule
 * tells the first mate, and what off does (INF-1567).
 */
function InboxDoorPanel({
  door,
  rules,
  onLink,
}: {
  door: IntegrationDoorView;
  rules: readonly AutomationRule[] | null;
  onLink: () => void;
}) {
  const { state, copy, status } = useCopyCode(door.line, true);
  const { link } = door;
  const rule = rules && inboxRuleLine(rules);
  return (
    <div className="fm-integrations-door" data-inbox-door={link.state}>
      <div className="fm-integrations-door-line">
        <code data-inbox-line="">{door.line}</code>
        <span>
          <Button
            variant="secondary"
            size="sm"
            pending={state === "copying"}
            pendingLabel={m.settingsIntegrationsCopying()}
            onClick={() => void copy()}
          >
            {INBOX_WORDS.copy}
          </Button>
          {status}
        </span>
      </div>
      <p className="fm-integrations-door-note" data-inbox-example-note="">
        {INBOX_WORDS.exampleNote}
      </p>
      {(link.state === "linked" || link.state === "offered") && (
        <div className="fm-integrations-door-link" data-inbox-link={link.state}>
          <span>
            {link.state === "linked"
              ? INBOX_WORDS.linked(link.path)
              : INBOX_WORDS.offered(link.path.slice(0, link.path.lastIndexOf("/")))}
          </span>
          {link.state === "offered" && (
            <Button variant="secondary" size="sm" onClick={onLink}>
              {INBOX_WORDS.link}
            </Button>
          )}
        </div>
      )}
      <p className="fm-integrations-door-note" data-inbox-setup="">
        {INBOX_WORDS.setup(link.state === "linked")}
      </p>
      {door.oldName && (
        <p className="fm-integrations-door-note" data-inbox-old-name="">
          {INBOX_WORDS.oldName(
            formatDateTime(door.oldName.at, { dateStyle: "medium", timeStyle: "short" }),
            door.oldName.cwd,
          )}
        </p>
      )}
      <p className="fm-integrations-door-lead" data-inbox-rule={rule?.state ?? "unread"}>
        {rule ? `${rule.words} ` : ""}
        {INBOX_WORDS.offKeeps}
      </p>
    </div>
  );
}

/**
 * The inbox's delete, in the Data section (INF-1567, direction C): every
 * note the person's scripts sent and the inbox's key go, and the inbox is
 * off. Armed on the first press and run on the second, as the Gmail and
 * Calendar content's delete is.
 */
export function InboxDeleteRow({ onDelete }: { onDelete: () => Promise<void> }) {
  const [armed, setArmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = () => {
    if (deleting) return;
    if (!armed) {
      setArmed(true);
      return;
    }
    setDeleting(true);
    setError(null);
    onDelete()
      .catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : String(caught)),
      )
      .finally(() => {
        setDeleting(false);
        setArmed(false);
      });
  };
  return (
    <SettingRow
      id="delete-inbox-notes"
      title={INBOX_WORDS.deleteTitle}
      description={INBOX_WORDS.deleteLead}
      error={error}
      control={
        <Button
          variant={armed ? "danger" : "ghost"}
          size="sm"
          onClick={remove}
          pending={deleting}
          pendingLabel={INBOX_WORDS.pending}
        >
          {armed ? INBOX_WORDS.confirm : INBOX_WORDS.delete}
        </Button>
      }
    />
  );
}

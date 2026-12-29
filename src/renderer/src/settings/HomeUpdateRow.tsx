import type { HomeUpdate } from "@shared/homeUpdate";
import * as m from "@shared/i18n/messages.generated";
import { UPDATE_WORDS, versionLabel } from "@shared/updateWords";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  checkHomeUpdate,
  heardHomeUpdate,
  installHomeVersion,
  readHomeUpdate,
  useHomeUpdateState,
} from "../app/homeUpdateState";
import { useShellStore } from "../app/store";
import { Badge, Button, Disclosure, MicroLabel } from "../design";
import { useMinute } from "../design/core/useMinute";
import { focusWithRing } from "../design/focus";
import { AdminStep } from "../devices/AdminStep";
import type { ViewMac } from "../devices/viewWords";
import {
  type HomeUpdateJobsBy,
  homeFollowerView,
  homeUpdateAboutToRestart,
  homeUpdateConfirm,
  homeUpdateOffersUpdate,
  homeUpdateUnderWay,
  homeUpdateView,
} from "./homeUpdateWords";
import { PasswordFreeLine } from "./PasswordFreeLine";
import { SETTINGS_QUIET_TEXT, SettingRow } from "./settingRows";

/** How often the row reads the home's update again while it moves on by itself. */
const READ_EVERY_MS = 3_000;
/** How long a home restarting for its update has to answer before the row says it has not come back. */
const BACK_WITHIN_MS = 3 * 60_000;

/** What command search's Update the first mate's computer focuses: Update, or the row's first button while there is none. */
export const HOME_UPDATE_ROW =
  "[data-home-update-primary]:not([disabled]), [data-home-update]:not(:has([data-home-update-primary])) button:not([disabled])";
/** Its Check for updates, which the Check for updates command presses on a window that controls another. */
export const HOME_UPDATE_CHECK = "[data-home-update-check]";

const TONE_COLOR = {
  plain: SETTINGS_QUIET_TEXT,
  muted: "var(--fg-3)",
  warn: "var(--warn)",
  danger: "var(--danger)",
} as const;

const DOT_COLOR = {
  ok: "var(--ok)",
  idle: "var(--idle)",
  warn: "var(--warn)",
  danger: "var(--danger)",
} as const;

/**
 * Settings → General on a computer that controls another (docs/view.md,
 * "Updating the first mate's computer"; INF-14651's plan, the captain's
 * "updating the first mate instance is the happy path ... we should make
 * that the primary front and center"): the first row of the update area is
 * Infinitary on that computer, with its version, where its update stands,
 * and Check for updates beside a filled Update on the title line. Update
 * reads that computer again first, then asks, naming the version, the
 * running work, the computers that follow and that nothing undoes it from
 * here. Under it, every computer that follows that computer's version, with
 * its version and step (the captain's pick "A row for every computer").
 */
export function HomeUpdateRow({ mac, checks }: { mac: ViewMac; checks: boolean }) {
  const update = useHomeUpdateState((state) => state.update);
  const checking = useHomeUpdateState((state) => state.checking);
  const checkFailed = useHomeUpdateState((state) => state.checkFailed);
  const now = useMinute();
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** When the home stopped answering just as it was about to restart. */
  const [restartingSince, setRestartingSince] = useState<number | null>(null);
  const [notBack, setNotBack] = useState(false);
  const last = useRef<HomeUpdate | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const inReach = mac.contact === "in-reach";

  const read = useCallback(async (): Promise<HomeUpdate | null> => {
    const next = await readHomeUpdate();
    if (next) {
      last.current = next;
      setRestartingSince(null);
      setNotBack(false);
    } else if (homeUpdateAboutToRestart(last.current)) {
      // A home that stops answering as it restarts is the restart, never a success.
      setRestartingSince((since) => since ?? Date.now());
    }
    return next;
  }, []);

  // Update reads the release source there again first, so the confirmation names the version it installs.
  const arm = async () => {
    setBusy(true);
    if (checks) await checkHomeUpdate();
    const fresh = await read();
    setBusy(false);
    if (fresh && homeUpdateOffersUpdate(fresh)) setArmed(true);
  };

  // The notice's Update opened Settings here: the row asks first, as its own Update does.
  const armPending = useHomeUpdateState((state) => state.armPending);
  // biome-ignore lint/correctness/useExhaustiveDependencies: arm reads the row's facts at the press, like a click.
  useEffect(() => {
    if (!armPending) return;
    useHomeUpdateState.setState({ armPending: false });
    void arm();
  }, [armPending]);

  // Read again whenever the window hears that computer again.
  useEffect(() => {
    if (inReach) void read();
  }, [read, inReach]);

  const moving = homeUpdateUnderWay(update) || restartingSince !== null;
  const following = (update?.followers ?? []).some((follower) =>
    ["behind", "getting", "waiting", "restarting"].includes(follower.step),
  );
  useEffect(() => {
    if (!moving && !following) return;
    const timer = setInterval(() => void read(), READ_EVERY_MS);
    return () => clearInterval(timer);
  }, [moving, following, read]);

  useEffect(() => {
    if (restartingSince === null) return;
    const timer = setTimeout(
      () => setNotBack(true),
      Math.max(0, restartingSince + BACK_WITHIN_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [restartingSince]);

  // Arming moves focus to the confirming Update, so Enter twice is the whole journey.
  useEffect(() => {
    if (!armed) return;
    const confirm = row.current?.querySelector<HTMLButtonElement>("[data-home-update-confirm]");
    if (confirm) focusWithRing(confirm);
  }, [armed]);

  const press = async (ask: () => Promise<HomeUpdate>) => {
    setBusy(true);
    setProblem(null);
    try {
      const next = await ask();
      last.current = next;
      heardHomeUpdate(next);
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
      setArmed(false);
    }
  };

  if (!update) return null;
  const name = mac.name;
  const confirm = armed && inReach ? homeUpdateConfirm(update, name) : null;
  const view = homeUpdateView(update, { name, inReach, checks, checking, checkFailed, now });
  const restarting = restartingSince !== null;
  const line = notBack
    ? m.viewHomeUpdateNotBack({ name })
    : restarting
      ? m.viewHomeUpdateRestarting({ name })
      : confirm
        ? confirm.title
        : view.line;
  const tone = notBack ? "warn" : restarting || confirm ? "plain" : view.tone;

  let control: React.ReactNode = null;
  // The answer's buttons sit under the question and what it stops, however long that is.
  let answer: React.ReactNode = null;
  if (!restarting && confirm) {
    answer = (
      <>
        <Button variant="ghost" size="sm" onClick={() => setArmed(false)}>
          {m.viewHomeUpdateNotNow()}
        </Button>
        <Button
          variant="primary"
          size="sm"
          data-home-update-confirm=""
          pending={busy}
          onClick={() => void press(() => window.infinitary.update.home.install())}
        >
          {m.viewHomeUpdateButton({ name })}
        </Button>
      </>
    );
  } else if (!restarting) {
    const check = view.check;
    const primary = view.primary;
    control = (
      <>
        {check && (
          <Button
            variant={check.beside ? "ghost" : "secondary"}
            size="sm"
            data-home-update-check=""
            disabled={check.disabled}
            {...(!inReach ? { title: m.settingsHomeUpdateOutOfReach({ name }) } : {})}
            onClick={() => void checkHomeUpdate()}
          >
            {check.label}
          </Button>
        )}
        {primary && (
          <Button
            variant={primary.action === "later" ? "secondary" : "primary"}
            size="sm"
            data-home-update-primary=""
            pending={busy}
            onClick={() =>
              void (primary.action === "later"
                ? press(() => window.infinitary.update.home.later())
                : arm())
            }
          >
            {primary.label}
          </Button>
        )}
      </>
    );
  }

  return (
    <div ref={row} data-home-update={update.step}>
      <SettingRow
        id="home-update"
        title={m.viewHomeUpdateRow({ name })}
        titleTag={<Badge tone="accent">{m.settingsHomeUpdateFirstMate()}</Badge>}
        description={m.settingsVersionRunning({ name: versionLabel(update.version) })}
        detail={
          <>
            <div
              role="status"
              data-home-update-line=""
              style={{
                marginTop: "var(--space-2)",
                fontSize: "var(--text-sm)",
                color: TONE_COLOR[tone],
              }}
            >
              {line}
            </div>
            {!confirm && !restarting && view.percent !== undefined && (
              <progress
                aria-label={UPDATE_WORDS.progress}
                value={view.percent}
                max={100}
                style={{ width: "100%", accentColor: "var(--accent)" }}
              />
            )}
            {confirm ? (
              <>
                <ul
                  data-home-update-stops=""
                  style={{
                    margin: "var(--space-2) 0 0",
                    paddingInlineStart: "var(--space-4)",
                    fontSize: "var(--text-sm)",
                    color: "var(--fg-2)",
                  }}
                >
                  {confirm.lines.map((confirmLine) => (
                    <li key={confirmLine}>{confirmLine}</li>
                  ))}
                </ul>
                {confirm.list && (
                  <StopsList
                    label={m.settingsHomeUpdateStopsList()}
                    tasks={confirm.list.tasks}
                    jobsBy={confirm.list.jobsBy}
                  />
                )}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "flex-end",
                    gap: "var(--space-2)",
                    marginTop: "var(--space-3)",
                  }}
                >
                  {answer}
                </div>
              </>
            ) : update.step === "saving" && update.waitingFor.length > 0 ? (
              <StopsList
                label={m.settingsHomeUpdateStopsTasksLabel()}
                tasks={update.waitingFor}
                jobsBy={[]}
              />
            ) : update.step === "elsewhere" && update.passwordLine ? (
              <div style={{ marginTop: "var(--space-2)" }}>
                <PasswordFreeLine
                  lead={m.viewHomeUpdatePasswordLine({ name })}
                  line={update.passwordLine}
                  control={<AdminStep source={{ kind: "updates" }} completed={() => void read()} />}
                />
              </div>
            ) : null}
            {!confirm && <HomeFollowers update={update} name={name} inReach={inReach} />}
          </>
        }
        control={
          control && (
            <div style={{ display: "flex", gap: "var(--space-2)", flexShrink: 0 }}>{control}</div>
          )
        }
        controlOnTitle
        error={problem}
      />
    </div>
  );
}

/**
 * Every computer that follows the first mate's computer's version, one row
 * each with its version and step; this window's own computer is tagged This
 * computer, and a computer that needs a person opens Settings → Devices.
 * On the first mate's own window (`name` null) the lines name its computer
 * as this computer.
 */
export function HomeFollowers({
  update,
  name,
  inReach,
}: {
  update: HomeUpdate;
  name: string | null;
  inReach: boolean;
}) {
  const followers = update.followers ?? [];
  const setDevices = () => useShellStore.setState({ view: "settings", settingsSection: "devices" });
  if (followers.length === 0) return null;
  return (
    <div
      data-home-followers=""
      style={{
        marginTop: "var(--space-3)",
        paddingTop: "var(--space-3)",
        borderTop: "1px solid var(--line-1)",
        display: "grid",
        gap: "var(--space-2)",
      }}
    >
      <div
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: "var(--text-xs)",
          letterSpacing: "var(--tracking-label)",
          textTransform: "uppercase",
          color: "var(--fg-3)",
        }}
      >
        {name === null
          ? m.settingsHomeUpdateFollowersHere()
          : m.settingsHomeUpdateFollowers({ name })}
      </div>
      {followers.map((follower) => {
        const said = homeFollowerView(follower, update, {
          name: name ?? "",
          inReach,
          here: name === null,
        });
        return (
          <div
            key={follower.id}
            data-home-follower={follower.step}
            {...(follower.asker ? { "data-home-follower-here": "" } : {})}
            style={{
              display: "grid",
              gridTemplateColumns: "8px minmax(0, 18rem) minmax(0, 9rem) minmax(0, 1fr) auto",
              alignItems: "center",
              columnGap: "var(--space-3)",
              fontSize: "var(--text-sm)",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: DOT_COLOR[said.tone],
              }}
            />
            <span
              style={{
                color: "var(--fg-1)",
                display: "flex",
                alignItems: "center",
                gap: "var(--space-2)",
                minWidth: 0,
              }}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {follower.name}
              </span>
              {follower.asker && (
                <span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>
                  <Badge tone="outline">{m.settingsHomeUpdateThisComputer()}</Badge>
                </span>
              )}
            </span>
            <span
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: "var(--text-xs)",
                color: "var(--fg-3)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {follower.version ?? ""}
            </span>
            <span style={{ color: SETTINGS_QUIET_TEXT, minWidth: 0 }}>
              {said.line}
              {said.percent !== undefined && (
                <progress
                  aria-label={UPDATE_WORDS.progress}
                  value={said.percent}
                  max={100}
                  style={{ display: "block", width: "100%", accentColor: "var(--accent)" }}
                />
              )}
            </span>
            {said.button ? (
              <Button
                variant={said.button.action === "devices" ? "ghost" : "secondary"}
                size="sm"
                onClick={() =>
                  said.button?.action === "devices" ? setDevices() : void installHomeVersion()
                }
              >
                {said.button.label}
              </Button>
            ) : (
              <span />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Two tasks may share a title, so each row's key is its place in the list. */
function numbered<T>(items: readonly T[]): { key: string; item: T }[] {
  return items.map((item, place) => ({ key: String(place), item }));
}

/**
 * The names behind the confirmation's counts, on demand: closed at first,
 * one task per row, then whose background jobs stop, in a box that scrolls
 * past a bounded height so the buttons stay in reach.
 */
function StopsList({
  label,
  tasks,
  jobsBy,
}: {
  label: string;
  tasks: string[];
  jobsBy: HomeUpdateJobsBy;
}) {
  const row: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    gap: "var(--space-3)",
    padding: "3px 0",
    fontSize: "var(--text-sm)",
    color: "var(--fg-2)",
  };
  const section = (heading: string, children: React.ReactNode) => (
    <div style={{ display: "grid" }}>
      <MicroLabel>{heading}</MicroLabel>
      {children}
    </div>
  );
  return (
    <Disclosure
      label={label}
      count={tasks.length + jobsBy.length}
      style={{ marginTop: "var(--space-2)" }}
    >
      <div
        data-home-update-stops-list=""
        style={{
          maxHeight: 200,
          overflowY: "auto",
          display: "grid",
          gap: "var(--space-2)",
          paddingInlineEnd: "var(--space-2)",
        }}
      >
        {tasks.length > 0 &&
          section(
            m.settingsHomeUpdateStopsTasksLabel(),
            numbered(tasks).map(({ key, item: task }) => (
              <div key={key} style={row}>
                <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{task}</span>
              </div>
            )),
          )}
        {jobsBy.length > 0 &&
          section(
            m.settingsHomeUpdateStopsJobsLabel(),
            numbered(jobsBy).map(({ key, item: owner }) => (
              <div key={key} style={row}>
                <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{owner.task}</span>
                <span
                  style={{
                    flexShrink: 0,
                    fontFamily: "var(--font-mono)",
                    fontSize: "var(--text-xs)",
                    color: "var(--warn)",
                  }}
                >
                  {m.settingsHomeUpdateStopsJobCount({ count: owner.jobs })}
                </span>
              </div>
            )),
          )}
      </div>
    </Disclosure>
  );
}

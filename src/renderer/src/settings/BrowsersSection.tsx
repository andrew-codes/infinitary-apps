import type { BrowserInvite, BrowsersView, BrowserTailscale, BrowserView } from "@shared/browsers";
import type { DeviceFirewall } from "@shared/devices";
import { formatDate, formatDateTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { TAILSCALE_CONSOLE_DNS_URL } from "@shared/tailscale";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, focusWithRing } from "../design";
import { thisDesktop } from "../design/core/desktop";
import { FirewallLine, useCopied } from "./DevicesLinks";
import { linkTimeLeft } from "./devicesWords";
import { notifyWords, useNotificationsHere } from "./notificationsHere";
import { PhoneCode } from "./PhoneCode";
import { rowStep } from "./panelsWords";
import { SECTION_GAP, SectionLabel, SettingError } from "./settingRows";

/** Read when a press or an effect asks, so the section also draws where no window runs, as Settings' own tests render it. */
const browsersApi = () => window.infinitary.devices.browsers;

/**
 * Settings -> Devices' browsers (docs/browser-door.md): each browser paired
 * at this home's browser door with Remove, and the button's one-use link on
 * this computer and, at the computer's Tailscale name, with its code. A home
 * without the browser door refuses the list, and then nothing is drawn.
 *
 * While a link that names the door's port is open, its panel holds the line
 * about the home's firewall there, and `onLinkAtPort` says so, so the tab says
 * it in one place. A link at the built-in Tailscale device names no port here,
 * so no firewall on this computer stands in its way.
 */
export function BrowsersSection({
  fromAView,
  firewall,
  onLinkAtPort,
}: {
  fromAView: boolean;
  /** The home's firewall that may keep browsers on other devices out. */
  firewall: DeviceFirewall | undefined;
  onLinkAtPort: (open: boolean) => void;
}) {
  const [view, setView] = useState<BrowsersView | null>(null);
  const [invite, setInvite] = useState<BrowserInvite | null>(null);
  const [expired, setExpired] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  // The list is one Tab stop: the row focus last rested on, or else the first.
  const [stopAt, setStopAt] = useState<string | null>(null);
  // Where focus goes once a removed row leaves the list: the next row, or the button.
  const after = useRef<{ gone: string; next: string | null } | null>(null);

  useEffect(() => {
    let live = true;
    void browsersApi()
      .list()
      .then(
        (read) => live && setView(read),
        () => undefined,
      );
    const stop = browsersApi().onBrowsers((read) => setView(read));
    return () => {
      live = false;
      stop();
    };
  }, []);

  useEffect(() => {
    if (!invite) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [invite]);

  // A link is used once: a browser that paired while it was open ends it.
  const pairedCount = view?.browsers.length ?? 0;
  const pairedAtOpen = useRef(0);
  useEffect(() => {
    if (invite && pairedCount > pairedAtOpen.current) setInvite(null);
  }, [invite, pairedCount]);

  // An invite that carries no link was stopped as it was made, so nothing counts down or expires.
  const linked = invite !== null && (invite.here !== undefined || invite.tailscale !== undefined);
  useEffect(() => {
    if (invite && linked && now >= invite.expiresAt) {
      setInvite(null);
      setExpired(true);
    }
  }, [invite, linked, now]);

  const atPort = invite?.tailscale !== undefined && new URL(invite.tailscale).port !== "";
  // Before the paint, so the line never shows in both places.
  useLayoutEffect(() => onLinkAtPort(atPort), [atPort, onLinkAtPort]);

  // A certificate, or built-in Tailscale, that came after the link was made: the link at the name
  // Settings now says replaces it.
  // The new link opens before the old one stops: with no browser paired and no link open the home
  // drops its Tailscale reading, and the next link would again be for this computer alone.
  const readyName = view?.tailscale.state === "ready" ? view.tailscale.name : null;
  const stale =
    invite !== null &&
    readyName !== null &&
    (!invite.tailscale || new URL(invite.tailscale).hostname !== readyName);
  // Once for each name that turns ready: where another program holds the door's port at the
  // Tailscale address, no new link has one there either.
  const renewedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!readyName) renewedFor.current = null;
    if (!stale || !invite || renewedFor.current === readyName) return;
    renewedFor.current = readyName;
    const stop = (handle: string) =>
      void browsersApi()
        .stop(handle)
        .catch(() => undefined);
    let replaces = true;
    void browsersApi()
      .invite()
      .then(
        (made) => {
          // The panel closed while the new link was made, so that link must open nothing.
          if (!replaces) return stop(made.handle);
          setNow(Date.now());
          setInvite(made);
          stop(invite.handle);
        },
        () => undefined,
      );
    return () => {
      replaces = false;
    };
  }, [stale, readyName, invite]);

  const ids = view?.browsers.map((browser) => browser.id) ?? [];
  const stop = stopAt !== null && ids.includes(stopAt) ? stopAt : (ids[0] ?? null);
  const focusRow = (id: string) => {
    const button = list.current?.querySelector<HTMLElement>(
      `[data-browser-row="${CSS.escape(id)}"] button`,
    );
    if (button) focusWithRing(button);
  };
  const idsKey = ids.join(" ");
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs as the list changes, read by its ids.
  useEffect(() => {
    const moving = after.current;
    if (!moving || ids.includes(moving.gone)) return;
    after.current = null;
    if (moving.next && ids.includes(moving.next)) {
      setStopAt(moving.next);
      focusRow(moving.next);
      return;
    }
    // The button is off while a link is open, so focus goes to that link's first button.
    const target =
      add.current && !add.current.disabled
        ? add.current
        : panel.current?.querySelector<HTMLElement>("[data-browser-copy-line] button");
    if (target) focusWithRing(target);
  }, [idsKey]);

  // A link a person asked for takes focus once its panel is drawn, never in a frame asked for
  // beside setInvite: that frame can run before React commits the panel, and focus is then lost.
  const focusLink = useRef(false);
  useEffect(() => {
    if (!invite || !focusLink.current) return;
    focusLink.current = false;
    const first = panel.current?.querySelector<HTMLElement>("[data-browser-copy-line] button");
    if (first) focusWithRing(first, { preventScroll: false });
  }, [invite]);

  if (!view) return null;

  const make = async () => {
    setBusy(true);
    setProblem(null);
    setExpired(false);
    try {
      pairedAtOpen.current = view.browsers.length;
      const made = await browsersApi().invite();
      setNow(Date.now());
      focusLink.current = true;
      setInvite(made);
    } catch {
      setProblem(m.devicesBrowserMakeFailed());
    } finally {
      setBusy(false);
    }
  };
  const stopLink = () => {
    if (invite)
      void browsersApi()
        .stop(invite.handle)
        .catch(() => undefined);
    setInvite(null);
  };
  const remove = (id: string) => {
    const at = ids.indexOf(id);
    after.current = { gone: id, next: ids[at + 1] ?? null };
    void browsersApi()
      .remove(id)
      .catch(() => {
        after.current = null;
        setProblem(m.devicesBrowserRemoveFailed());
      });
  };
  const certificate = () => {
    void browsersApi()
      .tailscaleCertificate()
      .then(setView, () => undefined);
  };

  return (
    <div data-browsers="" style={{ marginBottom: SECTION_GAP }}>
      <SectionLabel>{m.devicesBrowsersLabel()}</SectionLabel>
      <div className="fm-devices-say">{m.devicesBrowsersSay()}</div>
      {!view.allowed ? (
        <div className="fm-devices-say" role="status" data-browsers-not-allowed="">
          {m.devicesBrowserNotAllowed()}
        </div>
      ) : (
        <>
          {invite && (
            <div
              ref={panel}
              className="fm-devices-panel"
              data-panel-state="open"
              data-browser-panel=""
            >
              <SectionLabel>{m.devicesBrowserAdd()}</SectionLabel>
              {/* localhost names the computer the browser runs on, so only the first mate's own computer offers it. */}
              {!fromAView &&
                (invite.here ? (
                  <BrowserLink link={invite.here} say={m.devicesBrowserPanelHere()} open />
                ) : (
                  <div className="fm-devices-panel-say" data-tone="warn" data-browser-port-held="">
                    {m.devicesBrowserPortHeld()}
                  </div>
                ))}
              {invite.tailscale ? (
                <>
                  <div className="fm-devices-panel-say">{m.devicesBrowserPanelTailscale()}</div>
                  <PhoneCode link={invite.tailscale} label={m.devicesBrowserCodeLabel()} />
                  {atPort && <FirewallLine browsers={firewall} />}
                  <BrowserLink link={invite.tailscale} />
                </>
              ) : (
                <TailscaleLine tailscale={view.tailscale} onCertificate={certificate} />
              )}
              {linked && (
                <div className="fm-devices-panel-foot">
                  <span className="fm-devices-count">
                    {m.settingsDevicesWorksOnce({ left: linkTimeLeft(invite.expiresAt, now) })}
                  </span>
                  <Button variant="ghost" size="sm" onClick={stopLink}>
                    {m.settingsDevicesStopIt()}
                  </Button>
                </div>
              )}
            </div>
          )}
          {expired && (
            <div className="fm-devices-panel" data-panel-state="expired" role="status">
              <div style={{ flex: 1, color: "var(--fg-1)" }}>{m.devicesBrowserExpired()}</div>
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void make()}>
                {m.settingsDevicesMakeNewOne()}
              </Button>
            </div>
          )}
          <div className="fm-devices-box" data-browsers-list="" ref={list}>
            {view.browsers.length === 0 && (
              <div className="fm-devices-row fm-devices-none" data-browsers-none="">
                {m.devicesBrowsersNone()}
              </div>
            )}
            {view.browsers.map((browser) => (
              <div className="fm-devices-row" key={browser.id} data-browser-row={browser.id}>
                <span className="fm-devices-dot" data-tone={browser.connected ? "ok" : undefined} />
                <span className="fm-devices-text">
                  <span className="fm-devices-name">{browser.name}</span>
                  <span className="fm-devices-detail">
                    {browser.connected
                      ? browser.tailscaleCaller
                        ? m.devicesBrowserConnectedTailscale({ name: browser.tailscaleCaller })
                        : m.devicesBrowserConnected()
                      : m.devicesBrowserPaired({
                          date: formatDate(browser.pairedAt, { dateStyle: "medium" }),
                        })}
                  </span>
                  <NotificationsLine browser={browser} />
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={m.devicesBrowserRemoveLabel({ browser: browser.name })}
                  tabIndex={browser.id === stop ? 0 : -1}
                  onFocus={() => setStopAt(browser.id)}
                  onKeyDown={(event) => {
                    const next = rowStep(event.key, ids, browser.id);
                    if (next === null) return;
                    event.preventDefault();
                    setStopAt(next);
                    focusRow(next);
                  }}
                  onClick={() => remove(browser.id)}
                >
                  {m.devicesBrowserRemove()}
                </Button>
              </div>
            ))}
            {!invite && view.tailscale.state !== "ready" && view.browsers.length > 0 && (
              <TailscaleLine tailscale={view.tailscale} onCertificate={certificate} />
            )}
            {thisDesktop().inBrowser && <NotificationsHereLine view={view} />}
            {view.browsers.length > 0 && (
              <div
                className="fm-browser-tailscale fm-devices-panel-say"
                data-browser-home-screen=""
              >
                {m.devicesBrowserNotifyHomeScreen()}
              </div>
            )}
            <div className="fm-devices-foot">
              <button
                type="button"
                ref={add}
                className="fm-connect-chip"
                data-device-add="browser"
                aria-expanded={invite !== null}
                disabled={busy || invite !== null}
                onClick={() => void make()}
              >
                <span>{m.devicesBrowserAdd()}</span>
              </button>
            </div>
          </div>
        </>
      )}
      {problem && <SettingError error={problem} surface="devices" />}
    </div>
  );
}

/** Whether cards notify a browser, and when one last showed there: an iPhone can stop showing them and say nothing. */
function NotificationsLine({ browser }: { browser: BrowserView }) {
  const { notifications } = browser;
  if (!notifications) return null;
  const { on, shownAt } = notifications;
  return (
    <span className="fm-devices-detail" data-browser-notifications={on ? "on" : "off"}>
      {!on
        ? m.devicesBrowserNotifyOff()
        : shownAt === undefined
          ? m.devicesBrowserNotifyOn()
          : m.devicesBrowserNotifyShown({
              when: formatDateTime(shownAt, { dateStyle: "medium", timeStyle: "short" }),
            })}
    </span>
  );
}

/**
 * What the browser this window runs in still needs before cards notify it:
 * the press that has it ask the person, or, once they refused it there, the
 * browser's own settings. Nothing once they are on, which its row says.
 */
function NotificationsHereLine({ view }: { view: BrowsersView }) {
  const { here, busy, turnOn } = useNotificationsHere(view);
  if (here !== "ask" && here !== "failed" && here !== "blocked") return null;
  const { say, press } = notifyWords(here);
  if (!press)
    return (
      <div className="fm-browser-tailscale fm-devices-panel-say" data-browser-notify={here}>
        {say}
      </div>
    );
  return (
    <div className="fm-browser-tailscale" data-browser-notify={here}>
      <div className="fm-devices-panel-say" data-tone={here === "failed" ? "warn" : undefined}>
        {say}
      </div>
      <div className="fm-devices-panel-foot">
        <Button variant="secondary" size="sm" disabled={busy} onClick={turnOn}>
          {press}
        </Button>
      </div>
    </div>
  );
}

/** One link with its Copy, and Open for the one on this computer. */
function BrowserLink({ link, say, open }: { link: string; say?: string; open?: boolean }) {
  const [copied, copy] = useCopied();
  return (
    <>
      {say && <div className="fm-devices-panel-say">{say}</div>}
      <div className="fm-devices-panel-line" data-browser-copy-line="">
        <code className="fm-devices-link" data-browser-link="">
          {link}
        </code>
        <Button size="sm" onClick={() => void copy(link)}>
          {copied === "copied" ? m.settingsDevicesCopied() : m.devicesBrowserCopy()}
        </Button>
        {open && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void window.infinitary.app.openExternal(link)}
          >
            {m.devicesBrowserOpen()}
          </Button>
        )}
      </div>
      {copied === "failed" && <SettingError error={m.settingsDevicesCopyLinkFailed()} />}
    </>
  );
}

/**
 * Where a browser on another device stands with Tailscale here, built in or its own app:
 * what to turn on, the public-logs notice before the first certificate, or
 * the certificate being fetched or refused.
 */
function TailscaleLine({
  tailscale,
  onCertificate,
}: {
  tailscale: BrowserTailscale;
  onCertificate: () => void;
}) {
  switch (tailscale.state) {
    case "ready":
      return null;
    case "none":
      return (
        <div className="fm-browser-tailscale fm-devices-panel-say" data-browser-tailscale="none">
          {m.devicesBrowserTailscaleNone()}
        </div>
      );
    case "no-certificates":
      return (
        <div className="fm-browser-tailscale" data-browser-tailscale="no-certificates">
          <div className="fm-devices-panel-say">{m.devicesBrowserTailscaleNoCertificates()}</div>
          <div className="fm-devices-panel-foot">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void window.infinitary.app.openExternal(TAILSCALE_CONSOLE_DNS_URL)}
            >
              {m.devicesBrowserTailscaleOpenConsole()}
            </Button>
          </div>
        </div>
      );
    case "ask":
      return (
        <div className="fm-browser-tailscale" data-browser-tailscale="ask">
          <div className="fm-devices-panel-say">
            {m.devicesBrowserTailscaleAsk({ name: tailscale.name })}
          </div>
          <div className="fm-devices-panel-say" data-tone="warn" data-browser-public-logs="">
            {m.devicesBrowserTailscalePublic({ name: tailscale.name })}
          </div>
          <div className="fm-devices-panel-foot">
            <Button variant="secondary" size="sm" onClick={onCertificate}>
              {m.devicesBrowserTailscaleGet()}
            </Button>
          </div>
        </div>
      );
    case "fetching":
      return (
        <div
          className="fm-browser-tailscale fm-devices-panel-say"
          role="status"
          data-browser-tailscale="fetching"
        >
          {m.devicesBrowserTailscaleFetching({ name: tailscale.name })}
        </div>
      );
    case "failed":
      return (
        <div className="fm-browser-tailscale" data-browser-tailscale="failed">
          <div className="fm-devices-panel-say" data-tone="warn">
            {m.devicesBrowserTailscaleFailed({ name: tailscale.name })}
          </div>
          <div className="fm-devices-panel-foot">
            <Button variant="secondary" size="sm" onClick={onCertificate}>
              {m.devicesBrowserTryAgain()}
            </Button>
          </div>
        </div>
      );
  }
}

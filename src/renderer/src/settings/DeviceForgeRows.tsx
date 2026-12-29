import { awayWord } from "@shared/devices";
import { kindByName } from "@shared/forge";
import { keyFormStartHost } from "@shared/forgeKinds";
import { FORGE_CLI_WORDS, type ForgeServerView, forgeCliProblemText } from "@shared/forges";
import * as m from "@shared/i18n/messages.generated";
import type { ComputerForges, DeviceSignInFlow, DeviceSignIns } from "@shared/signIns";
import {
  REMOTE_SIGN_IN_UPDATE_NOTE,
  type SignInPlace,
  signInPlace,
  wordedPlace,
} from "@shared/signIns";
import { useCallback, useEffect, useState } from "react";
import { SignInStep } from "../accounts/SignInStep";
import { computerFlow } from "../accounts/signInFlow";
import { useShellStore } from "../app/store";
import { Badge, Button, RowMenu, StatusDot, type StatusDotTone } from "../design";
import { useOverflowTitle } from "../design/core/overflowTitle";
import { useFirstMatePlace } from "../devices/useFirstMatePlace";
import { DEVICE_SIGN_INS_WORDS } from "./accountRows";
import { CommitsAs } from "./CommitsAs";
import { ComputerGroup } from "./ComputerGroup";
import { SignInNeedsUpdate } from "./DeviceSignIns";
import { deviceSignInWaitLine } from "./DeviceSignInWait";
import { DEVICE_FORGE_WORDS } from "./deviceForgeWords";
import { ForgeBrowserAside } from "./ForgeBrowserAside";
import { forgeChipRank, forgeRowView, HostChip, KeyAside, type KeyForm } from "./ForgeSection";
import { landOnForge } from "./forgeLanding";
import { GitHubCliLine } from "./GitHubCliLine";
import { useDeviceSignIns } from "./useDeviceSignIns";

/**
 * Settings -> Integrations, a group for each computer that runs work (design
 * skill `components/devices/SignInOnAMac`, "GitHub on another device";
 * docs/forge.md, "A computer's own sign-in"), under the first mate's
 * computer's group in "Where your projects live": a row per host - "GitHub ·
 * octo" over "clones and pushes", with a Commits as row under it, or
 * "GitHub" over "not signed in to GitHub" with a Sign in. The host's device
 * flow runs on that computer: its code to read is drawn in the aside under
 * the row, and that computer finishes the sign-in itself.
 *
 * A computer that keeps several accounts on a host (`forgeAccounts`) has a
 * chip for the host at its group's foot once it is signed in there, which
 * adds another account. One sign-in is drawn once (`signInRow`): under the
 * row it signs in, or at the foot when it adds an account.
 *
 * A computer that signs in to GitLab and GitHub Enterprise from here
 * (`servers`) has a chip for each kind at its group's foot, "+ GitLab":
 * GitLab's browser code runs there like GitHub's, and a key typed here goes
 * there once and is kept only there. Each host it signs in to gets its row.
 *
 * A computer that controls the first mate draws it the same way, for that
 * first mate's computers (docs/view.md, "Settings on a view").
 */

export type DeviceForgeRow = {
  deviceId: string;
  host: string;
  /** The person's word for the host ("GitHub"). */
  hostName: string;
  place: SignInPlace;
  inReach: boolean;
  /** Out of reach only because its connection is being made. */
  connecting: boolean;
  /** The home follows its computer's update (`DeviceSignIns.updating`): it reads updating. */
  updating?: true;
  /** That update is a restart (`DeviceSignIns.restarting`): it reads restarting. */
  restarting?: true;
  signIn: ComputerForges["signIns"][number] | null;
  /** That computer has GitHub CLI, so its GitHub sign-in may use GitHub CLI's (docs/forge.md, "A computer's own sign-in"). */
  githubCli: boolean;
  /** A host signed in to by its address, with its kind; absent for a host that signs in with a code. */
  server?: ForgeServerView;
};

export function deviceForgeRows(devices: DeviceSignIns[]): DeviceForgeRow[] {
  return devices.flatMap((device) => {
    const forges = device.signIns?.forges;
    if (!forges) return [];
    // One row per account a computer holds on a host, or one row saying it holds none.
    return forges.hosts.flatMap((host) => {
      const onHost = forges.signIns.filter((entry) => entry.host === host.host);
      return (onHost.length > 0 ? onHost : [null]).map((signIn) => ({
        deviceId: device.deviceId,
        host: host.host,
        hostName: host.name,
        place: signInPlace(device),
        inReach: device.reach === "in-reach",
        connecting: device.reach === "connecting",
        ...(device.updating ? { updating: true as const } : {}),
        ...(device.restarting ? { restarting: true as const } : {}),
        signIn,
        githubCli:
          forges.githubCli === true && (host.server?.kind ?? kindByName(host.host)) === "github",
        ...(host.server ? { server: host.server } : {}),
      }));
    });
  });
}

/**
 * The row's dot, from its sign-in's health as this computer's own row reads
 * it (`forgeRowView`); its title, "GitHub · octo" or "GitHub" when not
 * signed in; and its mono line, "clones and pushes · through GitHub CLI" or
 * "not signed in to GitHub", with why the computer is away after either.
 */
export function computerForgeRowView(row: DeviceForgeRow): {
  tone: StatusDotTone;
  label: string;
  title: string;
  line: string;
  reauth: boolean;
} {
  const away =
    row.inReach && !row.updating
      ? ""
      : ` · ${awayWord(row.connecting, row.updating, row.restarting)}`;
  if (!row.signIn)
    return {
      tone: "idle",
      label: m.settingsForgeNotSignedIn({ host: row.hostName }),
      title: row.hostName,
      line: `${m.settingsForgeNotSignedIn({ host: row.hostName })}${away}`,
      reauth: false,
    };
  const title = row.signIn.login ? `${row.hostName} · ${row.signIn.login}` : row.hostName;
  const through = row.signIn.way === "cli" ? ` · ${FORGE_CLI_WORDS.through}` : "";
  const line = `${DEVICE_FORGE_WORDS.deviceRole}${through}${away}`;
  return { ...forgeRowView({ state: row.signIn.state, name: row.hostName }), title, line };
}

/** The kinds of server a computer signs in to from here, each as its chip names it. */
export function deviceForgeServers(device: DeviceSignIns): ForgeServerView[] {
  return [...(device.signIns?.forges?.servers ?? [])].sort(
    (a, b) => forgeChipRank(a.kind) - forgeChipRank(b.kind),
  );
}

/** The sign-in a row draws, by its key; null for a row that holds none. */
const keyOf = (row: DeviceForgeRow) => row.signIn && (row.signIn.key ?? row.signIn.host);

/**
 * The one row of a computer an open sign-in on `host` draws under: the
 * account it names by its key, else the host's row still to sign in, or to
 * sign in again. None means it adds an account, so it draws at the group's
 * foot; a server's only row keeps its form, which signs that account in again.
 */
export function signInRow(
  own: readonly DeviceForgeRow[],
  host: string,
  key?: string,
): DeviceForgeRow | undefined {
  const onHost = own.filter((row) => row.host === host);
  if (key) return onHost.find((row) => keyOf(row) === key);
  return (
    onHost.find((row) => !row.signIn) ??
    onHost.find((row) => keyOf(row) === host && row.signIn?.state === "needs_reauth") ??
    (onHost.length === 1 && onHost[0]?.server ? onHost[0] : undefined)
  );
}

/** The hosts whose further account a computer adds from its foot: those it signs in to with a code and is signed in to. */
export function deviceForgeAddable(device: DeviceSignIns): ComputerForges["hosts"] {
  const forges = device.signIns?.forges;
  if (!forges || !device.forgeAccounts || !device.flows || device.reach !== "in-reach") return [];
  return forges.hosts.filter(
    (host) => !host.server && forges.signIns.some((signIn) => signIn.host === host.host),
  );
}

/** A server sign-in open for one computer: which, the form on screen, and the account's row it opened from. */
type DeviceKeyForm = KeyForm & { deviceId: string; key?: string };

/** Each computer that runs work as its own group, after the first mate's computer's. */
export function DeviceForgeRows() {
  const devices = useDeviceSignIns();
  const home = useFirstMatePlace();
  const rows = deviceForgeRows(devices);
  const [form, setForm] = useState<DeviceKeyForm | null>(null);

  const signIn = useCallback(
    (row: DeviceForgeRow) => {
      const device = devices.find((entry) => entry.deviceId === row.deviceId);
      if (!device?.flows) return;
      const key = keyOf(row);
      // A host signed in to by its address signs in again the same way.
      if (row.server) {
        setForm({
          deviceId: row.deviceId,
          host: row.host,
          server: row.server,
          ...(key ? { key } : {}),
        });
        return;
      }
      setForm(null);
      // A home from before several accounts knows only the host, not an account's key.
      const target = (device.forgeAccounts && key) || row.host;
      void window.infinitary.forges.signIn(target, row.deviceId).catch(() => {});
    },
    [devices],
  );

  /** The host's code sign-in there naming no account: whichever one is approved on its page is added. */
  const addAccount = useCallback((deviceId: string, host: string) => {
    setForm(null);
    void window.infinitary.forges.signIn(host, deviceId).catch(() => {});
  }, []);

  // The host's card for a computer that needs its own sign-in lands here,
  // in Settings -> Integrations, with that sign-in to start, so the code -
  // or, for GitLab or GitHub Enterprise, its form - is on screen when the
  // tab opens (docs/forge.md, "A computer's own sign-in").
  const pending = useShellStore((s) => s.pendingDeviceForgeSignIn);
  useEffect(() => {
    if (!pending) return;
    const device = devices.find((entry) => entry.deviceId === pending.deviceId);
    if (device && device.reach !== "in-reach") {
      useShellStore.getState().clearPendingDeviceForgeSignIn();
      landOnForge(pending);
      return;
    }
    if (!device?.flows) return;
    const onHost = rows.filter(
      (entry) => entry.deviceId === pending.deviceId && entry.host === pending.host,
    );
    const named = pending.account
      ? onHost.find((entry) => entry.signIn?.user === pending.account)
      : undefined;
    // The waiting work's account is not the one signed in there: it signs in beside it.
    if (
      pending.account &&
      !named &&
      onHost.some((entry) => entry.signIn) &&
      deviceForgeAddable(device).some((host) => host.host === pending.host)
    ) {
      useShellStore.getState().clearPendingDeviceForgeSignIn();
      landOnForge({ ...pending, adding: true });
      addAccount(pending.deviceId, pending.host);
      return;
    }
    // As on the first mate's computer, only a sign-in through GitHub CLI starts no code.
    const codes = (entry: DeviceForgeRow) => entry.server || entry.signIn?.way !== "cli";
    const row = named ?? onHost.find(codes) ?? onHost[0];
    if (row) {
      useShellStore.getState().clearPendingDeviceForgeSignIn();
      landOnForge({ ...pending, key: row.signIn?.key });
      if (row.inReach && codes(row)) signIn(row);
      return;
    }
    const servers = deviceForgeServers(device);
    if (servers.length === 0) return;
    useShellStore.getState().clearPendingDeviceForgeSignIn();
    landOnForge(pending);
    // A host it has no row for yet is one of the kinds it signs in to by an
    // address: gitlab.com by its name, another host by the kind this
    // computer's own projects there are stamped with.
    const host = pending.host;
    const kind = kindByName(host);
    const open = (wanted: string | undefined) => {
      const server = servers.find((entry) => entry.kind === wanted) ?? servers[0];
      if (server) setForm({ deviceId: device.deviceId, host, server });
    };
    if (kind) open(kind);
    else
      void window.infinitary.forges
        .list()
        .then((view) =>
          open([...view.hosts, ...view.signIns].find((entry) => entry.host === host)?.server?.kind),
        )
        .catch(() => open(undefined));
  }, [pending, rows, devices, signIn, addAccount]);

  const stop = (flow: DeviceSignInFlow) => {
    void window.infinitary.auth.cancel(flow.signInId).catch(() => {});
  };

  /** The form for a server sign-in on that computer, under its row or its chips. */
  const formFor = (device: DeviceSignIns, open: DeviceKeyForm) => {
    const place = signInPlace(device);
    const close = () => setForm(null);
    if (open.server.browser && open.method !== "key")
      return (
        <ForgeBrowserAside
          key={`browser:${open.deviceId}:${open.host}`}
          address={open.host}
          applicationId={
            device.signIns?.forges?.signIns.find((entry) => entry.host === open.host)?.applicationId
          }
          server={open.server}
          ended={null}
          onDone={close}
          onKey={(host) => setForm({ ...open, host, method: "key" })}
          onCancel={close}
          computer={{
            who: place.who,
            start: (input) => window.infinitary.forges.signInWithBrowser(input, open.deviceId),
          }}
        />
      );
    return (
      <KeyAside
        key={`key:${open.deviceId}:${open.server.kind}:${open.host}`}
        form={open}
        githubCli={device.signIns?.forges?.githubCli === true && open.server.kind === "github"}
        onDone={close}
        onCancel={close}
        onBrowser={
          open.server.browser ? (host) => setForm({ ...open, host, method: undefined }) : undefined
        }
        computer={{
          who: place.who,
          where: place.where,
          signIn: (input) => window.infinitary.forges.signInWithKey(input, open.deviceId),
          cli: (host) => window.infinitary.forges.signInWithCli(host, open.deviceId),
        }}
      />
    );
  };

  const now = Date.now();
  return (
    <>
      {devices.map((device) => {
        const own = rows.filter((row) => row.deviceId === device.deviceId);
        const servers = deviceForgeServers(device);
        const flows = device.flows;
        const place = signInPlace(device);
        const worded = wordedPlace(place);
        if (!device.signIns) {
          const line = deviceSignInWaitLine(device, home.this);
          return (
            <ComputerGroup
              key={device.deviceId}
              id={device.deviceId}
              label={worded.label}
              line={DEVICE_SIGN_INS_WORDS.own(worded.where)}
            >
              <div className="fm-forges-row" data-device-forge-wait={device.deviceId}>
                <span className="fm-forges-dot" aria-hidden="true">
                  <StatusDot tone="idle" label={line} />
                </span>
                {/* The group's head already names the computer; the row says only why it waits. */}
                <span className="fm-forges-who" style={{ gridColumn: "2 / -1" }}>
                  <span className="fm-forges-sub">{line}</span>
                </span>
              </div>
            </ComputerGroup>
          );
        }
        // Each open sign-in with its one row; one without a row draws at the foot.
        const drawn = (flows ?? [])
          .filter((flow) => flow.target === "forge")
          .map((flow) => ({ flow, row: signInRow(own, flow.providerId, flow.signInKey) }));
        const loose = drawn.filter((entry) => !entry.row);
        const formHere = form?.deviceId === device.deviceId ? form : null;
        const formRow = formHere && signInRow(own, formHere.host, formHere.key);
        const addable = flows ? deviceForgeAddable(device) : [];
        const chips = [
          ...addable.map((host) => ({
            kind: kindByName(host.host),
            chip: (
              <HostChip
                key={host.host}
                host={host}
                chip={`${host.host}@${device.deviceId}`}
                label={m.settingsForgeSignInTo({
                  host: m.settingsForgeServerOn({ name: host.name, where: worded.where }),
                })}
                busy={drawn.some((entry) => entry.flow.providerId === host.host)}
                onConnect={() => addAccount(device.deviceId, host.host)}
              />
            ),
          })),
          ...servers.map((server) => ({
            kind: server.kind,
            chip: (
              <HostChip
                key={server.kind}
                host={{ host: keyFormStartHost(server.kind), name: server.name }}
                chip={`${server.kind}@${device.deviceId}`}
                label={m.settingsForgeSignInTo({
                  host: m.settingsForgeServerOn({ name: server.name, where: worded.where }),
                })}
                busy={false}
                onConnect={() =>
                  // GitLab opens on gitlab.com, whose address the person
                  // changes for their own server; GitHub Enterprise opens empty.
                  setForm({
                    deviceId: device.deviceId,
                    host: keyFormStartHost(server.kind),
                    server,
                  })
                }
              />
            ),
          })),
        ].sort((one, other) => forgeChipRank(one.kind) - forgeChipRank(other.kind));
        /** One open code sign-in, under its row, or at the foot for an account to add. */
        const stepFor = (flow: DeviceSignInFlow, row?: DeviceForgeRow) => {
          const step = computerFlow(flow, now);
          if (!step) return null;
          const host = flow.providerId;
          const offered = device.signIns?.forges?.hosts.find((entry) => entry.host === host);
          const name = row?.hostName ?? offered?.name ?? host;
          const adds = addable.some((entry) => entry.host === host);
          const again = row
            ? () => signIn(row)
            : adds
              ? () => addAccount(device.deviceId, host)
              : undefined;
          return (
            <SignInStep
              key={step.key}
              flow={step}
              providerName={name}
              place={worded}
              page={name}
              onAnswer={() => {}}
              onCancel={() => stop(flow)}
              {...(again ? { onNewCode: again } : {})}
              onClose={() => stop(flow)}
            >
              {row?.githubCli && row.inReach && !row.server && (
                // The code's alternative, as this computer's own GitHub sign-in
                // offers it: that computer asks its own GitHub CLI, and its row
                // turns signed in once it kept the sign-in.
                <div data-device-forge-cli={row.deviceId}>
                  <GitHubCliLine
                    address={row.host}
                    where={row.place.where}
                    ask={() => window.infinitary.forges.signInWithCli(row.host, row.deviceId)}
                    onDone={() => stop(flow)}
                  />
                </div>
              )}
            </SignInStep>
          );
        };
        const foot = flows && (chips.length > 0 || loose.length > 0) && (
          <div data-device-forge-servers={device.deviceId} style={{ display: "contents" }}>
            {chips.length > 0 && (
              <div className="fm-connect-chips" data-connect-chips="computer">
                {chips.map((entry) => entry.chip)}
              </div>
            )}
            {loose.map(({ flow }) => stepFor(flow))}
            {formHere && !formRow && formFor(device, formHere)}
          </div>
        );
        return (
          <ComputerGroup
            key={device.deviceId}
            id={device.deviceId}
            label={worded.label}
            line={DEVICE_SIGN_INS_WORDS.own(worded.where)}
            foot={foot || undefined}
          >
            {own.map((row) => {
              const key = `${row.deviceId}:${row.signIn?.key ?? row.host}`;
              const flow = drawn.find((entry) => entry.row === row)?.flow;
              const starting = Boolean(flow && !flow.notice && !flow.ended);
              // One sign-in at a time on a host, whichever row or the foot draws it.
              const open =
                drawn.some((entry) => entry.flow.providerId === row.host) ||
                formHere?.host === row.host;
              return (
                <div key={key} data-forge-block="">
                  <DeviceForgeRowLine
                    row={row}
                    starting={starting}
                    open={open}
                    signInOff={!flows ? REMOTE_SIGN_IN_UPDATE_NOTE : undefined}
                    onSignIn={() => signIn(row)}
                    onSignOut={() =>
                      window.infinitary.forges.signOut(keyOf(row) || row.host, row.deviceId)
                    }
                  />
                  {row.signIn && (
                    <CommitsAs
                      connection={row.signIn}
                      deviceId={row.deviceId}
                      hostName={row.hostName}
                      where={worded.where}
                    />
                  )}
                  {!flows && <SignInNeedsUpdate />}
                  {flow && stepFor(flow, row)}
                  {formHere && formRow === row && formFor(device, formHere)}
                </div>
              );
            })}
          </ComputerGroup>
        );
      })}
    </>
  );
}

function DeviceForgeRowLine({
  row,
  starting,
  open,
  onSignIn,
  onSignOut,
  signInOff,
}: {
  row: DeviceForgeRow;
  /** Asked there, and no code back yet. */
  starting: boolean;
  /** Its aside is open: one sign-in at a time. */
  open: boolean;
  onSignIn: () => void;
  onSignOut: () => Promise<unknown>;
  signInOff?: string;
}) {
  const view = computerForgeRowView(row);
  const notSignedIn = !row.signIn;
  // Signed in through GitHub CLI there, it signs in again there: the row checks again (Check now).
  const cli = row.signIn?.way === "cli";
  const [checking, setChecking] = useState(false);
  // Why that computer's GitHub CLI still did not sign in, or its sign-out was refused, under the row.
  const [problem, setProblem] = useState("");
  const lineFit = useOverflowTitle(notSignedIn ? view.line : undefined);
  // Signed in, or asked to sign in again, the dot's word is drawn beside it.
  const nativeTitle =
    row.signIn?.state !== "ok" &&
    row.signIn?.state !== "needs_reauth" &&
    !(notSignedIn && view.line.startsWith(view.label) && !lineFit.hidden);
  return (
    <>
      <div
        className="fm-forges-row"
        data-device-forge-row={row.deviceId}
        data-forge-host={row.host}
        data-forge-key={row.signIn?.key}
        data-forge-state={row.signIn?.state ?? "none"}
      >
        <span className="fm-forges-dot">
          <StatusDot tone={view.tone} label={view.label} nativeTitle={nativeTitle} focusable />
        </span>
        <span className="fm-forges-name">{view.title}</span>
        <span className="fm-forges-who">
          {row.signIn &&
            (view.reauth ? (
              <span className="fm-forges-state" data-tone="danger">
                {cli ? FORGE_CLI_WORDS.reauth : m.settingsForgeSignInAgainSay()}
              </span>
            ) : (
              <Badge tone="ok">{m.settingsForgeSignedIn()}</Badge>
            ))}
          <span className="fm-forges-sub" ref={notSignedIn ? lineFit.ref : undefined}>
            {view.line}
          </span>
        </span>
        <span className="fm-forges-action">
          {cli && view.reauth && (
            <Button
              variant="primary"
              size="sm"
              pending={checking}
              pendingLabel={FORGE_CLI_WORDS.checking}
              disabled={!row.inReach}
              onClick={() => {
                setChecking(true);
                setProblem("");
                void window.infinitary.forges
                  .signInWithCli(row.host, row.deviceId)
                  .then((result) => {
                    if (!result.ok)
                      setProblem(forgeCliProblemText(result.problem, result.host, row.place.where));
                  })
                  .catch(() => setProblem(FORGE_CLI_WORDS.failed))
                  .finally(() => setChecking(false));
              }}
            >
              {m.settingsIntegrationsCheckNow()}
            </Button>
          )}
          {(!row.signIn || (view.reauth && !cli)) && (
            <Button
              variant={view.reauth ? "primary" : "secondary"}
              size="sm"
              pending={starting}
              pendingLabel={m.settingsForgeStarting()}
              disabled={!row.inReach || open}
              off={Boolean(signInOff)}
              note={signInOff}
              onClick={onSignIn}
            >
              {view.reauth ? m.settingsForgeSignInAgain() : m.settingsForgeSignIn()}
            </Button>
          )}
        </span>
        <span className="fm-forges-menu">
          {row.signIn && (
            <RowMenu
              label={m.settingsForgeRowActions({
                host: row.hostName,
                where: wordedPlace(row.place).where,
              })}
              items={[
                {
                  id: "sign-out",
                  label: m.settingsForgeSignOut(),
                  tone: "danger",
                  onSelect: () => {
                    setProblem("");
                    void onSignOut().catch((caught: unknown) =>
                      setProblem(caught instanceof Error ? caught.message : String(caught)),
                    );
                  },
                },
              ]}
            />
          )}
        </span>
      </div>
      {problem && (
        <p
          role="alert"
          className="fm-forges-cli-problem"
          data-device-forge-problem={row.deviceId}
          style={{
            margin: 0,
            padding: `0 var(--space-4) var(--space-2)`,
            fontSize: "var(--text-sm)",
            color: "var(--danger)",
          }}
        >
          {problem}
        </p>
      )}
    </>
  );
}

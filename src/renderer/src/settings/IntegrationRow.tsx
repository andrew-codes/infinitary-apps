import { changeRequestHostAt } from "@shared/forgeKinds";
import { FORGE_CLI_WORDS, FORGE_SECTION_WORDS } from "@shared/forges";
import * as m from "@shared/i18n/messages.generated";
import {
  INTEGRATION_KIND_NAMES,
  INTEGRATIONS_MCP_WORDS,
  INTEGRATIONS_SIGN_IN_HOST,
  type IntegrationView,
  integrationIsPanel,
} from "@shared/integrations";
import { useRef } from "react";
import { menuItemForUseOn, type UseOnProject, UseOnTag } from "../accounts/UseOnPanel";
import { Badge, Button, RowMenu, StatusDot, type StatusDotTone } from "../design";
import { forgeRowView } from "./ForgeSection";
import { type GoogleClientState, googleNextWords } from "./GoogleClientSetup";

/** How a row's line says where it is: a code host's sign-in, or where a connection runs. */
export type IntegrationRowPlace = {
  /** A code host's sign-in, drawn in the first mate's computer's group. */
  codeHost?: boolean;
  /** The first mate's computer as a place ("on Mac mini"), where an MCP program runs. */
  where?: string;
};

/**
 * A row's mono line. A connection: "as octo@example.com · 22 actions", or
 * where an MCP server runs, "runs on Mac mini · 3 actions" for a program
 * and "mcp.linear.app · 3 actions" for an address, never the command,
 * which can hold a key's name or a path and stays in the open row. A code
 * host's sign-in in its computer's group, whose title already names who:
 * "clones and pushes · 2 actions". A paused one says so first, a server
 * names its kind, and a sign-in through GitHub CLI says so before the
 * count: "clones and pushes · through GitHub CLI · 2 actions".
 */
export function integrationRowSub(
  integration: IntegrationView,
  way?: "cli",
  place: IntegrationRowPlace = {},
): string {
  const on = integration.actions.filter((action) => action.enabled).length;
  const actions = m.settingsIntegrationsActionCount({ count: on });
  const who =
    integration.account && !place.codeHost
      ? m.settingsIntegrationsAs({ account: integration.account })
      : null;
  const runsAt = integration.runsAt;
  return [
    integration.paused ? m.settingsIntegrationsPaused() : null,
    // A server's row names its kind; a kind's public host listed among its servers (gitlab.com) needs none.
    integration.host && !changeRequestHostAt(integration.host)?.publicHostIsServerRow
      ? INTEGRATION_KIND_NAMES[integration.kind]
      : null,
    who,
    place.codeHost ? m.settingsForgeDeviceRole() : null,
    way === "cli" ? FORGE_CLI_WORDS.through : null,
    runsAt?.kind === "program" && place.where
      ? m.settingsIntegrationsRunsAt({ where: place.where })
      : runsAt?.kind === "address"
        ? runsAt.host
        : null,
    actions,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A row's title: a code host's sign-in names who it is signed in as, "GitHub · octo". */
export function integrationRowTitle(
  integration: Pick<IntegrationView, "name" | "account">,
  place: IntegrationRowPlace = {},
): string {
  if (!place.codeHost || !integration.account) return integration.name;
  // One of several accounts on a host is named "GitHub (octo)"; its title says the login once.
  const suffix = ` (${integration.account})`;
  const name = integration.name.endsWith(suffix)
    ? integration.name.slice(0, -suffix.length)
    : integration.name;
  return `${name} · ${integration.account}`;
}

/** A row's dot and its words: a sign-in's for a kind that signs in, a connection's for an MCP server. */
function integrationRowView(
  integration: IntegrationView,
  way?: "cli",
): {
  tone: StatusDotTone;
  label: string;
  reauth: boolean;
  badge: string;
  problem: string | null;
} {
  // Held by the administrator's policy: it does not start, whatever its health says.
  if (integration.held || integration.blocked) {
    const held = integration.blocked ? m.integrationsMcpBlocked() : m.integrationsMcpHeld();
    return { tone: "danger", label: held, reauth: false, badge: held, problem: held };
  }
  if (integrationIsPanel(integration.kind)) {
    const panel = m.settingsIntegrationsYourPanel();
    return { tone: "ok", label: panel, reauth: false, badge: panel, problem: null };
  }
  if (integration.kind !== "mcp") {
    const row = forgeRowView({ name: integration.name, state: integration.health });
    return {
      ...row,
      badge: m.settingsIntegrationsSignedIn(),
      problem: row.reauth
        ? way === "cli"
          ? FORGE_CLI_WORDS.reauth
          : FORGE_SECTION_WORDS.reauth
        : null,
    };
  }
  // A server whose sign-in ended, or that asked for its first, signs in from its row.
  if (integration.signIn && integration.health === "needs_reauth") {
    const signedOut = integration.firstSignIn
      ? m.integrationsMcpNeedsFirstSignIn()
      : m.integrationsMcpNeedsSignIn();
    return {
      tone: "danger",
      label: signedOut,
      reauth: true,
      badge: INTEGRATIONS_MCP_WORDS.connected,
      problem: signedOut,
    };
  }
  const problem = integration.health === "unavailable" ? m.settingsIntegrationsUnreachable() : null;
  return {
    tone:
      integration.health === "ok" ? "ok" : integration.health === "unavailable" ? "danger" : "ring",
    label: problem ?? INTEGRATIONS_MCP_WORDS.connected,
    reauth: false,
    badge: INTEGRATIONS_MCP_WORDS.connected,
    problem,
  };
}

export function IntegrationRow({
  integration,
  client,
  onClient,
  clientChecking = false,
  way,
  open,
  busy,
  onToggle,
  onSignIn,
  onCheck,
  onPause,
  onRemove,
  onEditCommand,
  useOn,
  place,
}: {
  integration: IntegrationView;
  /** Where it draws, which its title and line say (`integrationRowSub`). */
  place?: IntegrationRowPlace;
  /** Google's client state, which outranks the row's health, and its one next step. */
  client?: GoogleClientState | undefined;
  onClient?: () => void;
  /** The row's return check asks Google again after its Google Cloud step. */
  clientChecking?: boolean;
  /** The sign-in is GitHub CLI's: signed in again there, so the row offers Check now. */
  way?: "cli" | undefined;
  open: boolean;
  busy: boolean;
  onToggle: () => void;
  onSignIn: () => void;
  onCheck: () => void;
  onPause: (paused: boolean) => void;
  onRemove: () => void;
  onEditCommand?: ((trigger: HTMLButtonElement) => void) | undefined;
  /**
   * Use on (docs/integrations.md, "Use on"): the menu item opens the
   * projects picker under the row, and a limited row shows its quiet tag.
   * Absent on a code host's row, which takes none.
   */
  useOn?: { projects: readonly UseOnProject[]; onOpen: () => void } | undefined;
}) {
  const row = integrationRowView(integration, way);
  // A panel has no sign-in to check or end: it leaves the list with its offer.
  const fromPanel = integrationIsPanel(integration.kind);
  const signInWords = integration.firstSignIn
    ? m.settingsIntegrationsSignIn()
    : m.settingsIntegrationsSignInAgain();
  const menu = useRef<HTMLSpanElement>(null);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: the pointer's way to open the row; the arrow at its end is the keyboard's.
    <div
      className="fm-forges-row"
      data-integration-row={integration.id}
      data-integration-state={integration.health}
      // A press on the row's empty space opens it, as a Tasks group's header does, and the row's
      // own controls keep their presses. React passes a press inside the menu's portal up to here
      // too, so only one drawn in the row counts.
      onClick={(event) => {
        const row = event.currentTarget;
        const target = event.target as Element;
        if (!row.contains(target)) return;
        const control = target.closest("button, a, input, [tabindex]");
        if (control && row.contains(control)) return;
        onToggle();
      }}
      // GitHub's row is the github.com sign-in's own row, marked as the forge rows are.
      {...(integration.kind === "github" || integration.host
        ? {
            "data-forge-row": integration.host ?? INTEGRATIONS_SIGN_IN_HOST,
            "data-forge-state": integration.health,
          }
        : {})}
    >
      <span className="fm-forges-dot">
        <StatusDot
          tone={
            integration.paused ? "idle" : client && client.tone !== "quiet" ? client.tone : row.tone
          }
          label={
            integration.paused
              ? m.settingsIntegrationsPaused()
              : client && client.tone !== "quiet"
                ? client.words
                : row.label
          }
          nativeTitle={
            (!client || client.tone === "quiet") &&
            row.label !== row.badge &&
            !row.reauth &&
            row.problem === null
          }
          focusable
        />
      </span>
      <span className="fm-forges-name">{integrationRowTitle(integration, place)}</span>
      <span className="fm-forges-who">
        {client ? (
          <span className="fm-forges-state" data-tone={client.tone} data-integration-client="">
            {client.words}
          </span>
        ) : row.problem ? (
          <span className="fm-forges-state" data-tone="danger">
            {row.problem}
          </span>
        ) : integration.paused ? (
          <Badge tone="outline">{m.settingsIntegrationsPaused()}</Badge>
        ) : (
          <Badge tone="ok">{row.badge}</Badge>
        )}
        {useOn && <UseOnTag useOn={integration.useOn} projects={useOn.projects} />}
        <span className="fm-forges-sub">{integrationRowSub(integration, way, place)}</span>
      </span>
      <span className="fm-forges-action">
        {client && (
          <Button
            // A sign-in that left Drive out still works, so its step waits quietly.
            variant={client.tone === "quiet" ? "secondary" : "primary"}
            size="sm"
            pending={busy || clientChecking}
            pendingLabel={
              clientChecking ? m.integrationsGoogleChecking() : m.settingsIntegrationsStarting()
            }
            data-integration-client-next={client.next}
            onClick={onClient}
          >
            {googleNextWords(client.next)}
          </Button>
        )}
        {!client && row.reauth && way === "cli" && (
          <Button variant="primary" size="sm" onClick={onCheck}>
            {m.settingsIntegrationsCheckNow()}
          </Button>
        )}
        {!client && row.reauth && way !== "cli" && (
          <Button
            variant="primary"
            size="sm"
            pending={busy}
            pendingLabel={m.settingsIntegrationsStarting()}
            onClick={onSignIn}
          >
            {signInWords}
          </Button>
        )}
      </span>
      <span className="fm-forges-menu" ref={menu}>
        <RowMenu
          label={m.settingsIntegrationsActionsLabel({ name: integration.name })}
          items={[
            // Its on/off setting first, as a switch, then its action (design skill RowMenu, "Settings").
            {
              id: "pause",
              label: m.settingsMenuPaused(),
              checked: integration.paused === true,
              detail: m.settingsIntegrationsPauseDetail(),
              onSelect: () => onPause(!integration.paused),
            },
            ...(useOn && integration.takesUseOn
              ? [
                  integration.useOnUnread
                    ? {
                        ...menuItemForUseOn(undefined, useOn.onOpen),
                        detail: m.settingsIntegrationsUseOnUnread(),
                      }
                    : menuItemForUseOn(integration.useOn, useOn.onOpen),
                ]
              : []),
            ...(fromPanel ? [] : [{ separator: true as const }]),
            ...(integration.kind === "mcp" && integration.signIn
              ? [{ id: "sign-in", label: signInWords, onSelect: onSignIn }]
              : []),
            ...(fromPanel
              ? []
              : [{ id: "check", label: m.settingsIntegrationsCheckNow(), onSelect: onCheck }]),
            ...(onEditCommand
              ? [
                  {
                    id: "edit-command",
                    label: m.integrationsMcpEditCommand(),
                    onSelect: () => {
                      const trigger = menu.current?.querySelector<HTMLButtonElement>(
                        'button[aria-haspopup="menu"]',
                      );
                      if (trigger) onEditCommand(trigger);
                    },
                  },
                ]
              : []),
            ...(fromPanel
              ? []
              : [
                  { separator: true as const },
                  {
                    id: "remove",
                    label:
                      integration.kind === "mcp"
                        ? INTEGRATIONS_MCP_WORDS.remove
                        : m.settingsIntegrationsSignOutRemove(),
                    tone: "danger" as const,
                    onSelect: onRemove,
                  },
                ]),
          ]}
        />
      </span>
      <button
        type="button"
        className="fm-integrations-toggle"
        data-integration-toggle={integration.id}
        aria-expanded={open}
        aria-label={
          open
            ? m.settingsIntegrationsRowExpanded({ name: integration.name })
            : m.settingsIntegrationsRowCollapsed({ name: integration.name })
        }
        onClick={onToggle}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          style={{ transform: open ? "rotate(180deg)" : "none" }}
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
    </div>
  );
}

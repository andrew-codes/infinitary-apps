import { DISCORD_APPLICATIONS_PAGE, discordBotPage, discordInvite } from "@shared/discord";
import * as m from "@shared/i18n/messages.generated";
import type { IntegrationsView, IntegrationView } from "@shared/integrations";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Button, Input } from "../design";

const RADIO_ROW = { display: "flex", gap: "var(--space-2)", alignItems: "center" } as const;
const HINT = { fontSize: "var(--text-sm)", color: "var(--fg-3)" } as const;

const openPage = (url: string) => void window.infinitary.app.openExternal(url);

/**
 * Discord's guided setup (docs/integrations.md, "Discord"): the person
 * makes an application in Discord's Developer Portal, turns on Message
 * Content Intent and turns Public Bot off on its Bot page, and pastes the
 * bot's token, which goes only to the home and into Secrets. Connect checks
 * the token with Discord and adds the row; the setup then offers the bot's
 * invite link and Check now, so the row lists the servers it was added to.
 */
export function DiscordSetup({
  connected,
  onAdded,
  onView,
  onDone,
}: {
  /** The row this setup connected, once Connect went through. */
  connected: IntegrationView | undefined;
  onAdded: (id: string, view: IntegrationsView) => void;
  onView: (view: IntegrationsView) => void;
  onDone: () => void;
}) {
  const ids = useId();
  const box = useRef<HTMLFormElement>(null);
  const [token, setToken] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    box.current?.focus();
  }, []);
  const ready = token.trim() !== "" && !connecting;

  const connect = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setConnecting(true);
    setProblem("");
    try {
      const added = await window.infinitary.integrations.discord({ ask: "add", token });
      setToken("");
      if (added.id) onAdded(added.id, added.view);
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setConnecting(false);
    }
  };
  const check = async (id: string) => {
    setChecking(true);
    setProblem("");
    try {
      onView(await window.infinitary.integrations.check(id));
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setChecking(false);
    }
  };

  const discord = connected?.discord;
  return (
    <div className="fm-connect-aside fm-forges-aside">
      <form
        ref={box}
        tabIndex={-1}
        className="fm-integrations-notice"
        data-integration-discord-setup=""
        aria-labelledby={`${ids}-title`}
        onSubmit={(event) => void connect(event)}
      >
        <div id={`${ids}-title`} className="fm-integrations-notice-title">
          {connected && discord
            ? m.integrationsDiscordConnectedTitle({ name: connected.account ?? connected.name })
            : m.integrationsDiscordSetupTitle()}
        </div>
        {connected && discord ? (
          <>
            {!discord.messageContent && <DiscordMessageContent application={discord.application} />}
            <ol className="fm-integrations-setup-steps">
              <li>
                <p>{m.integrationsDiscordSetupStepInvite()}</p>
                <div className="fm-forges-aside-actions">
                  <Button
                    variant="secondary"
                    size="sm"
                    data-integration-discord-invite=""
                    onClick={() => openPage(discordInvite(discord.application))}
                  >
                    {m.integrationsDiscordAddToServer()}
                  </Button>
                </div>
              </li>
              <li>
                <p>{m.integrationsDiscordSetupStepCheck()}</p>
                <div className="fm-integrations-notice-group">
                  <div className="fm-forges-aside-actions">
                    <Button
                      variant="secondary"
                      size="sm"
                      pending={checking}
                      data-integration-discord-check=""
                      onClick={() => void check(connected.id)}
                    >
                      {m.settingsIntegrationsCheckNow()}
                    </Button>
                  </div>
                  <DiscordServers servers={discord.servers} />
                </div>
              </li>
            </ol>
            <span
              role="alert"
              data-integration-discord-problem=""
              className="fm-integrations-setup-problem"
            >
              {problem}
            </span>
            <div className="fm-forges-aside-actions">
              <Button variant="primary" size="sm" data-integration-discord-done="" onClick={onDone}>
                {m.integrationsDiscordDone()}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="fm-integrations-notice-lead">{m.integrationsDiscordSetupLead()}</p>
            <ol className="fm-integrations-setup-steps">
              <li>
                <p>{m.integrationsDiscordSetupStepPortal()}</p>
                <div className="fm-forges-aside-actions">
                  <Button
                    variant="secondary"
                    size="sm"
                    data-integration-discord-portal=""
                    onClick={() => openPage(DISCORD_APPLICATIONS_PAGE)}
                  >
                    {m.integrationsDiscordOpenPortal()}
                  </Button>
                </div>
              </li>
              <li>
                <p>{m.integrationsDiscordSetupStepBot()}</p>
              </li>
              <li>
                <p>{m.integrationsDiscordSetupStepToken()}</p>
                <div className="fm-forges-field">
                  <label htmlFor={`${ids}-token`}>{m.integrationsDiscordTokenField()}</label>
                  <Input
                    mono
                    id={`${ids}-token`}
                    type="password"
                    value={token}
                    autoComplete="off"
                    spellCheck={false}
                    aria-required
                    aria-describedby={`${ids}-stays`}
                    disabled={connecting}
                    data-integration-discord-token=""
                    onChange={(event) => setToken(event.target.value)}
                  />
                  <span id={`${ids}-stays`} style={HINT}>
                    {m.integrationsDiscordSetupStays()}
                  </span>
                </div>
              </li>
              <li>
                <p>{m.integrationsDiscordSetupStepConnect()}</p>
              </li>
            </ol>
            <span
              role="alert"
              data-integration-discord-problem=""
              className="fm-integrations-setup-problem"
            >
              {problem}
            </span>
            <ul className="fm-integrations-notice-closing" data-integration-discord-before="">
              <li>{m.integrationsDiscordBeforeName()}</li>
              <li>{m.integrationsDiscordBeforeChannels()}</li>
              <li>{m.integrationsDiscordBeforeReview()}</li>
            </ul>
            <p className="fm-integrations-notice-closing" data-integration-discord-training="">
              {m.integrationsDiscordSetupTraining()}
            </p>
            <div className="fm-forges-aside-actions">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                pending={connecting}
                pendingLabel={m.integrationsSlackSetupConnecting()}
                disabled={!ready}
              >
                {m.integrationsSlackSetupConnect()}
              </Button>
              <Button variant="ghost" size="sm" disabled={connecting} onClick={onDone}>
                {m.integrationsSignInCancel()}
              </Button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}

/** Message Content Intent is off: the bot reads messages without their words until it is on. */
function DiscordMessageContent({ application }: { application: string }) {
  return (
    <p style={{ ...HINT, margin: 0 }} data-integration-discord-content-off="">
      {m.integrationsDiscordMessageContentOff()}{" "}
      <Button
        variant="ghost"
        size="sm"
        data-integration-discord-bot-page=""
        onClick={() => openPage(discordBotPage(application))}
      >
        {m.integrationsDiscordOpenBotPage()}
      </Button>
    </p>
  );
}

function DiscordServers({ servers }: { servers: readonly { id: string; name: string }[] }) {
  return (
    <p style={{ ...HINT, margin: 0 }} data-integration-discord-servers="">
      {servers.length === 0
        ? m.integrationsDiscordNoServers()
        : m.integrationsDiscordServers({
            servers: servers.map((server) => server.name).join(", "),
          })}
    </p>
  );
}

/**
 * What a Discord row adds under itself in Settings: the servers its bot is
 * in, with Add to another server; Message Content Intent's warning; which
 * member of the owning team is the person; and, once Discord refused the
 * token, a field for a new one, since nothing is sent until it is pasted.
 */
export function DiscordRowDetail({
  integration,
  onView,
}: {
  integration: IntegrationView;
  onView: (view: IntegrationsView) => void;
}) {
  const ids = useId();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const discord = integration.discord;
  if (!discord) return null;
  const ask = async (request: Parameters<typeof window.infinitary.integrations.discord>[0]) => {
    setBusy(true);
    setProblem("");
    try {
      onView((await window.infinitary.integrations.discord(request)).view);
      setToken("");
    } catch (caught) {
      setProblem(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };
  const signedOut = integration.health === "needs_reauth";
  return (
    <div
      className="fm-integrations-renamed fm-integrations-notice-group"
      data-integration-discord-row={integration.id}
    >
      {signedOut && (
        <form
          className="fm-integrations-notice-group"
          onSubmit={(event) => {
            event.preventDefault();
            if (token.trim()) void ask({ ask: "token", id: integration.id, token });
          }}
        >
          <p style={{ margin: 0 }}>{m.integrationsDiscordSignedOut()}</p>
          <div className="fm-forges-field">
            <label htmlFor={`${ids}-token`}>{m.integrationsDiscordNewToken()}</label>
            <Input
              mono
              id={`${ids}-token`}
              type="password"
              value={token}
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              data-integration-discord-new-token={integration.id}
              onChange={(event) => setToken(event.target.value)}
            />
          </div>
          <div className="fm-forges-aside-actions">
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              pending={busy}
              disabled={!token.trim()}
            >
              {m.integrationsDiscordKeepToken()}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => openPage(discordBotPage(discord.application))}
            >
              {m.integrationsDiscordOpenBotPage()}
            </Button>
          </div>
        </form>
      )}
      {!signedOut && !discord.messageContent && (
        <DiscordMessageContent application={discord.application} />
      )}
      <DiscordServers servers={discord.servers} />
      <div className="fm-forges-aside-actions">
        <Button
          variant="ghost"
          size="sm"
          data-integration-discord-invite={integration.id}
          onClick={() => openPage(discordInvite(discord.application))}
        >
          {discord.servers.length === 0
            ? m.integrationsDiscordAddToServer()
            : m.integrationsDiscordAddToAnother()}
        </Button>
      </div>
      {discord.team && (
        <fieldset
          disabled={busy}
          data-integration-discord-team={integration.id}
          style={{ margin: 0, padding: 0, border: "none", display: "grid", gap: "var(--space-1)" }}
        >
          <legend style={{ padding: 0, paddingBottom: "var(--space-1)", fontWeight: 500 }}>
            {m.integrationsDiscordTeamWho()}
          </legend>
          {discord.team.members.map((member) => (
            <label key={member.id} style={RADIO_ROW}>
              <input
                type="radio"
                name={`${ids}-you`}
                value={member.id}
                checked={discord.team?.you === member.id}
                data-integration-discord-you={member.id}
                onChange={() => void ask({ ask: "you", id: integration.id, member: member.id })}
              />
              <span>{member.name}</span>
            </label>
          ))}
          <span style={HINT}>{m.integrationsDiscordTeamWhy()}</span>
        </fieldset>
      )}
      <span role="alert" className="fm-integrations-setup-problem">
        {problem}
      </span>
    </div>
  );
}

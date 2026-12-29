import * as m from "@shared/i18n/messages.generated";
import { SECRET_ASK_CARD_WORDS, SECRETS_KEYRING_WORDS, type SecretsView } from "@shared/secrets";
import {
  type ComponentProps,
  type FormEvent,
  type ReactNode,
  useId,
  useRef,
  useState,
} from "react";
import { Button, SecretField, type SecretFieldHandle } from "../design";

export function sealNotice(seal: SecretsView["seal"]): string | undefined {
  if (seal === "libraries") return m.secretsSealLibraries();
  if (seal === "unavailable") return m.secretsSealUnavailable();
  if (seal === "no-copy") return m.secretsSealNoCopy();
  if (seal === "user" || seal === "device")
    return [m.secretsSealStorage(), ...(seal === "device" ? [m.secretsSealGroup()] : [])].join(" ");
  return undefined;
}

/**
 * Unlock and Set up keyring in a window on another computer, for a first
 * mate's computer whose secret store is GNOME Keyring (docs/secrets.md, "From
 * a window on another computer"): the keyring password is typed here in
 * SecretField, twice for a new keyring, and sent once inside the Unlock
 * request. The fields empty as it is sent.
 */
export function KeyringPasswordForm({
  there,
  create,
  recover,
  children,
  busy,
  onSend,
}: {
  /** The first mate's computer, which keeps the keyring. */
  there?: string;
  /** No keyring yet: the password makes one, so it is asked twice. */
  create: boolean;
  recover?: boolean;
  children?: ReactNode;
  busy: boolean;
  onSend: (password: { value: string; create: boolean; recover?: true }) => Promise<void>;
}) {
  const prefix = useId();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const field = useRef<SecretFieldHandle>(null);
  const differ = create && again !== "" && password !== again;
  const label = recover
    ? m.secretsSealAction()
    : create
      ? SECRET_ASK_CARD_WORDS.setup("no-keyring", false).button
      : SECRET_ASK_CARD_WORDS.unlock;
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || differ) return;
    if (password === "" || (create && again === "")) {
      field.current?.focus();
      return;
    }
    const value = password;
    setPassword("");
    setAgain("");
    await onSend({ value, create, ...(recover ? { recover: true as const } : {}) });
  };
  return (
    <form
      className="fm-secrets-keyring"
      onSubmit={(event) => void send(event)}
      autoComplete="off"
      aria-label={label}
      data-secrets-keyring={recover ? "recover" : create ? "create" : "unlock"}
    >
      <p>{recover ? m.secretsSealRecover() : SECRETS_KEYRING_WORDS.how(there ?? "", create)}</p>
      <label htmlFor={`${prefix}-password`}>
        {SECRETS_KEYRING_WORDS.password}
        <SecretField
          id={`${prefix}-password`}
          handle={field}
          value={password}
          disabled={busy}
          onValue={setPassword}
        />
      </label>
      {create && (
        <label htmlFor={`${prefix}-again`}>
          {SECRETS_KEYRING_WORDS.passwordAgain}
          <SecretField id={`${prefix}-again`} value={again} disabled={busy} onValue={setAgain} />
        </label>
      )}
      {differ && (
        <p className="fm-secrets-muted" data-secrets-keyring-differ="">
          {SECRETS_KEYRING_WORDS.differ}
        </p>
      )}
      <div className="fm-secrets-actions">
        <Button
          type="submit"
          variant="secondary"
          pending={busy}
          off={differ}
          note={differ ? SECRETS_KEYRING_WORDS.differ : undefined}
        >
          {label}
        </Button>
        {children}
      </div>
    </form>
  );
}

export function KeyringNotice({
  view,
  there,
  onlyThere,
  busy,
  unlock,
}: {
  view: SecretsView;
  there: string | null;
  onlyThere: string | undefined;
  busy: boolean;
  unlock: (password?: { value: string; create: boolean }) => Promise<void>;
}) {
  const { setup, copyLocked } = view;
  const setupWords = setup ? SECRET_ASK_CARD_WORDS.setup(setup, false) : undefined;
  const password = there !== null && view.keyringPassword;
  return (
    <div
      className="fm-secrets-notice"
      data-secrets-setup={setup}
      data-secrets-locked-copy={copyLocked ? "" : undefined}
    >
      {view.seal === "libraries" && <p>{sealNotice(view.seal)}</p>}
      {copyLocked ? (
        <p>{m.secretsSealCopyLocked()}</p>
      ) : setupWords ? (
        <div className="fm-secrets-setup">
          <p className="fm-secrets-setup-title">{setupWords.title}</p>
          {!password && <p>{setupWords.how}</p>}
        </div>
      ) : (
        <p>{m.settingsSecretsUnlockToUse()}</p>
      )}
      {password ? (
        <KeyringPasswordForm
          there={there}
          create={setup === "no-keyring"}
          busy={busy}
          onSend={unlock}
        />
      ) : (
        <Button
          variant="secondary"
          pending={busy}
          off={there !== null}
          note={
            there !== null && setup !== "no-store"
              ? SECRETS_KEYRING_WORDS.screenThere(there)
              : onlyThere
          }
          onClick={() => void unlock()}
        >
          {copyLocked
            ? SECRET_ASK_CARD_WORDS.unlock
            : setupWords
              ? setupWords.button
              : m.settingsSecretsUnlockAgain()}
        </Button>
      )}
      {view.message && (
        <p role="status" className="fm-secrets-locked-said">
          {view.message}
        </p>
      )}
    </div>
  );
}

export function SealRecoveryNotice({
  view,
  busy,
  onSend,
}: {
  view: SecretsView;
  busy: boolean;
  onSend: ComponentProps<typeof KeyringPasswordForm>["onSend"];
}) {
  return (
    <div className="fm-secrets-notice">
      {view.seal === "recover" ? (
        <KeyringPasswordForm create={false} recover busy={busy} onSend={onSend} />
      ) : (
        <p>{sealNotice(view.seal)}</p>
      )}
      {view.message && (
        <p role="status" className="fm-secrets-locked-said">
          {view.message}
        </p>
      )}
    </div>
  );
}

import type { RestartLock } from "@shared/channels/secrets";
import { HOME } from "@shared/deviceNames";
import { SECRET_ASK_CARD_WORDS, SECRETS_KEYRING_WORDS, type SecretsView } from "@shared/secrets";
import { askingView, askingViewLists } from "../askedFromAView";
import { hostPlatform } from "../platform";
import type { CustodySetup, KeyringPassword } from "./custody";
import { LINUX_SEALED_SECRETS, LINUX_TPM_ACCESS } from "./fromAWindow";
import type { ProtectedSecrets } from "./protected";
import type { SecretsSettingsOptions } from "./settings";

/**
 * Unlock and Set up keyring where the store's prompt cannot help: from a
 * window on another computer, and on a first mate's computer with no screen
 * (docs/secrets.md, "From a window on another computer" and "Opening GNOME
 * Keyring with its password"). `SecretsSettings` asks these; they hold no state.
 */

/**
 * Whether Unlock or Set up keyring would take a typed keyring password: only
 * while one of them is offered, and only where the store is GNOME Keyring,
 * read from the bus.
 */
export async function keyringPasswordHere(
  host: SecretsSettingsOptions,
  availability: SecretsView["availability"],
  setup: SecretsView["setup"],
  copyLocked = false,
): Promise<boolean> {
  // A window that cannot see a seal must not get a plain Unlock instead.
  if (sealed(host)) return copyLocked && (await host.keyringPassword?.offered()) === true;
  const needed =
    setup === "no-keyring" ||
    (setup === undefined && (availability === "locked" || availability === "unavailable"));
  return needed && (await host.keyringPassword?.offered()) === true;
}

/**
 * What Unlock without a password answers instead of running the store's
 * prompt, or undefined where the prompt may run: a window on another computer
 * never runs it, and neither does a computer with no screen to show it on.
 */
export async function unlockWithoutPrompt(
  host: { screen?: () => Promise<boolean>; keyringPassword?: KeyringPassword },
  asked: { remote: string | undefined; lacking: CustodySetup | undefined; there: string },
  onlyThere: () => string,
): Promise<string | undefined> {
  if (asked.remote)
    return asked.lacking === "no-store"
      ? onlyThere()
      : SECRETS_KEYRING_WORDS.screenThere(asked.there);
  if (asked.lacking !== "no-store" && host.screen && !(await host.screen()))
    return SECRETS_KEYRING_WORDS.noScreen((await host.keyringPassword?.offered()) === true);
  return undefined;
}

/**
 * Unlock or Set up keyring with the keyring password a window typed: GNOME
 * Keyring's own password methods, never a prompt, and the store's lock state
 * after is the answer, said as the message (null once open). The password
 * lives only in this request and is zeroed after.
 */
export async function openWithKeyringPassword(
  keyring: KeyringPassword | undefined,
  password: { value: string; create: boolean },
  there: string,
): Promise<string | null> {
  const bytes = Buffer.from(password.value, "utf8");
  try {
    if (!keyring || !(await keyring.offered())) return SECRETS_KEYRING_WORDS.screenThere(there);
    const answer = await keyring.open(bytes, password.create);
    if (answer === "unlocked") return null;
    if (answer === "still-locked") return SECRETS_KEYRING_WORDS.wrong(there);
    if (answer === "changed") return SECRETS_KEYRING_WORDS.changed(there);
    return SECRETS_KEYRING_WORDS.unanswered(there);
  } finally {
    bytes.fill(0);
  }
}

function sealed(host: SecretsSettingsOptions): boolean {
  const seal = host.seal?.state();
  return !!seal && seal !== "access" && seal !== "libraries";
}

export function failedSeal(host: SecretsSettingsOptions): boolean {
  const seal = host.seal?.state();
  return seal === "recover" || seal === "no-copy" || seal === "unavailable";
}

export function sealReading(host: SecretsSettingsOptions): SecretsView["seal"] {
  const seal = host.seal?.state();
  const remote = askingView();
  if (seal && remote && (!host.controller?.(remote) || !askingViewLists(LINUX_SEALED_SECRETS)))
    return undefined;
  return seal;
}

export async function restartDetails(
  host: SecretsSettingsOptions,
  availability: "locked" | "unavailable",
  verifyTpm: boolean,
): Promise<Omit<RestartLock, "id">> {
  const seal = sealReading(host);
  const takesPassword =
    seal === "recover" || (await keyringPasswordHere(host, availability, undefined));
  const setup =
    availability === "locked" &&
    (seal === "access" || seal === "libraries") &&
    (!askingView() || askingViewLists(LINUX_TPM_ACCESS))
      ? await host.seal?.setup?.(verifyTpm)
      : undefined;
  return {
    computer: host.homeName?.() ?? HOME.the,
    takesPassword,
    ...(seal ? { seal } : {}),
    ...(setup ? { setup } : {}),
  };
}

export async function lockedCopy(host: SecretsSettingsOptions, seal: SecretsView["seal"]) {
  return (seal === "user" || seal === "device") && (await host.seal?.copyLocked?.()) === true;
}

/** An ordinary Unlock never spends a password to replace a home. */
export async function unlockStorage(
  host: SecretsSettingsOptions,
  owner: ProtectedSecrets,
  password: { value: string; create: boolean; recover?: true } | undefined,
  asked: { remote: string | undefined; there: string },
  onlyThere: () => string,
): Promise<string | null> {
  if (
    password?.recover ||
    (sealed(host) && (password?.create || !(await lockedCopy(host, sealReading(host)))))
  )
    return SECRETS_KEYRING_WORDS.changed(asked.there);
  if (password) return openWithKeyringPassword(host.keyringPassword, password, asked.there);
  const lacking = await owner.setup();
  const refused = await unlockWithoutPrompt(host, { ...asked, lacking }, onlyThere);
  if (refused !== undefined) return refused;
  const unlocked = lacking === "no-store" ? false : host.unlock ? await host.unlock() : true;
  const setup = unlocked ? undefined : await owner.setup();
  return unlocked
    ? null
    : setup
      ? SECRET_ASK_CARD_WORDS.setup(setup, true).title
      : SECRET_ASK_CARD_WORDS.stillLocked(hostPlatform() === "darwin");
}

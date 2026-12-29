import { z } from "zod";
import { fileSizeWords } from "./attachments";
import { abilityGrantSchema } from "./deviceAbilities";
import { PLACE_SAID } from "./deviceNames";
import { type DeviceView, deviceLabelSaid, deviceViewSchema, userDisplayName } from "./devices";
import { currentLanguage, inLanguage } from "./i18n/current.ts";
import { formatList } from "./i18n/format.ts";
import { SOURCE_LANGUAGE } from "./i18n/languages.ts";
import * as m from "./i18n/messages.generated.ts";
import { SAID_WORDS, type Said, type SaidPart, said, saidPart } from "./i18n/said";

/**
 * Adding a Mac or a Linux computer by its address over SSH (docs/devices.md,
 * "Adding a computer by its address"; design skill
 * `components/devices/AddAMac`): the home reaches the other computer with the
 * captain's own SSH, in batch mode, copies the Firstmate for that computer's
 * system there and has it join as a computer that runs work.
 * The same address later updates Firstmate there, and removes what Firstmate
 * set up there when the computer is out of reach of the connection.
 *
 * These are the shapes both sides read and the words a person reads: the
 * address, where an operation stands, why one was refused, and the one line
 * the work mode tells the home when the home started it.
 */

/**
 * The address a person reaches the other Mac at with SSH, as they type it:
 * `sam@mini.local`, `sam@192.168.1.30`, or an alias their own SSH settings
 * name. The app reads no SSH settings: their own SSH resolves it. It never
 * starts with a dash, so it cannot be read as an option, and holds no space
 * or character a shell or SSH would read. A port typed beside it, other
 * than 22, makes it SSH's own `ssh://sam@mini.local:2222` (`addressAtPort`),
 * which every ssh, `ssh -G` and the kept key line read as one address.
 */
export const remoteLoginAddressSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .regex(
    /^(?:(?:[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}@)?[A-Za-z0-9_[][A-Za-z0-9_.:%[\]-]{0,190}|ssh:\/\/(?:[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}@)?(?:[A-Za-z0-9_][A-Za-z0-9_.-]{0,190}|\[[A-Za-z0-9:.%]{2,64}\]):[1-9][0-9]{0,4})$/,
  );

export function parseRemoteLoginAddress(text: string): string | null {
  const parsed = remoteLoginAddressSchema.safeParse(text);
  return parsed.success ? parsed.data : null;
}

/** A port a person typed: empty for SSH's own, or a number from 1 to 65535. */
export function parsePort(text: string): number | "none" | null {
  const typed = text.trim();
  if (typed === "") return "none";
  if (!/^[0-9]{1,5}$/.test(typed)) return null;
  const port = Number(typed);
  return port >= 1 && port <= 65535 ? port : null;
}

/**
 * The address to reach with the port typed beside it: as typed when the
 * port is empty or 22, otherwise SSH's own `ssh://` form. Null when either
 * is not one, or when the address already names a port.
 */
export function addressAtPort(text: string, portText: string): string | null {
  const address = parseRemoteLoginAddress(text);
  const port = parsePort(portText);
  if (!address || port === null) return null;
  if (port === "none" || port === 22) return address;
  if (address.startsWith("ssh://")) return null;
  const at = address.lastIndexOf("@");
  const user = at < 0 ? "" : address.slice(0, at + 1);
  const host = at < 0 ? address : address.slice(at + 1);
  // An IPv6 address takes brackets before its port, as SSH reads it.
  const place = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return parseRemoteLoginAddress(`ssh://${user}${place}:${port}`);
}

/**
 * An address taken apart into what a person types: the account and computer,
 * and the port when it names one other than SSH's own.
 */
export function addressParts(address: string): { address: string; port: string } {
  const uri = /^ssh:\/\/(.+):([0-9]+)$/.exec(address);
  if (!uri) return { address, port: "" };
  const at = (uri[1] ?? "").lastIndexOf("@");
  const user = at < 0 ? "" : (uri[1] ?? "").slice(0, at + 1);
  const host = (uri[1] ?? "").slice(at + 1).replace(/^\[(.*)\]$/, "$1");
  return { address: `${user}${host}`, port: uri[2] ?? "" };
}

/**
 * How long an add or update over Remote Login may send, install, check and
 * start before the home stops it: a Mac's moving transfer has no such
 * ceiling, only what follows it (docs/devices.md, "Downloading on a Mac
 * reached by its address").
 */
export const REMOTE_LOGIN_TIME_LIMIT_MS = 30 * 60_000;

/**
 * Where an operation over Remote Login stands, as the feed and Settings ->
 * Devices say it: reaching the address (letting Firstmate's own key in there
 * with the password the captain typed once is still reaching it), setting
 * Firstmate up there, telling a computer already on the list where this Mac
 * is now (`finding`, with its `deviceId`), updating it, removing what
 * Firstmate set up there, done, or refused.
 */
export const remoteLoginStageSchema = z.enum([
  "reaching",
  "setting-up",
  "finding",
  "updating",
  "removing",
  "done",
  "refused",
]);
export type RemoteLoginStage = z.infer<typeof remoteLoginStageSchema>;

/**
 * How far the copy of Firstmate has gone while a Mac is set up, or found
 * again, by its address (docs/devices.md, "How far the copy has gone"):
 * `preparing` it, `sending` it with `sent`, the bytes handed to that Mac so
 * far, or `starting` it there once all of it arrived. A streamed send has no
 * total: the copy is made as it is sent. During a remote download, the
 * preparing state additionally carries `download`, with its received bytes
 * and a total only when release storage states one.
 */
export const remoteLoginCopySchema = z.object({
  state: z.enum(["preparing", "sending", "starting"]),
  sent: z.number().int().nonnegative().optional(),
  /** A separately downloaded file, whose total is only present when the release states it. */
  download: z
    .object({
      received: z.number().int().nonnegative(),
      total: z.number().int().positive().optional(),
    })
    .optional(),
});
export type RemoteLoginCopy = z.infer<typeof remoteLoginCopySchema>;

/**
 * Why an operation over Remote Login stopped, each with its own two lines
 * (`remoteLoginWords.refused`): what happened, and what to do.
 *
 * - `key-locked`: the other Mac accepts the captain's SSH key, but it is locked with a passphrase.
 * - `agent-declined`: the other Mac accepts it, but the app that holds it (an SSH agent such as
 *   1Password's) did not sign with it: the captain declined, did not answer in time, or it could not ask.
 * - `agent-not-running`: the app that holds it, the agent the captain's SSH settings name, did not
 *   answer at all: it is not open, as when 1Password has quit.
 * - `key-refused`: the other Mac did not accept it.
 * - `password-off`: the other Mac did not accept it, and lets no one in with a password.
 * - `password-wrong`: the other Mac did not take the password the captain typed once.
 * - `key-not-taken`: Firstmate placed its own key there, and the other Mac still did not let it in.
 * - `remote-login-off`: nothing answered Remote Login there.
 * - `unreachable`: nothing answered at that address at all, or the connection dropped.
 * - `host-unknown`: this Mac has not checked that address, and the check could not be asked.
 * - `host-changed`: it answered unlike the Mac this Mac reached before.
 * - `other-system`: it runs a system or chip Firstmate does not run on: anything but a
 *   Mac, or a Linux computer with an x64 or ARM64 chip.
 * - `needs-tools`: a Linux computer lacks what Firstmate's work needs there (`missing`):
 *   git, Xvfb to draw on, FUSE 2 to open the AppImage, or a library the AppImage needs
 *   to start, each named as the package that computer installs.
 * - `sandbox-off`: the AppImage a Linux computer gets would run without Chromium's sandbox
 *   there, since its system keeps an app with no profile of its own from making one.
 * - `cannot-install`: an Ubuntu 24.04 or 26.04 account may not install software, and its
 *   package is missing or not this computer's version.
 * - `no-build`: this computer could not get the published Firstmate for that computer's
 *   system, at this version, from the public tap.
 * - `build-unverified`: the published Firstmate it got did not match its published checksum.
 * - `already-joined`: that user already runs work for another Firstmate.
 * - `still-answers`: the captain chose to leave another Firstmate that user
 *   runs work for, and that Firstmate still answers there, so it stays.
 * - `in-reach`: that user runs this Firstmate's work already, and it is in reach.
 * - `same-user`: it is the user Firstmate already runs as, on this Mac.
 * - `cannot-send`: this copy of Firstmate cannot send itself.
 * - `not-set-up`: Firstmate is not set up there any more.
 * - `busy`: someone runs Firstmate's work there by hand.
 * - `forwarding-refused`: its Remote Login would not carry Firstmate's connection back to this Mac.
 * - `another-computer`: Change address found this Firstmate's work there, as another computer.
 * - `failed`: anything else.
 *
 * Updating a computer over the connection (docs/devices.md, "Updating over
 * the connection") says its refusals in the same two lines, with three more:
 *
 * - `out-of-reach`: the computer is not connected now.
 * - `not-updatable`: its Firstmate is too old to take the update order.
 * - `current`: it already runs this Mac's version.
 */
export const remoteLoginRefusalSchema = z.enum([
  "key-locked",
  "agent-declined",
  "agent-not-running",
  "key-refused",
  "password-off",
  "password-wrong",
  "key-not-taken",
  "remote-login-off",
  "unreachable",
  "host-unknown",
  "host-changed",
  "other-system",
  "needs-tools",
  "sandbox-off",
  "cannot-install",
  "no-build",
  "build-unverified",
  "already-joined",
  "still-answers",
  "in-reach",
  "same-user",
  "cannot-send",
  "not-set-up",
  "busy",
  "forwarding-refused",
  "another-computer",
  "failed",
  "out-of-reach",
  "not-updatable",
  "current",
]);
export type RemoteLoginRefusal = z.infer<typeof remoteLoginRefusalSchema>;

/**
 * The lines a refusal's message carries, one per line.
 * A refusal joins its two lines this way so Settings can show them apart.
 * A message with no line break is one line.
 */
export function remoteLoginRefusalLines(message: string): readonly string[] {
  return message
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Whether the work runs in the background after the work mode set itself
 * up: `running` now, `at-login` from that user's next login (nobody is logged
 * in at that Mac's screen as them), `failed` when it could not be set up or
 * that user's session there refused it.
 */
export const backgroundStateSchema = z.enum([
  "running",
  "at-login",
  "failed",
  "none",
  "unavailable",
  "unknown",
]);
export type BackgroundState = z.infer<typeof backgroundStateSchema>;

/**
 * The one line the work mode prints on stdout when the home started it over
 * Remote Login (`work join|update|remove|restart --from-home`, docs/helper.md): a
 * typed outcome the home reads, never words for a person. `reason` names a
 * refusal the work mode met (`JoinOutcome`'s reasons, `joined`, `busy`,
 * `not-joined`, and a restart's `not-set-up`, `not-logged-in` and `failed`); `kept` the working copies a removal left for their
 * unmerged work or unreadable history, with `unreadable` distinguishing the
 * latter; `unremoved` what it could not remove yet, which that computer tries
 * again at its user's next login.
 */
export const workOutcomeSchema = z.discriminatedUnion("firstmate", [
  z.strictObject({
    firstmate: z.literal("joined"),
    background: backgroundStateSchema,
    /**
     * It left another Firstmate first, as the home's captain agreed (`leave`):
     * how many working copies it kept for their unmerged work, and how many
     * things it could not remove.
     */
    left: z
      .strictObject({
        kept: z.number().int().nonnegative().max(64),
        unremoved: z.number().int().nonnegative().max(64),
      })
      .optional(),
  }),
  z.strictObject({ firstmate: z.literal("updated"), background: backgroundStateSchema }),
  /**
   * The person here allows the update the home asked about before it installs
   * anything (`work update --from-home --ask`); nothing changed yet.
   */
  z.strictObject({ firstmate: z.literal("allowed") }),
  /** Its background's run stopped and started again, with nothing changed (`work restart`). */
  z.strictObject({ firstmate: z.literal("restarted") }),
  z.strictObject({
    firstmate: z.literal("removed"),
    kept: z.array(z.string().max(4096)).max(64),
    /** Kept because its work history could not be read, not known to be empty. */
    unreadable: z.array(z.string().max(4096)).max(64).optional(),
    /** What it meant to remove and could not yet. */
    unremoved: z.array(z.string().max(4096)).max(64).optional(),
  }),
  z.strictObject({ firstmate: z.literal("refused"), reason: z.string().min(1).max(64) }),
]);
export type WorkOutcome = z.infer<typeof workOutcomeSchema>;

/**
 * An update's refusal on a computer whose administrator policy keeps it on
 * stable releases, sent an alpha (docs/managed-policy.md, "The update
 * channel"). A home from before reads it as any other failed update.
 */
export const POLICY_STABLE = "policy-stable";

/**
 * An update's refusal on a computer whose own policy asks its person for a
 * yes before another device drives it (docs/managed-policy.md, "A yes on this
 * computer"): `waiting` while that person has not answered, `refused` after
 * their Not now, and `no-run` while no Infinitary runs there to ask them. A
 * home from before reads each as any other failed update.
 */
export const LOCAL_YES_WAITING = "local-yes-waiting";
export const LOCAL_YES_REFUSED = "local-yes-refused";
export const LOCAL_YES_NO_RUN = "local-yes-no-run";

export type LocalYesUpdateState = "waiting" | "refused" | "no-run";

/** Which wait for the person there an update's outcome names; null for any other outcome. */
export function localYesUpdateState(outcome: WorkOutcome | null): LocalYesUpdateState | null {
  if (outcome?.firstmate !== "refused") return null;
  if (outcome.reason === LOCAL_YES_WAITING) return "waiting";
  if (outcome.reason === LOCAL_YES_REFUSED) return "refused";
  if (outcome.reason === LOCAL_YES_NO_RUN) return "no-run";
  return null;
}

/** The work mode's outcome line, as it prints it. */
export function workOutcomeLine(outcome: WorkOutcome): string {
  return JSON.stringify(workOutcomeSchema.parse(outcome));
}

/** The last outcome line in what the work mode printed, or null when it printed none. */
export function readWorkOutcome(stdout: string): WorkOutcome | null {
  const lines = stdout.split("\n").reverse();
  for (const line of lines) {
    const text = line.trim();
    if (!text.startsWith("{")) continue;
    try {
      const parsed = workOutcomeSchema.safeParse(JSON.parse(text));
      if (parsed.success) return parsed.data;
    } catch {
      // Not the outcome: a line the other Mac's own shell printed.
    }
  }
  return null;
}

/**
 * Add it's one option (docs/devices.md, "Another first mate's Mac"): the
 * captain agreed to leave the other Firstmate that user runs work for, should
 * it not answer there.
 */
export const remoteLoginAddOptionsSchema = z.strictObject({
  /** The captain agreed to leave the other Firstmate that user runs work for. */
  leave: z.literal(true).optional(),
  /**
   * The check line the captain said was that Mac. Absent, a Mac this Mac has
   * not checked answers the question instead of signing in.
   */
  confirm: z.string().min(1).max(160).optional(),
  /**
   * That user's password there, typed once by the captain after the Mac did
   * not let the captain's key in (docs/devices.md, "The password, once").
   * Firstmate types it only to let its own key in, after the check line, and
   * keeps none of it.
   */
  password: z.string().min(1).max(1024).optional(),
  /**
   * What the add form allowed the computer (docs/devices.md, "Choosing what
   * it can do"); absent, both. The home keeps it with the link it makes there.
   */
  abilities: abilityGrantSchema.optional(),
});
export type RemoteLoginAddOptions = z.infer<typeof remoteLoginAddOptionsSchema>;

/**
 * That account's password, asked once. Absent `for` means the computer did
 * not let the SSH key in. `install` and `update` mean the Ubuntu package,
 * asked in the same aside. `deviceId` names the computer an update asks about.
 * `wrong` when the one just typed did not work, which was not kept.
 */
export const remoteLoginPasswordQuestionSchema = z.strictObject({
  asks: z.literal("password"),
  address: z.string().min(1).max(255),
  user: z.string().min(1).max(64).optional(),
  wrong: z.literal(true).optional(),
  for: z.enum(["install", "update"]).optional(),
  deviceId: z.string().min(1).max(64).optional(),
  /**
   * The update sends the password to that computer over its connection
   * (`package-install-order`), not over Remote Login: `address` is then its
   * name, which the question's words name.
   */
  connection: z.literal(true).optional(),
  /**
   * Sent only by an older home, asking a password again past an update's
   * save; this view's answer leaves it out.
   */
  continues: z.string().min(1).max(64).optional(),
});

/**
 * A Remote Login refusal answered as typed data:
 * which refusal it was and the two lines the feed said, so Settings can tell a
 * refusal that is about reaching a computer from the rest. Update and
 * change-address requests always use this answer; other errors still reject.
 */
export const remoteLoginRefusedAnswerSchema = z.strictObject({
  refused: remoteLoginRefusalSchema,
  lines: z.array(z.string().max(1024)).max(4),
  /** The change there may already have happened, so nothing offers to try it again. */
  uncertain: z.literal(true).optional(),
});
export type RemoteLoginRefusedAnswer = z.infer<typeof remoteLoginRefusedAnswerSchema>;

/** Whether a refusal says the computer did not answer, so it is stale once it answers again. */
export function refusalIsAboutReach(refusal: RemoteLoginRefusal): boolean {
  return refusal === "unreachable" || refusal === "out-of-reach";
}

/**
 * What Add it answers: the computer once it joined, or, when that user runs
 * work for another Firstmate, the question the captain is asked once before
 * anything is sent there (`leave`), naming the Mac by its own name when it
 * said one.
 */
export const remoteLoginConfirmQuestionSchema = z.strictObject({
  asks: z.literal("confirm"),
  address: z.string().min(1).max(255),
  line: z.string().min(1).max(160),
});

export const remoteLoginAddAnswerSchema = z.union([
  deviceViewSchema,
  z.strictObject({
    asks: z.literal("leave"),
    address: z.string().min(1).max(255),
    name: z.string().min(1).max(255).optional(),
  }),
  remoteLoginConfirmQuestionSchema,
  remoteLoginPasswordQuestionSchema,
]);
export const packageUpdateAddressQuestionSchema = z.strictObject({
  asks: z.literal("package-address"),
  address: remoteLoginAddressSchema.optional(),
  /** Why the address tried on its own was refused, said above it so it can be corrected. */
  lines: z.array(z.string().max(1024)).max(4).optional(),
  /**
   * The one line that updates the package there by hand, for this Mac's
   * version and that computer's package kind (`package-install-order`):
   * shown with Copy beside the address, for a computer Remote Login does
   * not reach.
   */
  line: z.string().min(1).max(2048).optional(),
  /**
   * `line` is a guess at Infinitary's Ubuntu package, for a computer whose
   * hello names no package kind (`DeviceView.packageLineUbuntu`). Sent
   * beside `line` alone, so the two are always shown together.
   */
  lineUbuntu: z.literal(true).optional(),
});
export type PackageUpdateAddressQuestion = z.infer<typeof packageUpdateAddressQuestionSchema>;

export const remoteLoginUpdateOptionsSchema = z.strictObject({
  password: z.string().min(1).max(1024).optional(),
  address: remoteLoginAddressSchema.optional(),
  confirm: z.string().min(1).max(160).optional(),
  packageFallback: z.literal(true).optional(),
  /**
   * The view can ask that computer's password for its package and send it
   * over the connection (`package-install-order`); the home asks it only of
   * a computer that takes the package install order.
   */
  connection: z.literal(true).optional(),
  /**
   * Sent only by an older view, as its Update now; read as a plain update.
   */
  now: z.literal(true).optional(),
  /** Sent only by an older view, answering an older home's `continues`; read as a plain answer. */
  continues: z.string().min(1).max(64).optional(),
});
export type RemoteLoginUpdateOptions = z.infer<typeof remoteLoginUpdateOptionsSchema>;

export type RemoteLoginAddAnswer = z.infer<typeof remoteLoginAddAnswerSchema>;
export type RemoteLoginLeaveQuestion = Extract<RemoteLoginAddAnswer, { asks: "leave" }>;
export type RemoteLoginConfirmQuestion = Extract<RemoteLoginAddAnswer, { asks: "confirm" }>;
export type RemoteLoginPasswordQuestion = z.infer<typeof remoteLoginPasswordQuestionSchema>;

/**
 * What the home was doing over Remote Login: adding a Mac, updating
 * Firstmate there, removing it, or changing the address it reaches a
 * computer at (docs/devices.md, "Changing its address").
 */
export const remoteLoginDoingSchema = z.enum(["add", "update", "remove", "address"]);
export type RemoteLoginDoing = z.infer<typeof remoteLoginDoingSchema>;

/**
 * Which step an `unreachable` refusal stopped at, so its words name it
 * (docs/devices.md, "When it could not reach the computer"): reading its SSH
 * key before any sign-in, at the port the person's SSH settings resolve
 * (`answered` when something took the connection there and sent no key,
 * false when nothing did, absent when this computer cannot tell); signing in
 * after the key was read; or sending Infinitary after the sign-in.
 */
export type RemoteLoginReach =
  | { step: "key"; port: number; answered?: boolean }
  | { step: "sign-in"; port?: number }
  | { step: "send" };

/**
 * An `unreachable` refusal's two lines: the step and port it stopped at,
 * then what to check, the private network among it. An add ends by offering
 * Run a command there, which works where SSH from here does not.
 */
function unreachableLines(
  address: string,
  name: string,
  doing: RemoteLoginDoing | undefined,
  reach: RemoteLoginReach | undefined,
  ending?: string | SaidPart,
): [Said, Said] {
  const next =
    ending ?? saidPart(doing === "add" ? "devicesReachOrCommand" : "devicesReachAskAgain");
  const then = (check: SaidPart): Said => said("remoteLoginTwoSentences", { first: check, next });
  if (!reach) return [said("devicesReachNone", { address }), then(saidPart("devicesReachCheck"))];
  switch (reach.step) {
    case "key": {
      const port = String(reach.port);
      if (reach.answered === true)
        return [
          said("devicesReachKeyNoKey", { address, port }),
          then(saidPart("devicesReachCheckNoKey", { port })),
        ];
      if (reach.answered === false)
        return [
          said("devicesReachKeySilent", { address, port }),
          then(saidPart("devicesReachCheckSilent")),
        ];
      return [
        said("devicesReachKeyUnread", { address, port }),
        then(saidPart("devicesReachCheckPort", { port })),
      ];
    }
    case "sign-in":
      return [
        reach.port === undefined
          ? said("devicesReachSignIn", { address })
          : said("devicesReachSignInPort", { address, port: String(reach.port) }),
        then(saidPart("devicesReachCheckStay")),
      ];
    case "send":
      return [said("devicesReachSend", { name }), then(saidPart("devicesReachCheckStay"))];
  }
}

/** The one line an administrator runs on a Linux computer so `user`'s work keeps running after they log out. */
export function lingerWay(user: string): string {
  return `sudo loginctl enable-linger ${user}`;
}

/** The program that installs software on a Linux computer, as the look tells it. */
export const LINUX_INSTALLERS = ["apt", "dnf", "pacman", "zypper"] as const;
export type LinuxInstaller = (typeof LINUX_INSTALLERS)[number];

/**
 * How a Linux computer names what it installs: the program that installs it,
 * and with apt, whether its libraries take Debian's 64-bit time names, as
 * Ubuntu 24.04 and Debian 13 do (`libasound2t64`).
 */
export type LinuxInstalls = {
  installer?: LinuxInstaller | undefined;
  t64?: boolean | undefined;
};

type NeedNames = Readonly<Record<"any" | LinuxInstaller, string>> & { readonly t64?: string };

/**
 * What a Linux computer needs before Firstmate's work runs there (docs/devices.md,
 * "Adding a computer by its address"), by the word the look says, and the package
 * a person installs for it with each installer, or `any` where the look could not
 * tell which: git for the work itself, Xvfb for the display the work draws its
 * hidden windows on, FUSE 2's `fusermount` and library, which open the AppImage,
 * and the libraries Electron is linked against (docs/linux-packages.md, "What the
 * AppImage needs").
 */
export const LINUX_NEEDS = {
  git: { any: "git", apt: "git", dnf: "git", pacman: "git", zypper: "git" },
  xvfb: {
    any: "Xvfb",
    apt: "xvfb",
    dnf: "xorg-x11-server-Xvfb",
    pacman: "xorg-server-xvfb",
    zypper: "xorg-x11-server-Xvfb",
  },
  fuse: { any: "FUSE 2", apt: "fuse3", dnf: "fuse", pacman: "fuse2", zypper: "fuse" },
  libfuse: {
    any: "FUSE 2",
    apt: "libfuse2",
    t64: "libfuse2t64",
    dnf: "fuse-libs",
    pacman: "fuse2",
    zypper: "libfuse2",
  },
  gtk: {
    any: "GTK 3",
    apt: "libgtk-3-0",
    t64: "libgtk-3-0t64",
    dnf: "gtk3",
    pacman: "gtk3",
    zypper: "libgtk-3-0",
  },
  nss: { any: "NSS", apt: "libnss3", dnf: "nss", pacman: "nss", zypper: "mozilla-nss" },
  gbm: { any: "GBM", apt: "libgbm1", dnf: "mesa-libgbm", pacman: "mesa", zypper: "libgbm1" },
  alsa: {
    any: "ALSA",
    apt: "libasound2",
    t64: "libasound2t64",
    dnf: "alsa-lib",
    pacman: "alsa-lib",
    zypper: "libasound2",
  },
  udev: {
    any: "libudev",
    apt: "libudev1",
    dnf: "systemd-libs",
    pacman: "systemd-libs",
    zypper: "libudev1",
  },
} as const satisfies Record<string, NeedNames>;
export type LinuxNeed = keyof typeof LINUX_NEEDS;

/**
 * What a person installs there for each need, by that computer's installer,
 * each once, in the look's order: two needs one package brings name it once.
 */
export function linuxNeedNames(missing: readonly string[], installs: LinuxInstalls = {}): string[] {
  const { installer, t64 } = installs;
  const named = missing.map((need) => {
    const names: NeedNames | undefined = Object.hasOwn(LINUX_NEEDS, need)
      ? LINUX_NEEDS[need as LinuxNeed]
      : undefined;
    if (!names) return need;
    if (!installer) return names.any;
    return (installer === "apt" && t64 && names.t64) || names[installer];
  });
  return [...new Set(named)];
}

/**
 * What a person installs, as one list: in English and the language the
 * process speaks when the fact is made, since the names are no catalog
 * messages; a reader in a third language reads the English list.
 */
function listed(names: readonly string[]): SaidPart {
  const english = inLanguage(SOURCE_LANGUAGE, () => formatList(names));
  return {
    m: SAID_WORDS,
    a: { [currentLanguage()]: formatList(names), [SOURCE_LANGUAGE]: english },
  };
}

/** A computer named for the words: its label, or the address it was added at before it has one. */
type Named = Pick<DeviceView, "name" | "user" | "onThisMac"> & {
  system?: DeviceView["system"];
};

/** When a user who is not logged in starts running work: "the next time sam logs in there". */
function nextLogin(device: Named): SaidPart {
  if (!device.user) return saidPart("remoteLoginNextLogin");
  return device.onThisMac
    ? saidPart("remoteLoginNextLoginHere", { user: userDisplayName(device.user) })
    : saidPart("remoteLoginNextLoginThere", { user: device.user });
}

/**
 * A line the feed and Settings -> Devices say over Remote Login: a fact,
 * worded in each reader's language beside its English (docs/i18n.md, "Saved
 * facts"), or words that stay as they are, such as a command to run.
 */
export type RemoteLoginLine = Said | string;

/**
 * The messages these lines are worded from, called by name: wording them
 * with `wordSaid` would reach the whole catalog, in every language, from each
 * bundle that shows one, such as the phone's Settings pages.
 * `remoteLogin.test.ts` words every fact both ways.
 */
const WORDS: Readonly<Record<string, (input: never) => string>> = {
  devicesMountLimit: m.devicesMountLimit,
  devicesMountLimitNext: m.devicesMountLimitNext,
  devicesPackageAdminLine: m.devicesPackageAdminLine,
  devicesPackageAdminUpdate: m.devicesPackageAdminUpdate,
  devicesPackageCannotInstall: m.devicesPackageCannotInstall,
  devicesPackageOnly: m.devicesPackageOnly,
  devicesPackageOnlyRetry: m.devicesPackageOnlyRetry,
  devicesPackageOnlyUpdate: m.devicesPackageOnlyUpdate,
  devicesPolicyStable: m.devicesPolicyStable,
  devicesPolicyStableNext: m.devicesPolicyStableNext,
  devicesReachAskAgain: m.devicesReachAskAgain,
  devicesReachCheck: m.devicesReachCheck,
  devicesReachCheckNoKey: m.devicesReachCheckNoKey,
  devicesReachCheckPort: m.devicesReachCheckPort,
  devicesReachCheckSilent: m.devicesReachCheckSilent,
  devicesReachCheckStay: m.devicesReachCheckStay,
  devicesReachKeyNoKey: m.devicesReachKeyNoKey,
  devicesReachKeySilent: m.devicesReachKeySilent,
  devicesReachKeyUnread: m.devicesReachKeyUnread,
  devicesReachNone: m.devicesReachNone,
  devicesReachOrCommand: m.devicesReachOrCommand,
  devicesReachSend: m.devicesReachSend,
  devicesReachSignIn: m.devicesReachSignIn,
  devicesReachSignInPort: m.devicesReachSignInPort,
  localYesNoRunOn: m.localYesNoRunOn,
  localYesRefusedOn: m.localYesRefusedOn,
  localYesUpdateThere: m.localYesUpdateThere,
  localYesWaitingOn: m.localYesWaitingOn,
  placeRunningAs: m.placeRunningAs,
  placeThisComputer: m.placeThisComputer,
  remoteLoginAfterLogout: m.remoteLoginAfterLogout,
  remoteLoginAgentDeclined: m.remoteLoginAgentDeclined,
  remoteLoginAgentDeclinedNext: m.remoteLoginAgentDeclinedNext,
  remoteLoginAgentNotRunning: m.remoteLoginAgentNotRunning,
  remoteLoginAgentNotRunningNext: m.remoteLoginAgentNotRunningNext,
  remoteLoginAlreadyJoined: m.remoteLoginAlreadyJoined,
  remoteLoginAnotherComputer: m.remoteLoginAnotherComputer,
  remoteLoginAskAgainAdd: m.remoteLoginAskAgainAdd,
  remoteLoginAskAgainUpdate: m.remoteLoginAskAgainUpdate,
  remoteLoginAtLogin: m.remoteLoginAtLogin,
  remoteLoginBackOnOtherVersion: m.remoteLoginBackOnOtherVersion,
  remoteLoginBuildUnverified: m.remoteLoginBuildUnverified,
  remoteLoginBuildUnverifiedNext: m.remoteLoginBuildUnverifiedNext,
  remoteLoginBusy: m.remoteLoginBusy,
  remoteLoginBusyNext: m.remoteLoginBusyNext,
  remoteLoginCannotInstall: m.remoteLoginCannotInstall,
  remoteLoginCannotInstallNext: m.remoteLoginCannotInstallNext,
  remoteLoginCannotSend: m.remoteLoginCannotSend,
  remoteLoginCannotSendAdd: m.remoteLoginCannotSendAdd,
  remoteLoginCannotSendUpdate: m.remoteLoginCannotSendUpdate,
  remoteLoginConfirm: m.remoteLoginConfirm,
  remoteLoginConfirmCompare: m.remoteLoginConfirmCompare,
  remoteLoginCurrent: m.remoteLoginCurrent,
  remoteLoginDownloadFailed: m.remoteLoginDownloadFailed,
  remoteLoginDownloadMismatch: m.remoteLoginDownloadMismatch,
  remoteLoginDownloading: m.remoteLoginDownloading,
  remoteLoginDownloadingOf: m.remoteLoginDownloadingOf,
  remoteLoginFailedAddress: m.remoteLoginFailedAddress,
  remoteLoginFailedBefore: m.remoteLoginFailedBefore,
  remoteLoginFailedBeforeNext: m.remoteLoginFailedBeforeNext,
  remoteLoginFailedRemove: m.remoteLoginFailedRemove,
  remoteLoginFailedRemoveNext: m.remoteLoginFailedRemoveNext,
  remoteLoginFailedSetUp: m.remoteLoginFailedSetUp,
  remoteLoginFailedUpdate: m.remoteLoginFailedUpdate,
  remoteLoginFinding: m.remoteLoginFinding,
  remoteLoginFindingRow: m.remoteLoginFindingRow,
  remoteLoginForwardingRefused: m.remoteLoginForwardingRefused,
  remoteLoginForwardingRefusedNext: m.remoteLoginForwardingRefusedNext,
  remoteLoginGettingBuild: m.remoteLoginGettingBuild,
  remoteLoginHostChanged: m.remoteLoginHostChanged,
  remoteLoginHostChangedNext: m.remoteLoginHostChangedNext,
  remoteLoginHostUnknown: m.remoteLoginHostUnknown,
  remoteLoginHostUnknownNext: m.remoteLoginHostUnknownNext,
  remoteLoginInReach: m.remoteLoginInReach,
  remoteLoginInstalling: m.remoteLoginInstalling,
  remoteLoginKeyLocked: m.remoteLoginKeyLocked,
  remoteLoginKeyLockedNext: m.remoteLoginKeyLockedNext,
  remoteLoginKeyNotTaken: m.remoteLoginKeyNotTaken,
  remoteLoginKeyNotTakenNext: m.remoteLoginKeyNotTakenNext,
  remoteLoginKeyRefused: m.remoteLoginKeyRefused,
  remoteLoginKeyRefusedNext: m.remoteLoginKeyRefusedNext,
  remoteLoginLeaveFound: m.remoteLoginLeaveFound,
  remoteLoginLeaveIt: m.remoteLoginLeaveIt,
  remoteLoginLeaveNamed: m.remoteLoginLeaveNamed,
  remoteLoginLeaveStays: m.remoteLoginLeaveStays,
  remoteLoginLeftOther: m.remoteLoginLeftOther,
  remoteLoginLeftOtherKept: m.remoteLoginLeftOtherKept,
  remoteLoginLeftOtherUnremoved: m.remoteLoginLeftOtherUnremoved,
  remoteLoginLettingIn: m.remoteLoginLettingIn,
  remoteLoginLettingInRow: m.remoteLoginLettingInRow,
  remoteLoginNeedsTools: m.remoteLoginNeedsTools,
  remoteLoginNeedsToolsNext: m.remoteLoginNeedsToolsNext,
  remoteLoginNextLogin: m.remoteLoginNextLogin,
  remoteLoginNextLoginHere: m.remoteLoginNextLoginHere,
  remoteLoginNextLoginThere: m.remoteLoginNextLoginThere,
  remoteLoginNoBuild: m.remoteLoginNoBuild,
  remoteLoginNoBuildNext: m.remoteLoginNoBuildNext,
  remoteLoginNotAllRemoved: m.remoteLoginNotAllRemoved,
  remoteLoginNotAllRemovedKept: m.remoteLoginNotAllRemovedKept,
  remoteLoginNotBack: m.remoteLoginNotBack,
  remoteLoginNotBackNext: m.remoteLoginNotBackNext,
  remoteLoginNotInBackground: m.remoteLoginNotInBackground,
  remoteLoginNotSetUp: m.remoteLoginNotSetUp,
  remoteLoginNotUpdatable: m.remoteLoginNotUpdatable,
  remoteLoginNotUpdatableNext: m.remoteLoginNotUpdatableNext,
  remoteLoginNothingChanged: m.remoteLoginNothingChanged,
  remoteLoginNothingChangedAskAgain: m.remoteLoginNothingChangedAskAgain,
  remoteLoginNothingChangedThere: m.remoteLoginNothingChangedThere,
  remoteLoginNothingChangedThereAskAgain: m.remoteLoginNothingChangedThereAskAgain,
  remoteLoginNothingThere: m.remoteLoginNothingThere,
  remoteLoginOtherFirstMateNext: m.remoteLoginOtherFirstMateNext,
  remoteLoginOtherSystem: m.remoteLoginOtherSystem,
  remoteLoginOtherSystemNext: m.remoteLoginOtherSystemNext,
  remoteLoginOutOfReach: m.remoteLoginOutOfReach,
  remoteLoginOutOfReachNext: m.remoteLoginOutOfReachNext,
  remoteLoginPackageAddressRefused: m.remoteLoginPackageAddressRefused,
  remoteLoginPackageAddressRefusedNext: m.remoteLoginPackageAddressRefusedNext,
  remoteLoginPackageUpdateAddress: m.remoteLoginPackageUpdateAddress,
  remoteLoginPackageUpdateThere: m.remoteLoginPackageUpdateThere,
  remoteLoginPasswordField: m.remoteLoginPasswordField,
  remoteLoginPasswordFieldUser: m.remoteLoginPasswordFieldUser,
  remoteLoginPasswordInstall: m.remoteLoginPasswordInstall,
  remoteLoginPasswordKeyRefused: m.remoteLoginPasswordKeyRefused,
  remoteLoginPasswordOff: m.remoteLoginPasswordOff,
  remoteLoginPasswordOffNext: m.remoteLoginPasswordOffNext,
  remoteLoginPasswordOnce: m.remoteLoginPasswordOnce,
  remoteLoginPasswordOwnKey: m.remoteLoginPasswordOwnKey,
  remoteLoginPasswordUpdate: m.remoteLoginPasswordUpdate,
  remoteLoginPasswordWrong: m.remoteLoginPasswordWrong,
  remoteLoginPasswordWrongNext: m.remoteLoginPasswordWrongNext,
  remoteLoginReaching: m.remoteLoginReaching,
  remoteLoginReachingRow: m.remoteLoginReachingRow,
  remoteLoginRemoteLoginOff: m.remoteLoginRemoteLoginOff,
  remoteLoginRemoteLoginOffNext: m.remoteLoginRemoteLoginOffNext,
  remoteLoginRemovedThere: m.remoteLoginRemovedThere,
  remoteLoginRemovedThereKept: m.remoteLoginRemovedThereKept,
  remoteLoginRemoving: m.remoteLoginRemoving,
  remoteLoginRemovingSsh: m.remoteLoginRemovingSsh,
  remoteLoginSameUser: m.remoteLoginSameUser,
  remoteLoginSameUserNext: m.remoteLoginSameUserNext,
  remoteLoginSandboxOff: m.remoteLoginSandboxOff,
  remoteLoginSandboxOffNext: m.remoteLoginSandboxOffNext,
  remoteLoginSending: m.remoteLoginSending,
  remoteLoginSendingRow: m.remoteLoginSendingRow,
  remoteLoginSettingUp: m.remoteLoginSettingUp,
  remoteLoginSettingUpRow: m.remoteLoginSettingUpRow,
  remoteLoginStarting: m.remoteLoginStarting,
  remoteLoginStartingRow: m.remoteLoginStartingRow,
  remoteLoginStartupUnavailable: m.remoteLoginStartupUnavailable,
  remoteLoginStartupUnknown: m.remoteLoginStartupUnknown,
  remoteLoginStillAnswers: m.remoteLoginStillAnswers,
  remoteLoginStillOnVersion: m.remoteLoginStillOnVersion,
  remoteLoginStoppedAddIdle: m.remoteLoginStoppedAddIdle,
  remoteLoginStoppedAddLimit: m.remoteLoginStoppedAddLimit,
  remoteLoginStoppedUpdateIdle: m.remoteLoginStoppedUpdateIdle,
  remoteLoginStoppedUpdateLimit: m.remoteLoginStoppedUpdateLimit,
  remoteLoginTriesAgain: m.remoteLoginTriesAgain,
  remoteLoginTwoSentences: m.remoteLoginTwoSentences,
  remoteLoginUncertain: m.remoteLoginUncertain,
  remoteLoginUncertainNext: m.remoteLoginUncertainNext,
  remoteLoginUpdateConnectionOffer: m.remoteLoginUpdateConnectionOffer,
  remoteLoginUpdateCopyOffer: m.remoteLoginUpdateCopyOffer,
  remoteLoginUpdateDownloadOffer: m.remoteLoginUpdateDownloadOffer,
  remoteLoginUpdatedAtLogin: m.remoteLoginUpdatedAtLogin,
  remoteLoginUpdatedByHand: m.remoteLoginUpdatedByHand,
  remoteLoginUpdatedHas: m.remoteLoginUpdatedHas,
  remoteLoginUpdatedRuns: m.remoteLoginUpdatedRuns,
  remoteLoginUpdating: m.remoteLoginUpdating,
  remoteLoginUpdatingRow: m.remoteLoginUpdatingRow,
  remoteLoginWentBack: m.remoteLoginWentBack,
  remoteLoginWentBackNext: m.remoteLoginWentBackNext,
};

/** A fact or a fill in the language the process speaks, or undefined for a message not listed. */
function wordFact(fact: Said | SaidPart): string | undefined {
  if (fact.m === SAID_WORDS) {
    const words = fact.a?.[currentLanguage()] ?? fact.a?.[SOURCE_LANGUAGE];
    return typeof words === "string" ? words : undefined;
  }
  const word = Object.hasOwn(WORDS, fact.m) ? WORDS[fact.m] : undefined;
  if (!word) return undefined;
  const input: Record<string, string | number> = {};
  for (const [blank, fill] of Object.entries(fact.a ?? {})) {
    if (typeof fill === "string" || typeof fill === "number") input[blank] = fill;
    else if ("m" in fill) {
      const part = wordFact(fill);
      if (part === undefined) return undefined;
      input[blank] = part;
    } else return undefined;
  }
  return (word as (input: Record<string, string | number>) => string)(input);
}

/** A line in the language the process speaks. */
export function wordedRemoteLoginLine(line: RemoteLoginLine): string {
  return typeof line === "string" ? line : (wordFact(line) ?? englishRemoteLoginLine(line));
}

/** A line's English, for what a model reads and the feed keeps beside the fact. */
export function englishRemoteLoginLine(line: RemoteLoginLine): string {
  return typeof line === "string"
    ? line
    : (inLanguage(SOURCE_LANGUAGE, () => wordFact(line)) ?? "");
}

/** A line as an event carries it: its English, and its fact for each reader to word. */
export function remoteLoginLineFacts(line: RemoteLoginLine): { text: string; said?: Said } {
  return typeof line === "string"
    ? { text: line }
    : { text: englishRemoteLoginLine(line), said: line };
}

const computer = PLACE_SAID.this;

/**
 * What the feed and Settings -> Devices say over Remote Login, in the design
 * skill's words (`components/devices/AddAMac`), as facts: a computer that
 * controls the first mate names this computer by its name (`placesAs`). The
 * address is the thing itself; the app shows it in mono where it can.
 * `remoteLoginWords` words them in the language the process speaks, and
 * `remoteLoginEnglish` in English, for what a model reads.
 */
export const remoteLoginSaid = {
  /** The feed's line for each stage. */
  reaching: (address: string) => said("remoteLoginReaching", { address }),
  /** The aside that asks before anything is sent: the question, then what to compare. */
  confirmQuestion: (address: string): [Said, Said] => [
    said("remoteLoginConfirm", { address }),
    said("remoteLoginConfirmCompare"),
  ],
  /**
   * The aside that asks for that user's password once (docs/devices.md, "The
   * password, once"): what happened, then what Firstmate does with it.
   */
  passwordQuestion: (address: string): [Said, Said] => [
    said("remoteLoginPasswordKeyRefused", { address }),
    said("remoteLoginPasswordOwnKey"),
  ],
  /** The same aside, when the password installs Firstmate on an Ubuntu computer. */
  passwordInstallQuestion: (address: string): [Said, Said] => [
    said("remoteLoginPasswordInstall", { address }),
    said("remoteLoginPasswordOnce"),
  ],
  /** The same aside, when Update installs a newer package there. */
  passwordUpdateQuestion: (address: string): [Said, Said] => [
    said("remoteLoginPasswordUpdate", { address }),
    said("remoteLoginPasswordOnce"),
  ],
  /** The password field's name, which its placeholder says too. */
  passwordField: (user: string | undefined) =>
    user ? said("remoteLoginPasswordFieldUser", { user }) : said("remoteLoginPasswordField"),
  lettingIn: (address: string) => said("remoteLoginLettingIn", { address }),
  settingUp: (name: string) => said("remoteLoginSettingUp", { name }),
  /**
   * Getting the Firstmate published for a computer of another system, at this
   * computer's version, before the copy goes (docs/devices.md, "Firstmate for
   * another system").
   */
  gettingBuild: (name: string) => said("remoteLoginGettingBuild", { name }),
  /** The copy's line, which says the bytes sent so far and never a share of a total. */
  sending: (name: string, sent: number) =>
    said("remoteLoginSending", { name, sent: fileSizeWords(sent) }),
  downloading: (name: string, received: number, total?: number) =>
    total === undefined
      ? said("remoteLoginDownloading", { name, received: fileSizeWords(received) })
      : said("remoteLoginDownloadingOf", {
          name,
          received: fileSizeWords(received),
          total: fileSizeWords(total),
        }),
  downloadFallback: (name: string, mismatch: boolean) =>
    said(mismatch ? "remoteLoginDownloadMismatch" : "remoteLoginDownloadFailed", {
      name,
      computer,
    }),
  /**
   * What stopped an add or update before Infinitary started there: two
   * minutes with nothing moving (`inactive`), or its time limit (`timeout`),
   * never what SSH answered once it was stopped.
   */
  stopped: (
    name: string,
    doing: RemoteLoginDoing,
    why: "inactive" | "timeout",
  ): readonly [Said, Said] => {
    const minutes = REMOTE_LOGIN_TIME_LIMIT_MS / 60_000;
    const update = doing === "update";
    return [
      why === "inactive"
        ? said(update ? "remoteLoginStoppedUpdateIdle" : "remoteLoginStoppedAddIdle", { name })
        : said(update ? "remoteLoginStoppedUpdateLimit" : "remoteLoginStoppedAddLimit", {
            name,
            count: minutes,
          }),
      said("remoteLoginNothingChangedThereAskAgain"),
    ];
  },
  uncertain: (name: string): readonly [Said, Said] => [
    said("remoteLoginUncertain", { name }),
    said("remoteLoginUncertainNext"),
  ],
  starting: (name: string) => said("remoteLoginStarting", { name }),
  /** The Ubuntu package is being installed there, after the copy was checked. */
  installing: (name: string) => said("remoteLoginInstalling", { name }),
  /** A computer on the list, out of reach since this Mac's address changed (docs/devices.md, "Finding the home again"). */
  finding: (device: Named) =>
    said("remoteLoginFinding", { device: deviceLabelSaid(device), computer }),
  updateLocalCopyOffer: () => said("remoteLoginUpdateCopyOffer"),
  updateDownloadOffer: () => said("remoteLoginUpdateDownloadOffer"),
  /** A Mac a command added, which downloads its update itself over its own connection (docs/devices.md, "Downloading over the connection"). */
  updateConnectionDownloadOffer: () => said("remoteLoginUpdateConnectionOffer"),
  updating: (device: Named) => said("remoteLoginUpdating", { device: deviceLabelSaid(device) }),
  removing: (device: Named) =>
    said(device.system === "linux" ? "remoteLoginRemovingSsh" : "remoteLoginRemoving", {
      device: deviceLabelSaid(device),
    }),

  /** Settings -> Devices' row while it works. */
  reachingRow: (address: string) => said("remoteLoginReachingRow", { address }),
  lettingInRow: (address: string) => said("remoteLoginLettingInRow", { address }),
  settingUpRow: (name: string) => said("remoteLoginSettingUpRow", { name }),
  sendingRow: (name: string, sent: number) =>
    said("remoteLoginSendingRow", { name, sent: fileSizeWords(sent) }),
  startingRow: (name: string) => said("remoteLoginStartingRow", { name }),
  findingRow: (device: Named) =>
    said("remoteLoginFindingRow", { device: deviceLabelSaid(device), computer }),
  updatingRow: (device: Named) =>
    said("remoteLoginUpdatingRow", { device: deviceLabelSaid(device) }),

  startup: (device: Named, state: "unavailable" | "unknown") =>
    said(state === "unavailable" ? "remoteLoginStartupUnavailable" : "remoteLoginStartupUnknown", {
      device: deviceLabelSaid(device),
    }),

  /** Said after the joined line when nobody is logged in there as that user. */
  atLogin: (device: Named) =>
    said("remoteLoginAtLogin", { device: deviceLabelSaid(device), when: nextLogin(device) }),

  updated: (device: Named, background: BackgroundState) =>
    background === "at-login"
      ? said("remoteLoginUpdatedAtLogin", {
          device: deviceLabelSaid(device),
          computer,
          when: nextLogin(device),
        })
      : said(
          background === "failed" || background === "unavailable" || background === "unknown"
            ? "remoteLoginUpdatedHas"
            : "remoteLoginUpdatedRuns",
          { device: deviceLabelSaid(device), computer },
        ),

  /**
   * Updated over the connection, a computer with no background set up to
   * start it again runs this Mac's version only once it is started there.
   */
  updatedByHand: (device: Named) =>
    said("remoteLoginUpdatedByHand", { device: deviceLabelSaid(device), computer }),

  /**
   * The copy an update brought did not reach this computer, so that
   * computer went back to the copy it kept (docs/helper.md, "A copy that
   * does not start"); said once.
   */
  wentBack: (device: Named, version: string): [Said, Said] => [
    said("remoteLoginWentBack", { device: deviceLabelSaid(device), version }),
    said("remoteLoginWentBackNext", { version }),
  ],

  /** Update asked for the version that did not start there before. */
  failedHere: (device: Named, version: string): [Said, Said] => [
    said("remoteLoginFailedBefore", { device: deviceLabelSaid(device), version, computer }),
    said("remoteLoginFailedBeforeNext"),
  ],

  /** An update to an alpha, refused where the organization keeps a computer on stable releases. */
  policyStable: (name: string, version: string): [Said, Said] => [
    said("devicesPolicyStable", { device: name, version }),
    said("devicesPolicyStableNext"),
  ],
  /** A join whose AppImage FUSE would not mount, as it holds as many mounts as it allows (#775). */
  mountLimit: (name: string): [Said, Said] => [
    said("devicesMountLimit", { device: name }),
    said("devicesMountLimitNext", { device: name }),
  ],
  /** An update the person at that computer has not allowed (`localYesUpdateState`). */
  localYes: (name: string, state: LocalYesUpdateState): [Said, Said] => [
    said(
      state === "waiting"
        ? "localYesWaitingOn"
        : state === "refused"
          ? "localYesRefusedOn"
          : "localYesNoRunOn",
      { computer: name },
    ),
    said("localYesUpdateThere"),
  ],
  packageAddressRefused: (name: string): [Said, Said] => [
    said("remoteLoginPackageAddressRefused", { name }),
    said("remoteLoginPackageAddressRefusedNext"),
  ],
  packageUpdateAddress: (device: Named) =>
    said("remoteLoginPackageUpdateAddress", { device: deviceLabelSaid(device) }),
  packageUpdateThere: (device: Named) =>
    said("remoteLoginPackageUpdateThere", { device: deviceLabelSaid(device) }),
  /**
   * A Linux computer with no copy of its own for the update order to
   * replace: the package route where the package is Ubuntu's, with its
   * password, or an update there.
   */
  packageCopyMissing: (name: string, retry = false): [Said, Said] => [
    said("devicesPackageOnly", { device: name }),
    retry ? said("devicesPackageOnlyRetry") : said("devicesPackageOnlyUpdate"),
  ],

  stillOnVersion: (device: Named, app?: string) =>
    app
      ? said("remoteLoginStillOnVersion", { device: deviceLabelSaid(device), version: app })
      : said("remoteLoginBackOnOtherVersion", { device: deviceLabelSaid(device), computer }),

  /** Asked to update, it has not come back within the wait. */
  notBack: (device: Named): [Said, Said] => [
    said("remoteLoginNotBack", { device: deviceLabelSaid(device) }),
    said("remoteLoginNotBackNext"),
  ],

  /**
   * Said after the joined or updated line when that user's session there
   * refused to start it in the background: no login starts it either, and
   * asking again tries once more, with the same computer on the list.
   */
  notInBackground: (device: Named, doing: "add" | "update"): [Said, Said] => [
    said("remoteLoginNotInBackground", { device: deviceLabelSaid(device) }),
    said(doing === "update" ? "remoteLoginAskAgainUpdate" : "remoteLoginAskAgainAdd"),
  ],

  /**
   * Said after the joined or updated line when the Ubuntu package's install
   * there could not keep `user`'s work running after they log out (systemd's
   * linger, where systemd does not run, as in a container): the one line an
   * administrator runs there, as the command for another computer says it
   * (`afterLogout`, `src/core/helper/words.ts`).
   */
  afterLogout: (device: Named, user: string): [Said, string] => [
    said("remoteLoginAfterLogout", { device: deviceLabelSaid(device), user }),
    lingerWay(user),
  ],

  /**
   * Add it's question for a Mac whose user runs work for another Firstmate:
   * what it found, what leaving does, and what stays.
   */
  leaveQuestion: (asked: { address: string; name?: string | undefined }): [Said, Said, Said] => [
    said("remoteLoginLeaveFound", { address: asked.address }),
    asked.name === undefined
      ? said("remoteLoginLeaveIt")
      : said("remoteLoginLeaveNamed", { name: asked.name }),
    said("remoteLoginLeaveStays"),
  ],

  /** Said once a Mac added this way left the other first mate it ran work for. */
  leftOther: (device: Named, left: { kept: number; unremoved: number }): Said[] => [
    said(left.kept === 0 ? "remoteLoginLeftOther" : "remoteLoginLeftOtherKept", {
      device: deviceLabelSaid(device),
    }),
    ...(left.unremoved > 0
      ? [said("remoteLoginLeftOtherUnremoved", { device: deviceLabelSaid(device) })]
      : []),
  ],

  removedThere: (device: Named, kept: number) =>
    said(kept === 0 ? "remoteLoginRemovedThere" : "remoteLoginRemovedThereKept", {
      device: deviceLabelSaid(device),
    }),

  /**
   * Said in place of `removedThere` when what is there is another
   * Firstmate's or another computer's, or nothing: nothing was removed.
   */
  nothingThere: (device: Named) =>
    said("remoteLoginNothingThere", { device: deviceLabelSaid(device) }),

  /**
   * Said in place of `removedThere` when it could not remove all of it there
   * yet: that computer tries again itself, at its user's next login.
   */
  notAllRemovedThere: (device: Named, kept: number): [Said, Said] => [
    said(kept === 0 ? "remoteLoginNotAllRemoved" : "remoteLoginNotAllRemovedKept", {
      device: deviceLabelSaid(device),
    }),
    said("remoteLoginTriesAgain", { device: deviceLabelSaid(device), when: nextLogin(device) }),
  ],

  /**
   * A refusal: what happened, then what to do. `name` is the other Mac's own
   * name, or how the list names a computer already on it.
   */
  refused(
    refusal: RemoteLoginRefusal,
    at: {
      address: string;
      name?: string | undefined;
      doing?: RemoteLoginDoing;
      /** What a Linux computer lacks, for `needs-tools`, by the words `LINUX_NEEDS` reads. */
      missing?: readonly string[] | undefined;
      /** How that computer names what it installs, for `needs-tools`. */
      installs?: LinuxInstalls | undefined;
      /** The step an `unreachable` refusal stopped at, when known. */
      reach?: RemoteLoginReach | undefined;
      /** What an `unreachable` refusal ends with, in place of an add's or another step's own. */
      ending?: string | SaidPart | undefined;
    },
  ): [Said, Said] {
    const { address } = at;
    const name = at.name ?? address;
    switch (refusal) {
      case "key-locked":
        return [said("remoteLoginKeyLocked", { address }), said("remoteLoginKeyLockedNext")];
      case "agent-declined":
        return [
          said("remoteLoginAgentDeclined", { address }),
          said("remoteLoginAgentDeclinedNext"),
        ];
      case "agent-not-running":
        return [
          said("remoteLoginAgentNotRunning", { address }),
          said("remoteLoginAgentNotRunningNext"),
        ];
      case "key-refused":
        return [said("remoteLoginKeyRefused", { address }), said("remoteLoginKeyRefusedNext")];
      case "password-off":
        return [said("remoteLoginPasswordOff", { address }), said("remoteLoginPasswordOffNext")];
      case "password-wrong":
        return [
          said("remoteLoginPasswordWrong", { address }),
          said("remoteLoginPasswordWrongNext"),
        ];
      case "key-not-taken":
        return [said("remoteLoginKeyNotTaken", { address }), said("remoteLoginKeyNotTakenNext")];
      case "remote-login-off":
        return [
          said("remoteLoginRemoteLoginOff", { address }),
          said("remoteLoginRemoteLoginOffNext"),
        ];
      case "unreachable":
        return unreachableLines(address, name, at.doing, at.reach, at.ending);
      case "host-unknown":
        return [said("remoteLoginHostUnknown", { address }), said("remoteLoginHostUnknownNext")];
      case "host-changed":
        return [
          said("remoteLoginHostChanged", { address, computer }),
          said("remoteLoginHostChangedNext"),
        ];
      case "other-system":
        return [said("remoteLoginOtherSystem", { address }), said("remoteLoginOtherSystemNext")];
      case "needs-tools": {
        const names = linuxNeedNames(at.missing ?? [], at.installs);
        return [
          said("remoteLoginNeedsTools", { name, names: listed(names) }),
          said("remoteLoginNeedsToolsNext", { count: names.length }),
        ];
      }
      case "sandbox-off":
        return [said("remoteLoginSandboxOff", { name }), said("remoteLoginSandboxOffNext")];
      case "cannot-install":
        return [said("remoteLoginCannotInstall", { name }), said("remoteLoginCannotInstallNext")];
      case "no-build":
        return [said("remoteLoginNoBuild", { name }), said("remoteLoginNoBuildNext", { computer })];
      case "build-unverified":
        return [
          said("remoteLoginBuildUnverified", { name }),
          said("remoteLoginBuildUnverifiedNext"),
        ];
      case "already-joined":
        return [
          said("remoteLoginAlreadyJoined", { address }),
          said("remoteLoginOtherFirstMateNext"),
        ];
      case "still-answers":
        return [
          said("remoteLoginStillAnswers", { address }),
          said("remoteLoginOtherFirstMateNext"),
        ];
      case "in-reach":
        return [said("remoteLoginInReach", { name }), said("remoteLoginNothingChangedThere")];
      case "same-user":
        return [
          said("remoteLoginSameUser", { address, computer }),
          said("remoteLoginSameUserNext", { computer }),
        ];
      case "cannot-send":
        return [
          said("remoteLoginCannotSend"),
          said(at.doing === "update" ? "remoteLoginCannotSendUpdate" : "remoteLoginCannotSendAdd"),
        ];
      case "not-set-up":
        return [said("remoteLoginNotSetUp", { name }), said("remoteLoginNothingChangedThere")];
      case "busy":
        return [said("remoteLoginBusy", { name }), said("remoteLoginBusyNext")];
      case "forwarding-refused":
        return [
          said("remoteLoginForwardingRefused", { address }),
          said("remoteLoginForwardingRefusedNext"),
        ];
      case "another-computer":
        return [
          said("remoteLoginAnotherComputer", { address, name }),
          said("remoteLoginNothingChanged"),
        ];
      case "out-of-reach":
        return [
          said("remoteLoginOutOfReach", { name, computer }),
          said("remoteLoginOutOfReachNext"),
        ];
      case "not-updatable":
        return [said("remoteLoginNotUpdatable", { name }), said("remoteLoginNotUpdatableNext")];
      case "current":
        return [
          said("remoteLoginCurrent", { name, computer }),
          said("remoteLoginNothingChangedThere"),
        ];
      case "failed":
        if (at.doing === "address")
          return [
            said("remoteLoginFailedAddress", { name, address }),
            said("remoteLoginNothingChangedAskAgain"),
          ];
        return at.doing === "remove"
          ? [said("remoteLoginFailedRemove", { name }), said("remoteLoginFailedRemoveNext")]
          : [
              said(at.doing === "update" ? "remoteLoginFailedUpdate" : "remoteLoginFailedSetUp", {
                name,
              }),
              said("remoteLoginNothingChangedThereAskAgain"),
            ];
    }
  },
};

type Worded<R> = R extends RemoteLoginLine ? string : { -readonly [K in keyof R]: string };

type WordedWords<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Worded<R> : never;
};

function wordedWith<T extends Record<string, (...args: never[]) => unknown>>(
  facts: T,
  word: (line: RemoteLoginLine) => string,
): WordedWords<T> {
  return Object.fromEntries(
    Object.entries(facts).map(([key, fact]) => [
      key,
      (...args: never[]) => {
        const lines = fact(...args) as RemoteLoginLine | readonly RemoteLoginLine[];
        return Array.isArray(lines) ? lines.map(word) : word(lines as RemoteLoginLine);
      },
    ]),
  ) as unknown as WordedWords<T>;
}

/** `remoteLoginSaid` in the language the process speaks, for a window and a line shown at once. */
export const remoteLoginWords = /* @__PURE__ */ wordedWith(remoteLoginSaid, wordedRemoteLoginLine);

/** `remoteLoginSaid` in English, for what a model reads and the feed's English beside each fact. */
export const remoteLoginEnglish = /* @__PURE__ */ wordedWith(
  remoteLoginSaid,
  englishRemoteLoginLine,
);

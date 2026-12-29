import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import type { IntegrationKeys } from "../integrations/secrets";
import type { SecretBroker } from "../secrets/brokers";
import type { CustodyRead, SecretCustody } from "../secrets/custody";
import { canonical, sha256 } from "../secrets/custody";
import { type SignInPlaceReach, signInPlace } from "./signInPlace";
import type { ForgeSignIns } from "./signIns";

/**
 * Where a sign-in's lasting value is kept when its file does not hold it
 * (docs/forge.md, "Where a sign-in is kept"): a hidden Secrets entry by its
 * reference, at the home, or sealed under a key this computer's own native
 * custody holds, on a computer that runs work. The lasting value is the
 * refresh token of a sign-in that renews, or else the token itself.
 */
export type KeptSignIn = { secret: string } | { sealed: string };

/** What one use of a kept value is for, which Secrets' Use history names. */
export type KeptUse = "read" | "renew";

export type KeptAnswer<T> = { value: T } | { problem: "unavailable" | "absent" };

/**
 * A computer's custody for its sign-ins' lasting values. `keep` and `use`
 * answer what the custody did and never fall back to a file themselves: the
 * caller keeps the file as it is when they cannot.
 */
export interface ForgeSignInValues {
  /** Which kind a new value is kept as here. */
  readonly kind: "secret" | "sealed";
  /**
   * A reference for an entry about to be kept, so a move can write it to the
   * file before the value goes in; only Secrets names one ahead.
   */
  reserve?(label: string): Promise<{ secret: string } | undefined>;
  /** Keeps a value, in place under `into` when given; undefined when it cannot now. */
  keep(value: string, label: string, into?: KeptSignIn): Promise<KeptSignIn | undefined>;
  /**
   * Runs `work` with the kept value. `absent` is a value this computer can
   * never open: an entry another computer keeps, or a seal under a key that
   * is not here. `unavailable` is a store that cannot answer now.
   */
  use<T>(input: {
    host: string;
    name: string;
    kept: KeptSignIn;
    use: KeptUse;
    work: (value: string) => Promise<T>;
  }): Promise<KeptAnswer<T>>;
  /** Forgets a kept value; answers whether it is gone. A seal goes with its file. */
  forget(kept: KeptSignIn): Promise<boolean>;
}

/** The broker each use of a sign-in's entry goes through (docs/secrets.md, "App sign-ins"). */
export const FORGE_SIGN_IN_BROKER = "forge-sign-in";

type Waiting = {
  host: string;
  name: string;
  use: KeptUse;
  ref: string;
  work: (value: string) => Promise<unknown>;
};

/**
 * The home's custody: each sign-in's lasting value is a hidden Secrets entry,
 * which the crew's catalog never lists, spent only through the
 * `forge-sign-in` broker. Signing in to the host in the app is the consent,
 * so the broker declares `signIn` and no use asks. The broker binds only a
 * use this service began, by its one-use id, and gives the value to the work
 * that use named: a renewal sent to the host, or the token read into the
 * app's memory for its own requests and git endpoint.
 *
 * `sealed` opens a value a computer that runs work sealed here before a
 * first mate arrived on the same computer, so the move can take it into
 * Secrets.
 */
export function secretsSignInValues(
  keys: Pick<
    IntegrationKeys,
    "reference" | "keepHidden" | "forgetHidden" | "registerBroker" | "use"
  >,
  sealed?: ForgeSignInValues,
): ForgeSignInValues {
  const waiting = new Map<string, Waiting>();
  let registered = false;
  const register = () => {
    if (registered) return;
    registered = true;
    keys.registerBroker(forgeSignInBroker(waiting));
  };
  return {
    kind: "secret",
    reserve: async (label) => {
      const ref = await keys.reference(label);
      return ref ? { secret: ref } : undefined;
    },
    async keep(value, label, into) {
      const ref = into && "secret" in into ? into.secret : undefined;
      const kept = await keys.keepHidden({
        ...(ref ? { ref } : {}),
        label,
        value: Buffer.from(value, "utf8"),
      });
      return kept && (!ref || kept === ref) ? { secret: kept } : undefined;
    },
    async use({ host, name, kept, use, work }) {
      if ("sealed" in kept)
        return sealed ? sealed.use({ host, name, kept, use, work }) : { problem: "absent" };
      register();
      const call = randomUUID();
      waiting.set(call, { host, name, use, ref: kept.secret, work });
      try {
        const used = await keys.use({
          id: call,
          reason: m.integrationsForgeSignInUseReason({ name }),
          broker: FORGE_SIGN_IN_BROKER,
          input: { call, host, use },
        });
        if (used.state !== "completed") return { problem: "unavailable" };
        const result = used.result as { value: unknown } | undefined;
        return result && "value" in result
          ? { value: result.value as never }
          : { problem: "unavailable" };
      } finally {
        waiting.delete(call);
      }
    },
    async forget(kept) {
      return "secret" in kept ? keys.forgetHidden(kept.secret) : true;
    },
  };
}

function forgeSignInBroker(waiting: Map<string, Waiting>): SecretBroker {
  return {
    id: FORGE_SIGN_IN_BROKER,
    signIn: true,
    async prepare(input) {
      const asked = input && typeof input === "object" && !Array.isArray(input) ? input : undefined;
      const call = asked?.call;
      const use = typeof call === "string" ? waiting.get(call) : undefined;
      if (!use || asked?.host !== use.host || asked?.use !== use.use) return undefined;
      return {
        facts: {
          broker: FORGE_SIGN_IN_BROKER,
          label: m.integrationsForgeSignInUseLabel({ name: use.name }),
          destination: `https://${use.host}`,
          operation:
            use.use === "renew"
              ? m.integrationsForgeSignInRenewOperation({ name: use.name })
              : m.integrationsForgeSignInReadOperation({ name: use.name }),
          inputDigest: sha256(canonical({ host: use.host, use: use.use })),
          read: false,
          result: m.integrationsForgeSignInUseResult(),
          secrets: { lasting: use.ref },
        },
        async run(values) {
          const value = values.lasting;
          // i18n-exempt: never shown; a failed run ends the use, which reads as unavailable
          if (!value) throw new Error("Credential unavailable.");
          return { value: await use.work(value.toString("utf8")) };
        },
      };
    },
  };
}

/**
 * The home's custody while its first mate leaves (`ForgeSignIns.sealForLeaving`):
 * a new value is sealed for this computer's work half, while a sign-in
 * Secrets still keep is read, renewed in place and forgotten there, so a
 * renewal during the pass never makes a second entry. It answers as a
 * sealing custody, so no move takes a seal back into Secrets before the
 * record leaves.
 */
export function leavingValues(
  home: ForgeSignInValues,
  sealed: ForgeSignInValues,
): ForgeSignInValues {
  const of = (kept: KeptSignIn) => ("secret" in kept ? home : sealed);
  return {
    kind: "sealed",
    keep: (value, label, into) => (into ? of(into) : sealed).keep(value, label, into),
    use: (input) => of(input.kept).use(input),
    forget: (kept) => of(kept).forget(kept),
  };
}

/**
 * The home's sign-in custody at its start (docs/forge.md, "Where a sign-in
 * is kept"). A home that stopped for a move and quit before its destination
 * answered starts paused with its sign-ins already sealed for this
 * computer's work (`ForgeSignIns.sealForLeaving`); taking them back into
 * Secrets then would leave this computer, once the resumed move completes,
 * a file naming an entry its work half cannot open. So a paused start keeps
 * the leaving custody and moves nothing; a refused resumed move starts the
 * app again unpaused, and that start's move takes the seals back.
 */
export function startHomeSignIns(
  signIns: Pick<ForgeSignIns, "keepValuesIn" | "move"> & SignInPlaceReach,
  keys: Parameters<typeof secretsSignInValues>[0] & Pick<IntegrationKeys, "registerPlace">,
  lock: SecretCustody | undefined,
  paused: boolean,
): void {
  const sealed = lock ? sealedSignInValues(lock) : undefined;
  const home = secretsSignInValues(keys, sealed);
  keys.registerPlace?.(signInPlace(signIns));
  if (paused && sealed) {
    signIns.keepValuesIn(leavingValues(home, sealed));
    return;
  }
  signIns.keepValuesIn(home);
  if (!paused) void signIns.move();
}

/** The one custody slot the sealing key lives in, beside the standby lock's. */
export const SIGN_IN_SEAL_SLOT = "forge-sign-ins" as const;

const SEAL_FORMAT = "s1";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/**
 * A computer that runs work's custody (docs/helper.md, "Its own sign-ins"):
 * each value sealed with AES-256-GCM under one random key that this
 * computer's own native store keeps - the Keychain, the Secret Service or
 * Credential Manager, under the standby lock's name - and the seal written
 * in the sign-in's own file, so a value and its sign-in change in one write.
 * The key is made on the first keep and read once a run; a store that
 * cannot answer keeps nothing, and the file stays as it was.
 */
export function sealedSignInValues(custody: SecretCustody): ForgeSignInValues {
  let held: Buffer | undefined;
  let loading: Promise<Buffer | "unavailable" | "absent"> | undefined;
  const load = async (make: boolean): Promise<Buffer | "unavailable" | "absent"> => {
    const found = await custody
      .read(SIGN_IN_SEAL_SLOT)
      .catch((): CustodyRead => ({ kind: "unavailable" }));
    if (found.kind === "value" && found.bytes.length === KEY_BYTES) return found.bytes;
    // A lookup must not destroy an old key. Only keeping a new sign-in can
    // renew a failed TPM credential, and only while it is still the same one.
    const renew = found.kind === "unavailable" ? found.renew : undefined;
    if (!make) return found.kind === "absent" ? "absent" : "unavailable";
    if (found.kind !== "absent" && !renew) return "unavailable";
    const made = randomBytes(KEY_BYTES);
    const stored = await (renew ? renew(made) : custody.write(SIGN_IN_SEAL_SLOT, made)).catch(
      () => "unavailable" as const,
    );
    if (stored === "stored") return made;
    made.fill(0);
    return "unavailable";
  };
  // One read at a time, so two keeps never make two keys; only a key in hand
  // is kept for the run, and a refusal is asked again next time.
  const keyFor = async (make: boolean): Promise<Buffer | "unavailable" | "absent"> => {
    if (held) return held;
    loading ??= load(make).finally(() => {
      loading = undefined;
    });
    const answer = await loading;
    if (Buffer.isBuffer(answer)) held = answer;
    else if (answer === "absent" && make) return keyFor(true);
    return answer;
  };
  return {
    kind: "sealed",
    async keep(value) {
      const sealing = await keyFor(true);
      if (!Buffer.isBuffer(sealing)) return undefined;
      return { sealed: seal(sealing, value) };
    },
    async use({ kept, work }) {
      if (!("sealed" in kept)) return { problem: "absent" };
      const opening = await keyFor(false);
      if (opening === "unavailable") return { problem: "unavailable" };
      if (opening === "absent") return { problem: "absent" };
      const value = unseal(opening, kept.sealed);
      if (value === undefined) return { problem: "absent" };
      return { value: await work(value) };
    },
    async forget() {
      return true;
    },
  };
}

function seal(key: Buffer, value: string): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(SEAL_FORMAT));
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `${SEAL_FORMAT}.${Buffer.concat([nonce, body, cipher.getAuthTag()]).toString("base64")}`;
}

/** The sealed value, or undefined for a seal this key did not make. */
function unseal(key: Buffer, sealed: string): string | undefined {
  const [format, data] = sealed.split(".");
  if (format !== SEAL_FORMAT || !data) return undefined;
  const bytes = Buffer.from(data, "base64");
  if (bytes.length < NONCE_BYTES + TAG_BYTES) return undefined;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, NONCE_BYTES));
    decipher.setAAD(Buffer.from(SEAL_FORMAT));
    decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES));
    return Buffer.concat([
      decipher.update(bytes.subarray(NONCE_BYTES, bytes.length - TAG_BYTES)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return undefined;
  }
}

import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { accountWaitTarget, hostOfSignInKey } from "@shared/forgeAccounts";
import { z } from "zod";
import { writePrivate } from "../devices/identity";

/**
 * The sign-ins a moved first mate asks for again (docs/devices.md, "What
 * stays"): the move copies none, so the new home asks the captain for each
 * one the old home had, once, with one card each, and takes a card down
 * once that sign-in is here or, for a host where projects live, once
 * nothing here uses that host.
 */
export const SIGN_IN_AGAIN_FILE = "sign-in-again.json";

/** The card asking for one sign-in again, by what it names. */
export const SIGN_IN_AGAIN_CARD = "card-sign-in-again-";

const signInSchema = z.object({
  /** A provider's id, or the host where projects live. */
  id: z.string().min(1).max(253),
  kind: z.enum(["provider", "forge"]),
  name: z.string().min(1).max(64),
  /** A host's account by the host's permanent number, where the old home knew it. */
  user: z.string().min(1).max(100).optional(),
  /** Its card went up once; a card the captain put away is not raised again. */
  asked: z.boolean(),
});
const fileSchema = z.object({
  version: z.literal(1),
  from: z.string().min(1).max(160),
  signIns: z.array(signInSchema).max(128),
});
type SignInsFile = z.infer<typeof fileSchema>;
export type SignInToAsk = z.infer<typeof signInSchema>;

/**
 * One account where projects live, named the same on every computer: by the
 * host and the host's permanent number, since a further account's key has a
 * random part each computer picks; by its key where the host named no number.
 */
export function forgeAccountId(key: string, user?: string | null): string {
  return user ? accountWaitTarget(hostOfSignInKey(key), user) : key;
}

/** Kept by the destination as it puts the record in place: what the old home was signed in to. */
export function keepSignInsToAsk(
  userData: string,
  from: string,
  signIns: {
    providers: readonly { id: string; name: string }[];
    forges: readonly { host: string; name: string; user?: string | undefined }[];
  },
): void {
  const file: SignInsFile = {
    version: 1,
    from,
    signIns: [
      ...signIns.providers.map(({ id, name }) => ({
        id,
        kind: "provider" as const,
        name,
        asked: false,
      })),
      ...signIns.forges.map(({ host, name, user }) => ({
        id: host,
        kind: "forge" as const,
        name,
        ...(user ? { user } : {}),
        asked: false,
      })),
    ],
  };
  writePrivate(join(userData, SIGN_IN_AGAIN_FILE), `${JSON.stringify(file)}\n`);
}

/**
 * Asks for each sign-in still missing here, and takes down each card whose
 * sign-in is here now; the list goes once nothing is left to ask. A host
 * where projects live that nothing here uses is dropped from the list with
 * its card, asked or not, since nothing waits on its sign-in. A card already
 * asked is offered to `cards.revise`, which brings one still up to the
 * current card and never raises one the captain closed. What cannot be read
 * asks nothing.
 */
export function askSignInsAgain(
  userData: string,
  here: {
    providers: () => readonly string[];
    /** Each account here where projects live, by `forgeAccountId`. */
    forges: () => readonly string[];
    /** Whether a project or an automation rule here uses the old home's account, by its key there and its number. */
    forgeInUse: (signIn: { key: string; user?: string | undefined }) => boolean;
  },
  cards: {
    ask: (id: string, signIn: SignInToAsk, from: string) => void;
    revise: (id: string, signIn: SignInToAsk, from: string) => void;
    clear: (id: string) => void;
  },
): void {
  const path = join(userData, SIGN_IN_AGAIN_FILE);
  if (!existsSync(path)) return;
  let file: SignInsFile;
  try {
    file = fileSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return;
  }
  const providers = new Set(here.providers());
  const forges = new Set(here.forges());
  const left: SignInToAsk[] = [];
  for (const signIn of file.signIns) {
    const id = `${SIGN_IN_AGAIN_CARD}${signIn.kind}-${signIn.id}`;
    if (
      (signIn.kind === "provider"
        ? providers.has(signIn.id)
        : forges.has(forgeAccountId(signIn.id, signIn.user))) ||
      (signIn.kind === "forge" &&
        !here.forgeInUse({ key: signIn.id, ...(signIn.user ? { user: signIn.user } : {}) }))
    ) {
      cards.clear(id);
      continue;
    }
    if (signIn.asked) cards.revise(id, signIn, file.from);
    else cards.ask(id, signIn, file.from);
    left.push({ ...signIn, asked: true });
  }
  if (!left.length) rmSync(path, { force: true });
  else writePrivate(path, `${JSON.stringify({ ...file, signIns: left })}\n`);
}

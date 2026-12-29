import { z } from "zod";
import type { IntegrationKeys } from "../../secrets";
import { readSaved, saveWhile } from "./savedFile";
import type { McpSavedSignIn } from "./store";

const GIVEN_APPS_FILE = "mcp-given-apps.json";
/** How long an app nobody signed in with is kept before its secret's copy is forgotten. */
const UNUSED_MS = 30 * 24 * 60 * 60 * 1000;

const givenAppSchema = z
  .object({
    /** The saved server it was given to; none for a server not added yet. */
    server: z.string().min(1).max(48).optional(),
    address: z.string().min(1).max(2048),
    issuer: z.string().min(1).max(2048),
    resource: z.string().min(1).max(2048).optional(),
    /** The one address its secret is sent to. */
    token: z.string().min(1).max(2048),
    clientId: z.string().min(1).max(1024),
    clientAuth: z.enum(["client_secret_post", "client_secret_basic"]),
    /** The Secrets reference of its secret. */
    clientKey: z.string().min(1).max(64),
    givenAt: z.number(),
  })
  .strict();
export type McpGivenApp = z.infer<typeof givenAppSchema>;
const fileSchema = z.object({ apps: z.array(givenAppSchema) }).strict();

/**
 * The person's own apps whose secret Secrets handed over before a sign-in
 * used them (docs/secrets.md, "The other places a key goes"), in a file of
 * their own beside the sign-ins, as `OWN_APPS_FILE` is. The next sign-in to
 * that server uses the app with nothing typed, and its record then owns the
 * secret, so `signedIn` drops the app here.
 */
export class McpGivenApps {
  // Undefined when the file is there but not read whole: a later write would
  // replace what it holds, so none is taken this run.
  private apps: McpGivenApp[] | undefined;

  constructor(
    private readonly root: string,
    private readonly keys: () => IntegrationKeys | undefined,
  ) {
    this.apps = this.read();
  }

  get readWhole(): boolean {
    return this.apps !== undefined;
  }

  all(): readonly McpGivenApp[] {
    return this.apps ?? [];
  }

  /** The app given to this server: by its id once it is saved, or by the address of one being added. */
  of(server: string | undefined, address: string): McpGivenApp | undefined {
    return this.all().find((app) =>
      server === undefined
        ? app.server === undefined && app.address === address
        : app.server === server,
    );
  }

  names(ref: string): boolean {
    return this.all().some((app) => app.clientKey === ref);
  }

  /** Save an app in place of the one the same server was given before, whose secret is forgotten. */
  async take(app: McpGivenApp): Promise<void> {
    const before = this.of(app.server, app.address);
    this.write([...this.all().filter((entry) => entry !== before), app]);
    if (before) await this.keys()?.forgetHidden(before.clientKey);
  }

  /** These sign-ins are saved: an app one of them uses is theirs now. */
  signedIn(signIns: readonly McpSavedSignIn[]): void {
    const left = this.all().filter(
      (app) => !signIns.some((signIn) => signIn.clientKey === app.clientKey),
    );
    if (left.length < this.all().length) this.write(left);
  }

  /** Forget each app whose server is gone, and each one no sign-in used for `UNUSED_MS`. */
  async sweep(servers: readonly { id: string }[], now: number): Promise<void> {
    const stale = this.all().filter(
      (app) =>
        now - app.givenAt > UNUSED_MS ||
        (app.server !== undefined && !servers.some((server) => server.id === app.server)),
    );
    if (stale.length === 0) return;
    this.write(this.all().filter((app) => !stale.includes(app)));
    for (const app of stale)
      await this.keys()
        ?.forgetHidden(app.clientKey)
        .catch(() => false);
  }

  private read(): McpGivenApp[] | undefined {
    try {
      return fileSchema.parse(JSON.parse(readSaved(this.root, GIVEN_APPS_FILE))).apps;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT" ? [] : undefined;
    }
  }

  private write(apps: McpGivenApp[]): void {
    if (!this.apps) throw new Error("The given apps file could not be read.");
    saveWhile(apps.length > 0, this.root, GIVEN_APPS_FILE, { apps });
    this.apps = apps;
  }
}

/** A given app as the sign-in `ownAppOf` uses again. */
export function givenSignIn(id: string, app: McpGivenApp): McpSavedSignIn {
  return {
    id,
    issuer: app.issuer,
    ...(app.resource ? { resource: app.resource } : {}),
    token: app.token,
    clientId: app.clientId,
    clientAuth: app.clientAuth,
    clientKey: app.clientKey,
    signedInAt: app.givenAt,
    ownApp: true,
    rawKey: true,
  };
}

import { createOwnAccounts, type OwnAccountsOptions } from "./accounts/ownAccounts";
import { ClaudeAuthBackend } from "./claude/claudeAuth";
import { primeClaudeExecutable } from "./claude/claudeCli";
import { defaultClaudeConfigDir } from "./claude/claudeQuota";
import { signOutCodexHome } from "./codex/savedResets";
import type { HostCapabilities } from "./host";
import type { AppPaths } from "./paths";
import { appPiAccountBackend } from "./pi/appPiAccountBackend";
import { readClientAllowance, usesClientMeter } from "./quota/providers/claudeClient";
import type { ModelSlots } from "./routing/modelSlots";
import type { StandIns } from "./standIns";

export function startHomeAccounts({
  host,
  atHome,
  paths,
  standIns,
  loginPath,
  settings,
  protectedIds,
  holdSeat,
  onCatalogSettled,
  newModels,
}: {
  host: Pick<HostCapabilities, "app" | "keychain">;
  atHome?: () => boolean;
  paths: AppPaths;
  standIns: StandIns;
  loginPath: Promise<unknown>;
  settings: OwnAccountsOptions["servedStarters"]["store"];
  protectedIds: ModelSlots["protectedIds"];
  holdSeat: (accountId: string) => Promise<() => void> | undefined;
  onCatalogSettled: () => void;
  newModels: NonNullable<OwnAccountsOptions["store"]["newModels"]>;
}) {
  // The registered account backends (broker phase 7). Pi serves everything
  // it can reach; a subscription it cannot reach gets its own first-party
  // client, and the vault owns the store matrix over both.
  // A pi.dev overlay that lands after a sign-in, or after the account-list
  // read it races, moves what an account serves just as a settled read does.
  const piBackend = appPiAccountBackend(paths.modelsPath, standIns, onCatalogSettled);
  // Learn where the machine's Claude Code is before anything asks (F14),
  // on the person's own search path once it is known, so the Claude chip
  // and the first health read never wait on it.
  void loginPath.then(() => primeClaudeExecutable());
  const renewalRecord = paths.claudeRenewalRecordPath;
  const claudeBackend = new ClaudeAuthBackend({ keychain: host.keychain, renewalRecord });
  // The store and the runtime catalog reads (docs/model-lists.md), built as
  // every computer that runs work builds its own. The rail protects the
  // slot record's starter and kept ids once a read lands, after routing
  // opens the slot record.
  const own = createOwnAccounts({
    paths,
    clientVersion: host.app.version,
    // The settings store opens later; the reader first reads it at the
    // routing's start refresh. A development or end-to-end run may name its
    // own file; a packaged app never reads that setting.
    servedStarters: { store: settings, url: standIns.startersUrl, starters: true },
    store: {
      pi: piBackend,
      backends: [claudeBackend],
      holdSeat: async (accountId) => (await holdSeat(accountId)) ?? (() => {}),
      signOutCodex: (home) => signOutCodexHome(home, host.app.version),
      packaged: host.app.packaged,
      claudeConfigDir: () => defaultClaudeConfigDir(),
      rail: { protectedIds },
      onSettled: onCatalogSettled,
      newModels,
      log: (line) => console.warn(`[models] ${line}`),
      info: (line) => console.info(`[models] ${line}`),
    },
    claude: {
      access: () => claudeBackend.access(),
      keychain: host.keychain,
      mayAsk: true,
      clientUsage: (dir) =>
        usesClientMeter(atHome) ? (now) => readClientAllowance(dir, now) : undefined,
    },
  });
  return { own, claudeBackend };
}

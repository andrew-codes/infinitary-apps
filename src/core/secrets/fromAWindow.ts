import { type Said, said } from "@shared/i18n/said";
import { recoveryOperation } from "@shared/recoveryWindow";
import type { SecretAction } from "@shared/secrets";
import { askingView, askingViewLists } from "../askedFromAView";
import type { ContractChangeName } from "../connection/contractChanges";

/**
 * Settings -> Secrets from a window on another computer (docs/secrets.md,
 * "From a window on another computer"; the `secrets-from-a-view` contract
 * change). The window a request came from is a typed fact the paired
 * connection proved (`askingView`), never a guess.
 */

/**
 * Settings -> Secrets from a view (`secrets-from-a-view.md`). Named without
 * `contractChange`, which reads the changes folder when it loads: the command
 * processes that load this module have none. The window's own check
 * (`viewBackend.ts`) names it with `contractChange`, which refuses a name no
 * file has when the app starts.
 */
export const SIGNED_SECRET_REMOVALS = "signed-secret-removals" as ContractChangeName;

export const MOVE_FROM_A_VIEW = "move-from-a-view" as ContractChangeName;
export const SIGNED_SECRET_SETTINGS = "signed-secret-settings" as ContractChangeName;

export const SIGNED_SECRET_UPKEEP = "signed-secret-upkeep" as ContractChangeName;
export const LINUX_SEALED_SECRETS = "linux-sealed-secrets" as ContractChangeName;
export const LINUX_TPM_ACCESS = "linux-tpm-access" as ContractChangeName;

export const PAIRED_SECRET_COPY = "paired-secret-copy" as ContractChangeName;

export const SECRETS_FROM_A_VIEW = "secrets-from-a-view" as ContractChangeName;

/** Setting up an approving device confirmed on a computer that controls this one (`secret-approver-from-controller.md`). */
export const SECRET_APPROVER_FROM_CONTROLLER =
  "secret-approver-from-controller" as ContractChangeName;

/** The window this request came from: a paired view's device id, or "" for this computer's own window. */
export function askingWindow(): string {
  return askingView() ?? "";
}

/** Whether this request came from a window on another computer. */
export function fromAnotherWindow(): boolean {
  return askingView() !== undefined;
}

/**
 * No action requires a visit. A paired program handles its own clipboard;
 * recovery and enrollment have separate authenticated paths. A store's own
 * interactive Unlock still belongs to its platform (keyringFromAWindow.ts).
 */
export const ONLY_IN_ITS_OWN_WINDOW: ReadonlySet<SecretAction["kind"]> = new Set<
  SecretAction["kind"]
>([]);

/** Check a paired action before it can drop a question or open the owner's store.
 * The protected writer still checks the specific approval at the point of use. */
export function acceptsWindowAction(
  kind: SecretAction["kind"],
  window: string,
  options: {
    controller?: (id: string) => boolean;
    approvingComputer?: (id: string) => boolean;
    approvingMac?: (id: string) => boolean;
  },
  exchange: boolean,
): boolean {
  if (ONLY_IN_ITS_OWN_WINDOW.has(kind)) return false;
  if (recoveryOperation(kind))
    return (
      exchange &&
      askingViewLists(SIGNED_SECRET_UPKEEP) &&
      options.approvingComputer?.(window) === true
    );
  switch (kind) {
    case "copy":
    case "clear-copy":
      return false;
    case "ask-phone":
    case "cancel-phone":
      return (
        askingViewLists(SECRET_APPROVER_FROM_CONTROLLER) && options.controller?.(window) === true
      );
    case "always-on":
      return askingViewLists(SIGNED_SECRET_SETTINGS) && options.approvingMac?.(window) === true;
    case "save-rules":
    case "forget-device":
    case "always-off":
      return askingViewLists(SIGNED_SECRET_REMOVALS);
    default:
      return true;
  }
}

/**
 * A change a window on another computer made, for its feed line: the
 * computer is that window's paired device, and `secret` the name Settings
 * shows. A deleted history names no secret.
 */
export type SecretChangeElsewhere = { window: string } & (
  | { kind: "added" | "replaced" | "forgot" | "ended" | "cancelled"; secret: string }
  | { kind: "copy" | "backup-recovery" | "restore-recovery" | "start-over" }
  | { kind: "history" }
  | { kind: "decision"; decision: string; secret?: string }
  | { kind: "approver"; device: string }
);

/** The feed line for a change a window made, naming that window's computer (`computer`). */
export function secretChangeLine(change: SecretChangeElsewhere, computer: string): Said {
  switch (change.kind) {
    case "added":
      return said("secretsWindowAdded", { computer, secret: change.secret });
    case "replaced":
      return said("secretsWindowReplaced", { computer, secret: change.secret });
    case "forgot":
      return said("secretsWindowForgot", { computer, secret: change.secret });
    case "ended":
      return said("secretsWindowEnded", { computer, secret: change.secret });
    case "cancelled":
      return said("secretsWindowCancelled", { computer, secret: change.secret });
    case "decision":
      return change.secret
        ? said("secretsWindowNamedDecision", {
            computer,
            decision: change.decision,
            secret: change.secret,
          })
        : said("secretsWindowDecision", { computer, decision: change.decision });
    case "copy":
      return said("settingsSecretsCopyAuthorizedOn", { computer });
    case "backup-recovery":
      return said("secretsWindowBackup", { computer });
    case "restore-recovery":
      return said("secretsWindowRestore", { computer });
    case "start-over":
      return said("secretsWindowStartOver", { computer });
    case "history":
      return said("secretsWindowHistory", { computer });
    case "approver":
      return said("secretsWindowApprover", { computer, device: change.device });
  }
}

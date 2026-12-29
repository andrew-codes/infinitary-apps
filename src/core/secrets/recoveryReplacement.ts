import * as m from "@shared/i18n/messages.generated";
import { canReplaceSeal } from "@shared/secretSeal";
import type { FreshAuthentication } from "./approvals";
import type { ProtectedAuthority } from "./authority";
import { type StandbyFiles, takeoverStart } from "./carriedApprovers";
import type { SecretCustody } from "./custody";
import type { UseJournal } from "./journal";
import type { RecoveryRestore } from "./protected";
import {
  clearRecovery,
  openRecovery,
  type RecoveryContents,
  type RecoveryFiles,
} from "./recoveryArchive";
import { observeSecretHome } from "./recoveryHome";
import { openRecoveryHistory, type StagedRecovery, stageRecovery } from "./recoveryStage";
import {
  approveRecovery,
  type RecoveryWindow,
  readRestore,
  recoveryDigest,
} from "./recoveryWindow";

export type Replacement =
  | { operation: "standby"; files: StandbyFiles; replaceOwn: boolean }
  | { operation: "restore-recovery"; files: RecoveryFiles }
  | { operation: "restore-recovery"; window: RecoveryWindow }
  | { operation: "start-over"; window?: RecoveryWindow };

/** Only standby's already sealed copy into empty storage can bypass fresh
 * confirmation. The owner's writer stays held from observation until commit. */
export async function replaceSecretHome(
  input: Replacement,
  host: {
    dir: string;
    custody: SecretCustody;
    authentication?: FreshAuthentication;
    ready?: { authority: ProtectedAuthority; journal: UseJournal };
    now: () => number;
    current: () => Promise<boolean>;
    busy: () => boolean;
    pause: () => Promise<(() => void) | undefined>;
    begin: () => void;
    retire: () => void;
  },
): Promise<RecoveryRestore> {
  const { dir, custody, now, ready } = host;
  const window = "window" in input ? input.window : undefined;
  let contents: RecoveryContents | undefined;
  let stage: StagedRecovery | undefined;
  let resume: (() => void) | undefined;
  try {
    if (host.busy()) return "busy";
    if ("files" in input) {
      contents = openRecovery(input.files.archive, input.files.key);
      if (!contents) return "invalid";
    }
    const standby =
      input.operation === "standby"
        ? takeoverStart(input.files, input.replaceOwn, m.secretsLocalStandby())
        : undefined;
    const expected = await observeSecretHome(custody);
    if (typeof expected === "string") return expected === "lost" ? "unavailable" : expected;
    // Neither a standby adoption without confirmation nor a remote signature
    // can replace an unreadable seal that needs confirmation on the home.
    const failed = expected.kind === "sealed" || canReplaceSeal(custody.seal?.state());
    if (failed && (window || standby?.reason === null)) return "unavailable";
    try {
      if (window && input.operation !== "standby") {
        if (!ready) return "refused";
        // A missing root can leave this live owner's trusted devices intact.
        // A different root (or one that came back before Start over) cannot.
        if (
          expected.kind === "value" &&
          (input.operation === "start-over" || !(await host.current()))
        )
          return "changed";
        const signed = await approveRecovery(
          window,
          input.operation,
          () => ready.authority.authority,
          now,
        );
        if (!signed) return "refused";
        if (input.operation === "restore-recovery") {
          const selected = await readRestore(window, signed.id);
          if (!selected) return "unavailable";
          try {
            if (recoveryDigest(selected) !== signed.files) return "changed";
            contents = openRecovery(selected.archive, selected.key);
            if (!contents) return "invalid";
          } finally {
            selected.archive.fill(0);
            selected.key.fill(0);
          }
        }
        if (!window.active()) return "refused";
      } else {
        const reason = standby
          ? standby.reason
          : input.operation === "start-over"
            ? m.secretsLocalReset()
            : m.secretsLocalRestore();
        if (reason !== null && (await host.authentication?.confirm(reason)) !== true)
          return "refused";
      }
    } catch {
      return "refused";
    }
    resume = await host.pause();
    if (!resume || host.busy()) return "busy";
    host.begin();
    const history =
      expected.kind === "sealed"
        ? { entries: [], recovered: [] }
        : ready
          ? await ready.journal.snapshot()
          : await openRecoveryHistory(dir, custody, now);
    if (typeof history === "string") return history;
    stage = await stageRecovery(dir, contents, history, now(), standby?.devices);
    if (window && !window.active()) return "refused";
    const result = await stage.commit(custody, expected);
    if (result === "committed" || result === "unknown") host.retire();
    return result === "committed" ? "restored" : result;
  } catch {
    return "unavailable";
  } finally {
    if (contents) clearRecovery(contents);
    await stage?.dispose().catch(() => {
      /* An unused encrypted stage may remain; never claim erasure. */
    });
    resume?.();
  }
}

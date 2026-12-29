import { copiedHome } from "./authority";
import { type LinuxSeal, RootKeys, type SealRecovery, sha256 } from "./custody";
import { UseJournal } from "./journal";
import { clearRecovery } from "./recoveryArchive";
import { copiedRoot } from "./recoveryHome";
import { collectRecoveryValues } from "./recoverySealing";
import { stageRecovery } from "./recoveryStage";
import { SecretVault } from "./vault";

/**
 * The keyring copy authenticates the values, not a revision of the rules.
 * Only a fresh generation with empty authority may make them usable again.
 * The native owner serializes the confirmed read through resealing; do not
 * re-enter live custody from inside its private staging callback.
 */
export function recoverSeal(
  base: string,
  seal: LinuxSeal,
  password: Buffer,
  now = Date.now,
): Promise<SealRecovery> {
  return seal.recover(password, async (bytes, target) => {
    const copy = copiedRoot(base, bytes);
    if (!copy) return "unavailable";
    const keys = await RootKeys.open(
      {
        read: async () => ({ kind: "value", bytes: copy.root }),
        write: async () => "unavailable",
      },
      { hasRecords: true, initialize: false },
    );
    if (typeof keys === "string") return "unavailable";
    try {
      const sourceHome = await copiedHome(copy.dir, keys);
      if (!sourceHome) return "unavailable";
      const history = await (await UseJournal.open(copy.dir, keys, now)).snapshot();
      const contents = await collectRecoveryValues(new SecretVault(copy.dir, keys, now), {
        format: 1,
        sourceHome,
        createdAt: now(),
        values: [],
        history: [],
      });
      if (!contents) return "unavailable";
      try {
        const stage = await stageRecovery(base, contents, history, now());
        try {
          const result = await stage.commit(target, { kind: "value", digest: sha256(bytes) });
          if (result === "committed") return "restored";
          if (result === "unknown" || result === "changed") return result;
          return "unavailable";
        } finally {
          await stage.dispose();
        }
      } finally {
        clearRecovery(contents);
      }
    } finally {
      keys.destroy();
    }
  });
}

import type { SecretWrites } from "./secretWrites";
import type { SecretMetadataInput, SecretVault, VaultEntry } from "./vault";

/**
 * The copies connections hold of a kept secret (docs/secrets.md, "Handing a
 * kept secret to a connection"): each is a hidden entry naming its source.
 * The writes here run inside the protected owner's one writer turn.
 */
export function copiesOf(
  entries: readonly VaultEntry[],
  ref: string,
): (VaultEntry & { source: NonNullable<VaultEntry["source"]> })[] {
  return entries.flatMap((entry) =>
    entry.source?.ref === ref ? [{ ...entry, source: entry.source }] : [],
  );
}

/** Write a replaced secret's value into every copy; answers the copies written, one that fails keeping its earlier version. */
async function replaceCopies(
  vault: SecretVault,
  saved: VaultEntry,
  value: Buffer,
  writes: SecretWrites,
): Promise<string[]> {
  const written: string[] = [];
  for (const copy of copiesOf(await vault.list(), saved.ref)) {
    try {
      await writes.write(copy.ref, () =>
        vault.put(copy.ref, copy.label, value, {
          source: { ref: saved.ref, version: saved.version },
        }),
      );
      written.push(copy.ref);
    } catch {
      // The secret itself is saved; the copy still names the version it holds.
    }
  }
  return written;
}

/** Copies of a forgotten secret stop naming it; false when one could not be, so its reference must not be used again. */
async function detachCopies(vault: SecretVault, ref: string): Promise<boolean> {
  for (const copy of copiesOf(await vault.list(), ref)) {
    const opened = await vault.open(copy.ref);
    if (!opened) return false;
    try {
      await vault.put(copy.ref, copy.label, opened.value);
    } finally {
      opened.value.fill(0);
    }
  }
  return true;
}

/** Whether a copy's source still stands at the version its give opened, never one replaced since; true for no copy. */
export async function sourceCurrent(
  vault: SecretVault,
  source: VaultEntry["source"],
): Promise<boolean> {
  return !source || (await vault.entry(source.ref))?.version === source.version;
}

/** Save a secret and write it into its connection copies; `copied` hears which, when there are any. */
export async function putWithCopies(
  vault: SecretVault,
  put: {
    ref: string;
    label: string;
    value: Buffer;
    options: SecretMetadataInput;
    previous: VaultEntry | undefined;
  },
  writes: SecretWrites,
  copied?: (refs: readonly string[]) => void,
): Promise<VaultEntry | undefined> {
  const { ref, label, value, options, previous } = put;
  // A secret kept anew under a forgotten one's reference is another secret.
  if (!previous && !(await detachCopies(vault, ref))) return undefined;
  const saved = await vault.put(ref, label, value, options);
  const copies = previous ? await replaceCopies(vault, saved, value, writes) : [];
  if (copies.length > 0) copied?.(copies);
  return saved;
}

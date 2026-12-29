import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AccountRef } from "../../src/core/accounts/accountBackend";

/** The key a seeded OpenAI connection holds: made up, and never a real one. */
export const OPENAI_CONNECTION_KEY = "sk-made-up-for-tests";

const PROVIDER = "fm-custom-0123456789abcdef";

/**
 * A saved connection under `accountsDir`, as Settings keeps one, for OpenAI's
 * own address unless `baseUrl` names another. Its Save checks a model at that
 * address, which no test may reach, so the saved file is written directly.
 * `input` replaces saved fields, such as a key from a command instead of a typed one.
 */
export function seedOpenAiConnection(
  accountsDir: string,
  accountId: string,
  baseUrl = "https://api.openai.com/v1",
  input: Record<string, unknown> = {},
): AccountRef {
  const dir = join(accountsDir, PROVIDER, accountId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(dir, "custom-auth.json"),
    JSON.stringify({
      input: {
        label: "OpenAI",
        baseUrl,
        mode: "public",
        protocol: "openai-responses",
        key: OPENAI_CONNECTION_KEY,
        noKey: false,
        headers: [],
        approvedDestination: baseUrl,
        unencryptedLocalApproved: false,
        allowStorageDefault: false,
        storageApproved: false,
        models: [{ id: "gpt-6-luna", context: 200_000, output: 32_000 }],
        ...input,
      },
      credentialRevision: "a".repeat(32),
      storageRevision: "b".repeat(32),
      proofs: {},
      capabilities: {},
      reviewedCertificates: [],
    }),
    { mode: 0o600 },
  );
  return { accountId, providerId: PROVIDER, dir };
}

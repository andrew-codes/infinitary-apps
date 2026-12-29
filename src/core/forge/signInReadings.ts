import type { CommitIdentity, ForgeServerView } from "@shared/forges";
import type { ForgeSignInRecord } from "./signInStore";
import type { ForgeIssued, ForgeSignInProvider, ForgeWhoAmI } from "./signIns";
import type { KeptSignIn } from "./signInValues";

/** What a sign-in's checks read and how the health log words them, apart from any one sign-in. */
/** A kept value's name, by which one list entry is told from another. */
export function keptName(kept: KeptSignIn): string {
  return "secret" in kept ? `secret:${kept.secret}` : `sealed:${kept.sealed}`;
}

/**
 * Where a renewal keeps its new value: under the Secrets entry the file
 * names, even while a seal that a cut-short move left still names the
 * value, so one sign-in never forks into two entries.
 */
export function intoOf(record: ForgeSignInRecord, kept: KeptSignIn): KeptSignIn {
  return record.secret ? { secret: record.secret } : kept;
}

export function keptReason(problem: "unavailable" | "absent"): string {
  return problem === "absent"
    ? "its kept sign-in cannot be opened on this computer"
    : "its kept sign-in could not be read now";
}

/** A kept sign-in that could not be read, as the health read takes it. */
export function keptReading(problem: "unavailable" | "absent"): ForgeWhoAmI {
  return problem === "absent"
    ? { state: "rejected" }
    : { state: "unavailable", reason: keptReason(problem) };
}

export function serverOf(provider: ForgeSignInProvider | undefined): { server?: ForgeServerView } {
  return provider?.server ? { server: provider.server } : {};
}

/** A key a host issues: letters, digits, underscores, dashes and dots, nothing else. */
export const KEY = /^[A-Za-z0-9_.-]{20,1024}$/;

export function whoAmI(provider: ForgeSignInProvider, token: string): Promise<ForgeWhoAmI> {
  return provider
    .whoAmI(token)
    .catch((caught): ForgeWhoAmI => ({ state: "unavailable", reason: messageOf(caught) }));
}

export function lifetimeOf(
  issued: Pick<ForgeIssued, "refreshToken" | "expiresInS" | "refreshExpiresInS">,
  at: number,
): Pick<ForgeSignInRecord, "refreshToken" | "expiresAt" | "refreshExpiresAt"> {
  return {
    ...(issued.refreshToken ? { refreshToken: issued.refreshToken } : {}),
    ...(issued.expiresInS !== undefined ? { expiresAt: at + issued.expiresInS * 1000 } : {}),
    ...(issued.refreshExpiresInS !== undefined
      ? { refreshExpiresAt: at + issued.refreshExpiresInS * 1000 }
      : {}),
  };
}

export function answerOf(reading: ForgeWhoAmI): string {
  if (reading.state === "unavailable") {
    const { reason, status } = reading;
    return status === undefined || reason.startsWith(String(status))
      ? reason
      : `${status}, ${reason}`;
  }
  // i18n-exempt: a line of the sign-in health log, read by no person
  return reading.status === undefined ? "no status" : `answered ${reading.status}`;
}

/** A moment as the health log dates it; a stored time too far out to date is written as it is. */
export function isoOf(ms: number): string {
  const at = new Date(ms);
  return Number.isNaN(at.getTime()) ? String(ms) : at.toISOString();
}

export function messageOf(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

/** What a renewal came to here; `superseded` is a sign-out or a new sign-in while the host answered. */
export type Renewal =
  | { outcome: "renewed" }
  | { outcome: "superseded" }
  | { outcome: "refused"; reason: string }
  | { outcome: "unavailable"; reason: string };

/** A renewal's part of a sign-in health log line. */
export function renewalNote(renewal: Renewal | undefined): string {
  if (!renewal || renewal.outcome === "superseded") return "";
  // i18n-exempt: a line of the sign-in health log, read by no person
  if (renewal.outcome === "renewed") return ", after a renewal";
  // i18n-exempt: a line of the sign-in health log, read by no person
  if (renewal.outcome === "refused") return `, the renewal was refused (${renewal.reason})`;
  // i18n-exempt: a line of the sign-in health log, read by no person
  return `, the renewal could not be asked (${renewal.reason})`;
}

/**
 * A record as an answered health read leaves it: a sign-in an earlier
 * version made learns its account's permanent number and private address
 * (`accountAddress.ts`; none on Bitbucket), and a renamed account its new
 * address, which `readdressed` says changed.
 */
export function reread(
  record: ForgeSignInRecord,
  reading: { user?: string; address?: CommitIdentity },
): { record: ForgeSignInRecord; readdressed: boolean } {
  const { address: was, ...rest } = record;
  const address = reading.address;
  return {
    record: {
      ...rest,
      ...(reading.user ? { user: reading.user } : {}),
      ...(address ? { address } : {}),
    },
    readdressed: address?.name !== was?.name || address?.email !== was?.email,
  };
}

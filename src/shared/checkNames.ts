/**
 * How a person reads a list of a project's checks (docs/forge.md, "The Batches panel"): short
 * names, checks of one kind together, and the red ones apart by how they ended. Everything here
 * works from the names a host gives, so no project's own words appear in it. Text served to a
 * model keeps every name whole and never comes through here.
 */

/** More names than this are grouped by kind; up to it, each has a row of its own. */
export const CHECK_ROWS = 5;

/**
 * A held version's red checks by how they ended: each name is in exactly one list. `unknown`
 * holds all of them where the record cannot tell a failed check from a cancelled one.
 */
export type RedChecks = {
  failed: string[];
  cancelled: string[];
  unknown: string[];
  /** The check that failed before every other, where the host's own times say so. */
  first?: string;
};

/**
 * `red` names every check that did not pass, and `cancelled` the ones that never ran to an end,
 * which may name others too: undefined where that is not known. A check that both failed and was
 * cancelled is left out of `cancelled` by its writer (`notRun`), so it reads as failed.
 */
export function redChecks(
  red: readonly string[],
  cancelled: readonly string[] | undefined,
  first?: string,
): RedChecks {
  const names = [...new Set(red)];
  if (!cancelled) return { failed: [], cancelled: [], unknown: names };
  const ended = new Set(cancelled);
  const failed = names.filter((name) => !ended.has(name));
  return {
    failed,
    cancelled: names.filter((name) => ended.has(name)),
    unknown: [],
    ...(first !== undefined && failed.includes(first) ? { first } : {}),
  };
}

/**
 * What one line says of the checks that did not pass: the check that failed, in its short name
 * and whole, and how many failed after it. Where no failed check can be named for them it is only
 * how many: several failed and the host does not say which was first, every one was cancelled, or
 * it is not known which failed at all. A line never lists the names.
 */
export type NamedCheck =
  | { check: string; whole: string; more: number }
  | { count: number; how: "failed" | "cancelled" | "unknown" };

export function namedCheck(red: RedChecks): NamedCheck {
  const all = [...red.failed, ...red.cancelled, ...red.unknown];
  const whole = red.first ?? (red.failed.length === 1 ? red.failed[0] : undefined);
  if (whole === undefined)
    return red.failed.length > 0
      ? { count: red.failed.length, how: "failed" }
      : red.cancelled.length > 0
        ? { count: red.cancelled.length, how: "cancelled" }
        : { count: red.unknown.length, how: "unknown" };
  return {
    check: shortCheckNames(all).get(whole) ?? whole,
    whole,
    more: red.failed.length - 1,
  };
}

/** `Unit tests (Linux; group 2/3)` is `Unit tests`, told apart by `Linux; group 2/3`. */
function bracketed(name: string): { head: string; detail?: string } {
  const match = /^(.*?\S)\s*\(([^()]+)\)$/.exec(name);
  return match?.[1] && match[2] ? { head: match[1], detail: match[2] } : { head: name };
}

/** A host joins the workflow, the ones it calls and the job with " / ": the job is the last. */
function lastPart(name: string): string {
  const { head, detail } = bracketed(name);
  const last = head.split(" / ").at(-1)?.trim() || head;
  return detail === undefined ? last : `${last} (${detail})`;
}

/** The leading " · " words every one of `parts` repeats, which name none of them; "" for one alone. */
function repeatedLead(parts: readonly string[]): string {
  if (parts.length < 2) return "";
  let lead = "";
  for (;;) {
    const word = parts[0]?.slice(lead.length).split(" · ")[0];
    const next = `${lead}${word} · `;
    if (!parts.every((part) => part.startsWith(next) && part.length > next.length)) return lead;
    lead = next;
  }
}

/**
 * Each whole name's short one: its last path part, without the leading " · " words every name in
 * the list repeats. A check alone in its list has only its own path parts to say which words
 * repeat. Two checks never share a short name: those that would keep their whole one.
 */
export function shortCheckNames(names: readonly string[]): Map<string, string> {
  const whole = [...new Set(names)];
  const last = whole.map(lastPart);
  const lead = repeatedLead(
    whole.length === 1 ? bracketed(whole[0] ?? "").head.split(" / ") : last,
  );
  const short = last.map((name) => name.slice(lead.length));
  const taken = new Map<string, number>();
  for (const name of short) taken.set(name, (taken.get(name) ?? 0) + 1);
  return new Map(
    whole.map((name, index) => {
      const said = short[index] ?? name;
      return [name, (taken.get(said) ?? 0) > 1 ? name : said];
    }),
  );
}

export type CheckMember = {
  /** The name as the host reads it. */
  name: string;
  /** What tells it apart inside its kind. */
  label: string;
};
export type CheckKind = { kind: string; members: CheckMember[] };

const inOrder = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/**
 * A list's rows, in the short names `short` gives: each check on its own while the list is short,
 * and past `CHECK_ROWS` the checks that differ only in their brackets as one kind, the largest
 * kind first. A kind of one is named whole.
 */
export function checkKinds(
  names: readonly string[],
  short: ReadonlyMap<string, string> = shortCheckNames(names),
): CheckKind[] {
  const unique = [...new Set(names)];
  const said = (name: string) => short.get(name) ?? name;
  const alone = (name: string): CheckKind => ({
    kind: said(name),
    members: [{ name, label: said(name) }],
  });
  if (unique.length <= CHECK_ROWS) return unique.map(alone);
  const kinds = new Map<string, CheckMember[]>();
  for (const name of unique) {
    const { head, detail } = bracketed(said(name));
    const members = kinds.get(head) ?? [];
    members.push({ name, label: detail ?? head });
    kinds.set(head, members);
  }
  return [...kinds]
    .map(([kind, members]): CheckKind => {
      const [only] = members;
      return members.length === 1 && only
        ? alone(only.name)
        : { kind, members: members.sort((a, b) => inOrder(a.label, b.label)) };
    })
    .sort((a, b) => b.members.length - a.members.length || inOrder(a.kind, b.kind));
}

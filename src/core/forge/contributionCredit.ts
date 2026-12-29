import { creditable } from "@shared/batches";
import type { ContributionCredit } from "@shared/contributions";
import { git } from "../workspace/git";

/** The separators `%x00` and `%x1e` write. */
const FIELD = "\u0000";
const RECORD = "\u001e";

/**
 * The commits a contribution carries that its target lacks, `base` being where its range
 * starts (`ChangeContext.checkRange`), read for whom they credit. A project's maintainers
 * see each commit's author and committer as they are written, so the address is read raw:
 * `.mailmap` changes nothing on the host (docs/forge.md, "Contributing through an owned fork").
 */
export async function contributionCredit(
  dir: string,
  base: string,
  head: string,
): Promise<ContributionCredit> {
  const at = await git(dir, ["rev-parse", "--verify", `${head}^{commit}`]);
  const listed = await git(dir, [
    "log",
    "--reverse",
    "--format=%ae%x00%ce%x1e",
    at,
    `^${base}`,
    "--",
  ]);
  const addresses: string[] = [];
  let uncredited = 0;
  for (const record of listed.split(RECORD)) {
    const line = record.replace(/^\n/, "");
    if (!line) continue;
    const failing = line
      .split(FIELD)
      .map((address) => address.trim().toLowerCase())
      .filter((address) => !creditable(address));
    if (!failing.length) continue;
    uncredited += 1;
    for (const address of failing) if (!addresses.includes(address)) addresses.push(address);
  }
  return { head: at, uncredited, addresses };
}

/** open_change's words to the crewmate when a contribution's own commits credit nobody. */
export function uncreditedCommitWords(credit: ContributionCredit): string {
  const who = credit.addresses
    // i18n-exempt: served to the crewmate in open_change's answer, never shown to a person
    .map((address) => (address ? `<${address}>` : "an empty address"))
    .join(", ");
  const commits =
    credit.uncredited === 1
      ? // i18n-exempt: served to the crewmate in open_change's answer, never shown to a person
        "1 of this contribution's commits credits"
      : // i18n-exempt: served to the crewmate in open_change's answer, never shown to a person
        `${credit.uncredited} of this contribution's commits credit`;
  // i18n-exempt: served to the crewmate in open_change's answer, never shown to a person
  return `${commits} nobody. The author or committer address that links to no person: ${who}. The pull request opened anyway, and its card names the count. Say so in your report: a name and address set in Settings, Integrations, Commits as credits later commits.`;
}

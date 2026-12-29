import {
  SECRET_GIVE_ASKS_SHOWN,
  SECRET_GIVE_NO_ALLOW_HIDDEN,
  SECRET_GIVE_WORDS,
} from "@shared/secretGive";
import { secretName } from "@shared/secretNames";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_ASK_CARD_WORDS,
  SECRET_CHECKED_WORDS,
  type SecretsView,
} from "@shared/secrets";
import { escapeCardText } from "../orchestrator/cardText";
import {
  type CardAllowsWhere,
  SECRET_REQUEST_STYLE,
  type SecretIdentities,
  secretCheckedLine,
} from "./approvalCard";
import type { GiveFacts } from "./brokers";

type Use = SecretsView["uses"][number];

/** One fact of a give: `added` marks what this press adds, `as` how the first mate's card draws it. */
type GiveRow = {
  name: string;
  values: readonly string[];
  as: "strong" | "code" | "command" | "text" | "list";
  added?: true;
};

/** Every fact a give's Allow covers, in the order both surfaces show them. */
function giveRows(give: GiveFacts): GiveRow[] {
  const words = SECRET_GIVE_WORDS;
  const row = (name: string, as: GiveRow["as"], ...values: string[]): GiveRow => ({
    name,
    as,
    values,
  });
  const added = give.adds ? { added: true as const } : {};
  if (give.place !== undefined)
    return [
      { ...row(words.goesTo, "strong", give.connection), ...added },
      row(words.setTo, "text", give.field),
      ...give.details.map(({ name, value }) => row(name, "text", value)),
      row(words.sentTo, "code", ...give.sentTo),
      ...(give.replaces ? [row(words.replaces, "text", words.placeReplacesValue(give.field))] : []),
      row(words.used, "strong", words.placeUsedValue),
    ];
  const stays = words.staysLines(give.keeps);
  return [
    { ...row(words.connection, "strong", give.connection), ...added },
    row(SECRET_APPROVAL_CARD_WORDS.runs, "command", give.program),
    row(words.arrivesAs, "code", give.variable),
    ...(give.replaces ? [row(words.replaces, "text", words.replacesValue(give.variable))] : []),
    row(words.used, "strong", words.usedValue),
    ...(stays.length ? [row(words.stays, "list", ...stays)] : []),
  ];
}

/** What an approving device reads of a give, as plain rows; the first mate's card draws the same facts. */
export function giveCheckedFacts(give: GiveFacts): { name: string; value: string }[] {
  return giveRows(give).flatMap(({ name, values, added }) =>
    values.map((value) => ({
      name,
      value: added ? `${value} (${SECRET_GIVE_WORDS.added})` : value,
    })),
  );
}

/**
 * The card one press hands a kept secret to a connection on (docs/secrets.md,
 * "Handing a kept secret to a connection"): every fact its Allow covers in the
 * open, since the press lasts for every later use.
 */
export function secretGiveBody(
  use: Use,
  give: GiveFacts,
  asked: { task: string | null },
  identities: SecretIdentities,
  notice: string | undefined,
  confirms: CardAllowsWhere,
  approvers: readonly string[],
  noPassword: boolean,
): string {
  const text = escapeCardText;
  const words = SECRET_GIVE_WORDS;
  const card = SECRET_APPROVAL_CARD_WORDS;
  const row = (name: string, value: string, quiet = false) =>
    `<div><dt>${text(name)}</dt><dd${quiet ? ' class="secret-request-quiet"' : ""}>${value}</dd></div>`;
  const drawn = ({ as, values, added }: GiveRow) => {
    if (as === "list")
      return `<ul>${values.map((value) => `<li>${text(value)}</li>`).join("")}</ul>`;
    const one = (value: string) =>
      as === "text"
        ? text(value)
        : as === "strong"
          ? `<b>${text(value)}</b>`
          : `<code${as === "command" ? ' class="secret-request-cmd"' : ""}>${text(value)}</code>`;
    const note = added ? ` <span class="secret-request-as">${text(words.added)}</span>` : "";
    return `${values.map(one).join("<br>")}${note}`;
  };
  const secrets = use.secrets
    .map(
      (secret) =>
        `<li data-secret-ref="${text(secret.ref)}"><b data-secret-name>${text(secretName(identities, secret.ref))}</b></li>`,
    )
    .join("");
  const checked = use.secrets
    .map((secret) => row(SECRET_CHECKED_WORDS.secret, secretCheckedLine(identities, secret)))
    .join("");
  // i18n-exempt: only markup; its words come from the catalog
  return `${SECRET_REQUEST_STYLE}
  <div class="secret-request">
    ${notice ? `<p role="status">${text(notice)}</p>` : ""}
    <dl aria-label="${text(card.listRequest)}">
      ${row(card.secret, `<ul aria-label="${text(card.listSecrets)}">${secrets}</ul>`)}
      ${giveRows(give)
        .map((fact) => row(fact.name, drawn(fact)))
        .join("\n      ")}
      ${row(card.reason(asked.task), `“${text(use.reason)}”${asked.task ? "" : `<small>${text(SECRET_ASK_CARD_WORDS.asked(null))}</small>`}`, true)}
    </dl>
    <details><summary>${text(card.checked)}</summary>
      <dl class="secret-request-deep" aria-label="${text(card.listChecked)}">${checked}</dl>
    </details>
    ${
      confirms === "nowhere"
        ? `<p class="secret-request-none">${text(card.cannotConfirm(noPassword))}</p>`
        : `<p class="inf-muted">${text(`${give.place === undefined ? words.keep : words.placeKeep} ${card.keep(false)}`)} ${
            confirms === "here"
              ? `${SECRET_GIVE_ASKS_SHOWN}${text(words.asksHere)}</span>`
              : text(card.confirmElsewhere(approvers))
          } ${SECRET_GIVE_NO_ALLOW_HIDDEN}${text(words.noAllow(confirms === "here"))}</span></p>`
    }
  </div>`;
}

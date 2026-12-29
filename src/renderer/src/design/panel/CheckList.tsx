import { checksLead } from "@shared/checkListWords";
import {
  type CheckKind,
  checkKinds,
  type NamedCheck,
  namedCheck,
  type RedChecks,
  shortCheckNames,
} from "@shared/checkNames";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { englishOf, wordSaid } from "@shared/i18n/said";
import { useState } from "react";
import { useRestLabel } from "../core/restLabel";
import { StatusDot } from "../core/StatusDot";
import { FoldCaret } from "./Fold";

/** `checksLead` in the page's language. */
function leadWords(named: NamedCheck, running: boolean): string {
  const lead = checksLead(named, running);
  return wordSaid(lead) ?? englishOf(lead);
}

/**
 * What the checks that did not pass say in one line. A check it names short is a Tab stop, whose
 * rest shows the whole name, as a row of the list below is.
 */
export function ChecksLead({ red, running }: { red: RedChecks; running: boolean }) {
  const named = namedCheck(red);
  const cut = "whole" in named && named.whole !== named.check ? named : undefined;
  const rest = useRestLabel(cut?.whole, { fact: true });
  return (
    <span
      {...rest}
      style={{ position: "relative", borderRadius: "var(--radius-s)" }}
      {...(cut ? { tabIndex: 0 } : {})}
    >
      <span aria-hidden={cut ? "true" : undefined}>{leadWords(named, running)}</span>
      {cut && <span style={onlyRead}>{leadWords({ ...cut, check: cut.whole }, running)}</span>}
    </span>
  );
}

export type ChecksCounted = {
  failed: number;
  cancelled: number;
  /** Did not pass, and not known which way. */
  unknown?: number;
  /** Absent where nothing read them. */
  passed?: number;
  running?: number;
};

export type ChecksCount = {
  kind: "failed" | "unknown" | "cancelled" | "passed" | "running";
  text: string;
};

const COUNT_WORDS = {
  failed: m.uiChecksCountFailed,
  unknown: m.uiChecksCountNotPassed,
  cancelled: m.uiChecksCountCancelled,
  passed: m.uiChecksCountPassed,
  running: m.uiChecksCountRunning,
} as const;

/** One count in words: `61 cancelled`. */
export function checksCount(kind: ChecksCount["kind"], count: number): ChecksCount {
  return { kind, text: COUNT_WORDS[kind]({ count: formatNumber(count) }) };
}

/** The checks' counts in the order a reader needs them, those that are none left out. */
export function checksCountList(counted: ChecksCounted): ChecksCount[] {
  return (["failed", "unknown", "cancelled", "passed", "running"] as const).flatMap((kind) => {
    const count = counted[kind] ?? 0;
    return count > 0 ? [checksCount(kind, count)] : [];
  });
}

/** The counts beside a checks fold's name, each told apart by its own words and the failed in red. */
export function ChecksCounts({ counts }: { counts: readonly ChecksCount[] }) {
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", gap: "2px 14px" }}>
      {counts.map(({ kind, text }) => (
        <span
          key={kind}
          data-checks-count={kind}
          style={kind === "failed" || kind === "unknown" ? { color: "var(--danger)" } : undefined}
        >
          {text}
        </span>
      ))}
    </span>
  );
}

/**
 * The checks of a version that did not pass, by name (docs/forge.md, "The Batches panel"): the
 * failed ones first, then the cancelled under a heading that says no more than that they never
 * finished. Names are short, whole on rest; a long list is grouped by kind, and a kind opens to
 * its checks. `rerun` marks failed checks that passed when they ran again.
 */
export function CheckList({ red, rerun = false }: { red: RedChecks; rerun?: boolean }) {
  // One reading of every name, so a check is named alike in either section.
  const short = shortCheckNames([...red.failed, ...red.cancelled, ...red.unknown]);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      {rerun ? (
        <Section
          heading={m.uiChecksPassedOnRerun()}
          kinds={checkKinds([...red.failed, ...red.cancelled, ...red.unknown], short)}
          list="rerun"
        />
      ) : (
        <>
          <Section kinds={checkKinds(red.failed, short)} list="failed" />
          <Section
            heading={m.uiChecksCancelledHeading()}
            kinds={checkKinds(red.cancelled, short)}
            list="cancelled"
          />
          <Section kinds={checkKinds(red.unknown, short)} list="unknown" />
        </>
      )}
    </div>
  );
}

function Section({
  heading,
  kinds,
  list,
}: {
  heading?: string;
  kinds: readonly CheckKind[];
  list: "failed" | "cancelled" | "unknown" | "rerun";
}) {
  if (kinds.length === 0) return null;
  // Few enough to read down one edge; a longer list takes two columns where the card is wide.
  const columns = kinds.length > 5 ? { columns: "260px 2", columnGap: "32px" } : {};
  return (
    <section
      data-checks-list={list}
      aria-label={
        heading ?? (list === "failed" ? m.uiChecksFailedList() : m.uiChecksNotPassedList())
      }
    >
      {heading && (
        <h4
          style={{
            margin: "0 0 4px",
            color: "var(--fg-3)",
            fontSize: "var(--text-xs)",
            fontWeight: 500,
          }}
        >
          {heading}
        </h4>
      )}
      <ul style={{ ...columns, margin: 0, padding: 0, listStyle: "none" }}>
        {kinds.map((kind) => (
          <li key={kind.members[0]?.name} style={{ breakInside: "avoid" }}>
            {kind.members.length > 1 ? (
              <Kind kind={kind} />
            ) : (
              <One
                kind={kind}
                tone={list === "failed" ? "danger" : list === "rerun" ? "ok" : undefined}
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

const rowStyle = {
  position: "relative",
  display: "flex",
  alignItems: "baseline",
  gap: "8px",
  boxSizing: "border-box",
  inlineSize: "100%",
  padding: "3px 4px 3px 0",
  borderRadius: "var(--radius-s)",
  color: "var(--fg-1)",
  overflowWrap: "anywhere",
} as const;

/**
 * One check by its short name; where that leaves words out, a Tab stop, since the whole name shows
 * on the keyboard's rest too (docs/keyboard.md, "Facts shown on rest").
 */
function One({ kind, tone }: { kind: CheckKind; tone: "danger" | "ok" | undefined }) {
  const whole = kind.members[0]?.name ?? kind.kind;
  const cut = whole !== kind.kind;
  const rest = useRestLabel(cut ? whole : undefined, { fact: true });
  return (
    <div {...rest} data-check={whole} style={rowStyle} {...(cut ? { tabIndex: 0 } : {})}>
      {tone && (
        <span aria-hidden="true" style={{ flex: "none", alignSelf: "center", lineHeight: 0 }}>
          <StatusDot tone={tone} label="" nativeTitle={false} />
        </span>
      )}
      <span aria-hidden={cut ? "true" : undefined}>{kind.kind}</span>
      {cut && <span style={onlyRead}>{whole}</span>}
    </div>
  );
}

/** Checks that differ only in their brackets, as one row that opens to them. */
function Kind({ kind }: { kind: CheckKind }) {
  const [open, setOpen] = useState(false);
  // What the row leaves out: where these checks run, once for each place that runs some.
  const heads = [
    ...new Set(kind.members.map(({ name, label }) => name.replace(`(${label})`, "").trim())),
  ];
  const rest = useRestLabel(
    heads.length === 1 && heads[0] === kind.kind ? undefined : heads.join("\n"),
    { fact: true },
  );
  return (
    <>
      <button
        type="button"
        {...rest}
        data-check-kind={kind.kind}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        style={{
          ...rowStyle,
          margin: 0,
          border: "none",
          background: "transparent",
          font: "inherit",
          textAlign: "start",
          cursor: "pointer",
        }}
      >
        <span style={{ flex: "1 1 auto", minInlineSize: 0 }}>{kind.kind}</span>
        <span style={{ flex: "none", color: "var(--fg-3)", fontVariantNumeric: "tabular-nums" }}>
          {formatNumber(kind.members.length)}
        </span>
        <FoldCaret open={open} />
      </button>
      {open && (
        <ul
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "2px 14px",
            margin: 0,
            padding: "0 0 6px",
            paddingInlineStart: 12,
            color: "var(--fg-3)",
            listStyle: "none",
          }}
        >
          {kind.members.map(({ name, label }) => (
            <li key={name} style={{ overflowWrap: "anywhere" }}>
              {label}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Read by assistive technology, drawn nowhere. */
const onlyRead = {
  position: "absolute",
  inlineSize: 1,
  blockSize: 1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
} as const;

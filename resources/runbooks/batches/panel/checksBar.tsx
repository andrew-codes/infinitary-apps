import type { PanelBatchChecks } from "@infinitary/contracts";
import { checksCount } from "@infinitary/ui";
import * as m from "./messages.generated";
import { took } from "./words";

/**
 * A checks reading's counts as the bar's caption says them, in order, each
 * with its kind: passed, then failed and cancelled only when some did, then
 * running, then those its CI has not started. A reading that cannot tell a
 * failed check from a cancelled one says how many did not pass. When every
 * check left waits in its CI's queue, the last says for how long: `waiting in
 * its CI's queue for 40m`.
 */
export function barCounts(
  checks: Omit<PanelBatchChecks, "head" | "at" | "failedNames">,
  now: number,
): { kind: "passed" | "failed" | "unknown" | "cancelled" | "running" | "queued"; text: string }[] {
  const queued = Math.min(checks.queued ?? 0, checks.running);
  const started = checks.running - queued;
  const cancelled = checks.cancelled ?? 0;
  return [
    checksCount("passed", checks.passed),
    ...(checks.failed > 0
      ? [checksCount(checks.cancelled === undefined ? "unknown" : "failed", checks.failed)]
      : []),
    ...(cancelled > 0 ? [checksCount("cancelled", cancelled)] : []),
    ...(started > 0 || queued === 0 ? [checksCount("running", started)] : []),
    ...(queued > 0
      ? [
          {
            kind: "queued" as const,
            text:
              started === 0 && checks.queuedSince !== undefined
                ? m.batchesPanelCountQueuedFor({ duration: took(now - checks.queuedSince) })
                : m.batchesPanelCountQueued({ count: String(queued) }),
          },
        ]
      : []),
  ];
}

/** Every check a reading counts. */
export function checksTotal(checks: PanelBatchChecks): number {
  return checks.passed + checks.failed + (checks.cancelled ?? 0) + checks.running;
}

/**
 * The bar and its counts while checks run: passed, failed, cancelled and running apart, with
 * failed checks red in both and cancelled ones as quiet as a check that says nothing. Beside a
 * Checks fold, which counts them too, `counts` is `queue`: under the bar stand only the checks
 * its CI has not started, which the fold does not tell apart. The bar's name keeps every count.
 */
export function ChecksBar({
  checks,
  now,
  place,
  counts: said = "all",
}: {
  checks: PanelBatchChecks;
  now: number;
  place: "panel" | "details";
  counts?: "all" | "queue";
}) {
  const total = checksTotal(checks);
  const counts = barCounts(checks, now);
  const drawn = said === "all" ? counts : counts.filter(({ kind }) => kind === "queued");
  const width = (count: number) => ({ inlineSize: `${(count / total) * 100}%` });
  return (
    <>
      <span
        className={`fm-batches-panel-bar${place === "details" ? " fm-batches-details-bar" : ""}`}
        role="img"
        aria-label={counts.map((count) => count.text).join(" · ")}
      >
        <span style={width(checks.passed)} />
        {checks.failed > 0 && (
          <span className="fm-batches-panel-bar-failed" style={width(checks.failed)} />
        )}
        {(checks.cancelled ?? 0) > 0 && (
          <span className="fm-batches-panel-bar-cancelled" style={width(checks.cancelled ?? 0)} />
        )}
      </span>
      {drawn.length > 0 && (
        <span data-batches-checks-said="">
          {drawn.map((count, at) => (
            <span key={count.kind} data-batches-count={count.kind}>
              {at > 0 && " · "}
              <span
                className={
                  count.kind === "failed" || count.kind === "unknown"
                    ? "fm-batches-panel-count-failed"
                    : undefined
                }
              >
                {count.text}
              </span>
            </span>
          ))}
        </span>
      )}
    </>
  );
}

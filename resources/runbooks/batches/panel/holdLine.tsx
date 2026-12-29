import type { PanelBatchRepo } from "@infinitary/contracts";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import * as m from "./messages.generated";
import { crewHolds, type HoldState, holdSentence, namesRepair, taskName } from "./words";

/** A roving stop's props on a button. */
export type Stop = {
  "data-batches-stop": string;
  tabIndex: number;
  onFocus: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
};

/**
 * Who has a held batch, its repair's key a button that opens its task, and the repair's latest
 * report line beneath, at most two lines, in the panel and the details card alike. The key's
 * button is a stop of the roving set around it while the sentence names it.
 */
export function HoldLine({
  open,
  hold,
  report,
  stop,
  place,
  onOpen,
}: {
  open: NonNullable<PanelBatchRepo["open"]>;
  hold: HoldState;
  report: string | null;
  stop: Stop | null;
  place: "panel" | "details";
  onOpen: (taskId: string) => void;
}) {
  const sentence = holdSentence(open, hold);
  const repair = open.repair;
  const key = repair ? taskName(repair) : "";
  const at = stop && namesRepair(hold) ? sentence.indexOf(key) : -1;
  const shows = report && crewHolds(hold) && hold !== "passed";
  const hook = place === "panel" ? "data-batches" : "data-batches-details";
  return (
    <>
      <p
        className={`fm-batches-${place}-who${crewHolds(hold) ? "" : ` fm-batches-${place}-who-lit`}`}
        {...{ [`${hook}-who`]: hold }}
      >
        {at >= 0 && repair && stop ? (
          <>
            {sentence.slice(0, at)}
            <button
              type="button"
              className="fm-batches-panel-chip"
              {...{ [`${hook}-repair`]: repair.taskId }}
              title={repair.title}
              aria-label={m.batchesPanelOpenTask({ key })}
              {...stop}
              onClick={() => onOpen(repair.taskId)}
            >
              {key}
            </button>
            {sentence.slice(at + key.length)}
          </>
        ) : (
          sentence
        )}
      </p>
      {shows && (
        <p className={`fm-batches-${place}-report`} {...{ [`${hook}-report`]: "" }}>
          {report}
        </p>
      )}
    </>
  );
}

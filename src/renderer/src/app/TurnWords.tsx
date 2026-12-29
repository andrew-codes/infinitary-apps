import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TurnPart } from "../call/callTurns";
import { prefersReducedMotion } from "../character/reducedMotion";

/**
 * One line of a call's turn (docs/live-voice/the-words.md): the captain's
 * words or the first mate's. While words arrive, the line keeps its newest
 * in sight and fades at its start; once settled it shows its start with the
 * usual ellipsis. The change is one cross-fade over --dur-med, which reduced
 * motion makes a cut.
 */

type Drawn = { parts: readonly TurnPart[]; arriving: boolean };

function Runs({ parts }: { parts: readonly TurnPart[] }) {
  return parts.map((part, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a run is only its place on the line
    <span key={index} data-dim={part.dim ? "" : undefined}>
      {part.text}
    </span>
  ));
}

/** Marks a line whose start is out of sight, so it fades there and nowhere else. */
function useCutStart(text: string, arriving: boolean): (node: HTMLElement | null) => void {
  const [node, setNode] = useState<HTMLElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the words set the line's width
  useLayoutEffect(() => {
    if (!node || !arriving) return;
    const mark = () => {
      const run = node.firstElementChild;
      node.toggleAttribute(
        "data-cut-start",
        run !== null && run.getBoundingClientRect().width > node.getBoundingClientRect().width + 1,
      );
    };
    mark();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(mark) : null;
    observer?.observe(node);
    return () => {
      observer?.disconnect();
      node.removeAttribute("data-cut-start");
    };
  }, [node, text, arriving]);
  return setNode;
}

export function TurnWords({
  parts,
  arriving,
  settledRef,
}: Drawn & {
  /** Cuts the settled line on a whole word and says whether it is cut. */
  settledRef: (node: HTMLElement | null) => void;
}) {
  const text = parts.map((part) => part.text).join("");
  const last = useRef<Drawn>({ parts, arriving });
  const [leaving, setLeaving] = useState<Drawn | null>(null);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { parts, arriving };
    if (before.arriving && !arriving && !prefersReducedMotion()) setLeaving(before);
    else if (arriving) setLeaving(null);
  }, [parts, arriving]);
  const tail = useCutStart(text, arriving);
  const old = useRef<HTMLSpanElement>(null);
  const oldTail = useCutStart(leaving?.parts.map((part) => part.text).join("") ?? "", true);
  useEffect(() => {
    if (!leaving) return;
    const fades = old.current?.getAnimations?.() ?? [];
    let live = true;
    void Promise.allSettled(fades.map((fade) => fade.finished)).then(() => {
      if (live) setLeaving(null);
    });
    return () => {
      live = false;
    };
  }, [leaving]);
  return (
    <span className="turn-words" data-arriving={arriving ? "" : undefined}>
      {arriving ? (
        <span key="arriving" className="words arriving" data-last-turn-words="" ref={tail}>
          <span className="run">
            <Runs parts={parts} />
          </span>
        </span>
      ) : (
        <span
          key="settled"
          className="words"
          data-last-turn-words=""
          data-settling={leaving ? "" : undefined}
          ref={settledRef}
        >
          <Runs parts={parts} />
        </span>
      )}
      {leaving && (
        <span className="leaving" aria-hidden="true" ref={old}>
          <span className="words arriving" ref={oldTail}>
            <span className="run">
              <Runs parts={leaving.parts} />
            </span>
          </span>
        </span>
      )}
    </span>
  );
}

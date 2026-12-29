import type { PanelProps } from "@infinitary/contracts";
import { useEffect, useState } from "react";

/** What the panel's store keeps under "answers" (tests/helpers/phonePanels.ts writes it on the computer). */
interface Answers {
  toReview: number;
  answers: number;
  score: number;
}

/**
 * The phone's stand-in for a survey panel (the panels-folded part, INF-19387): one of the captain's own that decides for
 * itself whether it shows, has a card view and a title-row button, and says three short parts for its collapsed header,
 * the first of them strong. Its page draws other words than its header's, so a journey tells the two apart.
 */
export default function Panel({ id, rail, store }: PanelProps) {
  const [now, setNow] = useState<Answers | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      void store
        .get("answers")
        .then((value) => live && setNow((value ?? null) as unknown as Answers | null));
    read();
    const off = store.subscribe(() => read());
    return () => {
      live = false;
      off();
    };
  }, [store]);
  useEffect(() => {
    if (!rail || !now) return;
    rail.show(true);
    rail.summarize([
      { text: `${now.toReview} to review`, strong: true },
      { text: `${now.answers} answers` },
      { text: `NPS ${now.score}` },
    ]);
  }, [rail, now]);
  return (
    <p data-fixture={id} style={{ margin: 0 }}>
      {now ? `The survey has ${now.answers} answers so far` : "Reading the survey"}
    </p>
  );
}

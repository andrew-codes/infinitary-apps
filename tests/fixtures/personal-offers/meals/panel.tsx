import type { PanelProps } from "@infinitary/contracts";
import { Row } from "@infinitary/ui";
import { useEffect, useState } from "react";
import { asWeek, DAYS } from "./week";

/**
 * The offered actions fixture (tests/e2e/panel-offers.spec.ts): a week's
 * meals drawn from the panel's store, which its `server.ts` writes.
 */
export default function Panel({ id, store }: PanelProps) {
  const [week, setWeek] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    const read = () =>
      void store.get("week").then((value) => {
        if (live) setWeek(asWeek(value));
      });
    read();
    const off = store.subscribe(read);
    return () => {
      live = false;
      off();
    };
  }, [store]);
  return (
    <div data-fixture={id}>
      {DAYS.map((day) => (
        <div key={day} data-fixture-day={day}>
          <Row title={day} trailing={week[day] ?? "–"} />
        </div>
      ))}
    </div>
  );
}

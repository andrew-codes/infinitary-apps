import type { PanelProps } from "@infinitary/contracts";
import { useState } from "react";

const JOBS = [
  "send_letter",
  "book_table",
  "press_olives",
  "order_flowers",
  "rent_hall",
  "print_menu",
  "post_notice",
  "invite_guest",
  "hire_band",
];

/**
 * A panel that asks for nine different actions of one connection
 * (tests/e2e/integration-joined-asks.spec.ts), so its waiting calls share
 * one approval card as the first mate's do.
 */
export default function Panel({ id, integrations }: PanelProps) {
  const [asked, setAsked] = useState(0);
  const askAll = async () => {
    for (const [index, job] of JOBS.entries()) {
      await integrations.call("Club desk", job, { party: "Summer party", step: index + 1 });
      setAsked(index + 1);
    }
  };
  return (
    <div data-fixture={id}>
      <button type="button" onClick={() => void askAll()}>
        Get ready
      </button>
      <p data-fixture-asked={asked} style={{ margin: "var(--space-2) 0 0" }}>
        {asked} of {JOBS.length}
      </p>
    </div>
  );
}

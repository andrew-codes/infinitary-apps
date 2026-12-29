import type { OutsidePlace, OutsidePlaces } from "../../src/core/integrations/outsidePlaces";

const empty: OutsidePlace = { sweep: async () => {}, delete: async () => new Set() };

/** The places no conversation keeps, holding nothing but in those a test gives. */
export function outsidePlaces(held: Partial<OutsidePlaces> = {}): OutsidePlaces {
  return {
    overflow: empty,
    "waiting-messages": empty,
    "rule-runs": empty,
    timeline: empty,
    "kept-asks": empty,
    panels: empty,
    ...held,
  };
}
